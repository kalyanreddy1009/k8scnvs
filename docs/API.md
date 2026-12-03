# Core API

The public browser-local analysis boundary is `src/core/index.ts`. It contains the pure parser, normalized model, relationship rules, graph construction, and redaction helper. It does not import React, Zustand, Monaco, React Flow, ELK, or browser UI APIs.

This API describes the current vertical slice. Enum members reserved for later provenance/relationship types do not imply that a runtime source exists.

## Functions

```ts
function parseManifest(
  source: string,
  fileName = 'manifest.yaml',
): {
  valid: boolean
  resources: NormalizedResource[]
  diagnostics: Diagnostic[]
  documentCount: number
}

function buildResourceGraph(
  resources: NormalizedResource[],
  initialDiagnostics: Diagnostic[] = [],
): ResourceGraph

function analyzeManifest(
  source: string,
  fileName?: string,
  previousAnalysis?: AnalysisResult,
): AnalysisResult

function matchesLabels(
  selector: Record<string, string>,
  labels: Record<string, string>,
): boolean

function redactResource(
  raw: Record<string, unknown>,
): Record<string, unknown>
```

### `parseManifest`

Parses YAML 1.2 multi-document input, skips empty documents, normalizes valid resource mappings, and reports syntax/structural diagnostics. Limits are 1 MiB of UTF-8 input, 200 documents, and the YAML library's `maxAliasCount: 100` conversion guard.

Required identity fields are nonempty string `apiVersion`, nonempty string `kind`, and nonempty string `metadata.name`. `metadata.namespace`, when present, must be a string. `spec`, when present, must be a mapping. Duplicate normalized IDs are errors.

`valid` is false if any error diagnostic exists. Successfully normalized documents can remain current while another document is invalid; an invalid document is never allowed to contribute partial current data. Source `document` is zero-based; `line` and `column` are one-based. Expanded List items also have an `item` index, and field diagnostics can include a `path`.

### `buildResourceGraph`

Builds declared nodes, Deployment-derived expected ReplicaSets/Pods, Service selector relationships, and graph diagnostics. It does not mutate `initialDiagnostics`. Invalid Deployment replicas add an error diagnostic. This lower-level function can return a graph alongside diagnostics; application code normally uses `analyzeManifest`, which suppresses the graph when errors exist.

### `analyzeManifest`

Runs parsing and graph construction independently per document. `valid` is true only when every current document is valid. Good documents keep their current graph; invalid documents with a previous valid version retain that version with `stale: true`, while invalid documents without history are omitted with `stale: false`. Pass the previous result as `previousAnalysis` to preserve stale versions across edits. A single invalid document with no history has an empty graph. Warnings do not make analysis invalid. The Zustand workspace passes its last displayable analysis into this function, and imports clear it so a previous project cannot leak into a new one.

### `matchesLabels`

Returns true when every selector entry has the same string value in `labels`; extra labels are allowed. As a general helper, an empty selector returns true. Core Service graph construction deliberately handles an empty selector separately: no selector edges are created and an informational EndpointSlice explanation is emitted instead of a no-match warning.

### `matchesLabelSelector`

Evaluates `matchLabels` and all four `matchExpressions` operators: `In`, `NotIn`, `Exists`, and `DoesNotExist`. All requirements are ANDed. `NotIn` also matches when the key is absent. Workload selectors must be present and match their own template labels.

### `redactResource`

Returns a deep clone for all kinds. For `kind === 'Secret'`, values under top-level `data` and `stringData` become `••••••`; a scalar, array, or null in either field is replaced as a whole. Record clones have null prototypes. The input is not mutated.

## DTOs

