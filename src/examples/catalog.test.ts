// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifestSet } from '../core'
import type { AnalysisResult, Diagnostic } from '../core'
import { sourceMayContainSecret } from '../persistence/secrets'
import { validateManifestSchemas } from '../schema/schema'
import { exampleProjects } from './catalog'
import type { ExampleProject } from './types'

const MAX_SUMMARY_LENGTH = 90
const MIN_GRAPH_NODES = 6
const MIN_RELATIONSHIPS = 5
// Compiling and loading the bundled schemas can exceed vitest's 5 s default on a loaded machine.
const SCHEMA_TEST_TIMEOUT_MS = 30000
const CORE_EXAMPLE_IDS = ['storefront', 'web-shop', 'event-pipeline', 'team-access']
const RELATIONSHIP_EXAMPLE_IDS = ['web-shop', 'event-pipeline', 'team-access']

function findProject(id: string): ExampleProject {
  const project = exampleProjects.find((item) => item.id === id)
  if (!project) throw new Error(`example ${id} is missing from the catalog`)
  return project
}

function analyze(project: ExampleProject): AnalysisResult {
  return analyzeManifestSet(project.files)
}

function isProblem(diagnostic: Diagnostic): boolean {
  return diagnostic.severity === 'error' || diagnostic.severity === 'warning'
}

async function schemaErrors(project: ExampleProject): Promise<Diagnostic[]> {
  const perFile = await Promise.all(
    project.files.map((file) => validateManifestSchemas(file.source, file.fileName)),
  )
  return perFile.flat().filter((diagnostic) => diagnostic.severity === 'error')
}

describe('example catalog shape', () => {
  it('gives every example a unique id and title', () => {
    const ids = exampleProjects.map((project) => project.id)
    const titles = exampleProjects.map((project) => project.title)

    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(titles).size).toBe(titles.length)
  })

  it('keeps every summary to one plain sentence of at most 90 characters', () => {
    for (const project of exampleProjects) {
      expect(project.summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH)
      expect(project.summary).not.toContain('\u2014')
    }
  })

  it('lists two to four teaching points for every example', () => {
    for (const project of exampleProjects) {
      expect(project.teaches.length).toBeGreaterThanOrEqual(2)
      expect(project.teaches.length).toBeLessThanOrEqual(4)
    }
  })

  it('uses unique file names within each example', () => {
    for (const project of exampleProjects) {
      const fileNames = project.files.map((file) => file.fileName)
      expect(new Set(fileNames).size).toBe(fileNames.length)
    }
  })

  it('contains no Secret resource, password, token or key in any file', () => {
    for (const project of exampleProjects) {
      for (const file of project.files) {
        expect(sourceMayContainSecret(file.source), `${project.id}/${file.fileName}`).toBe(false)
      }
    }
  })
})

describe('example projects analyse cleanly', () => {
  it.each(CORE_EXAMPLE_IDS)('%s is valid with no warnings, errors or unresolved references', (id) => {
    const result = analyze(findProject(id))

    expect(result.valid).toBe(true)
    expect(result.diagnostics.filter(isProblem)).toEqual([])
    expect(result.graph.diagnostics.filter(isProblem)).toEqual([])
    expect(result.graph.edges.filter((edge) => edge.type === 'unresolved')).toEqual([])
    expect(result.graph.nodes.length).toBeGreaterThanOrEqual(MIN_GRAPH_NODES)
  })

  it.each(CORE_EXAMPLE_IDS)('%s passes schema validation with no error diagnostics', async (id) => {
    await expect(schemaErrors(findProject(id))).resolves.toEqual([])
  }, SCHEMA_TEST_TIMEOUT_MS)

  it.each(RELATIONSHIP_EXAMPLE_IDS)('%s connects its resources with at least five relationships', (id) => {
    const result = analyze(findProject(id))

    expect(result.graph.edges.length).toBeGreaterThanOrEqual(MIN_RELATIONSHIPS)
  })
})

describe('find-the-bugs example', () => {
  it('is valid and reports the Service that matches no Pod', () => {
    const result = analyze(findProject('find-the-bugs'))

    expect(result.valid).toBe(true)
    expect(result.graph.diagnostics).toContainEqual(expect.objectContaining({
      severity: 'warning',
      resourceId: '/Service/practice/catalog',
      message: expect.stringContaining('matched no declared or expected Pods'),
    }))
  })

  it('reports the Ingress that points to a Service that does not exist', () => {
    const result = analyze(findProject('find-the-bugs'))

    expect(result.graph.edges).toContainEqual(expect.objectContaining({
      type: 'unresolved',
      source: 'networking.k8s.io/Ingress/practice/catalog-entry',
      target: expect.stringContaining('/Service/practice/catalog-api/'),
    }))
  })

  it('reports the ConfigMap that the Deployment mounts but nobody created', () => {
    const result = analyze(findProject('find-the-bugs'))

    expect(result.graph.edges).toContainEqual(expect.objectContaining({
      type: 'unresolved',
      source: 'apps/Deployment/practice/catalog',
      target: expect.stringContaining('/ConfigMap/practice/catalog-settings/'),
    }))
    expect(result.graph.diagnostics.filter(isProblem)).toHaveLength(3)
  })
})
