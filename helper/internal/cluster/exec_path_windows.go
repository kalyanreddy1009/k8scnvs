// SPDX-License-Identifier: AGPL-3.0-only

//go:build windows

package cluster

import "syscall"

// expandShortPath turns 8.3 short names (for example C:\Users\RUNNER~1) into long names without
// following symlinks or junctions, so a linked plugin still differs from its EvalSymlinks target.
// On any error the input is returned unchanged, which makes the caller's comparison fail closed.
func expandShortPath(path string) string {
	source, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return path
	}
	buffer := make([]uint16, syscall.MAX_PATH)
	for {
		length, err := syscall.GetLongPathName(source, &buffer[0], uint32(len(buffer)))
		if err != nil || length == 0 {
			return path
		}
		if length <= uint32(len(buffer)) {
			return syscall.UTF16ToString(buffer[:length])
		}
		buffer = make([]uint16, length)
	}
}
