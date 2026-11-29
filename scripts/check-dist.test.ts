import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkBuildSettings,
  checkCss,
  checkDistFiles,
  checkFileList,
  checkHtml,
  checkJs,
  dataMarker,
  MIN_MINIFIED_LINE_LENGTH,
  nonRelativeReason,
  readDist,
} from './check-dist.ts';

const VITE_HTML = `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <script type="module" crossorigin src="./assets/index-BNQz6QeD.js"></script>
    <link rel="stylesheet" crossorigin href="./assets/index-BHUL_748.css">
  </head>
  <body><div id="root"></div></body>
</html>`;

// The modulepreload polyfill Vite injects unless it is disabled.
const PRELOAD_POLYFILL =
  'function n(e){if(e.ep)return;e.ep=!0;let n=t(e);fetch(e.href,n)}';

describe('nonRelativeReason', () => {
  it('accepts relative, inline and fragment references', () => {
    for (const url of ['./assets/a.js', 'assets/a.css', '../x.png', '#top', 'data:image/png;base64,AA', 'blob:x', '']) {
      expect(nonRelativeReason(url), url).toBeNull();
    }
  });

  it('rejects absolute, protocol-relative, scheme and root-absolute references', () => {
    expect(nonRelativeReason('https://cdn.example.com/a.js')).toBe('absolute http(s) URL');
    expect(nonRelativeReason('HTTP://cdn.example.com/a.js')).toBe('absolute http(s) URL');
    expect(nonRelativeReason('//cdn.example.com/a.js')).toBe('protocol-relative URL');
    expect(nonRelativeReason('ftp://host/a')).toBe('URL with a scheme');
    expect(nonRelativeReason('/assets/a.js')).toBe('root-absolute path');
  });
});

describe('checkHtml', () => {
  it('passes the relative-base Vite output', () => {
    expect(checkHtml(VITE_HTML)).toEqual([]);
  });

  it('flags an absolute http(s) script and stylesheet', () => {
    const html = `<script src="https://cdn.example.com/react.js"></script>
      <link rel='stylesheet' href='http://fonts.example.com/f.css'>`;
    const messages = checkHtml(html).map((v) => v.message);
    expect(messages).toEqual([
      'src="https://cdn.example.com/react.js": absolute http(s) URL',
      'href="http://fonts.example.com/f.css": absolute http(s) URL',
    ]);
  });

  it('flags root-absolute asset paths (the default Vite base)', () => {
    const html = VITE_HTML.replaceAll('./assets/', '/assets/');
    const violations = checkHtml(html);
    expect(violations).toHaveLength(2);
    expect(violations.every((v) => v.message.endsWith('root-absolute path'))).toBe(true);
    expect(violations.every((v) => v.file === 'index.html')).toBe(true);
  });

  it('checks unquoted attributes, srcset entries and inline styles', () => {
    const html = `<img src=//cdn.example.com/a.png srcset="./a.png 1x, https://cdn.example.com/b.png 2x">
      <style>body{background:url(https://cdn.example.com/bg.png)}</style>
      <div style="background: url('/bg.png')"></div>`;
    const messages = checkHtml(html).map((v) => v.message);
    expect(messages).toEqual([
      'src="//cdn.example.com/a.png": protocol-relative URL',
      'srcset="https://cdn.example.com/b.png": absolute http(s) URL',
      'url(https://cdn.example.com/bg.png): absolute http(s) URL',
      'url(/bg.png): root-absolute path',
    ]);
  });

  it('ignores absolute URLs in plain text and non-resource attributes', () => {
    const html = '<p title="https://example.com">See https://github.com/DiabloTools/d4data</p>';
    expect(checkHtml(html)).toEqual([]);
  });
});

