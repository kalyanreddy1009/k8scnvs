// SPDX-License-Identifier: AGPL-3.0-only
package isolate

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
)

type Dir struct {
	root string
}

func NewDir(prefix string) (*Dir, error) {
	root, err := os.MkdirTemp("", prefix)
	if err != nil {
		return nil, err
	}
	if err := protectPrivate(root, true); err != nil {
		_ = os.RemoveAll(root)
		return nil, err
	}
	return &Dir{root: root}, nil
}

func UseDir(root string) (*Dir, error) {
	if root == "" || !filepath.IsAbs(root) || filepath.Clean(root) != root {
		return nil, errors.New("invalid existing isolated directory")
	}
	info, err := os.Lstat(root)
	if err != nil || !info.IsDir() {
		return nil, errors.New("existing isolated directory is unavailable")
	}
	if err := verifyNotReparse(root); err != nil {
		return nil, err
	}
	if err := protectPrivate(root, true); err != nil {
		return nil, err
	}
	return &Dir{root: root}, nil
}

func (d *Dir) Root() string { return d.root }

func (d *Dir) resolve(name string) (string, error) {
	if name == "" || strings.ContainsAny(name, "\\\x00") || path.Clean(name) != name || strings.HasPrefix(name, "/") {
		return "", errors.New("invalid isolated path")
	}
	for _, part := range strings.Split(name, "/") {
		if part == "" || part == "." || part == ".." {
			return "", errors.New("invalid isolated path")
		}
	}
	target := filepath.Join(d.root, filepath.FromSlash(name))
	rel, err := filepath.Rel(d.root, target)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return "", errors.New("isolated path escapes its root")
	}
	return target, nil
}

func (d *Dir) WriteFile(name string, data []byte) error {
	target, err := d.resolve(name)
	if err != nil {
		return err
	}
	if err := d.makeParents(filepath.Dir(target)); err != nil {
		return err
	}
	if _, err := os.Lstat(target); err == nil || !os.IsNotExist(err) {
		return errors.New("isolated file already exists")
	}
	file, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	ok := false
	defer func() {
		_ = file.Close()
		if !ok {
			_ = os.Remove(target)
		}
	}()
	if err := protectPrivate(target, false); err != nil {
		return err
	}
	if _, err := io.Copy(file, bytes.NewReader(data)); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	ok = true
	return nil
}

func (d *Dir) ReadFile(name string) ([]byte, error) {
	target, err := d.resolve(name)
	if err != nil {
		return nil, err
	}
	if err := d.verifyParents(filepath.Dir(target)); err != nil {
		return nil, err
	}
	if err := verifyNotReparse(target); err != nil {
		return nil, err
	}
	file, err := os.Open(target)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	if err := verifySingleRegularFile(file); err != nil {
		return nil, err
	}
	data, err := io.ReadAll(io.LimitReader(file, maxFileBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxFileBytes {
		return nil, errors.New("isolated input exceeds the file size limit")
	}
	return data, nil
}

const maxFileBytes = 1 << 20

func (d *Dir) makeParents(parent string) error {
	if err := d.verifyParents(parent); err == nil {
		return nil
	}
	rel, err := filepath.Rel(d.root, parent)
	if err != nil {
		return err
	}
	current := d.root
	if err := verifyNotReparse(current); err != nil {
		return err
	}
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		if part == "." || part == "" {
			continue
		}
		current = filepath.Join(current, part)
		if err := verifyNotReparse(current); err == nil {
			info, statErr := os.Lstat(current)
			if statErr != nil || !info.IsDir() {
				return errors.New("isolated parent is not a directory")
			}
			continue
		} else if !os.IsNotExist(err) {
			return err
		}
		if err := os.Mkdir(current, 0o700); err != nil && !os.IsExist(err) {
			return err
		}
		if err := verifyNotReparse(current); err != nil {
			return err
		}
		if err := protectPrivate(current, true); err != nil {
			return err
		}
	}
	return nil
}

func (d *Dir) verifyParents(parent string) error {
	rel, err := filepath.Rel(d.root, parent)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return errors.New("isolated parent escapes its root")
	}
	current := d.root
	if err := verifyNotReparse(current); err != nil {
		return err
	}
	if rel == "." {
		return nil
	}
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		current = filepath.Join(current, part)
		if err := verifyNotReparse(current); err != nil {
			return err
		}
		info, err := os.Lstat(current)
		if err != nil || !info.IsDir() {
			return fmt.Errorf("invalid isolated parent")
		}
	}
	return nil
}

func (d *Dir) Remove() error {
	if err := verifyNotReparse(d.root); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	return os.RemoveAll(d.root)
}

func verifyNotReparse(name string) error {
	info, err := os.Lstat(name)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return errors.New("symbolic links are not allowed")
	}
	return platformVerifyNotReparse(name)
}
