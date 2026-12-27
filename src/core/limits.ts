// SPDX-License-Identifier: AGPL-3.0-only

// Every size and count limit for input and analysis. Messages build their numbers from these.
const MIB = 1024 * 1024

export const MAX_FILE_BYTES = 4 * MIB
export const MAX_DOCUMENTS = 1000
export const MAX_PROJECT_FILES = 500
export const MAX_PROJECT_BYTES = 16 * MIB
export const MAX_ARCHIVE_BYTES = 10 * MIB

// Per workload. Larger replica counts are cut and reported.
export const MAX_EXPECTED_PODS = 500
// Across the whole project, counting expected Pods and other expected nodes.
export const MAX_TOTAL_EXPECTED_NODES = 5000

/** Formats a byte limit in whole MiB for a message, for example "4 MiB". */
export function formatMiB(bytes: number): string {
  return `${bytes / MIB} MiB`
}
