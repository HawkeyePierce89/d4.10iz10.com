/**
 * Detection of machine-specific paths in committed text.
 *
 * Flagged forms, each with a concrete name segment after the root:
 * - a named user home: `/Users/<name>`, `/home/<name>`, `C:\Users\<name>`,
 *   `~<name>/` (a tilde followed directly by a user name) and `/root/<path>`;
 * - temp roots: `/tmp/<path>`, `/private/tmp/<path>`, `/var/folders/<path>`
 *   and `/private/var/folders/<path>`.
 *
 * A match needs a path boundary before the root (no word character, dot,
 * tilde or hyphen right before it), so a nested `.../srv/u/home/x` or a URL
 * path is not taken for a home. The name segment must start with a letter,
 * digit or underscore (a temp path may lead with one dot), so placeholders
 * such as `<name>` or `...` in prose never match. The generic home shorthand
 * `~/` is not machine-specific and is never flagged.
 *
 * The patterns are assembled from character classes such as `[/]`, so this
 * module's own source contains none of the forms it flags.
 */

const BOUNDARY = '(?<![\\w.~-])';
const NAME = '[A-Za-z0-9_][\\w.-]*';
const SEGMENT = '\\.?[A-Za-z0-9_][\\w.-]*';
const REST = '(?:[\\\\/]+[\\w.-]+)*';

/** Path roots, each followed by the segment it needs. */
const FORMS: readonly (readonly [root: string, segment: string])[] = [
  ['[/]Users[/]', NAME],
  ['[/]home[/]', NAME],
  ['[A-Za-z]:[\\\\/]+Users[\\\\/]+', NAME],
  ['[~]', `${NAME}(?=[/])`],
  ['[/]root[/]', SEGMENT],
  ['[/]private[/]tmp[/]', SEGMENT],
  ['[/]tmp[/]', SEGMENT],
  ['[/]private[/]var[/]folders[/]', SEGMENT],
  ['[/]var[/]folders[/]', SEGMENT],
];

const PATTERN = new RegExp(FORMS.map(([root, segment]) => `${BOUNDARY}${root}${segment}${REST}`).join('|'), 'g');

/** Every machine-specific path in `text`, in order of appearance. */
export function findLocalPaths(text: string): string[] {
  return Array.from(text.matchAll(PATTERN), (m) => m[0]);
}
