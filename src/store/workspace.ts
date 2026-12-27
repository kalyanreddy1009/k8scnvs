// SPDX-License-Identifier: AGPL-3.0-only
import { create } from 'zustand'
import { analyzeManifestSet, summarizeConfigurationChange } from '../core'
import type { AnalysisResult, ConfigurationChangeSummary, Diagnostic, ManifestSource, ResourceGraph } from '../core'
import { ProjectPersistenceError, ProjectRepository } from '../persistence/projectRepository'
import type { ProjectSummary, StoredProject } from '../persistence/projectRepository'
import { sourceMayContainSecret } from '../persistence/secrets'
import { AnalysisWorkerClient } from '../workers/analysisClient'
import { DEFAULT_VIEW_MODE } from '../core/viewModes'
import type { GraphViewMode } from '../core/viewModes'

export const DEFAULT_FILE_NAME = 'manifests/app.yaml'
export const DEFAULT_SOURCE = `# Storefront configuration. Try changing the replica count to see the expected Pods update.
apiVersion: apps/v1
kind: Deployment
metadata:
  name: storefront
  namespace: boutique
  labels:
    app: storefront
spec:
  replicas: 3
  selector:
    matchLabels:
      app: storefront
  template:
    metadata:
      labels:
        app: storefront
        tier: web
    spec:
      containers:
        - name: storefront
          image: nginx:1.27.3-alpine
          ports:
            - name: http
              containerPort: 80
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
            limits:
              cpu: 500m
              memory: 256Mi
        - name: session-cache
          image: redis:7.4.1-alpine
          ports:
            - name: redis
              containerPort: 6379
          resources:
            requests:
              cpu: 50m
              memory: 64Mi
            limits:
              cpu: 250m
              memory: 128Mi
---
apiVersion: v1
kind: Service
metadata:
  name: storefront
  namespace: boutique
spec:
  type: ClusterIP
  selector:
    app: storefront
  ports:
    - name: http
      port: 80
      targetPort: 80
`

export const EMPTY_GRAPH: ResourceGraph = { nodes: [], edges: [], diagnostics: [] }
export type LayoutPositions = Record<string, { x: number; y: number }>
export type PersistenceStatus = 'disabled' | 'loading' | 'saving' | 'saved' | 'not-saved' | 'error' | 'conflict' | 'unavailable'

export interface RevealRequest {
  line: number
  column: number
  sequence: number
}

export interface WorkspaceFile {
  id: string
  name: string
  source: string
  savedSource: string
  revision: number
  containsSecret: boolean
  secretSourceOmitted?: boolean
}

export interface WorkspaceVariant {
  id: string
  name: string
  activeFileId: string
  files: WorkspaceFile[]
  layout: LayoutPositions
  layoutRevision: number
}

/** One variant's files as they were before an import, kept in memory only. */
export interface FilesSnapshot {
  projectId: string
  variantId: string
  files: WorkspaceFile[]
  activeFileId: string
  layout: LayoutPositions
}

interface WorkspaceState {
  projectId: string
  projectName: string
  projectRevision: number
  workspaceRevision: number
  secretPersistenceOptIn: boolean
  viewMode: GraphViewMode
  variants: WorkspaceVariant[]
  activeVariantId: string
  files: WorkspaceFile[]
  activeFileId: string
  layout: LayoutPositions
  fileName: string
  source: string
  savedSource: string
  dirty: boolean
  layoutResetSequence: number
  currentAnalysis: AnalysisResult | null
  lastValidAnalysis: AnalysisResult | null
  changeSummary: ConfigurationChangeSummary | null
  schemaDiagnostics: Diagnostic[]
  schemaStatus: 'idle' | 'loading' | 'ready' | 'error'
  selectedNodeId: string | null
  selectedEdgeId: string | null
  revealRequest: RevealRequest
  /** Goes up each time a resource is chosen, including one that is already selected. */
  selectionSequence: number
  persistenceStatus: PersistenceStatus
  persistenceError: string | null
  availableProjects: ProjectSummary[]
  setSource: (source: string) => void
  addFile: (fileName: string, source?: string) => void
  /** Deletes a file and its resources. The last remaining file is kept. */
  removeFile: (fileId: string) => void
  /** Returns a message to show when the name is refused, or null when the file was renamed. */
  renameFile: (fileId: string, name: string) => string | null
  activateFile: (fileId: string) => void
  importSource: (fileName: string, source: string) => void
  importFiles: (files: ManifestSource[]) => void
  /** Puts back the files an import replaced. Does nothing if that variant is no longer open. */
  restoreFiles: (snapshot: FilesSnapshot) => void
  commitRenderedFiles: (input: { variantId?: string; name: string; files: ManifestSource[]; allowEmpty?: boolean }) => string | null
  analyzeNow: () => void
  markSaved: () => void
  selectNode: (nodeId: string | null) => void
  selectEdge: (edgeId: string | null) => void
  clearSelection: () => void
  revealLocation: (line: number, column?: number, resourceId?: string, fileName?: string) => void
  createVariant: (name: string) => void
  activateVariant: (variantId: string) => void
  saveLayout: (layout: LayoutPositions, options?: { automatic?: boolean }) => void
  renameProject: (name: string) => void
  setViewMode: (viewMode: GraphViewMode) => void
  initializePersistence: () => Promise<void>
  persistNow: () => Promise<boolean>
  createProject: (name: string) => Promise<void>
  openProject: (id: string) => Promise<void>
  deleteProject: (id: string) => Promise<void>
  setSecretPersistenceOptIn: (enabled: boolean) => Promise<void>
}

