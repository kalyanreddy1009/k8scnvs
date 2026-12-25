// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_SOURCE } from '../store/workspace'
import type { ExampleProject } from './types'

export const storefrontFiles: ExampleProject['files'] = [
  { fileName: 'manifests/app.yaml', source: DEFAULT_SOURCE },
]
