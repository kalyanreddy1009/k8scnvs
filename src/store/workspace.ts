import { create } from 'zustand'
import { analyzeManifestSet } from '../core'
import type {
  AnalysisResult,
  Diagnostic,
  ManifestSource,
  ResourceGraph,
} from '../core'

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

export const EMPTY_GRAPH: ResourceGraph = {
  nodes: [],
  edges: [],
  diagnostics: [],
}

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
}

interface WorkspaceState {
  files: WorkspaceFile[]
  activeFileId: string
  fileName: string
  source: string
  savedSource: string
  dirty: boolean
  layoutResetSequence: number
  currentAnalysis: AnalysisResult | null
  lastValidAnalysis: AnalysisResult | null
  selectedNodeId: string | null
  selectedEdgeId: string | null
  revealRequest: RevealRequest
  setSource: (source: string) => void
  addFile: (fileName: string, source?: string) => void
  activateFile: (fileId: string) => void
  importSource: (fileName: string, source: string) => void
  analyzeNow: () => void
  markSaved: () => void
  selectNode: (nodeId: string | null) => void
  selectEdge: (edgeId: string | null) => void
  clearSelection: () => void
  revealLocation: (
    line: number,
    column?: number,
    resourceId?: string,
    fileName?: string,
  ) => void
}

let fileSequence = 0
function createFile(name: string, source: string): WorkspaceFile {
  fileSequence += 1
  return { id: `file-${fileSequence}`, name, source, savedSource: source, revision: 0 }
}

function activeFields(files: WorkspaceFile[], activeFileId: string) {
  const active = files.find((file) => file.id === activeFileId) ?? files[0]!
  return {
    activeFileId: active.id,
    fileName: active.name,
    source: active.source,
    savedSource: active.savedSource,
    dirty: files.some((file) => file.source !== file.savedSource),
  }
}

function analysisFailure(error: unknown): AnalysisResult {
  const diagnostic: Diagnostic = {
    id: 'workspace-analysis-error',
    severity: 'error',
    message:
      error instanceof Error
        ? `Analysis failed: ${error.message}`
        : 'Analysis failed for an unknown reason.',
  }
  return {
    valid: false,
    resources: [],
    graph: { nodes: [], edges: [], diagnostics: [diagnostic] },
    diagnostics: [diagnostic],
    documents: [],
  }
}

function runAnalysis(files: ManifestSource[], previous?: AnalysisResult): AnalysisResult {
  try {
    return analyzeManifestSet(files, previous)
  } catch (error) {
    return analysisFailure(error)
  }
}

export function selectDisplayedGraph(state: {
  lastValidAnalysis: AnalysisResult | null
}): ResourceGraph {
  return state.lastValidAnalysis?.graph ?? EMPTY_GRAPH
}

export function selectShowingLastValid(state: {
  currentAnalysis: AnalysisResult | null
  lastValidAnalysis: AnalysisResult | null
}): boolean {
  return state.currentAnalysis !== null && !state.currentAnalysis.valid && (state.lastValidAnalysis?.graph.nodes.length ?? 0) > 0
}

