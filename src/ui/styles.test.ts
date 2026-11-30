import { describe, expect, it } from 'vitest';

// `src` is type-checked without Node's types, so `fs` is reached untyped (as
// in `solver/testExactness.ts`). Vitest does not process CSS, so a `?raw`
// import of the stylesheet would come back empty.
interface Fs {
  readFileSync(path: URL, encoding: 'utf8'): string;
}
const FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ FS_MODULE)) as Fs;
const css = fs.readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

// The page's colours are custom properties in styles.css: the light scheme
// in the first `:root` block, the dark scheme in the `:root` block inside
// `@media (prefers-color-scheme: dark)`, which overrides the light values.
// These tests read both and check the WCAG contrast of the pairs the page
// draws text with.

type Tokens = Record<string, string>;

/** The `--color-*` declarations of a block body. */
function colorTokens(body: string): Tokens {
  const tokens: Tokens = {};
  for (const m of body.matchAll(/(--color-[\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) tokens[m[1] ?? ''] = (m[2] ?? '').toLowerCase();
  return tokens;
}

/** The body of the first `{…}` block that starts at or after `from` (no nested blocks inside). */
function blockBody(text: string, from: number): string {
  const open = text.indexOf('{', from);
  const close = text.indexOf('}', open);
  if (open < 0 || close < 0) throw new Error('no block');
  return text.slice(open + 1, close);
}

function schemes(source: string): { light: Tokens; dark: Tokens } {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rootAt = text.search(/(^|\n):root\s*\{/);
  if (rootAt < 0) throw new Error('no :root block');
  const light = colorTokens(blockBody(text, rootAt));
  const media = text.search(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/);
  if (media < 0) throw new Error('no dark scheme');
  const darkRoot = text.indexOf(':root', media);
  const dark = { ...light, ...colorTokens(blockBody(text, darkRoot)) };
  return { light, dark };
}

function channel(hex: string, i: number): number {
  const full = hex.length === 4 ? hex.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : hex;
  const c = parseInt(full.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2 relative luminance of an sRGB hex colour. */
function luminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}

/** WCAG 2 contrast ratio of two colours, from 1 to 21. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Text drawn on a background: [text token, background token]. At least 4.5:1. */
const TEXT_PAIRS: readonly [string, string][] = [
  ['--color-text', '--color-bg'],
  ['--color-text', '--color-surface'],
  ['--color-text', '--color-warning-bg'],
  ['--color-muted', '--color-bg'],
  ['--color-muted', '--color-surface'],
  ['--color-kept-text', '--color-kept-bg'],
  ['--color-button-text', '--color-button-bg'],
  ['--color-button-text', '--color-button-hover-bg'],
  ['--color-text', '--color-option-active-bg'],
  ...['--color-safe', '--color-farm', '--color-risky', '--color-impossible'].flatMap((v): [string, string][] => [
    [v, '--color-bg'],
    [v, '--color-surface'],
  ]),
];

/** Non-text marks (the focus outline, the next-step border) on a background. At least 3:1. */
const MARK_PAIRS: readonly [string, string][] = [
  ['--color-focus', '--color-bg'],
  ['--color-focus', '--color-surface'],
  ['--color-accent', '--color-surface'],
];

describe('colour tokens', () => {
  const both = schemes(css);

  it('computes WCAG contrast', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 9);
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 9);
    expect(contrast('#777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('reads a light and a dark scheme, the dark one overriding every colour', () => {
    expect(Object.keys(both.light).length).toBeGreaterThan(10);
    const own = colorTokens(blockBody(css, css.indexOf(':root', css.search(/prefers-color-scheme:\s*dark/))));
    expect(Object.keys(own).sort()).toEqual(Object.keys(both.light).sort());
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`gives text at least 4.5:1 in the ${scheme} scheme`, () => {
      const tokens = both[scheme];
      for (const [fg, bg] of TEXT_PAIRS) {
        const a = tokens[fg];
        const b = tokens[bg];
        if (a === undefined || b === undefined) throw new Error(`missing ${fg} or ${bg}`);
        expect(contrast(a, b), `${scheme}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`gives focus outlines and borders at least 3:1 in the ${scheme} scheme`, () => {
      const tokens = both[scheme];
      for (const [fg, bg] of MARK_PAIRS) expect(contrast(tokens[fg] ?? '', tokens[bg] ?? ''), `${scheme}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
    });
  }
});

describe('the stylesheet', () => {
  it('draws focus outlines, switches to one column on narrow screens, and loads nothing', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--color-focus\)/);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{\s*\.columns\s*\{\s*grid-template-columns: 1fr;/);
    expect(css).toMatch(/\.columns\s*\{[^}]*grid-template-columns: 1fr 1fr;/);
    expect(css).not.toMatch(/url\(|@import|@font-face/);
  });

  it('uses the spacing and type scales rather than raw sizes outside the token blocks', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/:root\s*\{[^}]*\}/g, '');
    for (const m of rules.matchAll(/\b(?:margin|padding|gap|font-size)(?:-[a-z]+)?\s*:\s*([^;]+);/g)) {
      expect(m[1], m[0]).not.toMatch(/\d(?:rem|px|em)/);
    }
  });

  it('wraps the printed list instead of overflowing, with no fixed width in its rules', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const wrap = rules.match(/([^{}]*)\{[^}]*overflow-wrap:\s*anywhere[^}]*\}/g) ?? [];
    const wrapped = wrap.join('\n');
    for (const selector of ['.strategy-list', '.list-cases', '.list-truncated', '.materials-line']) expect(wrapped, selector).toContain(selector);
    for (const m of rules.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const selector = m[1] ?? '';
      if (!/\.(strategy-list|list-[\w-]+|route-plan|materials-line|replan)\b/.test(selector)) continue;
      expect(m[2], selector).not.toMatch(/(^|[;\s])(min-|max-)?width\s*:/);
      expect(m[2], selector).not.toMatch(/white-space:\s*nowrap/);
    }
  });

  // At 320 px the item-type select (as wide as its longest option) and the
  // data commit hash in the footer (one long word) widened the page by 21 px.
  it('lets the item fields shrink to the line and wraps the footer, so a 320 px page does not scroll sideways', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rules).toMatch(/\.field\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/);
    expect(rules).toMatch(/\.field select\s*\{[^}]*max-width:\s*100%;/);
    expect(rules).toMatch(/\.app-footer\s*\{[^}]*overflow-wrap:\s*anywhere;/);
  });
});
