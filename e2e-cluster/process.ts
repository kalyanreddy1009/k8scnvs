// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'

export function stopProcessTree(child: ChildProcess): void {
  if (child.exitCode !== null) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
  } else {
    child.kill('SIGTERM')
  }
}
