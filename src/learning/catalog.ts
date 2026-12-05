import type { LessonDefinition } from './types'
import { beginnerLessons } from './beginnerLessons'
import { intermediateLessons } from './intermediateLessons'

export const lessonCatalog: LessonDefinition[] = [...beginnerLessons, ...intermediateLessons]