interface WorkspaceOptions {
  persistence?: boolean
  schema?: boolean
  workers?: boolean
}

let entitySequence = 0
function createId(prefix: string): string {
  entitySequence += 1
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${entitySequence}`}`
}

function createFile(name: string, source: string): WorkspaceFile {
  return {
    id: createId('file'), name, source, savedSource: source, revision: 0,
    containsSecret: sourceMayContainSecret(source),
  }
}

const MAX_FILE_NAME_LENGTH = 200

const NEW_FILE_SOURCE = '# New manifest\n'

/** True for an empty file or an untouched new one. Commented-out YAML counts as someone's work. */
export function isBlankYaml(source: string): boolean {
  const text = source.trim()
  return text === '' || text === NEW_FILE_SOURCE.trim()
}

function fileNameProblem(name: string, otherNames: string[]): string | null {
  if (!name) return 'Enter a file name.'
  if (name.length > MAX_FILE_NAME_LENGTH) return `Use a file name of ${MAX_FILE_NAME_LENGTH} characters or fewer.`
  if (!/\.ya?ml$/i.test(name)) return 'End the file name with .yaml or .yml.'
  const unsafe = /[\\\p{Cc}]/u.test(name) || name.split('/').some((segment) => ['', '.', '..'].includes(segment))
  if (unsafe) return 'Use a simple path such as manifests/app.yaml.'
  const taken = otherNames.some((other) => other.toLowerCase() === name.toLowerCase())
  return taken ? 'Another file already has that name.' : null
}

function activeFields(files: WorkspaceFile[], activeFileId: string, variants?: WorkspaceVariant[]) {
  const active = files.find((file) => file.id === activeFileId) ?? files[0]!
  const dirtyFiles = variants ? variants.flatMap((variant) => variant.files) : files
  return {
    activeFileId: active.id,
    fileName: active.name,
    source: active.source,
    savedSource: active.savedSource,
    dirty: dirtyFiles.some((file) => file.source !== file.savedSource),
  }
}

function analysisFailure(error: unknown): AnalysisResult {
  const diagnostic: Diagnostic = {
    id: 'workspace-analysis-error',
    severity: 'error',
    message: error instanceof Error ? `Analysis failed: ${error.message}` : 'Analysis failed for an unknown reason.',
  }
  return {
    valid: false, resources: [], graph: { nodes: [], edges: [], diagnostics: [diagnostic] },
    diagnostics: [diagnostic], documents: [],
  }
}

function runAnalysis(files: ManifestSource[], previous?: AnalysisResult): AnalysisResult {
  try {
    return analyzeManifestSet(files, previous)
  } catch (error) {
    return analysisFailure(error)
  }
}

function analysisForVariant(variant: WorkspaceVariant): AnalysisResult {
  return runAnalysis(variant.files.map((file) => ({ fileName: file.name, source: file.source })))
}

/** Above this many characters a variant is analysed in the worker, so showing it does not freeze the page. */
export const LARGE_SOURCE_CHARS = 256 * 1024

function analysesInWorker(files: readonly { source: string }[], workers: boolean): boolean {
  const characters = files.reduce((total, file) => total + file.source.length, 0)
  return workers && characters > LARGE_SOURCE_CHARS
}

export function toStoredProject(state: WorkspaceState): StoredProject {
  const now = new Date().toISOString()
  return {
    schemaVersion: 2,
    id: state.projectId,
    name: state.projectName,
    revision: state.projectRevision,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    secretPersistenceOptIn: state.secretPersistenceOptIn,
    activeVariantId: state.activeVariantId,
    viewMode: state.viewMode,
    variants: state.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      activeFileId: variant.activeFileId,
      layout: { ...variant.layout },
      layoutRevision: variant.layoutRevision,
      files: variant.files.map((file) => ({ ...file })),
    })),
  }
}

