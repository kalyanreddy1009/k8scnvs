// SPDX-License-Identifier: AGPL-3.0-only
import type { LessonDefinition } from './types'
import { beginnerLessons } from './beginnerLessons'
import { intermediateLessons } from './intermediateLessons'
import { advancedLessons } from './advancedLessons'

export const lessonCatalog: LessonDefinition[] = [...beginnerLessons, ...intermediateLessons, ...advancedLessons]