describe('checkCss', () => {
  it('passes relative url() references', () => {
    expect(checkCss('a{background:url(./img.png)} b{src:url("fonts/f.woff2")}', 'a.css')).toEqual([]);
  });

  it('flags absolute url() and @import references', () => {
    const css = `@import "https://fonts.example.com/css";
      .a { background: url( 'http://cdn.example.com/x.png' ) }
      .b { background: url(/root.png) }`;
    expect(checkCss(css, 'assets/a.css')).toEqual([
      { file: 'assets/a.css', message: 'url(http://cdn.example.com/x.png): absolute http(s) URL' },
      { file: 'assets/a.css', message: 'url(/root.png): root-absolute path' },
      { file: 'assets/a.css', message: 'url(https://fonts.example.com/css): absolute http(s) URL' },
    ]);
  });
});

describe('checkJs', () => {
  it('passes code without network APIs, even with absolute URLs as strings', () => {
    const js =
      'const ns="http://www.w3.org/2000/svg";const e="https://react.dev/errors/"+n;' +
      'const w=new Worker(new URL(`solve.worker-CQ9NO0qL.js`,import.meta.url),{type:`module`});' +
      'cache.fetch(key);prefetch(x);const fetched=1;';
    expect(checkJs(js, 'a.js')).toEqual([]);
  });

  it('flags the modulepreload polyfill fetch call', () => {
    const violations = checkJs(PRELOAD_POLYFILL, 'assets/index.js');
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toMatch(/^uses fetch: /);
  });

  it.each([
    ['bare fetch', 'fetch("./data.json").then(r=>r.json())', 'fetch'],
    ['spaced fetch', 'await fetch (url)', 'fetch'],
    ['window.fetch', 'window.fetch(url)', 'fetch'],
    ['globalThis.fetch', 'globalThis . fetch(url)', 'fetch'],
    ['XMLHttpRequest', 'const x=new XMLHttpRequest;x.open("GET",u)', 'XMLHttpRequest'],
    ['WebSocket', 'new WebSocket("wss://host")', 'WebSocket'],
    ['EventSource', 'new EventSource(u)', 'EventSource'],
    ['sendBeacon', 'navigator.sendBeacon(u,d)', 'sendBeacon'],
  ])('flags %s', (_label, js, api) => {
    expect(checkJs(js, 'a.js').map((v) => v.message.split(':')[0])).toEqual([`uses ${api}`]);
  });

  it('does not mistake identifiers that contain the API names', () => {
    expect(checkJs('const MyWebSocketLike=1;const XMLHttpRequestish=2;', 'a.js')).toEqual([]);
  });

  it('flags root-absolute asset string literals', () => {
    expect(checkJs('new URL("/assets/solve.worker-x.js",import.meta.url)', 'a.js')).toEqual([
      { file: 'a.js', message: 'root-absolute asset path "/assets/solve.worker-x.js"' },
    ]);
  });
});

describe('checkFileList', () => {
  it('flags data files that would be loaded at runtime', () => {
    expect(
      checkFileList(['index.html', 'assets/index.js', 'assets/barbarian-abc.json', 'assets/x.WASM', 'assets/i.css']).map(
        (v) => v.file,
      ),
    ).toEqual(['assets/barbarian-abc.json', 'assets/x.WASM']);
  });
});

describe('checkDistFiles', () => {
  const COMMIT = '75e619f0d90a0951945747f45feef59c076a5db0';
  const good = [
    { path: 'index.html', content: VITE_HTML },
    { path: 'assets/index-BHUL_748.css', content: 'body{margin:0}' },
    { path: 'assets/index-BNQz6QeD.js', content: `const data={commit:\`${COMMIT}\`};` },
  ];

  it('passes an offline-safe build with the data bundled', () => {
    expect(checkDistFiles(good, COMMIT)).toEqual([]);
  });

  it('fails when the generated data is not inlined into the JavaScript', () => {
    const files = [...good.slice(0, 2), { path: 'assets/index.js', content: 'fetch("./barbarian.json")' }];
    const messages = checkDistFiles(files, COMMIT).map((v) => v.message);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatch(/^uses fetch/);
    expect(messages[1]).toMatch(/is not bundled/);
  });

  it('fails on an emitted data file, a missing index.html and no JavaScript', () => {
    const messages = checkDistFiles([{ path: 'assets/data.json', content: '{}' }]).map((v) => v.message);
    expect(messages).toEqual([
      'data file emitted next to the bundle; it would be loaded at runtime',
      'missing from the build',
      'no JavaScript emitted',
    ]);
  });
});