function editingFingerprint(state: WorkspaceState): string {
  return JSON.stringify({
    projectId: state.projectId,
    projectName: state.projectName,
    activeVariantId: state.activeVariantId,
    secretPersistenceOptIn: state.secretPersistenceOptIn,
    variants: state.variants.map((variant) => ({
      id: variant.id,
      activeFileId: variant.activeFileId,
      layoutRevision: variant.layoutRevision,
      files: variant.files.map((file) => ({
        id: file.id,
        name: file.name,
        source: file.source,
        revision: file.revision,
      })),
    })),
  })
}

function hydrateProject(project: StoredProject, workers: boolean) {
  const variants = project.variants.map((variant) => ({
    ...variant,
    layout: { ...variant.layout },
    layoutRevision: variant.layoutRevision ?? 0,
    files: variant.files.map((file) => {
      const source = file.source ?? ''
      return {
        ...file,
        source,
        // Stored text is saved text. The stored savedSource is from before that save.
        savedSource: source,
        containsSecret: file.containsSecret || sourceMayContainSecret(source),
      }
    }),
  }))
  const activeVariant = variants.find((variant) => variant.id === project.activeVariantId) ?? variants[0]
  if (!activeVariant || activeVariant.files.length === 0) throw new Error('Saved project has no readable variant files.')
  // A null analysis tells the caller to analyse in the worker.
  const analysis = analysesInWorker(activeVariant.files, workers) ? null : analysisForVariant(activeVariant)
  return {
    projectId: project.id,
    projectName: project.name,
    projectRevision: project.revision,
    workspaceRevision: 0,
    secretPersistenceOptIn: project.secretPersistenceOptIn,
    viewMode: (project.viewMode as string) === 'design' ? 'application' : project.viewMode,
    variants,
    activeVariantId: activeVariant.id,
    files: activeVariant.files,
    layout: { ...activeVariant.layout },
    ...activeFields(activeVariant.files, activeVariant.activeFileId, variants),
    currentAnalysis: analysis,
    lastValidAnalysis: analysis && (analysis.valid || analysis.graph.nodes.length > 0) ? analysis : null,
    changeSummary: null,
    schemaDiagnostics: [],
    schemaStatus: 'idle' as const,
    selectedNodeId: null,
    selectedEdgeId: null,
  }
}

export function selectDisplayedGraph(state: { lastValidAnalysis: AnalysisResult | null }): ResourceGraph {
  return state.lastValidAnalysis?.graph ?? EMPTY_GRAPH
}

export function selectShowingLastValid(state: {
  currentAnalysis: AnalysisResult | null
  lastValidAnalysis: AnalysisResult | null
}): boolean {
  return state.currentAnalysis !== null && !state.currentAnalysis.valid && (state.lastValidAnalysis?.graph.nodes.length ?? 0) > 0
}

export function selectNotSavedSecretFiles(state: {
  files: WorkspaceFile[]
  variants?: WorkspaceVariant[]
  secretPersistenceOptIn: boolean
}): WorkspaceFile[] {
  if (state.secretPersistenceOptIn) return []
  const files = state.variants ? state.variants.flatMap((variant) => variant.files) : state.files
  return files.filter((file) => file.containsSecret)
}

function errorStatus(error: unknown): Pick<WorkspaceState, 'persistenceStatus' | 'persistenceError'> {
  const kind = error instanceof ProjectPersistenceError ? error.kind : 'unknown'
  return {
    persistenceStatus: kind === 'conflict' ? 'conflict' : kind === 'unavailable' || kind === 'blocked' ? 'unavailable' : 'error',
    persistenceError: error instanceof Error ? error.message : 'Project storage failed; in-memory changes were not saved.',
  }
}

