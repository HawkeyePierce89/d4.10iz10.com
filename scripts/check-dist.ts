// Offline check of the static build. Run after `vite build`:
//
//   node scripts/check-dist.ts [distDir]
//
// It fails (exit code 1) when dist/ could make a network request at runtime:
// - index.html or a stylesheet refers to an absolute http(s) or
//   protocol-relative URL, or to a root-absolute path (assets must be relative);
// - emitted JavaScript calls fetch, XMLHttpRequest, WebSocket, EventSource or
//   navigator.sendBeacon;
// - a data file (.json and similar) is emitted next to the bundle, so it would
//   be loaded at runtime instead of bundled, or the generated game data is not
//   found inlined in the JavaScript.
//
// It also checks the build settings the solver's speed depends on
// (`checkBuildSettings`): the solver worker chunk is emitted, every chunk is
// minified, the worker keeps ES2020 syntax (`??`, `?.`) instead of a
// down-levelled copy, and no chunk holds the game data twice.
//
// The scanners are pure string functions so they can be unit-tested.

import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface Violation {
  file: string;
  message: string;
}

/** Extensions of files that would be data loaded at runtime. */
const DATA_EXTENSIONS = new Set(['.json', '.jsonl', '.csv', '.tsv', '.xml', '.txt', '.bin', '.dat', '.wasm']);