```ts
type ResourceCategory =
  | 'workload'
  | 'network'
  | 'storage'
  | 'configuration'
  | 'security'
  | 'infrastructure'
  | 'unknown'

type Provenance = 'declared' | 'expected' | 'observed'

type RelationshipType =
  | 'explicit'
  | 'selector'
  | 'inferred'
  | 'observed'
  | 'unresolved'

interface SourceLocation {
  file: string
  document: number
  line: number
  column: number
  item?: number
  path?: string
}

interface NormalizedResource {
  id: string
  apiVersion: string
  kind: string
  name: string
  namespace: string
  scope: 'namespaced' | 'cluster' | 'unknown'
  labels: Record<string, string>
  annotations: Record<string, string>
  spec: Record<string, unknown>
  raw: Record<string, unknown>
  source: SourceLocation
  provenance: 'declared'
  nameIsPlaceholder?: boolean
  stale?: boolean
}

interface ContainerPortSummary {
  containerPort: number
  name?: string
  protocol?: string
}

interface ContainerSummary {
  name: string
  image: string
  ports: ContainerPortSummary[]
}

interface ResourceNode {
  id: string
  resourceId?: string
  kind: string
  name: string
  namespace: string
  scope: 'namespaced' | 'cluster' | 'unknown'
  category: ResourceCategory
  provenance: Provenance
  source?: SourceLocation
  labels: Record<string, string>
  replicas?: number
  containers: ContainerSummary[]
  raw?: Record<string, unknown>
  synthetic: boolean
  nameIsPlaceholder?: boolean
  stale?: boolean
  memberCount?: number
  members?: ResourceNode[]
}

interface ResourceRelationship {
  id: string
  source: string
  target: string
  type: RelationshipType
  label: string
  matchedLabels?: Record<string, string>
  explanation: string
  stale?: boolean
}

interface Diagnostic {
  id: string
  severity: 'error' | 'warning' | 'info'
  message: string
  document?: number
  path?: string
  file?: string
  line?: number
  column?: number
  resourceId?: string
}

interface ResourceGraph {
  nodes: ResourceNode[]
  edges: ResourceRelationship[]
  diagnostics: Diagnostic[]
}

interface AnalysisResult {
  valid: boolean
  resources: NormalizedResource[]
  graph: ResourceGraph
  diagnostics: Diagnostic[]
  documents: DocumentAnalysis[]
}

interface DocumentAnalysis {
  document: number
  valid: boolean
  stale: boolean
  resourceIds: string[]
  diagnostics: Diagnostic[]
}

interface LabelSelectorRequirement {
  key: string
  operator: 'In' | 'NotIn' | 'Exists' | 'DoesNotExist'
  values?: unknown
}

interface LabelSelector {
  matchLabels?: Record<string, string>
  matchExpressions?: LabelSelectorRequirement[]
}
```

`ResourceNode.resourceId` links an expected node to the Deployment that implies it; `synthetic: true` marks that derived node. Current graph construction emits only `declared` and `expected` nodes and only `inferred` and `selector` relationships. It never emits observed state.

ReplicaSets with more than 10 expected Pods are represented as one expandable `PodGroup`; `members` remain ordered from 1 through N. A 500-node global expected-node budget includes group members and a separate per-Deployment cap of 100. List items normalize independently with item source locations, and `generateName` produces a clearly labelled placeholder rather than a fabricated API-server name.

## Example

```ts
import { analyzeManifest } from './src/core'

const result = analyzeManifest(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.27
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
`, 'example.yaml')

if (result.valid) {
  console.log(result.graph.nodes.length) // 4: Deployment, Service, ReplicaSet, Pod
  console.log(result.graph.edges.length) // 3: two inferred, one selector
} else {
  console.error(result.diagnostics)
}
```

The omitted Deployment replica count defaults to 1. This example is static analysis; it does not contact Kubernetes.

## Redaction guarantee and remaining raw-source risk

For the implemented graph path, every `ResourceNode.raw` is sanitized before leaving `buildResourceGraph`, and the inspector applies `redactResource` again before displaying raw YAML. This covers Secret `data`/`stringData`, Secrets nested in List kinds, `kubectl.kubernetes.io/last-applied-configuration`, and other annotations that parse as embedded Kubernetes manifests. Parser and conversion error details are also sanitized when the input may contain Secrets. Tests cover nested cloning, non-mapping fields, idempotence, graph-wide absence of fixture values, inspector output, and hostile own `__proto__` keys.

This is a bounded presentation-boundary guarantee, not a guarantee that Secret values are absent from process memory or every possible user-controlled string. `NormalizedResource.raw` intentionally remains unredacted, and the editor/download operate on the original source. Do not use this API as encryption, secure credential storage, or a general secret-scanning boundary.
