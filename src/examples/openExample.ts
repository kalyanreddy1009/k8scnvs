// SPDX-License-Identifier: AGPL-3.0-only
import { availableName } from '../components/projectNames'
import { selectNotSavedSecretFiles, useWorkspaceStore } from '../store/workspace'
import type { ExampleProject } from './types'

const LEAVE_WARNING = 'Leave this project with unsaved or not-saved source? Download it first, or continue to open the example.'
export const EXAMPLE_SAVE_FAILED = 'The open project could not be saved, so the example was not opened. Save or download it first.'
export const EXAMPLE_FAILED = 'The example could not be opened. Your project was not changed.'

export type OpenExampleResult = 'opened' | 'cancelled' | 'save-failed'

/** Opens an example as a project of its own, so nothing the person has open is replaced. */
export async function openExample(example: ExampleProject): Promise<OpenExampleResult> {
  const before = useWorkspaceStore.getState()
  if ((before.dirty || selectNotSavedSecretFiles(before).length > 0) && !window.confirm(LEAVE_WARNING)) return 'cancelled'
  const taken = [before.projectName, ...before.availableProjects.map((project) => project.name)]
  await before.createProject(availableName(example.title, taken))
  // Creating is refused when the open project could not be saved. Importing then would overwrite it.
  if (useWorkspaceStore.getState().projectId === before.projectId) return 'save-failed'
  useWorkspaceStore.getState().importFiles(example.files)
  useWorkspaceStore.getState().analyzeNow()
  return 'opened'
}
