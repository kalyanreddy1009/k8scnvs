// SPDX-License-Identifier: AGPL-3.0-only
package isolate

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDirWriteReadContainmentAndCleanup(t *testing.T) {
	dir, err := NewDir("k8scnvs-test-")
	if err != nil {
		t.Fatal(err)
	}
	root := dir.Root()
	if err := dir.WriteFile("chart/templates/configmap.yaml", []byte("kind: ConfigMap\n")); err != nil {
		t.Fatal(err)
	}
	got, err := dir.ReadFile("chart/templates/configmap.yaml")
	if err != nil || string(got) != "kind: ConfigMap\n" {
		t.Fatalf("readback = %q, %v", got, err)
	}
	if err := dir.WriteFile("chart/templates/configmap.yaml", []byte("overwrite")); err == nil {
		t.Fatal("existing file was overwritten instead of opened exclusively")
	}
	for _, hostile := range []string{"../escape", "/absolute", `C:/escape`, `chart\escape`} {
		if err := dir.WriteFile(hostile, []byte("no")); err == nil {
			t.Errorf("hostile path %q accepted", hostile)
		}
	}
	assertPrivateDirectory(t, root)
	if err := dir.Remove(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(root); !os.IsNotExist(err) {
		t.Fatalf("job directory remains after cleanup: %v", err)
	}
}

func TestWritePrivateFileAtomic(t *testing.T) {
	name := filepath.Join(t.TempDir(), "session.json")
	if err := WritePrivateFileAtomic(name, []byte("first")); err != nil {
		t.Fatal(err)
	}
	assertPrivateFile(t, name)
	if err := WritePrivateFileAtomic(name, []byte("second")); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(name)
	if err != nil || string(got) != "second" {
		t.Fatalf("atomic replacement = %q, %v", got, err)
	}
	assertPrivateFile(t, name)
}

func TestDirRejectsHardLinkedInput(t *testing.T) {
	dir, err := NewDir("k8scnvs-test-")
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Remove()
	outside := filepath.Join(t.TempDir(), "outside.txt")
	if err := os.WriteFile(outside, []byte("outside"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Link(outside, filepath.Join(dir.Root(), "linked.txt")); err != nil {
		t.Fatalf("could not create required hard link: %v", err)
	}
	if _, err := dir.ReadFile("linked.txt"); err == nil {
		t.Fatal("hard-linked input was accepted")
	}
}

func TestDirRejectsFinalSymlink(t *testing.T) {
	dir, err := NewDir("k8scnvs-test-")
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Remove()
	outside := filepath.Join(t.TempDir(), "outside.txt")
	if err := os.WriteFile(outside, []byte("unchanged"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir.Root(), "link.txt")
	if err := os.Symlink(outside, link); err != nil {
		t.Logf("symlink creation unavailable on this host: %v", err)
		return
	}
	if err := dir.WriteFile("link.txt", []byte("escape")); err == nil {
		t.Fatal("existing symbolic link was followed")
	}
	got, err := os.ReadFile(outside)
	if err != nil || string(got) != "unchanged" {
		t.Fatalf("outside file changed through link: %q, %v", got, err)
	}
}
