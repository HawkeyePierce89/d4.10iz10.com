import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BARBARIAN_ITEM_TYPE_IDS,
  D4DATA_COMMIT,
  D4DATA_EXPECTED_BUILD,
  D4DATA_REPO_URL,
  D4DATA_SPARSE_PATHS,
} from './config.ts';
import {
  assertTargetOutsideRepo,
  buildGitSteps,
  CACHE_MARKER_KEY,
  fetchD4data,
  fetchPinnedD4data,
  gitEnv,
  nodeFetchDeps,
  PINNED_FETCH_CONFIG,
  PROJECT_ROOT,
  projectForbiddenRoots,
  resolveD4dataDir,
  type FetchDeps,
  type GitStep,
} from './fetch.ts';

const REPO = '/work/project';
const MAIN = '/work/main-checkout';
const ROOTS = [REPO, MAIN];
const CACHE = '/home/u/.cache/d4-cube-planner/d4data';

/** The git subcommand of a step: the first argument after `-C <dir>`. */
function subcommand(args: readonly string[]): string[] {
  const c = args.indexOf('-C');
  return args.slice(c + 2);
}

function stepsFor(target = CACHE, hasRemote = false): GitStep[] {
  return buildGitSteps(PINNED_FETCH_CONFIG, target, ROOTS, hasRemote);
}

describe('config', () => {
  it('pins the exact d4data commit and build', () => {
    expect(D4DATA_COMMIT).toBe('75e619f0d90a0951945747f45feef59c076a5db0');
    expect(D4DATA_EXPECTED_BUILD).toBe('3.2.4.74043');
    expect(D4DATA_REPO_URL).toBe('https://github.com/DiabloTools/d4data.git');
  });

  it('lists the 15 Barbarian item types without duplicates', () => {
    expect(BARBARIAN_ITEM_TYPE_IDS).toHaveLength(15);
    expect(new Set(BARBARIAN_ITEM_TYPE_IDS).size).toBe(15);
  });

  it('includes every source file the pipeline reads in the sparse paths', () => {
    const required = [
      '/json/base/meta/Affix/*.aff.json',
      '/json/base/meta/ItemType/*.itt.json',
      '/json/base/meta/Recipe/*HoradricCube*',
      '/json/enUS_Text/meta/StringList/AttributeDescriptions.stl.json',
      '/json/enUS_Text/meta/StringList/UIToolTips.stl.json',
      '/json/enUS_Text/meta/StringList/Power_*.stl.json',
      '/json/enUS_Text/meta/StringList/SkillTags.stl.json',
      '/json/CoreTOC_flat.json',
      '/json/GBID.json',
      '/json/base/meta/GameBalance/DataAttributes.gam.json',
      '/json/base/meta/Global/ui.glo.json',
      '/attributes.json',
      '/buildVersion.txt',
    ];
    for (const p of required) expect(D4DATA_SPARSE_PATHS).toContain(p);
  });
});

describe('resolveD4dataDir', () => {
  it('defaults to ~/.cache/d4-cube-planner/d4data', () => {
    expect(resolveD4dataDir({}, '/home/u')).toBe(CACHE);
    expect(resolveD4dataDir({ D4DATA_DIR: '  ' }, '/home/u')).toBe(CACHE);
  });

  it('honours $D4DATA_DIR and expands ~', () => {
    expect(resolveD4dataDir({ D4DATA_DIR: '/data/d4' }, '/home/u')).toBe('/data/d4');
    expect(resolveD4dataDir({ D4DATA_DIR: '~/d4' }, '/home/u')).toBe('/home/u/d4');
    expect(resolveD4dataDir({ D4DATA_DIR: '~' }, '/home/u')).toBe('/home/u');
    expect(path.isAbsolute(resolveD4dataDir({ D4DATA_DIR: 'relative/d4' }, '/home/u'))).toBe(true);
  });
});

describe('assertTargetOutsideRepo', () => {
  it('accepts a directory outside every repository root', () => {
    expect(() => assertTargetOutsideRepo(CACHE, ROOTS)).not.toThrow();
    expect(() => assertTargetOutsideRepo('/work/project-d4data', ROOTS)).not.toThrow();
  });

  it('refuses the repository itself and anything inside it', () => {
    for (const target of [REPO, `${REPO}/`, `${REPO}/cache/d4data`, `${MAIN}/d4data`, `${REPO}/x/../y`, `${REPO}/..d4data`, `${REPO}/...`]) {
      expect(() => assertTargetOutsideRepo(target, ROOTS)).toThrow(/inside the repository/);
    }
  });

  it('refuses a directory that contains the repository', () => {
    expect(() => assertTargetOutsideRepo('/work', ROOTS)).toThrow(/contains the repository/);
    expect(() => assertTargetOutsideRepo('/', ROOTS)).toThrow(/filesystem root/);
  });

  it('refuses relative paths and ".." escapes into the repository', () => {
    expect(() => assertTargetOutsideRepo('cache/d4data', ROOTS)).toThrow(/absolute/);
    expect(() => assertTargetOutsideRepo('/work/other/../project/d4data', ROOTS)).toThrow(/inside the repository/);
  });
});

