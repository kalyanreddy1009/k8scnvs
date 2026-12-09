// SPDX-License-Identifier: AGPL-3.0-only
const KIND_KEY = /["']?kind["']?\s*:/i
const SECRET_WORD = /\bSecret\b/
const LAST_APPLIED = /kubectl\.kubernetes\.io\/last-applied-configuration/i
const STRING_DATA = /\bstringData\s*:/i

// Linear, conservative fallback for unparseable input; false positives block persistence rather than leak.
export function sourceHasSecretHint(source: string): boolean {
  return LAST_APPLIED.test(source) || STRING_DATA.test(source) || (KIND_KEY.test(source) && SECRET_WORD.test(source))
}
