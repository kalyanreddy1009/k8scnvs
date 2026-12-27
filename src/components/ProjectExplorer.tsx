// SPDX-License-Identifier: AGPL-3.0-only
import { PanelLeftClose } from 'lucide-react'
import { ProjectFileList } from './ProjectFileList'
import { ResourceGroups } from './ResourceGroups'

interface ProjectExplorerProps {
  onCollapse: () => void
  /** Called after a file or resource is chosen, so an explorer shown on top of the page can close. */
  onChoose?: () => void
}

export function ProjectExplorer({ onCollapse, onChoose }: ProjectExplorerProps) {
  return (
    <aside className="project-explorer" aria-label="Project and resource explorer">
      <div className="panel-heading">
        <h2>Files</h2>
        <button
          className="icon-button compact"
          type="button"
          onClick={onCollapse}
          aria-label="Collapse project explorer"
          title="Collapse project explorer"
        >
          <PanelLeftClose size={16} aria-hidden="true" />
        </button>
      </div>

      <ProjectFileList onChoose={onChoose} />
      <ResourceGroups onChoose={onChoose} />
    </aside>
  )
}
