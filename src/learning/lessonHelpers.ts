import type { AnalysisResult } from '../core'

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
