// Fetches the pinned d4data commit into a cache directory outside the repo.
//
// git init -> remote add -> fetch --depth 1 --filter=blob:none <sha>
//   -> sparse-checkout set --no-cone <paths> -> checkout FETCH_HEAD
//
// The checkout is untrusted data: it is only ever parsed as JSON. Hooks,
// submodules, symlinks and non-HTTPS transports are disabled, git is kept
// from discovering any enclosing repository, and the target directory may
// not overlap the project repository. An existing directory is reused only
// when it carries this tool's cache marker in its git config; any other
// repository or non-empty directory is refused, never overwritten.
//
// Run directly: `node scripts/data/fetch.ts`.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  D4DATA_COMMIT,
  D4DATA_DEFAULT_CACHE_SUBDIR,
  D4DATA_EXPECTED_BUILD,
  D4DATA_REPO_URL,
  D4DATA_SPARSE_PATHS,
} from './config.ts';

export interface FetchConfig {
  repoUrl: string;
  commit: string;
  expectedBuild: string;
  sparsePaths: readonly string[];
}

export const PINNED_FETCH_CONFIG: FetchConfig = {
  repoUrl: D4DATA_REPO_URL,
  commit: D4DATA_COMMIT,
  expectedBuild: D4DATA_EXPECTED_BUILD,
  sparsePaths: D4DATA_SPARSE_PATHS,
};

/** Options passed to every git invocation via `-c`. */
export const GIT_SAFETY_CONFIG: readonly string[] = [
  'core.hooksPath=/dev/null',
  'core.symlinks=false',
  'core.fsmonitor=false',
  'core.protectHFS=true',
  'core.protectNTFS=true',
  'submodule.recurse=false',
  'fetch.recurseSubmodules=false',
  'protocol.allow=never',
  'protocol.https.allow=always',
  'advice.detachedHead=false',
];

const SHA_PATTERN = /^[0-9a-f]{40}$/;

/** Local git config key that marks a directory as this tool's d4data cache. */
export const CACHE_MARKER_KEY = 'd4cubeplanner.managed';

/** `$D4DATA_DIR` (with `~/` expanded) or the default cache directory, as an absolute path. */
export function resolveD4dataDir(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const configured = env['D4DATA_DIR']?.trim();
  if (!configured) return path.resolve(home, D4DATA_DEFAULT_CACHE_SUBDIR);
  if (configured === '~') return path.resolve(home);
  if (configured.startsWith('~/')) return path.resolve(home, configured.slice(2));
  return path.resolve(configured);
}

function isSameOrInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  // `..d4data` is a child named "..d4data", not a parent: only `..` itself or `../…` leaves `parent`.
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * Throws unless `targetDir` is an absolute path that neither lies inside nor
 * contains any of `forbiddenRoots` (the project repository and its worktrees).
 */
export function assertTargetOutsideRepo(targetDir: string, forbiddenRoots: readonly string[]): void {
  if (!path.isAbsolute(targetDir)) {
    throw new Error(`d4data target must be an absolute path, got "${targetDir}"`);
  }
  const target = path.resolve(targetDir);
  if (path.parse(target).root === target) {
    throw new Error(`Refusing to use the filesystem root as the d4data directory`);
  }
  for (const rootRaw of forbiddenRoots) {
    const root = path.resolve(rootRaw);
    if (isSameOrInside(target, root)) {
      throw new Error(`Refusing d4data directory ${target}: it is inside the repository ${root}`);
    }
    if (isSameOrInside(root, target)) {
      throw new Error(`Refusing d4data directory ${target}: it contains the repository ${root}`);
    }
  }
}

export interface GitStep {
  /** Short description for progress output. */
  label: string;
  /** Arguments after `git`, safety options and `-C <dir>` included. */
  args: string[];
}

function gitArgs(targetDir: string, rest: readonly string[]): string[] {
  return [...GIT_SAFETY_CONFIG.flatMap((opt) => ['-c', opt]), '-C', targetDir, ...rest];
}

