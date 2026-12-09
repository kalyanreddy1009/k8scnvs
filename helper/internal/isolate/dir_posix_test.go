// SPDX-License-Identifier: AGPL-3.0-only
//go:build !windows

package isolate

import (
	"os"
	"testing"
)

func assertPrivateDirectory(t *testing.T, name string) {
	t.Helper()
	info, err := os.Stat(name)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o700 {
		t.Fatalf("job directory mode is %04o, want 0700", info.Mode().Perm())
	}
}

func assertPrivateFile(t *testing.T, name string) {
	t.Helper()
	info, err := os.Stat(name)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("private file mode is %04o, want 0600", info.Mode().Perm())
	}
}

func TestPOSIXProcessGroupImplementation(t *testing.T) {
	job, err := NewProcessJob()
	if err != nil {
		t.Fatal(err)
	}
	if job == nil {
		t.Fatal("nil process-group job")
	}
	if err := job.Close(); err != nil {
		t.Fatal(err)
	}
}
