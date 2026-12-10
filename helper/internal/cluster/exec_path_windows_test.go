// SPDX-License-Identifier: AGPL-3.0-only

//go:build windows

package cluster

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
)

func shortPathName(t *testing.T, path string) string {
	t.Helper()
	source, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		t.Fatal(err)
	}
	buffer := make([]uint16, syscall.MAX_PATH)
	length, err := syscall.GetShortPathName(source, &buffer[0], uint32(len(buffer)))
	if err != nil || length == 0 || length > uint32(len(buffer)) {
		t.Skipf("short names unavailable on this volume: %v", err)
	}
	return syscall.UTF16ToString(buffer[:length])
}

func TestRegularCloudBinaryAcceptsShortPathName(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "long directory name for plugins")
	if err := os.Mkdir(directory, 0o700); err != nil {
		t.Fatal(err)
	}
	plugin := filepath.Join(directory, "gke-gcloud-auth-plugin.exe")
	if err := os.WriteFile(plugin, []byte("plugin"), 0o700); err != nil {
		t.Fatal(err)
	}
	short := shortPathName(t, plugin)
	if short == plugin {
		t.Skip("volume did not produce a distinct short name")
	}
	runtimeOptions := &cloudExecRuntime{allowedPaths: []string{short}, lstat: os.Lstat}
	if !regularCloudBinary(short, runtimeOptions) {
		t.Fatalf("short path %q of a regular plugin was rejected", short)
	}
}

func TestExpandShortPathLeavesMissingPathUnchanged(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "MISSIN~1", "plugin.exe")
	if got := expandShortPath(missing); got != missing {
		t.Fatalf("expandShortPath(%q) = %q, want unchanged", missing, got)
	}
}

func TestRegularCloudBinaryRejectsJunctionReachedByShortPathName(t *testing.T) {
	target := filepath.Join(t.TempDir(), "real plugin directory")
	if err := os.Mkdir(target, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "gke-gcloud-auth-plugin.exe"), []byte("plugin"), 0o700); err != nil {
		t.Fatal(err)
	}
	junction := filepath.Join(t.TempDir(), "linked plugin directory")
	if output, err := exec.Command("cmd", "/c", "mklink", "/J", junction, target).CombinedOutput(); err != nil {
		t.Skipf("cannot create a junction here: %v: %s", err, output)
	}
	plugin := shortPathName(t, filepath.Join(junction, "gke-gcloud-auth-plugin.exe"))
	runtimeOptions := &cloudExecRuntime{allowedPaths: []string{plugin}, lstat: os.Lstat}
	if regularCloudBinary(plugin, runtimeOptions) {
		t.Fatalf("plugin %q reached through a junction was accepted", plugin)
	}
}