function assertFetchConfig(config: FetchConfig): void {
  if (!SHA_PATTERN.test(config.commit)) {
    throw new Error(`Pinned commit must be a full 40-character SHA, got "${config.commit}"`);
  }
  if (!config.repoUrl.startsWith('https://')) {
    throw new Error(`d4data repository URL must use https, got "${config.repoUrl}"`);
  }
  if (config.sparsePaths.length === 0) {
    throw new Error('Sparse path list is empty');
  }
  for (const p of config.sparsePaths) {
    if (!p.startsWith('/') || p.split('/').includes('..') || p.startsWith('!')) {
      throw new Error(`Sparse path must be anchored at the repository root without "..": "${p}"`);
    }
  }
}

/**
 * Pure builder for the git commands of one fetch. `hasRemote` says whether
 * the cache already has an `origin` remote (re-run), in which case its URL
 * is reset instead of added.
 */
export function buildGitSteps(
  config: FetchConfig,
  targetDir: string,
  forbiddenRoots: readonly string[],
  hasRemote: boolean,
): GitStep[] {
  assertFetchConfig(config);
  assertTargetOutsideRepo(targetDir, forbiddenRoots);
  return [
    { label: 'init', args: gitArgs(targetDir, ['init', '--quiet', '--template=']) },
    { label: 'mark cache', args: gitArgs(targetDir, ['config', '--local', CACHE_MARKER_KEY, 'true']) },
    hasRemote
      ? { label: 'remote set-url', args: gitArgs(targetDir, ['remote', 'set-url', 'origin', config.repoUrl]) }
      : { label: 'remote add', args: gitArgs(targetDir, ['remote', 'add', 'origin', config.repoUrl]) },
    {
      label: 'fetch',
      args: gitArgs(targetDir, [
        'fetch',
        '--depth',
        '1',
        '--filter=blob:none',
        '--no-tags',
        '--no-recurse-submodules',
        'origin',
        config.commit,
      ]),
    },
    {
      label: 'sparse-checkout',
      args: gitArgs(targetDir, ['sparse-checkout', 'set', '--no-cone', ...config.sparsePaths]),
    },
    {
      label: 'checkout',
      args: gitArgs(targetDir, ['checkout', '--force', '--no-recurse-submodules', 'FETCH_HEAD']),
    },
  ];
}

/** Environment for git: no inherited GIT_* redirection, no prompts, no discovery above the target. */
export function gitEnv(
  baseEnv: Readonly<Record<string, string | undefined>>,
  targetDir: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined && !key.startsWith('GIT_')) env[key] = value;
  }
  env['GIT_TERMINAL_PROMPT'] = '0';
  env['GIT_CONFIG_NOSYSTEM'] = '1';
  env['GIT_CEILING_DIRECTORIES'] = path.dirname(targetDir);
  return env;
}

export interface FetchDeps {
  /** Runs git with the given arguments and returns stdout. Throws on a non-zero exit. */
  runGit: (args: string[], env: Record<string, string>) => string;
  ensureDir: (dir: string) => void;
  /** Resolves symlinks of an existing path. */
  realpath: (p: string) => string;
  exists: (p: string) => boolean;
  /** True when the existing directory has no entries. */
  isEmptyDir: (dir: string) => boolean;
  readText: (p: string) => string;
  log: (message: string) => void;
}

export interface FetchOptions {
  targetDir: string;
  forbiddenRoots: readonly string[];
  env?: Readonly<Record<string, string | undefined>>;
  deps?: Partial<FetchDeps>;
}

export const nodeFetchDeps: FetchDeps = {
  runGit: (args, env) => execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }),
  ensureDir: (dir) => mkdirSync(dir, { recursive: true }),
  realpath: (p) => realpathSync(p),
  exists: (p) => existsSync(p),
  isEmptyDir: (dir) => readdirSync(dir).length === 0,
  readText: (p) => readFileSync(p, 'utf8'),
  log: (message) => process.stderr.write(`[d4data] ${message}\n`),
};

/** True when the repository in `targetDir` carries the cache marker. */
function isManagedCache(deps: FetchDeps, targetDir: string, env: Record<string, string>): boolean {
  try {
    return deps.runGit(gitArgs(targetDir, ['config', '--local', '--get', CACHE_MARKER_KEY]), env).trim() === 'true';
  } catch {
    // `git config --get` exits non-zero when the key is missing.
    return false;
  }
}

