import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findLocalPaths } from './localPaths.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The flagged examples are assembled at run time, so this file holds none of
// the forms the repository scan below rejects.
const slash = (...parts: string[]): string => parts.join('/');
const back = (...parts: string[]): string => parts.join('\\');

describe('findLocalPaths', () => {
  it.each([
    ['a macOS home', slash('', 'Users', 'alice', 'project')],
    ['a Linux home', slash('', 'home', 'bob')],
    ['a Windows home', back('C:', 'Users', 'carol', 'Documents')],
    ['a Windows home with forward slashes', slash('D:', 'Users', 'carol')],
    ['a tilde user home', `~${slash('dave', 'notes.txt')}`],
    ['the root home', slash('', 'root', '.ssh')],
    ['a temp path', slash('', 'tmp', 'build-42')],
    ['a private temp path', slash('', 'private', 'tmp', 'scratch', 'out')],
    ['a macOS per-user temp folder', slash('', 'var', 'folders', 'xy', 'T')],
    ['a private per-user temp folder', slash('', 'private', 'var', 'folders', 'xy')],
  ])('flags %s', (_label, sample) => {
    expect(findLocalPaths(`see \`${sample}\` here`)).toEqual([sample]);
  });

  it('flags a path at the start of the text and inside a file URL', () => {
    const home = slash('', 'Users', 'alice');
    expect(findLocalPaths(home)).toEqual([home]);
    expect(findLocalPaths(`file://${home}/x.md`)).toEqual([`${home}/x.md`]);
  });

  it('reports every hit on a line, in order', () => {
    const a = slash('', 'home', 'bob');
    const b = slash('', 'tmp', 'x');
    expect(findLocalPaths(`${a} and ${b}`)).toEqual([a, b]);
  });

  it.each([
    ['the default cache dir', '~/.cache/d4-cube-planner/d4data'],
    ['the tilde expansion in fetch.ts', "if (configured.startsWith('~/')) {"],
    ['the tilde case in fetch.test.ts', "resolveD4dataDir({ D4DATA_DIR: '~/d4' }, '/srv/u')"],
    ['a bare tilde', "D4DATA_DIR: '~'"],
    ['a home placeholder', slash('', 'Users', '<name>')],
    ['a Linux home placeholder', slash('', 'home', '<name>')],
    ['a Windows home placeholder', back('C:', 'Users', '<name>')],
    ['a tilde placeholder', '~<name>/'],
    ['a temp placeholder', slash('', 'tmp', '<path>')],
    ['an elided temp path', slash('', 'private', 'tmp', '...')],
    ['a bare root home', 'and `/root/`;'],
    ['a nested home segment', slash('', 'srv', 'u', 'home', 'x')],
    ['a URL path', `https://example.com${slash('', 'home', 'x')}`],
    ['a word ending in tmp', slash('', 'srv', 'mytmp', 'x')],
  ])('does not flag %s', (_label, sample) => {
    expect(findLocalPaths(sample)).toEqual([]);
  });
});

describe('committed files', () => {
  it('contain no machine-specific paths', () => {
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8' })
      .split('\0')
      .filter((f) => f !== '');
    expect(files.length).toBeGreaterThan(0);

    const hits: string[] = [];
    for (const file of files) {
      let bytes: Buffer;
      try {
        bytes = readFileSync(path.join(REPO_ROOT, file));
      } catch {
        continue; // Deleted in the work tree but still in the index.
      }
      if (bytes.includes(0)) continue; // Binary.
      bytes
        .toString('utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          for (const found of findLocalPaths(line)) hits.push(`${file}:${i + 1}: ${found}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
