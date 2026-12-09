// SPDX-License-Identifier: AGPL-3.0-only
//go:build windows

package isolate

import (
	"errors"
	"os/exec"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

type ProcessJob struct {
	mu       sync.Mutex
	handle   windows.Handle
	command  *exec.Cmd
	waitOnce sync.Once
	waitErr  error
}

func NewProcessJob() (*ProcessJob, error) {
	handle, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return nil, err
	}
	job := &ProcessJob{handle: handle}
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | windows.JOB_OBJECT_LIMIT_PROCESS_MEMORY
	limits.ProcessMemoryLimit = RenderWorkerMemoryBytes
	if _, err := windows.SetInformationJobObject(handle, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		_ = job.closeHandle()
		return nil, err
	}
	actual, err := job.processMemoryLimit()
	if err != nil || actual != RenderWorkerMemoryBytes {
		_ = job.closeHandle()
		return nil, errors.New("render worker memory limit could not be verified")
	}
	return job, nil
}

func StartProcessJob(command *exec.Cmd) (*ProcessJob, error) {
	job, err := NewProcessJob()
	if err != nil {
		return nil, err
	}
	if command.SysProcAttr == nil {
		command.SysProcAttr = &syscall.SysProcAttr{}
	}
	command.SysProcAttr.CreationFlags |= windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_SUSPENDED
	if err := command.Start(); err != nil {
		_ = job.Close()
		return nil, err
	}
	job.command = command
	process, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(command.Process.Pid))
	if err != nil {
		_ = command.Process.Kill()
		_, _ = command.Process.Wait()
		_ = job.closeHandle()
		return nil, err
	}
	assignErr := windows.AssignProcessToJobObject(job.handle, process)
	closeErr := windows.CloseHandle(process)
	if err := errors.Join(assignErr, closeErr); err != nil {
		_ = command.Process.Kill()
		_, _ = command.Process.Wait()
		_ = job.closeHandle()
		return nil, err
	}
	if err := resumeMainThread(uint32(command.Process.Pid)); err != nil {
		return nil, errors.Join(err, job.Stop())
	}
	return job, nil
}

func resumeMainThread(processID uint32) error {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPTHREAD, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(snapshot)
	entry := windows.ThreadEntry32{Size: uint32(unsafe.Sizeof(windows.ThreadEntry32{}))}
	err = windows.Thread32First(snapshot, &entry)
	for err == nil {
		if entry.OwnerProcessID == processID {
			thread, openErr := windows.OpenThread(windows.THREAD_SUSPEND_RESUME, false, entry.ThreadID)
			if openErr != nil {
				return openErr
			}
			_, resumeErr := windows.ResumeThread(thread)
			closeErr := windows.CloseHandle(thread)
			return errors.Join(resumeErr, closeErr)
		}
		err = windows.Thread32Next(snapshot, &entry)
	}
	return errors.New("suspended child main thread was not found")
}

func (job *ProcessJob) wait() error {
	job.waitOnce.Do(func() {
		if job.command != nil {
			job.waitErr = job.command.Wait()
		}
	})
	return job.waitErr
}

func (job *ProcessJob) Wait() error {
	waitErr := job.wait()
	closeErr := job.closeHandle()
	return errors.Join(waitErr, closeErr)
}

func (job *ProcessJob) Terminate() error {
	job.mu.Lock()
	defer job.mu.Unlock()
	if job.handle == 0 {
		return nil
	}
	return windows.TerminateJobObject(job.handle, 1)
}

func (job *ProcessJob) Stop() error {
	terminateErr := job.Terminate()
	waitErr := job.wait()
	var exitErr *exec.ExitError
	if errors.As(waitErr, &exitErr) {
		waitErr = nil
	}
	closeErr := job.closeHandle()
	return errors.Join(terminateErr, waitErr, closeErr)
}

func (job *ProcessJob) Close() error {
	if job.command != nil {
		return job.Stop()
	}
	return job.closeHandle()
}

func (job *ProcessJob) processMemoryLimit() (uintptr, error) {
	job.mu.Lock()
	defer job.mu.Unlock()
	if job.handle == 0 {
		return 0, errors.New("process job is closed")
	}
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	var returned uint32
	if err := windows.QueryInformationJobObject(job.handle, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits)), &returned); err != nil {
		return 0, err
	}
	return limits.ProcessMemoryLimit, nil
}

func (job *ProcessJob) closeHandle() error {
	job.mu.Lock()
	defer job.mu.Unlock()
	if job.handle == 0 {
		return nil
	}
	handle := job.handle
	job.handle = 0
	return windows.CloseHandle(handle)
}

func SetRenderWorkerLimits() error {
	// The parent assigns the suspended worker to a verified per-process Job Object.
	return nil
}
