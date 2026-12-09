// SPDX-License-Identifier: AGPL-3.0-only
//go:build !windows

package isolate

import (
	"errors"
	"os/exec"
	"sync"
	"syscall"

	"golang.org/x/sys/unix"
)

type ProcessJob struct {
	command  *exec.Cmd
	waitOnce sync.Once
	waitErr  error
}

func NewProcessJob() (*ProcessJob, error) { return &ProcessJob{}, nil }

func StartProcessJob(command *exec.Cmd) (*ProcessJob, error) {
	if command.SysProcAttr == nil {
		command.SysProcAttr = &syscall.SysProcAttr{}
	}
	command.SysProcAttr.Setpgid = true
	if err := command.Start(); err != nil {
		return nil, err
	}
	return &ProcessJob{command: command}, nil
}

func (job *ProcessJob) wait() error {
	job.waitOnce.Do(func() {
		if job.command != nil {
			job.waitErr = job.command.Wait()
		}
	})
	return job.waitErr
}

func (job *ProcessJob) Wait() error { return job.wait() }

func (job *ProcessJob) Terminate() error {
	if job.command == nil || job.command.Process == nil {
		return nil
	}
	// A descendant that calls setsid can escape this POSIX process-group kill.
	// Production SDK rendering does not spawn such descendants; Windows uses a Job Object.
	err := unix.Kill(-job.command.Process.Pid, unix.SIGKILL)
	if errors.Is(err, unix.ESRCH) {
		return nil
	}
	return err
}

func (job *ProcessJob) Stop() error {
	killErr := job.Terminate()
	waitErr := job.wait()
	var exitErr *exec.ExitError
	if errors.As(waitErr, &exitErr) {
		waitErr = nil
	}
	return errors.Join(killErr, waitErr)
}

func (job *ProcessJob) Close() error {
	if job.command != nil {
		return job.Stop()
	}
	return nil
}

func SetRenderWorkerLimits() error {
	memory := uint64(RenderWorkerMemoryBytes)
	if err := unix.Setrlimit(unix.RLIMIT_AS, &unix.Rlimit{Cur: memory, Max: memory}); err != nil {
		return err
	}
	cpu := uint64(renderWorkerCPUSeconds)
	return unix.Setrlimit(unix.RLIMIT_CPU, &unix.Rlimit{Cur: cpu, Max: cpu})
}
