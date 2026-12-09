// SPDX-License-Identifier: AGPL-3.0-only
//go:build windows

package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestWorkerCancellationKillsDescendantTreeAndCleansJobDirectory(t *testing.T) {
	pidName := filepath.Join(t.TempDir(), "descendant.pid")
	useTestWorkerMode(t, "tree", pidName)
	before := renderDirectorySnapshot(t)
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan *Error, 1)
	go func() {
		success, err := renderRequest(ctx, helmRequest([]VirtualFile{{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"}}))
		if success != nil {
			result <- nil
			return
		}
		result <- err
	}()
	var descendant windows.Handle
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		pid, err := readTestWorkerPID(pidName)
		if err == nil {
			descendant, err = windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
			if err == nil {
				break
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	if descendant == 0 {
		cancel()
		<-result
		t.Fatal("worker did not start its descendant")
	}
	cancel()
	if err := <-result; err == nil || err.Code != "JOB_CANCELLED" {
		t.Fatalf("cancelled worker returned %+v", err)
	}
	if status, err := windows.WaitForSingleObject(descendant, 5000); err != nil || status != uint32(windows.WAIT_OBJECT_0) {
		t.Fatalf("worker descendant survived cancellation: status=%x err=%v", status, err)
	}
	_ = windows.CloseHandle(descendant)
	assertNoNewRenderDirectories(t, before)
}

func TestWorkerAllocationFailureIsContained(t *testing.T) {
	allocationCompleted := filepath.Join(t.TempDir(), "allocation-completed")
	useTestWorkerMode(t, "allocate", allocationCompleted)
	before := renderDirectorySnapshot(t)
	got, err := renderRequest(context.Background(), helmRequest([]VirtualFile{{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"}}))
	if got != nil || err == nil {
		t.Fatal("over-limit worker allocation did not fail safely")
	}
	if _, statErr := os.Stat(allocationCompleted); !os.IsNotExist(statErr) {
		t.Fatal("worker completed an allocation above its configured memory limit")
	}
	assertNoNewRenderDirectories(t, before)
}
