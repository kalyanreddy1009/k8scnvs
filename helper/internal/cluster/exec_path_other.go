// SPDX-License-Identifier: AGPL-3.0-only

//go:build !windows

package cluster

// expandShortPath is a no-op outside Windows, which has no 8.3 short names.
func expandShortPath(path string) string {
	return path
}
