// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react'

export type Theme = 'dark' | 'light'
const STORAGE_KEY = 'k8scnvs-theme'
const PREFERS_LIGHT = '(prefers-color-scheme: light)'

function storedTheme(): Theme | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return stored === 'light' || stored === 'dark' ? stored : null
  } catch {
    // Storage can be unavailable in hardened browser contexts; the system theme still works.
    return null
  }
}

function systemTheme(): Theme {
  return window.matchMedia?.(PREFERS_LIGHT).matches ? 'light' : 'dark'
}

/** Follows the system until someone picks a theme here, then keeps their choice. */
export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const [chosen, setChosen] = useState<Theme | null>(storedTheme)
  const [system, setSystem] = useState<Theme>(systemTheme)
  const theme = chosen ?? system

  useEffect(() => {
    const query = window.matchMedia?.(PREFERS_LIGHT)
    const update = () => setSystem(systemTheme())
    query?.addEventListener('change', update)
    return () => query?.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const toggleTheme = useCallback(() => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setChosen(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // See storedTheme(): the choice lasts until the page closes.
    }
  }, [theme])

  return { theme, toggleTheme }
}