/**
 * Fetches (or refreshes) the pinned checkout in `targetDir` and returns the
 * resolved directory. Idempotent: a re-run reuses the existing cache.
 */
export function fetchD4data(options: FetchOptions): string {
  const config = PINNED_FETCH_CONFIG;
  const deps: FetchDeps = { ...nodeFetchDeps, ...options.deps };

  // Check the path as given before touching the filesystem, then again after
  // resolving symlinks so a link into the repository is also refused.
  assertTargetOutsideRepo(options.targetDir, options.forbiddenRoots);
  deps.ensureDir(options.targetDir);
  const targetDir = deps.realpath(options.targetDir);
  const forbiddenRoots = options.forbiddenRoots.map((root) => (deps.exists(root) ? deps.realpath(root) : root));
  assertTargetOutsideRepo(targetDir, forbiddenRoots);

  const env = gitEnv(options.env ?? process.env, targetDir);
  const hasGitDir = deps.exists(path.join(targetDir, '.git'));
  let hasRemote = false;
  if (hasGitDir) {
    // The steps below reset `origin` and force a checkout, which would discard
    // the work tree of an unrelated repository: reuse only our own cache.
    if (!isManagedCache(deps, targetDir, env)) {
      throw new Error(
        `Refusing d4data directory ${targetDir}: it holds a git repository without the ${CACHE_MARKER_KEY} marker, ` +
          `so it was not created by this script. Point D4DATA_DIR at a new or empty directory.`,
      );
    }
    const remotes = deps.runGit(gitArgs(targetDir, ['remote']), env);
    hasRemote = remotes.split('\n').some((line) => line.trim() === 'origin');
  } else if (!deps.isEmptyDir(targetDir)) {
    throw new Error(`Refusing d4data directory ${targetDir}: it is not empty and is not a d4data cache. Point D4DATA_DIR at a new or empty directory.`);
  }

  const steps = buildGitSteps(config, targetDir, forbiddenRoots, hasRemote);
  for (const step of steps) {
    deps.log(`${step.label}…`);
    deps.runGit(step.args, env);
    if (step.label === 'init') {
      // Never operate on an enclosing repository.
      const topLevel = deps.runGit(gitArgs(targetDir, ['rev-parse', '--show-toplevel']), env).trim();
      if (deps.realpath(topLevel) !== targetDir) {
        throw new Error(`git resolved the work tree to ${topLevel}, expected ${targetDir}`);
      }
    }
  }

  const head = deps.runGit(gitArgs(targetDir, ['rev-parse', 'HEAD']), env).trim();
  if (head !== config.commit) {
    throw new Error(`d4data HEAD is ${head}, expected the pinned commit ${config.commit}`);
  }
  const build = deps.readText(path.join(targetDir, 'buildVersion.txt')).trim();
  if (build !== config.expectedBuild) {
    throw new Error(`d4data build is "${build}", expected "${config.expectedBuild}"`);
  }
  deps.log(`ready at ${targetDir} (commit ${head}, build ${build})`);
  return targetDir;
}

/** Root of this project (two levels above scripts/data). */
export const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/**
 * The project root plus, when it is a git worktree, the main checkout that
 * shares its object store. The d4data cache may overlap neither.
 */
export function projectForbiddenRoots(projectRoot: string = PROJECT_ROOT): string[] {
  const roots = [path.resolve(projectRoot)];
  try {
    const commonDir = execFileSync('git', ['-C', projectRoot, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (commonDir) {
      const mainRoot = path.dirname(commonDir);
      if (!roots.includes(mainRoot)) roots.push(mainRoot);
    }
  } catch {
    // Not a git checkout (e.g. a source tarball): the project root alone is enough.
  }
  return roots;
}

/** Fetches into `$D4DATA_DIR` or the default cache directory. */
export function fetchPinnedD4data(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return fetchD4data({
    targetDir: resolveD4dataDir(env, homedir()),
    forbiddenRoots: projectForbiddenRoots(),
    env,
  });
}

if (import.meta.main) {
  fetchPinnedD4data();
}
