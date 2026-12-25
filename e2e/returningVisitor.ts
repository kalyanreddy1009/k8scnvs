// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Browser storage of someone who has opened k8scnvs before. A first visit to the app goes to the
 * welcome page, so every suite that tests the app itself starts with this.
 */
export function returningVisitor(origin: string) {
  return { cookies: [], origins: [{ origin, localStorage: [{ name: 'k8scnvs-welcomed', value: '1' }] }] }
}
