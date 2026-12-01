// Test-only helpers for the printed recipe. Not imported by app code.

/**
 * Wordings the printed list never uses (the ticket's forbidden list, in
 * English): brackets, "(estimate)", the old decision list's phrases ("on
 * unlocked rows", "may not be needed", "until it holds"), and conditions
 * joined by "and" or "or" (no step text joins anything with them).
 */
export const FORBIDDEN_IN_LIST: readonly RegExp[] = [/[()[\]]/, /estimate/i, /on unlocked rows/i, /may not be needed/i, /until (it|this) (holds|is met|is done)/i, /\sand\s/i, /\sor\s/i];
