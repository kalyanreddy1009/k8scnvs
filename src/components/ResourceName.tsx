// SPDX-License-Identifier: AGPL-3.0-only

const EXPECTED = ' · expected '

/**
 * Shortens a long name from the middle, so "storefront · Pod 1" and "Pod 2" can still be told apart.
 * The word "expected" is already shown beside the name, so here it is only read aloud.
 */
export function ResourceName({ name }: { name: string }) {
  const split = name.lastIndexOf(EXPECTED)
  if (split < 0) return name
  return (
    <span className="split-name">
      <span>{name.slice(0, split)}</span>
      <span>&nbsp;· <span className="visually-hidden">expected </span>{name.slice(split + EXPECTED.length)}</span>
    </span>
  )
}
