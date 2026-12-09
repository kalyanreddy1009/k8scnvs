// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest'
import type { LessonDefinition } from './types'
import { exportLearningProgress, loadLearningProgress, resetLearningProgress, updateLessonProgress } from './progress'

const secret = 'progress-secret-sentinel'

function lesson(id: string): LessonDefinition {
  return {
    id, title: id, level: 'beginner', summary: id, concept: [id], source: 'kind: Pod',
    viewMode: 'application', resourceNotes: {}, flow: [id],
    experiment: { instruction: id, find: 'a', replacement: 'b' },
    check: {
      question: id, options: [{ id: 'safe-answer', text: id }, { id: 'other', text: id }],
      answerId: 'safe-answer', explanation: id,
    },
    challenge: { instruction: id, find: 'a', replacement: 'b', success: () => true },
  }
}

const lessons = [lesson('deployments'), lesson('services')]

beforeEach(() => localStorage.clear())

describe('Secret-safe learning progress', () => {
  it('round-trips only validated part, answer, and completion IDs', () => {
    updateLessonProgress({
      projectId: 'project-a', lessonId: 'deployments', lessons,
      update: { completedParts: ['concept', 'diagram'], answerId: 'safe-answer', challengeCompleted: true },
    })
    const loaded = loadLearningProgress('project-a', lessons)
    expect(loaded).toMatchObject({
      schemaVersion: 1, projectId: 'project-a', lastLessonId: 'deployments',
      lessons: { deployments: { completedParts: ['concept', 'diagram'], answerId: 'safe-answer', answerCorrect: true, challengeCompleted: true } },
    })
    expect(localStorage.getItem('k8scnvs-learning-v1:project-a')).not.toContain('kind: Pod')
    expect(exportLearningProgress('project-a', lessons)).toEqual(loaded)
  })

  it('drops unknown fields, invalid lessons/parts/answers, and Secret-bearing content', () => {
    localStorage.setItem('k8scnvs-learning-v1:project-a', JSON.stringify({
      schemaVersion: 1, projectId: 'project-a', lastLessonId: secret,
      secret,
      lessons: {
        [secret]: { completedParts: ['concept'], answerId: 'safe-answer', challengeCompleted: true },
        deployments: {
          completedParts: ['concept', secret, 'diagram'], answerId: secret,
          answerCorrect: false, challengeCompleted: true, updatedAt: '2026-12-05T00:00:00.000Z',
          source: secret, summary: secret,
        },
        __proto__: { completedParts: ['concept'], source: secret },
      },
    }))
    const loaded = loadLearningProgress('project-a', lessons)
    expect(loaded.lastLessonId).toBeUndefined()
    expect(loaded.lessons.deployments).toEqual({
      completedParts: ['concept', 'diagram'], answerCorrect: false,
      challengeCompleted: true, updatedAt: '2026-12-05T00:00:00.000Z',
    })
    expect(JSON.stringify(loaded)).not.toContain(secret)
    expect(JSON.stringify(exportLearningProgress('project-a', lessons))).not.toContain(secret)
  })

  it('reports malformed storage and supports per-lesson and global reset', () => {
    localStorage.setItem('k8scnvs-learning-v1:project-a', '{broken')
    expect(() => loadLearningProgress('project-a', lessons)).toThrow('Learning progress data is unreadable')
    resetLearningProgress('project-a')
    expect(loadLearningProgress('project-a', lessons).lessons).toEqual({})

    for (const lessonId of ['deployments', 'services']) {
      updateLessonProgress({ projectId: 'project-a', lessonId, lessons, update: { completedParts: ['concept'] } })
    }
    resetLearningProgress('project-a', 'deployments', lessons)
    expect(Object.keys(loadLearningProgress('project-a', lessons).lessons)).toEqual(['services'])
    resetLearningProgress('project-a')
    expect(loadLearningProgress('project-a', lessons).lessons).toEqual({})
  })
})
