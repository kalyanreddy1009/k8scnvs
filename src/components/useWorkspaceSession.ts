// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import { selectNotSavedSecretFiles, useWorkspaceStore } from '../store/workspace'
import type { PersistenceStatus } from '../store/workspace'

const SAVE_DELAY_MS = 450
const ANALYZE_DELAY_MS = 350
const NOT_SAVING: readonly PersistenceStatus[] = ['disabled', 'loading', 'error', 'conflict', 'unavailable']
const SAVE_FAILED: readonly PersistenceStatus[] = ['error', 'conflict', 'unavailable']

/** Loads saved work once, then keeps the graph and the saved copy up to date with every edit. */
export function useWorkspaceSession(): void {
  const source = useWorkspaceStore((state) => state.source)
  const fileName = useWorkspaceStore((state) => state.fileName)
  const activeVariantId = useWorkspaceStore((state) => state.activeVariantId)
  const projectId = useWorkspaceStore((state) => state.projectId)
  const analyzeNow = useWorkspaceStore((state) => state.analyzeNow)
  const workspaceRevision = useWorkspaceStore((state) => state.workspaceRevision)
  const initializePersistence = useWorkspaceStore((state) => state.initializePersistence)
  const wouldLoseWork = useWorkspaceStore((state) =>
    state.dirty || selectNotSavedSecretFiles(state).length > 0 || SAVE_FAILED.includes(state.persistenceStatus))
  const initialized = useRef(false)

  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    void initializePersistence()
  }, [initializePersistence])

  useEffect(() => {
    if (workspaceRevision === 0) return
    const timeout = window.setTimeout(() => {
      const state = useWorkspaceStore.getState()
      if (!NOT_SAVING.includes(state.persistenceStatus)) void state.persistNow()
    }, SAVE_DELAY_MS)
    return () => window.clearTimeout(timeout)
  }, [workspaceRevision])

  useEffect(() => {
    const timeout = window.setTimeout(analyzeNow, ANALYZE_DELAY_MS)
    return () => window.clearTimeout(timeout)
  }, [source, fileName, activeVariantId, projectId, analyzeNow])

  useEffect(() => {
    if (!wouldLoseWork) return
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [wouldLoseWork])
}
