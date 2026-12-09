// SPDX-License-Identifier: AGPL-3.0-only
//go:build !windows

package isolate

import (
	"errors"
	"os"
	"syscall"
)

func protectPrivate(name string, directory bool) error {
	mode := os.FileMode(0o600)
	if directory {
		mode = 0o700
	}
	return os.Chmod(name, mode)
}

func platformVerifyNotReparse(string) error { return nil }

func verifySingleRegularFile(file *os.File) error {
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return errors.New("isolated input is not a regular file")
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Nlink != 1 {
		return errors.New("hard-linked isolated inputs are not allowed")
	}
	return nil
}