describe('buildGitSteps', () => {
  it('runs init, mark cache, remote add, fetch, sparse-checkout, checkout in order', () => {
    expect(stepsFor().map((s) => s.label)).toEqual(['init', 'mark cache', 'remote add', 'fetch', 'sparse-checkout', 'checkout']);
    expect(stepsFor(CACHE, true).map((s) => s.label)).toEqual([
      'init',
      'mark cache',
      'remote set-url',
      'fetch',
      'sparse-checkout',
      'checkout',
    ]);
  });

  it('never targets the repository', () => {
    for (const steps of [stepsFor(), stepsFor(CACHE, true)]) {
      for (const step of steps) {
        const dir = step.args[step.args.indexOf('-C') + 1];
        expect(dir).toBe(CACHE);
        for (const arg of step.args) {
          for (const root of ROOTS) expect(arg.startsWith(root)).toBe(false);
        }
      }
    }
    expect(() => stepsFor(`${REPO}/d4data`)).toThrow(/inside the repository/);
    expect(() => stepsFor(MAIN)).toThrow(/inside the repository/);
  });

  it('always pins the SHA and passes the blob filter at depth 1', () => {
    const fetch = stepsFor().find((s) => s.label === 'fetch');
    expect(fetch).toBeDefined();
    const sub = subcommand(fetch!.args);
    expect(sub[0]).toBe('fetch');
    expect(sub).toContain('--filter=blob:none');
    expect(sub.slice(sub.indexOf('--depth'), sub.indexOf('--depth') + 2)).toEqual(['--depth', '1']);
    expect(sub.at(-1)).toBe(D4DATA_COMMIT);
    expect(sub).toContain('--no-recurse-submodules');

    expect(subcommand(stepsFor()[1]!.args)).toEqual(['config', '--local', CACHE_MARKER_KEY, 'true']);
    const remote = subcommand(stepsFor()[2]!.args);
    expect(remote).toEqual(['remote', 'add', 'origin', D4DATA_REPO_URL]);
  });

  it('sets the sparse paths in non-cone mode, including the UIToolTips string list', () => {
    const sparse = subcommand(stepsFor().find((s) => s.label === 'sparse-checkout')!.args);
    expect(sparse.slice(0, 3)).toEqual(['sparse-checkout', 'set', '--no-cone']);
    expect(sparse.slice(3)).toEqual([...D4DATA_SPARSE_PATHS]);
    expect(sparse).toContain('/json/enUS_Text/meta/StringList/UIToolTips.stl.json');
  });

  it('checks out FETCH_HEAD without submodules', () => {
    const checkout = subcommand(stepsFor().find((s) => s.label === 'checkout')!.args);
    expect(checkout[0]).toBe('checkout');
    expect(checkout.at(-1)).toBe('FETCH_HEAD');
    expect(checkout).toContain('--no-recurse-submodules');
  });

  it('disables hooks, submodules, symlinks and non-https transports on every command', () => {
    for (const step of stepsFor()) {
      const opts = step.args.slice(0, step.args.indexOf('-C'));
      const pairs = opts.filter((_, i) => i % 2 === 1);
      expect(opts.filter((_, i) => i % 2 === 0).every((o) => o === '-c')).toBe(true);
      expect(pairs).toEqual(
        expect.arrayContaining([
          'core.hooksPath=/dev/null',
          'core.symlinks=false',
          'submodule.recurse=false',
          'fetch.recurseSubmodules=false',
          'protocol.allow=never',
          'protocol.https.allow=always',
        ]),
      );
    }
    // A fresh init copies no template hooks.
    expect(subcommand(stepsFor()[0]!.args)).toContain('--template=');
  });

  it('rejects an unpinned or unsafe configuration', () => {
    const base = PINNED_FETCH_CONFIG;
    expect(() => buildGitSteps({ ...base, commit: 'main' }, CACHE, ROOTS, false)).toThrow(/40-character SHA/);
    expect(() => buildGitSteps({ ...base, commit: D4DATA_COMMIT.slice(0, 12) }, CACHE, ROOTS, false)).toThrow(
      /40-character SHA/,
    );
    expect(() => buildGitSteps({ ...base, repoUrl: 'git://example.com/r.git' }, CACHE, ROOTS, false)).toThrow(/https/);
    expect(() => buildGitSteps({ ...base, sparsePaths: [] }, CACHE, ROOTS, false)).toThrow(/empty/);
    for (const bad of ['json/*.json', '/json/../x', '!/json']) {
      expect(() => buildGitSteps({ ...base, sparsePaths: [bad] }, CACHE, ROOTS, false)).toThrow(/anchored/);
    }
  });
});

