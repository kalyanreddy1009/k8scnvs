// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lessonCatalog } from '../learning/catalog'
import { loadLearningProgress, updateLessonProgress } from '../learning/progress'
import { LESSON_PARTS } from '../learning/types'
import { useWorkspaceStore } from '../store/workspace'
import { LearningLab } from './LearningLab'

vi.mock('./GraphCanvas', () => ({ GraphCanvas: () => null }))
vi.mock('./Inspector', () => ({ Inspector: () => null }))
vi.mock('./SourceEditor', () => ({ SourceEditor: () => null }))

const allParts = LESSON_PARTS.map((part) => part.id)
const projectId = () => useWorkspaceStore.getState().projectId
// A new project opens on the Deployments lesson.
const opened = lessonCatalog.findIndex((lesson) => lesson.id === 'deployments')
const openedId = lessonCatalog[opened]!.id
const following = lessonCatalog[opened + 1]!
const completedParts = () => loadLearningProgress(projectId(), lessonCatalog).lessons[openedId]?.completedParts ?? []

beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

const tab = (name: string) => screen.getByRole('tab', { name })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

describe('LearningLab progress', () => {
  it('counts a lesson as complete only when every part is complete', () => {
    const [first, second] = lessonCatalog
    updateLessonProgress({ projectId: projectId(), lessonId: first!.id, lessons: lessonCatalog, update: { completedParts: allParts } })
    updateLessonProgress({ projectId: projectId(), lessonId: second!.id, lessons: lessonCatalog, update: { completedParts: allParts.slice(1) } })
    render(<LearningLab theme="dark" />)

    expect(screen.getByRole('progressbar', { name: `1 of ${lessonCatalog.length} lessons complete` })).toBeTruthy()
    const buttons = screen.getByRole('complementary', { name: 'Curriculum' }).querySelectorAll('button')
    expect(buttons[0]!.textContent).toBe(`${first!.title}8/8 parts`)
    expect(buttons[0]!.querySelector('svg')).not.toBeNull()
    expect(buttons[1]!.querySelector('svg')).toBeNull()
  })

  it('marks the current part of a started lesson, opens the next one and focuses its tab', () => {
    render(<LearningLab theme="dark" />)
    press('Start lesson')

    press('Next: Example YAML')

    expect(tab('Example YAML').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tab('Example YAML'))
    expect(completedParts()).toEqual(['concept'])
  })

  it('only turns the page of a lesson that was not started', () => {
    render(<LearningLab theme="dark" />)

    press('Next: Example YAML')

    expect(tab('Example YAML').getAttribute('aria-selected')).toBe('true')
    expect(completedParts()).toEqual([])
  })

  it('does not mark the knowledge check or challenge, and moves on to the next lesson', () => {
    render(<LearningLab theme="dark" />)
    fireEvent.click(tab('Knowledge check'))

    press('Next: Practical challenge')
    press(`Next lesson: ${following.title}`)

    expect(completedParts()).toEqual([])
    expect(screen.getByRole('heading', { level: 2, name: following.title })).toBeTruthy()
    expect(document.activeElement).toBe(tab('Concept'))
  })

  it('offers no next step at the end of the last lesson', () => {
    render(<LearningLab theme="dark" />)
    const last = lessonCatalog.at(-1)!
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${last.title}`) }))
    fireEvent.click(tab('Practical challenge'))

    expect(screen.queryByRole('button', { name: /^Next/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Mark part complete' })).toBeTruthy()
  })
})

describe('LearningLab scene', () => {
  const shown = () => document.querySelector('.lesson-still.is-shown')?.getAttribute('data-still')
  const arrive = (still: string) => fireEvent.load(document.querySelector(`[data-still="${still}"] img`)!)
  const choose = (title: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${title}`) }))
  const first = (level: string) => lessonCatalog.find((lesson) => lesson.level === level)!

  it('shows the still of the level, and keeps it until the next one has arrived', () => {
    render(<LearningLab theme="dark" />)
    choose(first('beginner').title)
    arrive('journey-000')
    expect(shown()).toBe('journey-000')

    choose(first('advanced').title)
    expect(shown()).toBe('journey-000')

    arrive('learn-100')
    expect(shown()).toBe('learn-100')
  })

  it('downloads only the levels that were opened', () => {
    render(<LearningLab theme="dark" />)
    choose(first('intermediate').title)

    const stills = [...document.querySelectorAll('.lesson-still')].map((layer) => layer.getAttribute('data-still'))
    expect(stills).toEqual(['journey-000', 'journey-070'])
  })
})

describe('LearningLab cluster contexts', () => {
  const picker = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Simulated cluster context' })
  const loadedFiles = () => useWorkspaceStore.getState().files.map((file) => file.name)

  it('starts the lesson when a cluster is picked first, and leaves the project alone', () => {
    const before = useWorkspaceStore.getState()
    const own = { id: before.activeVariantId, source: before.source }
    render(<LearningLab theme="dark" initialLessonId="multi-cluster" />)

    fireEvent.change(picker(), { target: { value: 'west' } })

    expect(loadedFiles()).toEqual(['multi-cluster-west.yaml'])
    const project = useWorkspaceStore.getState().variants.find((variant) => variant.id === own.id)!
    expect(project.files[0]!.source).toBe(own.source)
    expect(useWorkspaceStore.getState().activeVariantId).not.toBe(own.id)
  })

  it('leaves the project alone when it was opened again behind the lesson', () => {
    const project = useWorkspaceStore.getState().variants.find((variant) => !variant.name.startsWith('lesson:'))!
    render(<LearningLab theme="dark" initialLessonId="multi-cluster" />)
    press(screen.queryByRole('button', { name: 'Resume lesson' }) ? 'Resume lesson' : 'Start lesson')
    act(() => useWorkspaceStore.getState().activateVariant(project.id))

    fireEvent.change(picker(), { target: { value: 'west' } })

    const { variants, activeVariantId } = useWorkspaceStore.getState()
    expect(variants.find((variant) => variant.id === project.id)!.files).toEqual(project.files)
    expect(variants.find((variant) => variant.id === activeVariantId)!.name).toBe('lesson:multi-cluster')
    expect(loadedFiles()).toEqual(['multi-cluster-west.yaml'])
  })

  it('shows the cluster that is loaded after coming back, and can load it again', async () => {
    const { unmount } = render(<LearningLab theme="dark" initialLessonId="multi-cluster" />)
    press('Start lesson')
    fireEvent.change(picker(), { target: { value: 'west' } })
    unmount()

    render(<LearningLab theme="dark" initialLessonId="multi-cluster" />)
    press(screen.queryByRole('button', { name: 'Resume lesson' }) ? 'Resume lesson' : 'Start lesson')
    expect(picker().value).toBe('west')

    fireEvent.change(picker(), { target: { value: 'east' } })
    expect(picker().value).toBe('east')
    await waitFor(() => expect(useWorkspaceStore.getState().currentAnalysis?.valid).toBe(true))
  })
})
