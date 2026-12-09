// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceGraph, ResourceNode, ResourceRelationship } from '../core'
import { NODE_WIDTH, nodeHeight } from '../components/layoutModel'
import { relationshipTypes } from '../components/graphUtils'
import { runLayout } from '../workers/layoutClient'

export interface DiagramInput {
  title: string
  subtitle: string
  stale: boolean
  theme: 'dark' | 'light'
  graph: ResourceGraph
  positions: Record<string, { x: number; y: number }>
}

export interface DiagramDocument {
  svg: string
  width: number
  height: number
}

const relationshipColors: Record<ResourceRelationship['type'], string> = {
  explicit: '#8792a3',
  selector: '#18a6ba',
  inferred: '#c28b22',
  unresolved: '#d66666',
  observed: '#6b9e78',
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[character]!)
}

function number(value: number): string {
  return String(Math.round(value * 100) / 100)
}

function svgText(value: string, x: number, y: number, className: string, maxWidth?: number): string {
  const fitted = maxWidth !== undefined && value.length > 28
    ? ` textLength="${number(maxWidth)}" lengthAdjust="spacingAndGlyphs"` : ''
  return `<text class="${className}" x="${number(x)}" y="${number(y)}"${fitted}>${escapeXml(value)}</text>`
}

function nodeLabel(node: ResourceNode): string {
  return node.scope === 'unknown' ? 'Scope unknown' : node.namespace || 'Cluster scoped'
}

function palette(theme: 'dark' | 'light') {
  return theme === 'light'
    ? { background: '#fafaf8', panel: '#ffffff', text: '#24272c', secondary: '#555d68', border: '#aab1bb', legend: '#f0f0ed' }
    : { background: '#0d0f12', panel: '#171a20', text: '#d9dde3', secondary: '#9aa2af', border: '#687180', legend: '#14171c' }
}