describe('gitEnv', () => {
  it('drops inherited GIT_* variables and stops repository discovery above the target', () => {
    const env = gitEnv({ PATH: '/bin', GIT_DIR: `${REPO}/.git`, GIT_WORK_TREE: REPO, HOME: undefined }, CACHE);
    expect(env['PATH']).toBe('/bin');
    expect(env['GIT_DIR']).toBeUndefined();
    expect(env['GIT_WORK_TREE']).toBeUndefined();
    expect('HOME' in env).toBe(false);
    expect(env['GIT_TERMINAL_PROMPT']).toBe('0');
    expect(env['GIT_CONFIG_NOSYSTEM']).toBe('1');
    expect(env['GIT_CEILING_DIRECTORIES']).toBe(path.dirname(CACHE));
  });
});

interface FakeRepo {
  deps: Partial<FetchDeps>;
  calls: string[][];
  ensured: string[];
}

function fakeRepo(opts: {
  hasGitDir?: boolean;
  /** Value of the cache marker in an existing repository; `null` when it is missing. Defaults to `true`. */
  marker?: string | null;
  emptyDir?: boolean;
  remotes?: string;
  head?: string;
  build?: string;
  topLevel?: string;
  realpath?: (p: string) => string;
}): FakeRepo {
  const calls: string[][] = [];
  const ensured: string[] = [];
  const deps: Partial<FetchDeps> = {
    runGit: (args) => {
      const sub = subcommand(args);
      calls.push(sub);
      if (sub[0] === 'remote' && sub.length === 1) return opts.remotes ?? '';
      if (sub[0] === 'config' && sub[2] === '--get') {
        const marker = opts.marker === undefined ? 'true' : opts.marker;
        if (marker === null) throw new Error('git config exited with 1');
        return `${marker}\n`;
      }
      if (sub[0] === 'rev-parse' && sub[1] === '--show-toplevel') return `${opts.topLevel ?? CACHE}\n`;
      if (sub[0] === 'rev-parse' && sub[1] === 'HEAD') return `${opts.head ?? D4DATA_COMMIT}\n`;
      return '';
    },
    ensureDir: (dir) => ensured.push(dir),
    realpath: opts.realpath ?? ((p) => p),
    exists: (p) => (p === path.join(CACHE, '.git') ? (opts.hasGitDir ?? false) : true),
    isEmptyDir: () => opts.emptyDir ?? true,
    readText: () => `${opts.build ?? D4DATA_EXPECTED_BUILD}\n`,
    log: () => {},
  };
  return { deps, calls, ensured };
}

