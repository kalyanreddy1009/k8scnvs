// SPDX-License-Identifier: AGPL-3.0-only
import { stringify } from 'yaml'
import { parseYamlDocuments } from '../core/yamlDocuments'
import { redactResource } from '../core'
import { isRecord } from '../core/model'
import { HelperError } from './types'
import type { RenderedDocument } from './types'

export function redactRenderedDocuments(documents: RenderedDocument[]): RenderedDocument[] {
  try {
    return documents.map(({ fileName, source }) => ({
      fileName,
      source: parseYamlDocuments(source).map((document) => {
        if (document.errors.length > 0) throw new Error('Invalid rendered YAML.')
        const value = document.toJS({ maxAliasCount: 100 }) as unknown
        return stringify(isRecord(value) ? redactResource(value) : value)
      }).join('---\n'),
    }))
  } catch {
    throw new HelperError(
      'HELPER_INVALID_RESPONSE',
      'The local rendering helper returned invalid Kubernetes YAML.',
      false,
    )
  }
}
