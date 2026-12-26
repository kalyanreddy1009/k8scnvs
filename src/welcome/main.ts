// SPDX-License-Identifier: AGPL-3.0-only
import '@fontsource-variable/geist'
import '@fontsource-variable/jetbrains-mono'
import '../styles/tokens.css'
import './welcome.css'
import { connectCopyButtons } from './copyCommand'
import { startFilm, TALL_SCREEN } from './film'
import type { Film } from './film'
import { rememberWelcome } from './firstVisit'

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const tallScreen = window.matchMedia(TALL_SCREEN)

/** still.css normally applies to reduced motion only. This applies it to everyone. */
function showStills(): void {
  document.querySelector<HTMLLinkElement>('#stills')!.media = 'all'
}

function connectFilm(root: HTMLElement, button: HTMLButtonElement): void {
  let film: Film | undefined
  let failed = false
  let live = true

  function describeButton() {
    button.hidden = !film?.canLive
    button.setAttribute('aria-pressed', String(!live))
  }
  function fail() {
    failed = true
    film = undefined
    showStills()
    describeButton()
  }
  function restart() {
    const mark = film?.bookmark
    film?.stop()
    film = failed || reducedMotion.matches ? undefined : startFilm(root, fail, mark)
    film?.setLive(live)
    describeButton()
  }

  button.addEventListener('click', () => {
    live = !live
    film?.setLive(live)
    describeButton()
  })
  reducedMotion.addEventListener('change', restart)
  tallScreen.addEventListener('change', restart)
  restart()
}

/** Chromium only. The film is the one large download on the page. */
const savesData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData

rememberWelcome()
connectCopyButtons(document)
const root = document.querySelector<HTMLElement>('.film')
const pause = document.querySelector<HTMLButtonElement>('.film-pause')
if (savesData) showStills()
else if (root && pause) connectFilm(root, pause)
