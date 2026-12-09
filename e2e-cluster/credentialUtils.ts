// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'

export async function browserExcludesValues(page: Page, values: string[]): Promise<boolean> {
  return page.evaluate(async (needles) => {
    const containsNeedle = (value: unknown): boolean => {
      if (value === undefined || value === null) return false
      let serialized: string
      try {
        serialized = typeof value === 'string' ? value : JSON.stringify(value)
      } catch {
        return false
      }
      return needles.some((needle) => needle.length > 0 && serialized.includes(needle))
    }
    if (containsNeedle(document.documentElement.innerHTML)) return false
    for (const element of document.querySelectorAll('input, textarea')) {
      if (containsNeedle((element as HTMLInputElement | HTMLTextAreaElement).value)) return false
    }
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index)
        if (containsNeedle(key) || containsNeedle(key ? storage.getItem(key) : null)) return false
      }
    }
    const databases = await indexedDB.databases()
    for (const info of databases) {
      if (!info.name) continue
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(info.name!)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(new Error('Credential storage scan could not open IndexedDB.'))
        request.onblocked = () => reject(new Error('Credential storage scan was blocked.'))
      })
      try {
        for (const storeName of database.objectStoreNames) {
          const records = await new Promise<unknown[]>((resolve, reject) => {
            const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll()
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(new Error('Credential storage scan could not read IndexedDB.'))
          })
          if (containsNeedle(records)) return false
        }
      } finally {
        database.close()
      }
    }
    return true
  }, values)
}