describe('checkBuildSettings', () => {
  const COMMIT = '75e619f0d90a0951945747f45feef59c076a5db0';
  // A minified chunk: one long line.
  const pad = (code: string): string => code + ';'.repeat(MIN_MINIFIED_LINE_LENGTH);
  const worker = { path: 'assets/solve.worker-5d-TQc61.js', content: pad(`const d={commit:\`${COMMIT}\`};const f=(a)=>a?.b??a?.[0];`) };
  const main = { path: 'assets/index-DSdiHgrE.js', content: pad(`const d={commit:\`${COMMIT}\`};`) };
  const good = [{ path: 'index.html', content: VITE_HTML }, main, worker];

  it('passes a minified ES2020 worker with one copy of the data', () => {
    expect(checkBuildSettings(good, COMMIT)).toEqual([]);
  });

  it('flags an unminified chunk', () => {
    const readable = { ...main, content: `const d = {\n  commit: \`${COMMIT}\`,\n};\n` };
    expect(checkBuildSettings([readable, worker], COMMIT).map((v) => [v.file, v.message.split(' (')[0]])).toEqual([[main.path, 'not minified']]);
  });

  it('flags a down-levelled worker, and does not take a ternary before a number for optional chaining', () => {
    const old = { ...worker, content: pad(`const d={commit:\`${COMMIT}\`};const f=(a)=>a!=null?a.b:1;`) };
    expect(checkBuildSettings([main, old], COMMIT).map((v) => v.message)).toEqual(['no ES2020 syntax (?? and ?.): the solver was down-levelled']);
    // `??` is there, and the only `?.` is a ternary before a number: still no optional chaining.
    const ternary = { ...worker, content: pad(`const d={commit:\`${COMMIT}\`};const f=(a)=>a??(a?.5:1);`) };
    expect(checkBuildSettings([main, ternary], COMMIT).map((v) => v.message)).toEqual(['no ES2020 syntax (?? and ?.): the solver was down-levelled']);
  });

  it('flags a missing worker chunk, a worker without the data and a chunk holding the data twice', () => {
    expect(checkBuildSettings([main], COMMIT).map((v) => v.message)).toEqual(['expected one solver worker chunk (solve.worker-*.js), found 0']);
    const bare = { ...worker, content: pad('const f=(a)=>a?.b??1;') };
    expect(checkBuildSettings([main, bare], COMMIT).map((v) => v.message)).toEqual(['does not hold the game data']);
    const twice = { ...worker, content: worker.content + COMMIT };
    expect(checkBuildSettings([main, twice], COMMIT).map((v) => v.message)).toEqual(['holds the game data 2 times']);
  });
});

describe('readDist and dataMarker', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('reads a dist tree recursively with "/" paths, scanning text files only', () => {
    dir = mkdtempSync(join(tmpdir(), 'check-dist-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), VITE_HTML);
    writeFileSync(join(dir, 'assets', 'index.js'), 'console.log(1)');
    writeFileSync(join(dir, 'assets', 'logo.png'), Buffer.from([0x89, 0x50]));
    expect(readDist(dir)).toEqual([
      { path: 'assets/index.js', content: 'console.log(1)' },
      { path: 'assets/logo.png', content: '' },
      { path: 'index.html', content: VITE_HTML },
    ]);
  });

  it('reads the pinned commit from a data file and rejects one without it', () => {
    dir = mkdtempSync(join(tmpdir(), 'check-dist-'));
    const ok = join(dir, 'ok.json');
    const bad = join(dir, 'bad.json');
    writeFileSync(ok, JSON.stringify({ d4data: { commit: 'abc123' } }));
    writeFileSync(bad, JSON.stringify({ d4data: {} }));
    expect(dataMarker(ok)).toBe('abc123');
    expect(() => dataMarker(bad)).toThrow(/no d4data.commit/);
  });

  it('finds the committed data commit in the real generated file', () => {
    expect(dataMarker('src/data/generated/barbarian.json')).toMatch(/^[0-9a-f]{40}$/);
  });
});
