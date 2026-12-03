import { create } from 'zustand'
import { analyzeManifest } from '../core'
import type {
  AnalysisResult,
  Diagnostic,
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

interface WorkspaceState {
  fileName: string
  source: string
  savedSource: string
  dirty: boolean
  currentAnalysis: AnalysisResult | null
  lastValidAnalysis: AnalysisResult | null
  selectedNodeId: string | null
  selectedEdgeId: string | null
  revealRequest: RevealRequest
  setSource: (source: string) => void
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
  ) => void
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

function runAnalysis(source: string, fileName: string, previous?: AnalysisResult): AnalysisResult {
  try {
    return analyzeManifest(source, fileName, previous)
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
  const initialAnalysis = runAnalysis(initialSource, initialFileName)

  return create<WorkspaceState>()((set, get) => ({
    fileName: initialFileName,
    source: initialSource,
    savedSource: initialSource,
    dirty: false,
    currentAnalysis: initialAnalysis,
    lastValidAnalysis: initialAnalysis.valid ? initialAnalysis : null,
    selectedNodeId: null,
    selectedEdgeId: null,
    revealRequest: { line: 1, column: 1, sequence: 0 },

    setSource: (source) =>
      set((state) => ({ source, dirty: source !== state.savedSource })),

    importSource: (fileName, source) =>
      set({
        fileName,
        source,
        savedSource: source,
        dirty: false,
        currentAnalysis: null,
        lastValidAnalysis: null,
        selectedNodeId: null,
        selectedEdgeId: null,
      }),

    analyzeNow: () => {
      const { source, fileName } = get()
      const analysis = runAnalysis(source, fileName, get().lastValidAnalysis ?? undefined)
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
      set((state) => ({
        savedSource: state.source,
        dirty: false,
      })),

    selectNode: (nodeId) =>
      set((state) => {
        if (nodeId === null) {
          return { selectedNodeId: null, selectedEdgeId: null }
        }
        const node = selectDisplayedGraph(state).nodes.find(
          (candidate) => candidate.id === nodeId,
        )
        return {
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

    revealLocation: (line, column = 1, resourceId) =>
      set((state) => {
        const node = resourceId
          ? selectDisplayedGraph(state).nodes.find(
              (candidate) =>
                candidate.id === resourceId ||
                candidate.resourceId === resourceId,
            )
          : undefined
        return {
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