describe('fetchD4data', () => {
  it('runs the full sequence on a fresh cache and verifies the pinned commit', () => {
    const repo = fakeRepo({});
    expect(fetchD4data({ targetDir: CACHE, forbiddenRoots: ROOTS, env: {}, deps: repo.deps })).toBe(CACHE);
    expect(repo.ensured).toEqual([CACHE]);
    expect(repo.calls.map((c) => c.slice(0, 2).join(' '))).toEqual([
      'init --quiet',
      'rev-parse --show-toplevel',
      `config --local`,
      'remote add',
      'fetch --depth',
      'sparse-checkout set',
      'checkout --force',
      'rev-parse HEAD',
    ]);
  });

  it('is idempotent on re-run: reuses the existing remote', () => {
    const repo = fakeRepo({ hasGitDir: true, remotes: 'origin\n' });
    fetchD4data({ targetDir: CACHE, forbiddenRoots: ROOTS, env: {}, deps: repo.deps });
    const subs = repo.calls.map((c) => c.slice(0, 2).join(' '));
    expect(repo.calls[0]).toEqual(['config', '--local', '--get', CACHE_MARKER_KEY]);
    expect(subs[1]).toBe('remote');
    expect(subs).toContain('remote set-url');
    expect(subs).not.toContain('remote add');
  });

  it('adds the remote when an existing cache has none', () => {
    const repo = fakeRepo({ hasGitDir: true, remotes: 'upstream\n' });
    fetchD4data({ targetDir: CACHE, forbiddenRoots: ROOTS, env: {}, deps: repo.deps });
    expect(repo.calls.map((c) => c.slice(0, 2).join(' '))).toContain('remote add');
  });

  it('refuses an existing repository without the cache marker before changing it', () => {
    for (const marker of [null, 'false']) {
      const repo = fakeRepo({ hasGitDir: true, remotes: 'origin\n', marker });
      expect(() => fetchD4data({ targetDir: CACHE, forbiddenRoots: ROOTS, env: {}, deps: repo.deps })).toThrow(
        /without the d4cubeplanner\.managed marker/,
      );
      expect(repo.calls).toEqual([['config', '--local', '--get', CACHE_MARKER_KEY]]);
    }
  });

  it('refuses a non-empty directory that is not a cache before running git', () => {
    const repo = fakeRepo({ emptyDir: false });
    expect(() => fetchD4data({ targetDir: CACHE, forbiddenRoots: ROOTS, env: {}, deps: repo.deps })).toThrow(/not empty/);
    expect(repo.calls).toEqual([]);
  });

  it('fails when HEAD is not the pinned SHA', () => {
    const repo = fakeRepo({ head: 'f'.repeat(40) });
    expect(() => fetchD4data({ targetDir: CACHE, forbiddenRoots: ROOTS, env: {}, deps: repo.deps })).toThrow(
      /expected the pinned commit/,
    );
  });

  it('fails when the build version does not match', () => {
    const repo = fakeRepo({ build: '3.2.3.70000' });
    expect(() => fetchD4data({ targetDir: CACHE, forbiddenRoots: ROOTS, env: {}, deps: repo.deps })).toThrow(
      /expected "3.2.4.74043"/,
    );
  });

  it('stops if git resolves an enclosing work tree', () => {
    const repo = fakeRepo({ topLevel: '/home/u' });
    expect(() => fetchD4data({ targetDir: CACHE, forbiddenRoots: ROOTS, env: {}, deps: repo.deps })).toThrow(
      /expected \/home\/u\/.cache/,
    );
    expect(repo.calls.some((c) => c[0] === 'fetch')).toBe(false);
  });

  it('refuses a target inside the repository before touching the filesystem', () => {
    const repo = fakeRepo({});
    expect(() =>
      fetchD4data({ targetDir: `${REPO}/.cache/d4data`, forbiddenRoots: ROOTS, env: {}, deps: repo.deps }),
    ).toThrow(/inside the repository/);
    expect(repo.ensured).toEqual([]);
    expect(repo.calls).toEqual([]);
  });

  it('refuses a target that resolves through a symlink into the repository', () => {
    const link = '/home/u/link-to-repo';
    const repo = fakeRepo({ realpath: (p) => (p === link ? `${REPO}/d4data` : p) });
    expect(() => fetchD4data({ targetDir: link, forbiddenRoots: ROOTS, env: {}, deps: repo.deps })).toThrow(
      /inside the repository/,
    );
    expect(repo.calls).toEqual([]);
  });
});

describe('projectForbiddenRoots', () => {
  it('includes the project root and the main checkout of a worktree', () => {
    const roots = projectForbiddenRoots();
    expect(roots[0]).toBe(path.resolve(PROJECT_ROOT));
    for (const root of roots) expect(path.isAbsolute(root)).toBe(true);
    expect(() => assertTargetOutsideRepo(path.join(PROJECT_ROOT, 'd4data'), roots)).toThrow();
  });

  it('falls back to the project root outside a git checkout', () => {
    expect(projectForbiddenRoots('/nonexistent/project')).toEqual(['/nonexistent/project']);
  });
});

describe('nodeFetchDeps', () => {
  it('wraps git, the filesystem and the progress log', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'd4data-deps-'));
    try {
      const nested = path.join(dir, 'a', 'b');
      nodeFetchDeps.ensureDir(nested);
      expect(nodeFetchDeps.exists(nested)).toBe(true);
      expect(nodeFetchDeps.exists(path.join(dir, 'missing'))).toBe(false);
      expect(nodeFetchDeps.isEmptyDir(nested)).toBe(true);
      expect(nodeFetchDeps.isEmptyDir(dir)).toBe(false);
      writeFileSync(path.join(nested, 'buildVersion.txt'), '3.2.4.74043\n');
      expect(nodeFetchDeps.readText(path.join(nested, 'buildVersion.txt'))).toBe('3.2.4.74043\n');
      expect(path.isAbsolute(nodeFetchDeps.realpath(nested))).toBe(true);
      expect(nodeFetchDeps.runGit(['--version'], gitEnv(process.env, nested))).toMatch(/^git version/);
      const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      nodeFetchDeps.log('hello');
      expect(write).toHaveBeenCalledWith('[d4data] hello\n');
      write.mockRestore();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('fetchPinnedD4data', () => {
  it('refuses $D4DATA_DIR inside the project before running git', () => {
    expect(() => fetchPinnedD4data({ D4DATA_DIR: path.join(PROJECT_ROOT, 'd4data-cache') })).toThrow(
      /inside the repository/,
    );
  });
});
