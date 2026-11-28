// Narrowing helpers for d4data JSON. The checkout is untrusted input: every
// value is read as `unknown` and checked before use, and a malformed field
// fails the run with the file and field named rather than being guessed at.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type JsonRecord = Readonly<Record<string, unknown>>;

export class DataFormatError extends Error {
  constructor(context: string, message: string) {
    super(`${context}: ${message}`);
    this.name = 'DataFormatError';
  }
}

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asRecord(value: unknown, context: string): JsonRecord {
  if (!isRecord(value)) throw new DataFormatError(context, 'expected an object');
  return value;
}

export function numberField(obj: JsonRecord, key: string, context: string): number {
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new DataFormatError(context, `field ${key} must be a number`);
  }
  return value;
}

export function arrayField(obj: JsonRecord, key: string, context: string): readonly unknown[] {
  const value = obj[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new DataFormatError(context, `field ${key} must be an array`);
  return value;
}

export function numberArrayField(obj: JsonRecord, key: string, context: string): number[] {
  return arrayField(obj, key, context).map((v, i) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new DataFormatError(context, `field ${key}[${i}] must be a number`);
    }
    return v;
  });
}

/**
 * Name of a GBID or SNO reference (`{ "name": "...", "__raw__": ... }`), or
 * null when the reference is empty.
 */
export function refName(value: unknown, context: string): string | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || typeof value['name'] !== 'string') {
    throw new DataFormatError(context, 'expected a named reference or null');
  }
  return value['name'];
}

/** Names of a list of GBID/SNO references, skipping empty slots. */
export function refNameList(obj: JsonRecord, key: string, context: string): string[] {
  return arrayField(obj, key, context)
    .map((v, i) => refName(v, `${context} ${key}[${i}]`))
    .filter((n): n is string => n !== null);
}

export function readJsonFile(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8')) as unknown;
}

/**
 * Lists `<dir>/*<suffix>` and returns `[id, file]` pairs, where id is the file
 * name without the suffix. Sorted for a deterministic extraction order.
 */
export function listDataFiles(dir: string, suffix: string): Array<[string, string]> {
  return readdirSync(dir)
    .filter((f) => f.endsWith(suffix))
    .sort()
    .map((f) => [f.slice(0, -suffix.length), path.join(dir, f)]);
}

/** Entries of a StringListDefinition file, keyed by `szLabel`. */
export function parseStringList(json: unknown, context: string): Map<string, string> {
  const root = asRecord(json, context);
  const entries = new Map<string, string>();
  arrayField(root, 'arStrings', context).forEach((raw, i) => {
    const entry = asRecord(raw, `${context} arStrings[${i}]`);
    const label = entry['szLabel'];
    const text = entry['szText'];
    if (typeof label !== 'string' || typeof text !== 'string') {
      throw new DataFormatError(`${context} arStrings[${i}]`, 'szLabel and szText must be strings');
    }
    entries.set(label, text);
  });
  return entries;
}

/** Removes client markup such as `{icon:Cube_TooltipIcon, 2}` or `{c_important}` and trims. */
export function stripMarkup(text: string): string {
  return text
    .replace(/\{[^{}]*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
