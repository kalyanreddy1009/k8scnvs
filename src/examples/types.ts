// SPDX-License-Identifier: AGPL-3.0-only
export interface ExampleProject {
  // Kebab-case identifier, unique across the catalog.
  id: string
  title: string
  // One plain sentence, at most 90 characters.
  summary: string
  // Two to four short noun phrases describing what the example teaches.
  teaches: string[]
  files: Array<{ fileName: string; source: string }>
}
