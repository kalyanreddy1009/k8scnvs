// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectCopyButtons } from './copyCommand'

const settle = () => new Promise((resolve) => setTimeout(resolve))

beforeEach(() => {
  document.body.innerHTML = `<div><pre><code id="command">docker run example</code></pre>
    <button data-copy="command">Copy command</button><span role="status"></span></div>`
  connectCopyButtons(document)
})
afterEach(() => vi.unstubAllGlobals())

const press = async () => {
  document.querySelector('button')!.click()
  await settle()
  return document.querySelector('[role="status"]')!.textContent
}

describe('connectCopyButtons', () => {
  it('copies the command and says so', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    expect(await press()).toBe('Copied')
    expect(writeText).toHaveBeenCalledWith('docker run example')
  })

  it('selects the command when the browser refuses to copy', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('denied') } } })
    expect(await press()).toContain('Selected')
    expect(window.getSelection()!.toString()).toBe('docker run example')
  })

  it('selects the command where the browser has no clipboard, as on plain http', async () => {
    vi.stubGlobal('navigator', {})
    expect(await press()).toContain('Selected')
  })
})
