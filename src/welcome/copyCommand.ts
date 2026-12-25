// SPDX-License-Identifier: AGPL-3.0-only

const COPIED_DURATION_MS = 2000

/** Makes each `[data-copy]` button copy the command beside it. */
export function connectCopyButtons(root: ParentNode): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>('button[data-copy]')) {
    const command = root.querySelector(`#${button.dataset.copy}`)
    const status = button.parentElement?.querySelector('[role="status"]')
    if (!command || !status) continue
    let reset = 0
    const copy = async () => {
      window.clearTimeout(reset)
      try {
        await navigator.clipboard.writeText(command.textContent ?? '')
        status.textContent = 'Copied'
        reset = window.setTimeout(() => { status.textContent = '' }, COPIED_DURATION_MS)
      } catch {
        // No clipboard, as on a page opened over plain http: leave the command selected instead.
        window.getSelection()?.selectAllChildren(command)
        status.textContent = 'Selected. Copy it with your keyboard.'
      }
    }
    button.addEventListener('click', () => void copy())
  }
}
