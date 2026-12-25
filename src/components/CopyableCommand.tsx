// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'

const COPIED_DURATION_MS = 2000

type CopyState = 'idle' | 'copied' | 'manual'

const copyShortcut = () => /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd+C' : 'Ctrl+C'

export function CopyableCommand({ label, command }: { label: string; command: string }) {
  const [copyState, setCopyState] = useState<CopyState>('idle')
  const codeRef = useRef<HTMLElement | null>(null)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  async function copy() {
    window.clearTimeout(timerRef.current)
    setCopyState('idle')
    try {
      await navigator.clipboard.writeText(command)
      setCopyState('copied')
      timerRef.current = window.setTimeout(() => setCopyState('idle'), COPIED_DURATION_MS)
    } catch {
      // No clipboard access: leave the command selected so the keyboard shortcut copies it.
      if (codeRef.current) window.getSelection()?.selectAllChildren(codeRef.current)
      setCopyState('manual')
    }
  }

  return (
    <div className="copyable-command">
      <div className="copyable-command-row">
        <pre><code ref={codeRef}>{command}</code></pre>
        <button className="button secondary" type="button" aria-label={`Copy ${label}`} onClick={() => void copy()}>
          {copyState === 'copied' ? 'Copied' : 'Copy'}
        </button>
      </div>
      <span className={copyState === 'manual' ? 'copyable-command-hint' : 'visually-hidden'} aria-live="polite">
        {copyState === 'copied' ? 'Copied' : copyState === 'manual' ? `Press ${copyShortcut()} to copy` : ''}
      </span>
    </div>
  )
}