export function buildDiagramSvg(input: DiagramInput): DiagramDocument {
  if (input.graph.nodes.some((node) => node.provenance === 'simulated')) {
    throw new Error('Simulated graphs cannot be exported as project architecture.')
  }
  const colors = palette(input.theme)
  const padding = 32
  const headerHeight = 112
  const legendHeight = 72
  const positioned = input.graph.nodes.map((node) => ({
    node,
    position: input.positions[node.id] ?? { x: 0, y: 0 },
    height: nodeHeight(node),
  }))
  const minX = positioned.length > 0 ? Math.min(...positioned.map(({ position }) => position.x)) : 0
  const minY = positioned.length > 0 ? Math.min(...positioned.map(({ position }) => position.y)) : 0
  const maxX = positioned.length > 0 ? Math.max(...positioned.map(({ position }) => position.x + NODE_WIDTH)) : 576
  const maxY = positioned.length > 0 ? Math.max(...positioned.map(({ position, height }) => position.y + height)) : 80
  const types = relationshipTypes(input.graph.edges)
  const width = Math.ceil(Math.max(720, maxX - minX + padding * 2, 440 + types.length * 140))
  const height = Math.ceil(headerHeight + maxY - minY + legendHeight + padding)
  const graphTransform = `translate(${number(padding - minX)}, ${number(headerHeight - minY)})`
  const positions = new Map(positioned.map((entry) => [entry.node.id, entry]))
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="diagram-title diagram-subtitle">`,
    `<title id="diagram-title">${escapeXml(input.title)}</title>`,
    `<desc id="diagram-subtitle">${escapeXml(input.subtitle)}</desc>`,
    `<style>text{font-family:Arial,sans-serif}.title{font-size:22px;font-weight:700;fill:${colors.text}}.subtitle{font-size:12px;fill:${colors.secondary}}.node-kind{font-size:11px;font-weight:600;fill:${colors.secondary}}.node-name{font-size:14px;font-weight:600;fill:${colors.text}}.node-meta,.edge-label,.legend-text{font-size:11px;fill:${colors.secondary}}.node-name-bg{fill:${colors.panel}}.empty{font-size:14px;fill:${colors.secondary}}</style>`,
    `<rect width="100%" height="100%" fill="${colors.background}"/>`,
    svgText(input.title, padding, 36, 'title', width - padding * 2),
    svgText(`${input.subtitle}${input.stale ? ' · Last valid configuration' : ''}`, padding, 62, 'subtitle', width - padding * 2),
    `<g transform="${graphTransform}">`,
  ]

  for (const edge of input.graph.edges) {
    const source = positions.get(edge.source)
    const target = positions.get(edge.target)
    if (!source || !target) continue
    const x1 = source.position.x + NODE_WIDTH / 2
    const y1 = source.position.y + source.height / 2
    const x2 = target.position.x + NODE_WIDTH / 2
    const y2 = target.position.y + target.height / 2
    const middleY = (y1 + y2) / 2
    const color = relationshipColors[edge.type]
    parts.push(`<path class="relationship ${edge.type}" data-relationship-id="${escapeXml(edge.id)}" d="M ${number(x1)} ${number(y1)} C ${number(x1)} ${number(middleY)}, ${number(x2)} ${number(middleY)}, ${number(x2)} ${number(y2)}" fill="none" stroke="${color}" stroke-width="1.5"${edge.type === 'unresolved' ? ' stroke-dasharray="5 4"' : ''}/>`)
    parts.push(`<rect x="${number((x1 + x2) / 2 - 34)}" y="${number(middleY - 10)}" width="68" height="17" rx="4" fill="${colors.panel}"/>`)
    parts.push(svgText(edge.type, (x1 + x2) / 2 - 29, middleY + 2, 'edge-label'))
  }

  for (const { node, position, height } of positioned) {
    const categoryColor = node.category === 'network' ? '#18a6ba' : node.category === 'workload' ? '#6f9ff8' : node.category === 'storage' ? '#d89b5b' : node.category === 'security' ? '#b697e6' : node.category === 'configuration' ? '#d7b85c' : colors.border
    parts.push(`<g data-resource-id="${escapeXml(node.id)}">`)
    parts.push(`<title>${escapeXml(`${node.kind} ${node.name} — ${nodeLabel(node)}`)}</title>`)
    parts.push(`<rect x="${number(position.x)}" y="${number(position.y)}" width="${NODE_WIDTH}" height="${height}" rx="8" fill="${colors.panel}" stroke="${categoryColor}" stroke-width="1.5"${node.provenance === 'expected' ? ' stroke-dasharray="6 4"' : ''}/>`)
    parts.push(svgText(`${node.kind} · ${node.provenance}`, position.x + 14, position.y + 24, 'node-kind', NODE_WIDTH - 28))
    parts.push(svgText(node.name, position.x + 14, position.y + 50, 'node-name', NODE_WIDTH - 28))
    parts.push(svgText(`${nodeLabel(node)}${node.replicas !== undefined ? ` · ${node.replicas} replicas` : ''}`, position.x + 14, position.y + 72, 'node-meta', NODE_WIDTH - 28))
    parts.push('</g>')
  }
  parts.push('</g>')

  if (positioned.length === 0) parts.push(svgText('No resources to display', padding, headerHeight + 24, 'empty'))
  const legendY = height - 42
  parts.push(`<rect x="16" y="${legendY - 24}" width="${width - 32}" height="40" rx="6" fill="${colors.legend}"/>`)
  parts.push(`<rect x="${padding}" y="${legendY - 10}" width="22" height="14" rx="3" fill="${colors.panel}" stroke="${colors.border}"/>`)
  parts.push(svgText('Declared', padding + 30, legendY + 2, 'legend-text'))
  parts.push(`<rect x="${padding + 104}" y="${legendY - 10}" width="22" height="14" rx="3" fill="${colors.panel}" stroke="${colors.border}" stroke-dasharray="4 3"/>`)
  parts.push(svgText('Expected', padding + 134, legendY + 2, 'legend-text'))
  types.forEach((type, index) => {
    const x = padding + 234 + index * 140
    parts.push(`<path d="M ${x} ${legendY - 3} h 24" stroke="${relationshipColors[type]}" stroke-width="2"${type === 'unresolved' ? ' stroke-dasharray="4 3"' : ''}/>`)
    parts.push(svgText(`${type} relationship`, x + 32, legendY + 2, 'legend-text'))
  })
  parts.push('</svg>')
  return { svg: parts.join(''), width, height }
}

export async function createDiagram(input: DiagramInput): Promise<DiagramDocument> {
  const positions = { ...input.positions }
  if (input.graph.nodes.some((node) => !positions[node.id])) {
    const layout = runLayout({
      nodes: input.graph.nodes,
      edges: input.graph.edges.map(({ id, source, target }) => ({ id, source, target })),
    })
    const calculated = await layout.promise
    for (const [id, position] of Object.entries(calculated)) {
      if (!positions[id]) positions[id] = position
    }
  }
  return buildDiagramSvg({ ...input, positions })
}
