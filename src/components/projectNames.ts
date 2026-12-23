// SPDX-License-Identifier: AGPL-3.0-only

/** Adds the first free number to a name that is already taken: "Shop" becomes "Shop 2". */
export function availableName(requested: string, taken: string[]): string {
  const name = requested.trim()
  const used = new Set(taken.map((candidate) => candidate.trim().toLowerCase()))
  if (!used.has(name.toLowerCase())) return name
  let suffix = 2
  while (used.has(`${name} ${suffix}`.toLowerCase())) suffix += 1
  return `${name} ${suffix}`
}
