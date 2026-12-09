// SPDX-License-Identifier: AGPL-3.0-only
import { LESSON_PARTS } from './types'
import type { LessonDefinition, LessonProgress, LearningProgressRecord } from './types'

const KEY_PREFIX = 'k8scnvs-learning-v1:'
const partIds = new Set(LESSON_PARTS.map((part) => part.id))

function storageOrThrow(storage?: Storage): Storage {
  const target = storage ?? globalThis.localStorage
  if (!target) throw new Error('Learning progress storage is unavailable.')
  return target
}

function emptyRecord(projectId: string): LearningProgressRecord {
  return { schemaVersion: 1, projectId, lessons: {} }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function sanitizeLearningProgress(
  value: unknown,
  projectId: string,
  lessons: readonly LessonDefinition[],
): LearningProgressRecord {
  if (!isRecord(value) || value.schemaVersion !== 1 || value.projectId !== projectId || !isRecord(value.lessons)) {
    throw new Error('Learning progress data is unreadable. Reset progress to continue.')
  }
  const result = emptyRecord(projectId)
  if (typeof value.lastLessonId === 'string' && lessons.some((lesson) => lesson.id === value.lastLessonId)) {
    result.lastLessonId = value.lastLessonId
  }
  for (const lesson of lessons) {
    const input = value.lessons[lesson.id]
    if (!isRecord(input)) continue
    const completedParts = LESSON_PARTS.map((part) => part.id).filter((id) =>
      Array.isArray(input.completedParts) && input.completedParts.includes(id) && partIds.has(id))
    const progress: LessonProgress = {
      completedParts,
      challengeCompleted: input.challengeCompleted === true,
      updatedAt: typeof input.updatedAt === 'string' && Number.isFinite(Date.parse(input.updatedAt))
        ? input.updatedAt : new Date().toISOString(),
    }
    if (input.answerId !== undefined || input.answerCorrect !== undefined) {
      progress.answerCorrect = input.answerId === lesson.check.answerId
    }
    if (typeof input.answerId === 'string' && lesson.check.options.some((option) => option.id === input.answerId)) {
      progress.answerId = input.answerId
    }
    result.lessons[lesson.id] = progress
  }
  return result
}

export function loadLearningProgress(
  projectId: string,
  lessons: readonly LessonDefinition[],
  storage?: Storage,
): LearningProgressRecord {
  const target = storageOrThrow(storage)
  let serialized: string | null
  try {
    serialized = target.getItem(`${KEY_PREFIX}${projectId}`)
  } catch {
    throw new Error('Learning progress storage is unavailable.')
  }
  if (serialized === null) return emptyRecord(projectId)
  let parsed: unknown
  try {
    parsed = JSON.parse(serialized)
  } catch {
    throw new Error('Learning progress data is unreadable. Reset progress to continue.')
  }
  return sanitizeLearningProgress(parsed, projectId, lessons)
}

function saveLearningProgress(
  record: LearningProgressRecord,
  lessons: readonly LessonDefinition[],
  storage?: Storage,
): LearningProgressRecord {
  const sanitized = sanitizeLearningProgress(record, record.projectId, lessons)
  try {
    storageOrThrow(storage).setItem(`${KEY_PREFIX}${record.projectId}`, JSON.stringify(sanitized))
  } catch {
    throw new Error('Learning progress could not be saved. Your lesson changes remain in memory.')
  }
  return sanitized
}

export function updateLessonProgress(input: {
  projectId: string
  lessonId: string
  lessons: readonly LessonDefinition[]
  update: Partial<Omit<LessonProgress, 'updatedAt'>>
  storage?: Storage
}): LearningProgressRecord {
  if (!input.lessons.some((lesson) => lesson.id === input.lessonId)) throw new Error('Unknown lesson progress ID.')
  const record = loadLearningProgress(input.projectId, input.lessons, input.storage)
  const previous = record.lessons[input.lessonId]
  const next: LessonProgress = {
    completedParts: input.update.completedParts ?? previous?.completedParts ?? [],
    challengeCompleted: input.update.challengeCompleted ?? previous?.challengeCompleted ?? false,
    updatedAt: new Date().toISOString(),
  }
  if (input.update.answerId !== undefined || previous?.answerId !== undefined) next.answerId = input.update.answerId ?? previous?.answerId
  if (input.update.answerCorrect !== undefined || previous?.answerCorrect !== undefined) next.answerCorrect = input.update.answerCorrect ?? previous?.answerCorrect
  record.lessons[input.lessonId] = next
  record.lastLessonId = input.lessonId
  return saveLearningProgress(record, input.lessons, input.storage)
}

export function resetLearningProgress(projectId: string, lessonId?: string, lessons: readonly LessonDefinition[] = [], storage?: Storage): void {
  const target = storageOrThrow(storage)
  if (!lessonId) {
    try {
      target.removeItem(`${KEY_PREFIX}${projectId}`)
    } catch {
      throw new Error('Learning progress could not be reset.')
    }
    return
  }
  const record = loadLearningProgress(projectId, lessons, storage)
  delete record.lessons[lessonId]
  if (record.lastLessonId === lessonId) delete record.lastLessonId
  saveLearningProgress(record, lessons, storage)
}

export function exportLearningProgress(
  projectId: string,
  lessons: readonly LessonDefinition[],
  storage?: Storage,
): LearningProgressRecord {
  return loadLearningProgress(projectId, lessons, storage)
}
