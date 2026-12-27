// SPDX-License-Identifier: AGPL-3.0-only
import { memo, useCallback, useEffect, useRef } from 'react'
import { FileCode2 } from 'lucide-react'
import { useWorkspaceStore } from '../store/workspace'
import { FileName } from './FileName'

interface ProjectFileRowProps {
  id: string
  name: string
  active: boolean
  unsaved: boolean
  notSaved: boolean
  onChoose: (fileId: string) => void
}

/** Plain props only, so typing in the open file redraws just that row. */
const ProjectFileRow = memo(function ProjectFileRow({ id, name, active, unsaved, notSaved, onChoose }: ProjectFileRowProps) {
  return (
    <button
      className={`project-file-row${active ? ' active' : ''}`}
      type="button"
      onClick={() => onChoose(id)}
      aria-current={active ? 'page' : undefined}
    >
      <FileCode2 size={16} aria-hidden="true" />
      <FileName name={name} />
      {unsaved && (
        <>
          <span className="unsaved-dot" aria-hidden="true" />
          <span className="visually-hidden">Unsaved changes in {name}</span>
        </>
      )}
      {notSaved && <span className="not-saved-label">Not saved</span>}
    </button>
  )
})

interface ProjectFileListProps {
  /** Called after a file is chosen, so an explorer shown on top of the page can close. */
  onChoose?: () => void
}

export const ProjectFileList = memo(function ProjectFileList({ onChoose }: ProjectFileListProps) {
  const files = useWorkspaceStore((state) => state.files)
  const activeFileId = useWorkspaceStore((state) => state.activeFileId)
  const secretPersistenceOptIn = useWorkspaceStore((state) => state.secretPersistenceOptIn)
  const persistenceStatus = useWorkspaceStore((state) => state.persistenceStatus)
  const activateFile = useWorkspaceStore((state) => state.activateFile)

  const filesRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    filesRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [activeFileId])

  // Stable across keystrokes, so memoised rows are not redrawn for it.
  const choose = useCallback((fileId: string) => {
    activateFile(fileId)
    onChoose?.()
  }, [activateFile, onChoose])

  const saveFailed = ['error', 'conflict', 'unavailable'].includes(persistenceStatus)

  return (
    <div ref={filesRef} className="project-files" role="group" aria-label="Project files">
      {files.map((file) => (
        <ProjectFileRow
          key={file.id}
          id={file.id}
          name={file.name}
          active={file.id === activeFileId}
          unsaved={file.source !== file.savedSource}
          notSaved={(file.containsSecret && !secretPersistenceOptIn) || saveFailed}
          onChoose={choose}
        />
      ))}
    </div>
  )
})
