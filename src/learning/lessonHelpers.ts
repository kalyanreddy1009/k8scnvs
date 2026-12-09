// SPDX-License-Identifier: AGPL-3.0-only
import type { AnalysisResult } from '../core'
import type { LessonEdit } from './types'

export function applyLessonEdit(source: string, edit: LessonEdit): string {
  const occurrence = edit.occurrence ?? 1
  let start = -1
  for (let index = 0; index < occurrence; index += 1) {
    start = source.indexOf(edit.find, start + 1)
    if (start === -1) return source
  }
  return `${source.slice(0, start)}${edit.replacement}${source.slice(start + edit.find.length)}`
}

export function nodesOf(analysis: AnalysisResult, kind: string) {
  return analysis.graph.nodes.filter((node) => node.kind === kind)
}

export function edgesOf(analysis: AnalysisResult, type: 'explicit' | 'selector' | 'inferred' | 'unresolved') {
  return analysis.graph.edges.filter((edge) => edge.type === type)
}

export function noUnresolved(analysis: AnalysisResult): boolean {
  return analysis.valid && analysis.graph.nodes.every((node) => node.kind !== 'UnresolvedReference') &&
    analysis.graph.edges.every((edge) => edge.type !== 'unresolved')
}

export function declaredContainers(analysis: AnalysisResult): number {
  return analysis.graph.nodes.filter((node) => node.provenance === 'declared')
    .reduce((sum, node) => sum + node.containers.length, 0)
}

export function hasDiagnostic(analysis: AnalysisResult, fragment: string): boolean {
  return analysis.diagnostics.some((diagnostic) => diagnostic.id.includes(fragment))
}
