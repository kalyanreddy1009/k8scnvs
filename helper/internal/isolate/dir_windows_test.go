// SPDX-License-Identifier: AGPL-3.0-only
//go:build windows

package isolate

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

func TestWindowsJunctionCannotEscapeJobDirectory(t *testing.T) {
	dir, err := NewDir("k8scnvs-junction-")
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Remove()
	outside := t.TempDir()
	link := filepath.Join(dir.Root(), "junction")
	command := exec.Command("cmd.exe", "/c", "mklink", "/J", link, outside)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("could not create required test junction: %v (%s)", err, output)
	}
	if err := dir.WriteFile("junction/escaped.txt", []byte("must not escape")); err == nil {
		t.Fatal("write through directory junction succeeded")
	}
	if _, err := os.Stat(filepath.Join(outside, "escaped.txt")); !os.IsNotExist(err) {
		t.Fatalf("junction escape created outside file: %v", err)
	}
}

func TestWindowsJobObjectKillsChildTree(t *testing.T) {
	switch os.Getenv("K8SCNVS_TEST_JOB_TREE") {
	case "grandchild":
		time.Sleep(time.Minute)
		os.Exit(0)
	case "child":
		command := exec.Command(os.Args[0], "-test.run=^TestWindowsJobObjectKillsChildTree$")
		command.Env = append(os.Environ(), "K8SCNVS_TEST_JOB_TREE=grandchild")
		if err := command.Start(); err != nil {
			os.Exit(2)
		}
		defer command.Process.Kill()
		fmt.Fprintf(os.Stdout, "%d\n", command.Process.Pid)
		_ = os.Stdout.Sync()
		time.Sleep(time.Minute)
		os.Exit(0)
	}

	command := exec.Command(os.Args[0], "-test.run=^TestWindowsJobObjectKillsChildTree$")
	command.Env = append(os.Environ(), "K8SCNVS_TEST_JOB_TREE=child")
	stdout, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	job, err := StartProcessJob(command)
	if err != nil {
		t.Fatal(err)
	}
	line, err := bufio.NewReader(stdout).ReadString('\n')
	if err != nil {
		_ = job.Stop()
		t.Fatalf("child did not report grandchild: %v", err)
	}
	grandchildPID, err := strconv.Atoi(strings.TrimSpace(line))
	if err != nil {
		_ = job.Stop()
		t.Fatal(err)
	}
	grandchild, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(grandchildPID))
	if err != nil {
		_ = job.Stop()
		t.Fatalf("grandchild was not running before termination: %v", err)
	}
	if err := job.Stop(); err != nil {
		t.Fatalf("job termination/wait/close failed: %v", err)
	}
	if status, err := windows.WaitForSingleObject(grandchild, 5000); err != nil || status != uint32(windows.WAIT_OBJECT_0) {
		t.Fatalf("grandchild survived job termination: status=%x err=%v", status, err)
	}
	_ = windows.CloseHandle(grandchild)
}

func TestWindowsJobObjectMemoryLimitIsApplied(t *testing.T) {
	job, err := NewProcessJob()
	if err != nil {
		t.Fatal(err)
	}
	defer job.Close()
	limit, err := job.processMemoryLimit()
	if err != nil {
		t.Fatal(err)
	}
	if limit != RenderWorkerMemoryBytes {
		t.Fatalf("process memory limit = %d, want %d", limit, RenderWorkerMemoryBytes)
	}
}

func assertPrivateDirectory(t *testing.T, name string) {
	t.Helper()
	assertCurrentUserACL(t, name, 2)
}

func assertPrivateFile(t *testing.T, name string) {
	t.Helper()
	assertCurrentUserACL(t, name, 1)
}

func assertCurrentUserACL(t *testing.T, name string, expectedACEs uint16) {
	t.Helper()
	token := windows.GetCurrentProcessToken()
	user, err := token.GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	descriptor, err := windows.GetNamedSecurityInfo(name, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	dacl, _, err := descriptor.DACL()
	if err != nil {
		t.Fatal(err)
	}
	// Windows emits separate direct and inherit-only ACEs for one restricted trustee.
	if dacl == nil || dacl.AceCount != expectedACEs {
		t.Fatalf("job root DACL must contain only direct/inherited current-user ACEs, got %+v (%s)", dacl, descriptor.String())
	}
	const fileAllAccess = windows.ACCESS_MASK(windows.STANDARD_RIGHTS_REQUIRED | windows.SYNCHRONIZE | 0x1ff)
	directAccess := false
	for index := uint32(0); index < uint32(dacl.AceCount); index++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err := windows.GetAce(dacl, index, &ace); err != nil {
			t.Fatal(err)
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			t.Fatalf("unexpected ACE type %d", ace.Header.AceType)
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if !sid.Equals(user.User.Sid) {
			t.Fatalf("DACL grants access to %s instead of only current user %s", sid.String(), user.User.Sid.String())
		}
		if ace.Header.AceFlags&windows.INHERIT_ONLY_ACE == 0 && ace.Mask&fileAllAccess == fileAllAccess {
			directAccess = true
		}
	}
	if !directAccess {
		t.Fatal("current user lacks direct full job-directory access")
	}
}