export function createWorkspaceStore(
  initialSource = DEFAULT_SOURCE,
  initialFileName = DEFAULT_FILE_NAME,
) {
  const initialFile = createFile(initialFileName, initialSource)
  const initialAnalysis = runAnalysis([{ fileName: initialFileName, source: initialSource }])

  return create<WorkspaceState>()((set, get) => ({
    files: [initialFile],
    ...activeFields([initialFile], initialFile.id),
    layoutResetSequence: 0,
    currentAnalysis: initialAnalysis,
    lastValidAnalysis: initialAnalysis.valid ? initialAnalysis : null,
    selectedNodeId: null,
    selectedEdgeId: null,
    revealRequest: { line: 1, column: 1, sequence: 0 },

    setSource: (source) =>
      set((state) => {
        const files = state.files.map((file) => file.id === state.activeFileId
          ? { ...file, source, revision: file.revision + 1 }
          : file)
        return { files, ...activeFields(files, state.activeFileId) }
      }),

    addFile: (fileName, source = '# New manifest\n') =>
      set((state) => {
        const existing = state.files.find((file) => file.name === fileName)
        if (existing) return activeFields(state.files, existing.id)
        const files = [...state.files, createFile(fileName, source)]
        return { files, ...activeFields(files, files.at(-1)!.id) }
      }),

    activateFile: (fileId) =>
      set((state) => state.files.some((file) => file.id === fileId)
        ? activeFields(state.files, fileId)
        : {}),

    importSource: (fileName, source) =>
      set((state) => {
        const file = createFile(fileName, source)
        return {
          files: [file],
          ...activeFields([file], file.id),
          layoutResetSequence: state.layoutResetSequence + 1,
          currentAnalysis: null,
          lastValidAnalysis: null,
          selectedNodeId: null,
          selectedEdgeId: null,
        }
      }),

    analyzeNow: () => {
      const files = get().files.map((file) => ({ fileName: file.name, source: file.source }))
      const analysis = runAnalysis(files, get().lastValidAnalysis ?? undefined)
      set((state) => {
        const selectedNodeId = analysis.graph.nodes.some(
          (node) => node.id === state.selectedNodeId,
        )
          ? state.selectedNodeId
          : null
        const selectedEdgeId = analysis.graph.edges.some(
          (edge) => edge.id === state.selectedEdgeId,
        )
          ? state.selectedEdgeId
          : null

        return {
          currentAnalysis: analysis,
          lastValidAnalysis: analysis.valid || analysis.graph.nodes.length > 0 ? analysis : null,
          selectedNodeId,
          selectedEdgeId,
        }
      })
    },

    markSaved: () =>
      set((state) => {
        const files = state.files.map((file) => file.id === state.activeFileId
          ? { ...file, savedSource: file.source }
          : file)
        return { files, ...activeFields(files, state.activeFileId) }
      }),

    selectNode: (nodeId) =>
      set((state) => {
        if (nodeId === null) {
          return { selectedNodeId: null, selectedEdgeId: null }
        }
        const node = selectDisplayedGraph(state).nodes.find(
          (candidate) => candidate.id === nodeId,
        )
        const sourceFile = node?.source
          ? state.files.find((file) => file.name === node.source?.file)
          : undefined
        return {
          ...(sourceFile ? activeFields(state.files, sourceFile.id) : {}),
          selectedNodeId: nodeId,
          selectedEdgeId: null,
          revealRequest: node?.source
            ? {
                line: node.source.line,
                column: node.source.column,
                sequence: state.revealRequest.sequence + 1,
              }
            : state.revealRequest,
        }
      }),

    selectEdge: (edgeId) =>
      set({ selectedNodeId: null, selectedEdgeId: edgeId }),

    clearSelection: () => set({ selectedNodeId: null, selectedEdgeId: null }),

    revealLocation: (line, column = 1, resourceId, fileName) =>
      set((state) => {
        const node = resourceId
          ? selectDisplayedGraph(state).nodes.find(
              (candidate) =>
                candidate.id === resourceId ||
                candidate.resourceId === resourceId,
            )
          : undefined
        const sourceFile = state.files.find(
          (file) => file.name === (fileName ?? node?.source?.file),
        )
        return {
          ...(sourceFile ? activeFields(state.files, sourceFile.id) : {}),
          selectedNodeId: node?.id ?? state.selectedNodeId,
          selectedEdgeId: node ? null : state.selectedEdgeId,
          revealRequest: {
            line: Math.max(1, line),
            column: Math.max(1, column),
            sequence: state.revealRequest.sequence + 1,
          },
        }
      }),
  }))
}

export const useWorkspaceStore = createWorkspaceStore()
