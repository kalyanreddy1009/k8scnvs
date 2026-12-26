// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useState } from 'react'
import { CopyableCommand } from './CopyableCommand'
import { FilmPlate } from './FilmPlate'
import type { FilmStill } from './FilmPlate'
import '../styles/helper-setup.css'

type RecheckState = 'idle' | 'checking' | 'failed'

export interface HelperSetupProps {
  title: string
  summary: string
  benefits: readonly string[]
  docker: string
  source: string
  privacy: string
  /** One sentence naming which helper is missing. */
  status: string
  /** The picture behind the description. */
  still: FilmStill
  /** Resolves once the helper answers; rejects while it is still missing. */
  onCheckAgain: () => Promise<void>
}

export function HelperSetup({ title, summary, benefits, docker, source, privacy, status, still, onCheckAgain }: HelperSetupProps) {
  const headingId = useId()
  const [recheck, setRecheck] = useState<RecheckState>('idle')

  async function checkAgain() {
    if (recheck === 'checking') return
    setRecheck('checking')
    try {
      await onCheckAgain()
      setRecheck('idle')
    } catch {
      setRecheck('failed')
    }
  }

  return (
    <section className="helper-guide" aria-labelledby={headingId}>
      <div className="helper-guide-about">
        <div className="helper-scene" data-still={still} onLoad={(event) => event.currentTarget.classList.add('is-loaded')}>
          <FilmPlate still={still} sizes="(max-width: 900px) 100vw, 40vw" />
        </div>
        <h2 id={headingId}>{title}</h2>
        <p className="helper-guide-status" role="status">{status}</p>
        <p>{summary}</p>
        <h3>What you can do here</h3>
        <ul>{benefits.map((benefit) => <li key={benefit}>{benefit}</li>)}</ul>
        <p className="helper-guide-quiet">{privacy}</p>
      </div>
      <div className="helper-guide-setup">
        <div>
          <h3>With Docker</h3>
          <p className="helper-guide-quiet">Stop the running copy first. Then open http://127.0.0.1:8080.</p>
          <CopyableCommand label="Docker command" command={docker} />
        </div>
        <div>
          <h3>From source</h3>
          <p className="helper-guide-quiet">Run this in your k8scnvs folder after npm ci. It needs the Go toolchain.</p>
          <CopyableCommand label="source command" command={source} />
        </div>
        <p>Restart k8scnvs with this command, then come back to this page.</p>
        <div className="helper-guide-recheck">
          <button className="button secondary" type="button" aria-disabled={recheck === 'checking'} onClick={() => void checkAgain()}>
            Check again
          </button>
          <span className="helper-guide-quiet" aria-live="polite">
            {recheck === 'checking' ? 'Checking…' : recheck === 'failed' ? 'The helper is still not answering.' : ''}
          </span>
        </div>
      </div>
    </section>
  )
}
