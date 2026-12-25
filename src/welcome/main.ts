// SPDX-License-Identifier: AGPL-3.0-only
import '@fontsource-variable/geist'
import '@fontsource-variable/jetbrains-mono'
import '../styles/tokens.css'
import './welcome.css'
import { connectCopyButtons } from './copyCommand'
import { rememberWelcome } from './firstVisit'
import { startStory } from './story'

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

/** still.css normally applies to reduced motion only. This applies it to everyone. */
function showStills(): void {
  document.querySelector<HTMLLinkElement>('#stills')!.media = 'all'
}

function connectStory(root: HTMLElement): void {
  let stop: (() => void) | undefined
  let failed = false
  const fail = () => {
    failed = true
    showStills()
  }
  const update = () => {
    stop?.()
    stop = failed || reducedMotion.matches ? undefined : startStory(root, fail)
  }
  reducedMotion.addEventListener('change', update)
  update()
}

/** Chromium only. The moving pictures are the one large download on the page. */
const savesData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData

rememberWelcome()
connectCopyButtons(document)
const story = document.querySelector<HTMLElement>('.story')
if (story && savesData) showStills()
else if (story) connectStory(story)