/** Network APIs that must not appear in the emitted JavaScript. */
const NETWORK_PATTERNS: readonly { name: string; pattern: RegExp }[] = [
  // A bare call (`fetch(`), not a method of some object (`cache.fetch(`),
  // or an explicit global one (`window.fetch(`, `globalThis.fetch(`).
  { name: 'fetch', pattern: /(?:(?<![\w$.])|\b(?:globalThis|window|self)\s*\.\s*)fetch\s*\(/ },
  { name: 'XMLHttpRequest', pattern: /(?<![\w$])XMLHttpRequest(?![\w$])/ },
  { name: 'WebSocket', pattern: /(?<![\w$])WebSocket(?![\w$])/ },
  { name: 'EventSource', pattern: /(?<![\w$])EventSource(?![\w$])/ },
  { name: 'sendBeacon', pattern: /\bsendBeacon\s*\(/ },
];

/**
 * Classifies a URL found in an asset reference.
 * Returns null when it is relative (or inline), otherwise the reason it is not.
 */
export function nonRelativeReason(url: string): string | null {
  const value = url.trim();
  if (value === '' || value.startsWith('#') || /^(?:data|blob):/i.test(value)) return null;
  if (/^https?:\/\//i.test(value)) return 'absolute http(s) URL';
  if (value.startsWith('//')) return 'protocol-relative URL';
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return 'URL with a scheme';
  if (value.startsWith('/')) return 'root-absolute path';
  return null;
}

/** Attributes in index.html that load or link to a resource. */
const HTML_URL_ATTRIBUTE = /\s(src|href|srcset|poster|data|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/** Opening tags, with quoted attribute values that may contain ">". */
const HTML_TAG = /<[a-z][\w-]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi;

/** Checks index.html: every resource reference must be relative. */
export function checkHtml(html: string, file = 'index.html'): Violation[] {
  const violations: Violation[] = [];
  const attributes = [...html.matchAll(HTML_TAG)].flatMap((tag) => [...tag[0].matchAll(HTML_URL_ATTRIBUTE)]);
  for (const match of attributes) {
    const attribute = (match[1] ?? '').toLowerCase();
    const raw = match[2] ?? match[3] ?? match[4] ?? '';
    // srcset holds comma-separated "url descriptor" pairs.
    const urls = attribute === 'srcset' ? raw.split(',').map((part) => part.trim().split(/\s+/)[0] ?? '') : [raw];
    for (const url of urls) {
      const reason = nonRelativeReason(url);
      if (reason !== null) violations.push({ file, message: `${attribute}="${url}": ${reason}` });
    }
  }
  // Inline <style> blocks and style attributes go through the CSS check.
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    violations.push(...checkCss(match[1] ?? '', file));
  }
  for (const match of html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    violations.push(...checkCss(match[1] ?? match[2] ?? '', file));
  }
  return violations;
}

/** Checks a stylesheet: url(...) and @import targets must be relative. */
export function checkCss(css: string, file: string): Violation[] {
  const violations: Violation[] = [];
  const references = [
    ...[...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi)].map((m) => m[1] ?? m[2] ?? m[3] ?? ''),
    ...[...css.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2] ?? ''),
  ];
  for (const url of references) {
    const reason = nonRelativeReason(url);
    if (reason !== null) violations.push({ file, message: `url(${url}): ${reason}` });
  }
  return violations;
}

/** Checks emitted JavaScript for network APIs and root-absolute asset paths. */
export function checkJs(js: string, file: string): Violation[] {
  const violations: Violation[] = [];
  for (const { name, pattern } of NETWORK_PATTERNS) {
    const match = pattern.exec(js);
    if (match !== null) {
      violations.push({ file, message: `uses ${name}: …${excerpt(js, match.index)}…` });
    }
  }
  // Vite writes asset URLs as string literals; with a relative base they never
  // start with "/assets/".
  const rootAsset = /["'`]\/assets\/[^"'`]*["'`]/.exec(js);
  if (rootAsset !== null) {
    violations.push({ file, message: `root-absolute asset path ${rootAsset[0]}` });
  }
  return violations;
}

function excerpt(text: string, index: number): string {
  return text.slice(Math.max(0, index - 30), index + 40).replace(/\s+/g, ' ');
}

/** Flags emitted files that would be data loaded at runtime. */
export function checkFileList(files: readonly string[]): Violation[] {
  return files
    .filter((file) => DATA_EXTENSIONS.has(extname(file).toLowerCase()))
    .map((file) => ({ file, message: 'data file emitted next to the bundle; it would be loaded at runtime' }));
}

export interface DistFile {
  /** Path relative to the dist directory, with "/" separators. */
  path: string;
  content: string;
}

/**
 * Checks a whole build. `bundledMarker`, when given, is a string from the
 * generated data file that must appear in the emitted JavaScript, proving the
 * data was inlined into the bundle.
 */
export function checkDistFiles(files: readonly DistFile[], bundledMarker?: string): Violation[] {
  const violations: Violation[] = [...checkFileList(files.map((f) => f.path))];
  if (!files.some((f) => f.path === 'index.html')) {
    violations.push({ file: 'index.html', message: 'missing from the build' });
  }
  const scripts = files.filter((f) => /\.m?js$/i.test(f.path));
  if (scripts.length === 0) violations.push({ file: '.', message: 'no JavaScript emitted' });
  for (const f of files) {
    if (/\.html?$/i.test(f.path)) violations.push(...checkHtml(f.content, f.path));
    else if (/\.css$/i.test(f.path)) violations.push(...checkCss(f.content, f.path));
    else if (/\.m?js$/i.test(f.path)) violations.push(...checkJs(f.content, f.path));
  }
  if (bundledMarker !== undefined && !scripts.some((f) => f.content.includes(bundledMarker))) {
    violations.push({ file: '.', message: `generated data (marker "${bundledMarker}") is not bundled into the JavaScript` });
  }
  return violations;
}

/** A minified chunk averages at least this many characters per line; readable output averages under 100. */
export const MIN_MINIFIED_LINE_LENGTH = 500;

/** The solver's Web Worker chunk, as Vite names it after `src/solver/solve.worker.ts`. */
const WORKER_CHUNK = /(?:^|\/)solve\.worker-[\w-]+\.m?js$/;

/** Optional chaining (`a?.b`, `a?.()`, `a?.[i]`), not a ternary before a number (`a?.5:1`). */
const OPTIONAL_CHAINING = /\?\.[A-Za-z_$([]/;

function occurrences(text: string, part: string): number {
  let count = 0;
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + part.length)) count++;
  return count;
}

/**
 * Checks the build settings the solver's speed depends on. `bundledMarker`
 * is a string from the generated data file that appears once per copy of the
 * data: the worker chunk must hold exactly one copy, and no chunk more.
 */
export function checkBuildSettings(files: readonly DistFile[], bundledMarker: string): Violation[] {
  const violations: Violation[] = [];
  const scripts = files.filter((f) => /\.m?js$/i.test(f.path));
  for (const f of scripts) {
    const lines = f.content.split('\n').length;
    if (f.content.length / lines < MIN_MINIFIED_LINE_LENGTH) {
      violations.push({ file: f.path, message: `not minified (${lines} lines, ${Math.round(f.content.length / lines)} characters per line)` });
    }
    const copies = occurrences(f.content, bundledMarker);
    if (copies > 1) violations.push({ file: f.path, message: `holds the game data ${copies} times` });
  }
  const workers = scripts.filter((f) => WORKER_CHUNK.test(f.path));
  if (workers.length !== 1) {
    violations.push({ file: '.', message: `expected one solver worker chunk (solve.worker-*.js), found ${workers.length}` });
  }
  for (const w of workers) {
    if (!w.content.includes('??') || !OPTIONAL_CHAINING.test(w.content)) {
      violations.push({ file: w.path, message: 'no ES2020 syntax (?? and ?.): the solver was down-levelled' });
    }
    if (occurrences(w.content, bundledMarker) === 0) violations.push({ file: w.path, message: 'does not hold the game data' });
  }
  return violations;
}

/** Text files whose content is scanned; anything else is listed only. */
const TEXT_EXTENSIONS = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.svg', ...DATA_EXTENSIONS]);

export function readDist(dir: string): DistFile[] {
  const root = resolve(dir);
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const full = join(entry.parentPath, entry.name);
      const path = relative(root, full).split('\\').join('/');
      const text = TEXT_EXTENSIONS.has(extname(path).toLowerCase());
      return { path, content: text ? readFileSync(full, 'utf8') : '' };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** The pinned d4data commit recorded in the generated data file. */
export function dataMarker(dataFile: string): string {
  const data = JSON.parse(readFileSync(dataFile, 'utf8')) as { d4data?: { commit?: unknown } };
  const commit = data.d4data?.commit;
  if (typeof commit !== 'string' || commit === '') throw new Error(`${dataFile}: no d4data.commit`);
  return commit;
}

function main(): void {
  const dir = process.argv[2] ?? 'dist';
  const marker = dataMarker('src/data/generated/barbarian.json');
  const files = readDist(dir);
  const violations = [...checkDistFiles(files, marker), ...checkBuildSettings(files, marker)];
  if (violations.length > 0) {
    console.error(`check-dist: ${violations.length} problem(s) in ${dir}/:`);
    for (const v of violations) console.error(`  ${v.file}: ${v.message}`);
    process.exit(1);
  }
  console.log(`check-dist: ${dir}/ is offline-safe (${files.length} files, data bundled, relative asset paths; worker minified, ES2020, one copy of the data).`);
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) main();
