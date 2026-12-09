// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export function prepareGoPath(): void {
  if (process.platform !== 'win32') return
  const goBin = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Go', 'bin')
  if (existsSync(join(goBin, 'go.exe')) && !process.env.PATH?.split(delimiter).includes(goBin)) {
    process.env.PATH = `${goBin}${delimiter}${process.env.PATH ?? ''}`
  }
}
