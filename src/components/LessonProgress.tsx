// SPDX-License-Identifier: AGPL-3.0-only
import { Check } from 'lucide-react'
import { LESSON_PARTS } from '../learning/types'
import type { LearningProgressRecord, LessonDefinition } from '../learning/types'

export function OverallProgress({ lessons, progress }: {
  lessons: readonly LessonDefinition[]
  progress: LearningProgressRecord
}) {
  const done = lessons.filter((lesson) => progress.lessons[lesson.id]?.completedParts.length === LESSON_PARTS.length).length
  const text = `${done} of ${lessons.length} lessons complete`
  return (
    <div className="overall-progress">
      <span>{text}</span>
      <progress max={lessons.length} value={done} aria-label={text} />
    </div>
  )
}

export function LessonProgress({ completed }: { completed: number }) {
  return (
    <small>
      {completed === LESSON_PARTS.length && <Check size={12} aria-hidden="true" />}
      {completed}/{LESSON_PARTS.length} parts
    </small>
  )
}
