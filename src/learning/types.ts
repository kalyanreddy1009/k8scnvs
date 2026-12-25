// SPDX-License-Identifier: AGPL-3.0-only
import type { AnalysisResult } from '../core'
import type { GraphViewMode } from '../core/viewModes'

export const LESSON_PARTS = [
  { id: 'concept', label: 'Concept' },
  { id: 'example', label: 'Example YAML' },
  { id: 'diagram', label: 'Live diagram' },
  { id: 'resources', label: 'Resources' },
  { id: 'flow', label: 'Execution flow' },
  { id: 'experiment', label: 'Experiment' },
  { id: 'check', label: 'Knowledge check' },
  { id: 'challenge', label: 'Practical challenge' },
] as const

export type LessonPartId = typeof LESSON_PARTS[number]['id']
export type LessonLevel = 'beginner' | 'intermediate' | 'advanced'

export interface LessonEdit {
  instruction: string
  find: string
  replacement: string
  occurrence?: number
}

export interface LessonEvaluationContext {
  analysis: AnalysisResult
  contextAnalyses: Record<string, AnalysisResult>
}

export interface LessonDefinition {
  id: string
  title: string
  level: LessonLevel
  summary: string
  concept: string[]
  source: string
  viewMode: GraphViewMode
  resourceNotes: Record<string, string>
  flow: string[]
  experiment: LessonEdit
  check: {
    question: string
    options: Array<{ id: string; text: string }>
    answerId: string
    explanation: string
  }
  challenge: LessonEdit & {
    success: (context: LessonEvaluationContext) => boolean
    requires?: 'the rendering helper' | 'the cluster helper'
  }
  contexts?: Array<{ id: string; label: string; source: string }>
}

export interface LessonProgress {
  completedParts: LessonPartId[]
  answerId?: string
  answerCorrect?: boolean
  challengeCompleted: boolean
  updatedAt: string
}

export interface LearningProgressRecord {
  schemaVersion: 1
  projectId: string
  lastLessonId?: string
  lessons: Record<string, LessonProgress>
}

export type { AnalysisResult, GraphViewMode }
