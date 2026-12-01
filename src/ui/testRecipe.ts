// Test-only helpers for the printed recipe. Not imported by app code.

/**
 * Wordings the printed list never uses (the ticket's forbidden list):
 * brackets, "(оценка)", the decision list's phrases, and conditions joined by
 * "и" or "или" (no step text joins anything with them).
 */
export const FORBIDDEN_IN_LIST: readonly RegExp[] = [/[()[\]]/, /оценка/, /на незакреплённых строках/, /может не понадобиться/, /пока не выполнится/, /\sи\s/, /\sили\s/];
