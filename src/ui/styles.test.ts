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

// The page's colours are custom properties in the one `:root` block of
// styles.css: a single dark scheme. A token is an opaque hex colour, or a
// tint, `color-mix(in srgb, var(--color-a) N%, var(--color-b))`: colour a
// mixed into the background b it is drawn on. These tests resolve every
// token and check the WCAG contrast of the pairs the page draws with.

type Tokens = Record<string, string>;

/** The CSS without its comments. */
const text = css.replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the first `{…}` block that starts at or after `from` (no nested blocks inside). */
function blockBody(source: string, from: number): string {
  const open = source.indexOf('{', from);
  const close = source.indexOf('}', open);
  if (open < 0 || close < 0) throw new Error('no block');
  return source.slice(open + 1, close);
}

const HEX = /^#[0-9a-f]{6}$/;
const MIX = /^color-mix\(in srgb, var\((--color-[\w-]+)\) (\d+(?:\.\d+)?)%, var\((--color-[\w-]+)\)\)$/;

/** `a` mixed into `b` at `percent`, as `color-mix(in srgb, …)` computes it, rounded to 8 bits a channel. */
function mix(a: string, b: string, percent: number): string {
  const c = (hex: string, i: number): number => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  const p = percent / 100;
  return `#${[0, 1, 2].map((i) => Math.round(c(a, i) * p + c(b, i) * (1 - p)).toString(16).padStart(2, '0')).join('')}`;
}

/** Every `--color-*` token of a block body, tints resolved; throws on a value that is neither form. */
function colorTokens(body: string): Tokens {
  const raw = new Map<string, string>();
  for (const m of body.matchAll(/(--color-[\w-]+)\s*:\s*([^;]+);/g)) raw.set(m[1] ?? '', (m[2] ?? '').trim().toLowerCase());
  const tokens: Tokens = {};
  const resolve = (name: string, seen: readonly string[]): string => {
    const done = tokens[name];
    if (done !== undefined) return done;
    const value = raw.get(name);
    if (value === undefined) throw new Error(`unknown token ${name}`);
    if (seen.includes(name)) throw new Error(`cyclic token ${name}`);
    let hex: string;
    if (HEX.test(value)) hex = value;
    else {
      const m = MIX.exec(value);
      if (m === null) throw new Error(`${name}: not an opaque hex colour or a tint: ${value}`);
      hex = mix(resolve(m[1] ?? '', [...seen, name]), resolve(m[3] ?? '', [...seen, name]), Number(m[2]));
    }
    tokens[name] = hex;
    return hex;
  };
  for (const name of raw.keys()) resolve(name, []);
  return tokens;
}

const rootAt = text.search(/(^|\n):root\s*\{/);
if (rootAt < 0) throw new Error('no :root block');
const root = blockBody(text, rootAt);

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
  // The page, the cards, the rows, chips, buttons and the open list.
  ...['--color-bg', '--color-surface', '--color-surface-2', '--color-button-hover', '--color-kept-tint'].flatMap((bg): [string, string][] => [
    ['--color-text', bg],
    ['--color-muted', bg],
  ]),
  // The active option of the open list.
  ['--color-text', '--color-option-active'],
  // The step lines, the open list's options, the banner lists and the rules' choices.
  ['--color-text-soft', '--color-surface'],
  ['--color-text-soft', '--color-surface-2'],
  ['--color-text-soft', '--color-button-hover'],
  // The collapsed blocks' toggles, on the plan card.
  ['--color-accent-text', '--color-surface'],
  // Warnings: the step risk line, the truncation line, the cost and shortfall warnings, the Advanced notice.
  ['--color-warn', '--color-warn-tint'],
  ['--color-warn', '--color-warn-tint-surface'],
  ['--color-warn', '--color-warn-badge'],
  // The problems of an inconsistent item.
  ['--color-text', '--color-accent-tint-surface'],
  // The verdict banners and the planning states, with their lists and hints.
  ...['--color-warn-tint', '--color-accent-tint', '--color-safe-tint', '--color-info-tint'].flatMap((bg): [string, string][] => [
    ['--color-text', bg],
    ['--color-text-soft', bg],
    ['--color-muted', bg],
  ]),
];

