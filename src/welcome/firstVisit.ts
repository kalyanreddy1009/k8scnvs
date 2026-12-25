// SPDX-License-Identifier: AGPL-3.0-only

export const WELCOMED_KEY = 'k8scnvs-welcomed'
/** The product's current and former storage names. Anything saved under them means the person has been here before. */
const OWN_NAMES = ['k8scnvs', 'kubecanvas']

/** A browser that takes longer than this to list its databases counts as unclear. */
const LISTING_TIMEOUT_MS = 1500

const isOwn = (name: string | null | undefined) => OWN_NAMES.some((own) => name?.startsWith(own))

/** Remembers that the welcome page was shown. Returns whether that could be saved. */
export function rememberWelcome(): boolean {
  try {
    window.localStorage.setItem(WELCOMED_KEY, '1')
    return window.localStorage.getItem(WELCOMED_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * True once, for someone who has never opened k8scnvs in this browser. Whenever that is unclear the
 * answer is no: nobody should be kept from their work by a welcome page.
 */
export async function isFirstVisit(): Promise<boolean> {
  try {
    const { localStorage, indexedDB } = window
    for (let index = 0; index < localStorage.length; index += 1) {
      if (isOwn(localStorage.key(index))) return false
    }
    if (typeof indexedDB?.databases !== 'function') return false
    const databases = await withinTime(indexedDB.databases())
    if (!databases || databases.some(({ name }) => isOwn(name))) return false
    // Saved before leaving for the welcome page, so there is no way to be sent there twice.
    return rememberWelcome()
  } catch {
    return false
  }
}

/** Some browsers never answer when their storage is damaged, and the app must open all the same. */
function withinTime<T>(work: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const giveUp = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), LISTING_TIMEOUT_MS)
  })
  return Promise.race([work, giveUp]).finally(() => clearTimeout(timer))
}
