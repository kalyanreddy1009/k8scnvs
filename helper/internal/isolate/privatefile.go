// SPDX-License-Identifier: AGPL-3.0-only
package isolate

import (
	"os"
	"path/filepath"
)

func WritePrivateFileAtomic(name string, data []byte) error {
	directory := filepath.Dir(name)
	file, err := os.CreateTemp(directory, ".k8scnvs-session-")
	if err != nil {
		return err
	}
	temporary := file.Name()
	closed := false
	defer func() {
		if !closed {
			_ = file.Close()
		}
		_ = os.Remove(temporary)
	}()
	if err := protectPrivate(temporary, false); err != nil {
		return err
	}
	if _, err := file.Write(data); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	closed = true
	if err := os.Rename(temporary, name); err != nil {
		return err
	}
	if err := protectPrivate(name, false); err != nil {
		return err
	}
	return nil
}