export function createWorkspaceStore(
  initialSource = DEFAULT_SOURCE,
  initialFileName = DEFAULT_FILE_NAME,
  options: WorkspaceOptions = {},
) {
  const initialFile = createFile(initialFileName, initialSource)
  const initialVariant: WorkspaceVariant = {
    id: 'base', name: 'Base', activeFileId: initialFile.id, files: [initialFile], layout: {}, layoutRevision: 0,
  }
  const initialAnalysis = runAnalysis([{ fileName: initialFileName, source: initialSource }])
  const repository = new ProjectRepository()
  const analysisWorker = new AnalysisWorkerClient()
  let queue: Promise<unknown> = Promise.resolve()
  let schemaSequence = 0
  /** The files array of the job running in the worker, so an unchanged request is not started twice. */
  let runningFiles: WorkspaceFile[] | null = null
  let preserveRenderedSummary = false
  const workersEnabled = (): boolean => options.workers === true && typeof Worker !== 'undefined'

  const store = create<WorkspaceState>()((set, get) => {
    const enqueue = <T,>(operation: () => Promise<T>): Promise<T> => {
      const result = queue.then(operation, operation)
      queue = result.catch(() => undefined)
      return result
    }

    /** Drops a running analysis, so its answer cannot land on files it was not made from. */
    const dropRunningAnalysis = () => {
      analysisWorker.cancel()
      schemaSequence += 1
      runningFiles = null
    }

    const refreshSchemas = () => {
      if (!options.schema) return
      const sequence = ++schemaSequence
      const files = get().files.map((file) => ({ fileName: file.name, source: file.source }))
      set({ schemaStatus: 'loading' })
      void Promise.all(files.map(async (file) => {
        const { validateManifestSchemas } = await import('../schema/schema')
        return validateManifestSchemas(file.source, file.fileName)
      })).then((diagnostics) => {
        if (sequence !== schemaSequence) return
        set({ schemaDiagnostics: diagnostics.flat(), schemaStatus: 'ready' })
      }).catch((error: unknown) => {
        if (sequence !== schemaSequence) return
        set({
          schemaStatus: 'error',
          schemaDiagnostics: [{
            id: 'schema-loader-error', severity: 'warning',
            message: `Schema validation could not run: ${error instanceof Error ? error.message : 'unknown error'}`,
          }],
        })
      })
    }

    const persistNow = (): Promise<boolean> => {
      if (!options.persistence) return Promise.resolve(false)
      return enqueue(async () => {
        const snapshot = get()
        const workspaceRevision = snapshot.workspaceRevision
        set({ persistenceStatus: 'saving', persistenceError: null })
        try {
          const saved = await repository.saveProject(toStoredProject(snapshot), snapshot.projectRevision)
          set((state) => {
            if (state.projectId !== saved.id || state.projectRevision !== snapshot.projectRevision) return {}
            const notSaved = selectNotSavedSecretFiles(state).length > 0
            const cleanSave = state.workspaceRevision === workspaceRevision
            const variants = cleanSave
              ? state.variants.map((variant) => {
                  const savedVariant = saved.variants.find((candidate) => candidate.id === variant.id)
                  return {
                    ...variant,
                    files: variant.files.map((file) => {
                      const savedFile = savedVariant?.files.find((candidate) => candidate.id === file.id)
                      return savedFile?.source !== undefined ? { ...file, savedSource: file.source } : file
                    }),
                  }
                })
              : state.variants
            const activeVariant = variants.find((variant) => variant.id === state.activeVariantId)
            const files = activeVariant?.files ?? state.files
            return {
              variants,
              files,
              ...(cleanSave ? activeFields(files, state.activeFileId, variants) : {}),
              projectRevision: saved.revision,
              persistenceStatus: cleanSave ? notSaved ? 'not-saved' : 'saved' : 'saving',
              availableProjects: [
                ...state.availableProjects.filter((project) => project.id !== saved.id),
                { id: saved.id, name: saved.name, revision: saved.revision, updatedAt: saved.updatedAt, lastOpenedAt: saved.lastOpenedAt },
              ],
            }
          })
          return true
        } catch (error) {
          set(errorStatus(error))
          return false
        }
      })
    }

    const freshProject = (name: string) => {
      const file = createFile(DEFAULT_FILE_NAME, NEW_FILE_SOURCE)
      const variant: WorkspaceVariant = { id: 'base', name: 'Base', activeFileId: file.id, files: [file], layout: {}, layoutRevision: 0 }
      const deferred = analysesInWorker(variant.files, workersEnabled())
      const analysis = deferred ? null : analysisForVariant(variant)
      dropRunningAnalysis()
      set((state) => ({
        projectId: createId('project'), projectName: name.trim() || 'Untitled project', projectRevision: 0,
        workspaceRevision: 0, secretPersistenceOptIn: false, viewMode: DEFAULT_VIEW_MODE,
        variants: [variant], activeVariantId: 'base', files: variant.files, layout: {},
        ...activeFields(variant.files, file.id, [variant]), layoutResetSequence: state.layoutResetSequence + 1,
        currentAnalysis: analysis, lastValidAnalysis: null, changeSummary: null,
        selectedNodeId: null, selectedEdgeId: null, persistenceStatus: 'saving', persistenceError: null,
      }))
      if (deferred) get().analyzeNow()
    }

    return {
      projectId: createId('project'),
      projectName: initialFileName === DEFAULT_FILE_NAME && initialSource === DEFAULT_SOURCE ? 'Boutique storefront' : 'Local project',
      projectRevision: 0,
      workspaceRevision: 0,
      secretPersistenceOptIn: false,
      viewMode: DEFAULT_VIEW_MODE,
      variants: [initialVariant],
      activeVariantId: 'base',
      files: [initialFile],
      layout: {},
      ...activeFields([initialFile], initialFile.id, [initialVariant]),
      layoutResetSequence: 0,
      currentAnalysis: initialAnalysis,
      lastValidAnalysis: initialAnalysis.valid ? initialAnalysis : null,
      changeSummary: null,
      schemaDiagnostics: [],
      schemaStatus: 'idle' as const,
      selectedNodeId: null,
      selectedEdgeId: null,
      revealRequest: { line: 1, column: 1, sequence: 0 },
      selectionSequence: 0,
      persistenceStatus: options.persistence ? 'loading' : 'disabled',
      persistenceError: null,
      availableProjects: [],

      setSource: (source) => {
        preserveRenderedSummary = false
        set((state) => {
          const files = state.files.map((file) => file.id === state.activeFileId ? {
            ...file, source, revision: file.revision + 1,
            containsSecret: sourceMayContainSecret(source), secretSourceOmitted: false,
          } : file)
          const variants = state.variants.map((variant) => variant.id === state.activeVariantId ? { ...variant, files } : variant)
          return { files, variants, ...activeFields(files, state.activeFileId, variants), workspaceRevision: state.workspaceRevision + 1 }
        })
      },

      addFile: (fileName, source = NEW_FILE_SOURCE) => {
        if (!get().files.some((file) => file.name === fileName)) dropRunningAnalysis()
        set((state) => {
          const existing = state.files.find((file) => file.name === fileName)
          if (existing) return { ...activeFields(state.files, existing.id, state.variants), workspaceRevision: state.workspaceRevision + 1 }
          const files = [...state.files, createFile(fileName, source)]
          const activeFileId = files.at(-1)!.id
          const variants = state.variants.map((variant) => variant.id === state.activeVariantId
            ? { ...variant, files, activeFileId } : variant)
          return { files, variants, ...activeFields(files, activeFileId, variants), workspaceRevision: state.workspaceRevision + 1 }
        })
      },

      removeFile: (fileId) => {
        const { files: current } = get()
        const index = current.findIndex((file) => file.id === fileId)
        if (index === -1 || current.length === 1) return
        preserveRenderedSummary = false
        dropRunningAnalysis()
        set((state) => {
          const files = state.files.filter((file) => file.id !== fileId)
          const activeFileId = state.activeFileId === fileId ? files[Math.max(0, index - 1)]!.id : state.activeFileId
          const variants = state.variants.map((variant) => variant.id === state.activeVariantId
            ? { ...variant, files, activeFileId } : variant)
          return {
            files, variants, ...activeFields(files, activeFileId, variants),
            selectedNodeId: null, selectedEdgeId: null, workspaceRevision: state.workspaceRevision + 1,
          }
        })
        get().analyzeNow()
      },

      renameFile: (fileId, requestedName) => {
        const name = requestedName.trim()
        const { files: current } = get()
        const file = current.find((candidate) => candidate.id === fileId)
        if (!file || file.name === name) return null
        const problem = fileNameProblem(name, current.filter((other) => other.id !== fileId).map((other) => other.name))
        if (problem) return problem
        set((state) => {
          const files = state.files.map((candidate) => candidate.id === fileId
            ? { ...candidate, name, revision: candidate.revision + 1 } : candidate)
          const variants = state.variants.map((variant) => variant.id === state.activeVariantId ? { ...variant, files } : variant)
          return { files, variants, ...activeFields(files, state.activeFileId, variants), workspaceRevision: state.workspaceRevision + 1 }
        })
        get().analyzeNow()
        return null
      },

      activateFile: (fileId) => set((state) => {
        if (!state.files.some((file) => file.id === fileId)) return {}
        const variants = state.variants.map((variant) => variant.id === state.activeVariantId
          ? { ...variant, activeFileId: fileId } : variant)
        return { variants, ...activeFields(state.files, fileId, variants), workspaceRevision: state.workspaceRevision + 1 }
      }),

      importSource: (fileName, source) => get().importFiles([{ fileName, source }]),

      importFiles: (inputs) => {
        preserveRenderedSummary = false
        dropRunningAnalysis()
        return set((state) => {
          if (inputs.length === 0) return {}
          const files = inputs.map((input) => createFile(input.fileName, input.source))
          const activeFileId = files[0]!.id
          const variants = state.variants.map((variant) => variant.id === state.activeVariantId
            ? { ...variant, files, activeFileId, layout: {} } : variant)
          return {
            files, variants, layout: {}, ...activeFields(files, activeFileId, variants),
            layoutResetSequence: state.layoutResetSequence + 1, workspaceRevision: state.workspaceRevision + 1,
            currentAnalysis: null, lastValidAnalysis: null, changeSummary: null, selectedNodeId: null, selectedEdgeId: null,
            schemaDiagnostics: [], schemaStatus: 'idle' as const,
          }
        })
      },

      restoreFiles: (snapshot) => {
        const { projectId, activeVariantId } = get()
        if (projectId !== snapshot.projectId || activeVariantId !== snapshot.variantId) return
        preserveRenderedSummary = false
        dropRunningAnalysis()
        set((state) => {
          const { files, activeFileId, layout } = snapshot
          const variants = state.variants.map((variant) => variant.id === snapshot.variantId
            ? { ...variant, files, activeFileId, layout, layoutRevision: (variant.layoutRevision ?? 0) + 1 } : variant)
          return {
            files, variants, layout, ...activeFields(files, activeFileId, variants),
            layoutResetSequence: state.layoutResetSequence + 1, workspaceRevision: state.workspaceRevision + 1,
            currentAnalysis: null, lastValidAnalysis: null, changeSummary: null, selectedNodeId: null, selectedEdgeId: null,
            schemaDiagnostics: [], schemaStatus: 'idle' as const,
          }
        })
        get().analyzeNow()
      },

      commitRenderedFiles: (input) => {
        if (input.files.length === 0) return null
        const analysis = runAnalysis(input.files)
        if (!analysis.valid || (!input.allowEmpty && analysis.resources.length === 0)) return null
        const id = input.variantId ?? createId('variant')
        let committed = false
        set((state) => {
          const existing = state.variants.find((variant) => variant.id === id)
          if (input.variantId && !existing) return {}
          const files = input.files.map((file) => createFile(file.fileName, file.source))
          const activeFileId = files[0]!.id
          const previous = existing ? analysisForVariant(existing) : undefined
          const variant: WorkspaceVariant = {
            id,
            name: input.name.trim() || `Rendered variant ${state.variants.length + 1}`,
            activeFileId,
            files,
            layout: existing?.layout ?? {},
            layoutRevision: existing?.layoutRevision ?? 0,
          }
          const variants = existing
            ? state.variants.map((candidate) => candidate.id === id ? variant : candidate)
            : [...state.variants, variant]
          committed = true
          return {
            variants,
            activeVariantId: id,
            files,
            layout: { ...variant.layout },
            ...activeFields(files, activeFileId, variants),
            layoutResetSequence: state.layoutResetSequence + (existing ? 0 : 1),
            workspaceRevision: state.workspaceRevision + 1,
            currentAnalysis: analysis,
            lastValidAnalysis: analysis,
            changeSummary: summarizeConfigurationChange(previous, analysis),
            selectedNodeId: null,
            selectedEdgeId: null,
            schemaDiagnostics: [],
            schemaStatus: 'idle' as const,
          }
        })
        if (!committed) return null
        preserveRenderedSummary = true
        dropRunningAnalysis()
        return id
      },

      analyzeNow: () => {
        const preserveSummary = preserveRenderedSummary
        preserveRenderedSummary = false
        const files = get().files.map((file) => ({ fileName: file.name, source: file.source }))
        const previous = get().lastValidAnalysis ?? undefined
        const commit = (analysis: AnalysisResult) => set((state) => ({
          currentAnalysis: analysis,
          lastValidAnalysis: analysis.valid || analysis.graph.nodes.length > 0 ? analysis : null,
          changeSummary: preserveSummary ? state.changeSummary : summarizeConfigurationChange(previous, analysis),
          selectedNodeId: analysis.graph.nodes.some((node) => node.id === state.selectedNodeId) ? state.selectedNodeId : null,
          selectedEdgeId: analysis.graph.edges.some((edge) => edge.id === state.selectedEdgeId) ? state.selectedEdgeId : null,
        }))

        if (options.workers && typeof Worker !== 'undefined') {
          const current = get().files
          if (runningFiles !== null && runningFiles === current) return
          const sequence = ++schemaSequence
          runningFiles = current
          set({ schemaStatus: options.schema ? 'loading' : 'idle' })
          void analysisWorker.analyze(files, previous, options.schema === true, (analysis) => {
            if (sequence === schemaSequence) commit(analysis)
          }).then((schemaDiagnostics) => {
            if (sequence !== schemaSequence) return
            runningFiles = null
            set({ schemaDiagnostics, schemaStatus: options.schema ? 'ready' : 'idle' })
          }).catch(() => {
            if (sequence !== schemaSequence) return
            runningFiles = null
            commit(runAnalysis(files, previous))
            refreshSchemas()
          })
          return
        }

        commit(runAnalysis(files, previous))
        refreshSchemas()
      },

      markSaved: () => set((state) => {
        const files = state.files.map((file) => file.id === state.activeFileId ? { ...file, savedSource: file.source } : file)
        const variants = state.variants.map((variant) => variant.id === state.activeVariantId ? { ...variant, files } : variant)
        return { files, variants, ...activeFields(files, state.activeFileId, variants), workspaceRevision: state.workspaceRevision + 1 }
      }),

      selectNode: (nodeId) => set((state) => {
        if (nodeId === null) return { selectedNodeId: null, selectedEdgeId: null }
        const node = selectDisplayedGraph(state).nodes.find((candidate) => candidate.id === nodeId)
        const sourceFile = node?.source ? state.files.find((file) => file.name === node.source?.file) : undefined
        return {
          ...(sourceFile ? activeFields(state.files, sourceFile.id, state.variants) : {}),
          selectedNodeId: nodeId, selectedEdgeId: null, selectionSequence: state.selectionSequence + 1,
          revealRequest: node?.source ? {
            line: node.source.line, column: node.source.column, sequence: state.revealRequest.sequence + 1,
          } : state.revealRequest,
        }
      }),

      selectEdge: (edgeId) => set({ selectedNodeId: null, selectedEdgeId: edgeId }),
      clearSelection: () => set({ selectedNodeId: null, selectedEdgeId: null }),

      revealLocation: (line, column = 1, resourceId, fileName) => set((state) => {
        const node = resourceId ? selectDisplayedGraph(state).nodes.find((candidate) =>
          candidate.id === resourceId || candidate.resourceId === resourceId) : undefined
        const sourceFile = state.files.find((file) => file.name === (fileName ?? node?.source?.file))
        return {
          ...(sourceFile ? activeFields(state.files, sourceFile.id, state.variants) : {}),
          selectedNodeId: node?.id ?? state.selectedNodeId,
          selectedEdgeId: node ? null : state.selectedEdgeId,
          selectionSequence: node ? state.selectionSequence + 1 : state.selectionSequence,
          revealRequest: { line: Math.max(1, line), column: Math.max(1, column), sequence: state.revealRequest.sequence + 1 },
        }
      }),

      createVariant: (name) => {
        dropRunningAnalysis()
        set((state) => {
          const id = createId('variant')
          const variant: WorkspaceVariant = {
            id, name: name.trim() || `Variant ${state.variants.length + 1}`,
            activeFileId: state.activeFileId,
            files: state.files.map((file) => ({ ...file })),
            layout: { ...state.layout },
            layoutRevision: state.variants.find((variant) => variant.id === state.activeVariantId)?.layoutRevision ?? 0,
          }
          return {
            variants: [...state.variants, variant], activeVariantId: id,
            layoutResetSequence: state.layoutResetSequence + 1,
            selectedNodeId: null, selectedEdgeId: null, workspaceRevision: state.workspaceRevision + 1,
          }
        })
      },

      activateVariant: (variantId) => {
        if (variantId !== get().activeVariantId) preserveRenderedSummary = false
        const target = get().variants.find((candidate) => candidate.id === variantId)
        const changesVariant = target !== undefined && target.id !== get().activeVariantId
        if (changesVariant) dropRunningAnalysis()
        const deferred = changesVariant && analysesInWorker(target.files, workersEnabled())
        set((state) => {
          const variant = state.variants.find((candidate) => candidate.id === variantId)
          if (!variant || variant.id === state.activeVariantId) return {}
          const analysis = deferred ? null : analysisForVariant(variant)
          return {
            activeVariantId: variant.id, files: variant.files, layout: { ...variant.layout },
            ...activeFields(variant.files, variant.activeFileId, state.variants),
            currentAnalysis: analysis,
            lastValidAnalysis: analysis && (analysis.valid || analysis.graph.nodes.length > 0) ? analysis : null,
            changeSummary: analysis ? summarizeConfigurationChange(state.lastValidAnalysis ?? undefined, analysis) : null,
            layoutResetSequence: state.layoutResetSequence + 1,
            selectedNodeId: null, selectedEdgeId: null, workspaceRevision: state.workspaceRevision + 1,
          }
        })
        if (deferred) get().analyzeNow()
      },

      saveLayout: (layout, options) => set((state) => {
        const currentKeys = Object.keys(state.layout)
        const nextKeys = Object.keys(layout)
        const unchanged = currentKeys.length === nextKeys.length && nextKeys.every((id) => {
          const current = state.layout[id]
          const next = layout[id]
          return current?.x === next.x && current.y === next.y
        })
        if (unchanged) return {}
        return {
          layout,
          variants: state.variants.map((variant) => variant.id === state.activeVariantId ? {
            ...variant,
            layout,
            layoutRevision: (variant.layoutRevision ?? 0) + (options?.automatic ? 0 : 1),
          } : variant),
          workspaceRevision: state.workspaceRevision + 1,
        }
      }),

      renameProject: (name) => set((state) => ({
        projectName: name.trim() || 'Untitled project', workspaceRevision: state.workspaceRevision + 1,
      })),
      setViewMode: (viewMode) => set((state) => ({ viewMode, workspaceRevision: state.workspaceRevision + 1 })),

      initializePersistence: async () => {
        if (!options.persistence) return
        const initializationFingerprint = editingFingerprint(get())
        const initialViewMode = get().viewMode
        set({ persistenceStatus: 'loading', persistenceError: null })
        try {
          const projects = await repository.listProjects()
          const latest = [...projects].sort((left, right) => right.lastOpenedAt.localeCompare(left.lastOpenedAt))[0]
          if (!latest) {
            set({ availableProjects: projects })
            await persistNow()
            return
          }
          const project = await repository.getProject(latest.id)
          if (!project) throw new Error('The latest saved project could not be read.')
          if (editingFingerprint(get()) !== initializationFingerprint) {
            set({ availableProjects: projects, persistenceStatus: 'not-saved' })
            await persistNow()
            return
          }
          // Choosing a view is not an edit: keep the choice, but still open the saved project.
          const chosenViewMode = get().viewMode !== initialViewMode ? get().viewMode : null
          const hydrated = hydrateProject(project, workersEnabled())
          dropRunningAnalysis()
          set((state) => ({
            ...hydrated,
            ...(chosenViewMode ? { viewMode: chosenViewMode } : {}),
            layoutResetSequence: state.layoutResetSequence + 1,
            availableProjects: projects,
            persistenceStatus: 'saved',
            persistenceError: null,
          }))
          if (hydrated.currentAnalysis === null) get().analyzeNow()
          await repository.touchProject(project.id)
          set((state) => ({
            persistenceStatus: selectNotSavedSecretFiles(state).length > 0 ? 'not-saved' : 'saved',
          }))
          if (chosenViewMode) await persistNow()
        } catch (error) {
          set(errorStatus(error))
        }
      },
      persistNow,

      createProject: async (name) => {
        if (options.persistence && get().projectRevision >= 0 && await persistNow() === false) return
        freshProject(name)
        await persistNow()
      },

      openProject: async (id) => {
        if (options.persistence && id !== get().projectId && await persistNow() === false) return
        try {
          const project = await repository.getProject(id)
          if (!project) throw new Error('The selected project no longer exists.')
          const hydrated = hydrateProject(project, workersEnabled())
          dropRunningAnalysis()
          set((state) => ({
            ...hydrated, layoutResetSequence: state.layoutResetSequence + 1,
            persistenceStatus: 'saved', persistenceError: null,
          }))
          if (hydrated.currentAnalysis === null) get().analyzeNow()
          await repository.touchProject(id)
          set((state) => ({ persistenceStatus: selectNotSavedSecretFiles(state).length > 0 ? 'not-saved' : 'saved' }))
        } catch (error) {
          set(errorStatus(error))
        }
      },

      deleteProject: async (id) => {
        if (!options.persistence) return
        try {
          await repository.deleteProject(id)
          set((state) => ({ availableProjects: state.availableProjects.filter((project) => project.id !== id) }))
          if (get().projectId === id) {
            freshProject('Untitled project')
            await persistNow()
          }
        } catch (error) {
          set(errorStatus(error))
        }
      },

      setSecretPersistenceOptIn: async (enabled) => {
        const previous = get().secretPersistenceOptIn
        set((state) => ({
          secretPersistenceOptIn: enabled,
          workspaceRevision: state.workspaceRevision + 1,
          persistenceStatus: 'saving', persistenceError: null,
        }))
        const saved = await persistNow()
        if (!saved) set((state) => ({
          secretPersistenceOptIn: previous,
          workspaceRevision: state.workspaceRevision + 1,
        }))
      },
    }
  })

  return store
}

export const useWorkspaceStore = createWorkspaceStore(DEFAULT_SOURCE, DEFAULT_FILE_NAME, {
  persistence: import.meta.env.MODE !== 'test',
  schema: import.meta.env.MODE !== 'test',
  workers: import.meta.env.MODE !== 'test',
})
