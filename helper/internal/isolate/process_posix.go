//go:build !windows

package isolate

import (
	"errors"
	"os/exec"
	"sync"
	"syscall"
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

func (job *ProcessJob) Stop() error {
	var killErr error
	if job.command != nil && job.command.Process != nil {
		killErr = syscall.Kill(-job.command.Process.Pid, syscall.SIGKILL)
	}
	return errors.Join(killErr, job.wait())
}

func (job *ProcessJob) Close() error {
	if job.command != nil {
		return job.Stop()
	}
	return nil
}