/** Non-text marks (icons, the checked box, the focus outline, the open field's outline) on a background. At least 3:1. */
const MARK_PAIRS: readonly [string, string][] = [
  ['--color-focus', '--color-bg'],
  ['--color-focus', '--color-surface'],
  ['--color-focus', '--color-surface-2'],
  ['--color-accent', '--color-bg'],
  ['--color-accent', '--color-surface'],
  ['--color-on-accent', '--color-accent'],
  ['--color-muted', '--color-surface-2'],
  ['--color-info', '--color-kept-tint'],
  ['--color-safe', '--color-safe-tint'],
  ['--color-info', '--color-info-tint'],
  ['--color-warn', '--color-warn-tint'],
  ['--color-accent', '--color-accent-tint'],
];

describe('colour tokens', () => {
  const tokens = colorTokens(root);

  it('computes WCAG contrast and tints', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 9);
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 9);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(mix('#ffffff', '#000000', 50)).toBe('#808080');
    expect(mix('#f0a93b', '#0d0f13', 8)).toBe('#1f1b16');
  });

  it('has one dark scheme: every colour in the one :root block, no light scheme and no scheme switch', () => {
    expect(Object.keys(tokens).length).toBeGreaterThan(20);
    expect(root).toMatch(/color-scheme:\s*dark;/);
    expect(text).not.toMatch(/prefers-color-scheme/);
    expect(text.match(/(^|\n|\})\s*:root\s*\{/g)).toHaveLength(1);
    // The design's palette.
    expect(tokens).toMatchObject({
      '--color-bg': '#0d0f13',
      '--color-surface': '#151820',
      '--color-surface-2': '#1c2029',
      '--color-border': '#272c37',
      '--color-text': '#e8eaee',
      '--color-muted': '#8c93a1',
      '--color-accent': '#d9534f',
      '--color-warn': '#f0a93b',
    });
  });

  it('writes no colour literal outside the tokens', () => {
    const rules = text.replace(/:root\s*\{[^}]*\}/g, '');
    expect(rules).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|color-mix)\(/);
  });

  it('gives text at least 4.5:1', () => {
    for (const [fg, bg] of TEXT_PAIRS) {
      const a = tokens[fg];
      const b = tokens[bg];
      if (a === undefined || b === undefined) throw new Error(`missing ${fg} or ${bg}`);
      expect(contrast(a, b), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives icons, focus outlines and marks at least 3:1', () => {
    for (const [fg, bg] of MARK_PAIRS) {
      const a = tokens[fg];
      const b = tokens[bg];
      if (a === undefined || b === undefined) throw new Error(`missing ${fg} or ${bg}`);
      expect(contrast(a, b), `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });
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
    for (const selector of ['.recipe-list', '.list-truncated', '.materials-line']) expect(wrapped, selector).toContain(selector);
    for (const m of rules.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const selector = m[1] ?? '';
      if (!/\.(recipe-list|list-[\w-]+|route-plan|materials-line|replan)\b/.test(selector)) continue;
      expect(m[2], selector).not.toMatch(/(^|[;\s])(min-|max-)?width\s*:/);
      expect(m[2], selector).not.toMatch(/white-space:\s*nowrap/);
    }
    // The one fixed size beside a line is the step's number badge, which keeps its size while the line takes the rest.
    expect(rules).toMatch(/\n\.step-number\s*\{[^}]*flex:\s*none;[^}]*width:\s*26px;[^}]*height:\s*26px;/);
    expect(rules).toMatch(/\n\.list-item-line\s*\{[^}]*flex:\s*1 1 auto;/);
  });

  it('stacks the page as the mobile design under 640 px: the header, the item line and the materials summary in columns', () => {
    const at = text.indexOf('@media (max-width: 640px)');
    const narrow = text.slice(at, text.indexOf('\n}\n', at));
    expect(narrow).toMatch(/\.app\s*\{[^}]*padding: var\(--space-28\) var\(--space-20\);/);
    for (const selector of ['.app-header', '.item-line', '.materials-line']) {
      expect(narrow, selector).toMatch(new RegExp(`\\${selector}\\s*\\{[^}]*flex-direction: column;`));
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
