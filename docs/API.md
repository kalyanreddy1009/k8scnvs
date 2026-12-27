# Core API

The public browser-local analysis boundary is `src/core/index.ts`, a stable barrel over pure model, parser, relationship, graph, redaction, and analysis modules. It does not import React, Zustand, Monaco, React Flow, ELK, or browser UI APIs.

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

function analyzeManifestSet(
  inputs: ManifestSource[],
  previousAnalysis?: AnalysisResult,
): AnalysisResult

function matchesLabelSelector(
  selector: LabelSelector,
  labels: Record<string, string>,
): boolean

function matchesLabels(
  selector: Record<string, string>,
  labels: Record<string, string>,
): boolean

function redactResource(
  raw: Record<string, unknown>,
): Record<string, unknown>
```

### `parseManifest`

Parses YAML 1.2 multi-document input, skips empty documents, normalizes valid resource mappings, and reports syntax/structural diagnostics. Limits are 4 MiB of UTF-8 input, 1,000 documents, and the YAML library's `maxAliasCount: 100` conversion guard.

Required identity fields are nonempty string `apiVersion`, nonempty string `kind`, and nonempty string `metadata.name` or `metadata.generateName`. `metadata.namespace`, when present, must be a string. `spec`, when present, must be a mapping. Resource identity is exactly API group + kind + namespace + name; API version and file path are excluded. Duplicate identities in one variant are errors naming both source locations. Different variants are independent.

`valid` is false if any error diagnostic exists. Successfully normalized documents can remain current while another document is invalid; an invalid document is never allowed to contribute partial current data. Source `document` is zero-based; `line` and `column` are one-based. Expanded List items also have an `item` index, and field diagnostics can include a `path`.

### `buildResourceGraph`

Builds declared nodes, Deployment-derived expected ReplicaSets/Pods, Service selector relationships, and graph diagnostics. It does not mutate `initialDiagnostics`. Invalid Deployment replicas add an error diagnostic. This lower-level function can return a graph alongside diagnostics; application code normally uses `analyzeManifest` or `analyzeManifestSet` to filter invalid documents and preserve stale versions correctly.

### `analyzeManifest`

Runs parsing and graph construction independently per document. `valid` is true only when every current document is valid. Good documents keep their current graph; invalid documents with a previous valid version retain that version with `stale: true`, while invalid documents without history are omitted with `stale: false`. Pass the previous result as `previousAnalysis` to preserve stale versions across edits. A single invalid document with no history has an empty graph. Warnings do not make analysis invalid. The Zustand workspace passes its last displayable analysis into this function, and imports clear it so a previous project cannot leak into a new one.

### `analyzeManifestSet`

Analyzes one variant from multiple `{ fileName, source }` inputs and returns one graph, including cross-file selectors and duplicates. File + document is used only for source/stale tracking. Good files stay current when another file is invalid; invalid files restore their own previous valid resources with `stale: true` where available. `analyzeManifest` is the single-file compatibility wrapper and defaults `fileName` to `manifest.yaml`. Schema validation is a separate asynchronous service and does not change core `AnalysisResult.valid`.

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

interface ManifestSource {
  fileName: string
  source: string
}

interface DocumentAnalysis {
  file?: string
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

Workloads with more expected Pods than the group threshold (10, or 1 when the project has more than 150 expected Pods) are represented as one expandable `PodGroup`; `members` remain ordered from 1 through N. A 5,000-node global expected-node budget includes group members and a separate per-workload cap of 500 Pods. List items normalize independently with item source locations, and `generateName` produces a clearly labelled placeholder rather than a fabricated API-server name.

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

For the implemented graph path, every `ResourceNode.raw` is sanitized before leaving `buildResourceGraph`, and the inspector applies `redactResource` again before displaying raw YAML. This covers Secret `data`/`stringData`, Secrets nested in List kinds, `kubectl.kubernetes.io/last-applied-configuration`, other annotations that parse as embedded Kubernetes manifests, and ConfigMap `data` entries that may hold a Secret manifest. Such an entry is hidden as a whole and its key stays; the comparison with a cluster still names it when it differs. Parser and conversion error details are also sanitized when the input may contain Secrets. Tests cover nested cloning, non-mapping fields, idempotence, graph-wide absence of fixture values, inspector output, and hostile own `__proto__` keys.

This is a bounded presentation-boundary guarantee, not a guarantee that Secret values are absent from process memory or every possible user-controlled string. `NormalizedResource.raw` intentionally remains unredacted, and the editor/download operate on the original source. Do not use this API as encryption, secure credential storage, or a general secret-scanning boundary.

## Persistence API

`src/persistence/projectRepository.ts` provides the native IndexedDB adapter:

```ts
class ProjectRepository {
  listProjects(): Promise<ProjectSummary[]>
  getProject(id: string): Promise<StoredProject | null>
  saveProject(project: StoredProject, expectedRevision: number): Promise<StoredProject>
  touchProject(id: string): Promise<void>
  deleteProject(id: string): Promise<void>
}
```

A `StoredProject` uses `schemaVersion: 2` and contains `id`, `name`, `revision`, timestamps, `secretPersistenceOptIn`, `activeVariantId`, `viewMode`, and variants. `viewMode` is one of `application`, `network`, `workload`, `cluster`, `storage`, `security`, or `namespace`; legacy `design` records hydrate as `application`. Each variant has `id`, `name`, `activeFileId`, saved `layout`, and files. Files contain `id`, `name`, optional `source`/`savedSource`, `revision`, `containsSecret`, and optional `secretSourceOmitted`.

`saveProject` compares the stored revision inside a read/write transaction and rejects stale writers with `ProjectPersistenceError.kind === 'conflict'`. Other kinds are `unavailable`, `quota`, `blocked`, and `unknown`. Secret source is reclassified and sanitized immediately before every write. Without opt-in, Secret source and saved source are omitted while other files still persist; revocation removes previously stored Secret source. Version 1 migrations create a readable JSON record in `migrationBackups` before upgrading.

`src/persistence/secrets.ts` exports `sourceMayContainSecret(source: string): boolean`. It detects direct and List-nested Secrets, and Secrets written as text in an annotation or in ConfigMap `data`, and conservatively classifies unparseable suspects. A linear hint guard avoids a second full YAML parse when no Secret marker exists. Texts found to hold no Secret are remembered, up to 32 MiB, so a save only checks what changed. Texts with a Secret are never kept; the document that plainly says `kind: Secret` is read first and settles the answer. One document over 2 MiB with a Secret hint counts as a Secret without being parsed. It is a persistence/export consent guard, not a general-purpose Secret scanner.

## Export API

`src/exporters/reports.ts` creates `k8scnvs-inventory-v1` and `k8scnvs-relationships-v1` objects with project/variant/view/export-time/stale metadata. Inventory uses declared-resource allowlists; relationship reports use the displayed graph's existing nodes and exact edge DTOs. Neither serializer accepts raw resource configuration. `projectContainsSecrets(project)` checks both `source` and `savedSource` in every file of every variant.

`src/exporters/diagram.ts` exports `buildDiagramSvg(input)` and `createDiagram(input)`. They preserve supplied positions, calculate missing positions through the existing layout client, and emit standalone SVG with a title, view/stale metadata, resource labels, exact supplied edges, and a declared/expected/relationship legend. `src/exporters/raster.ts` converts that SVG to PNG or a single-page JPEG-backed PDF using native browser canvas. `src/exporters/pdf.ts` writes byte-accurate PDF object offsets; it is not a vector-text or multi-page PDF library.

`src/exporters/download.ts` centralizes Blob and JSON downloads with object-URL cleanup. Diagram and raster modules are dynamically imported on first use. SVG/PNG/PDF and inventory/relationship exports never require source-Secret confirmation because their DTOs exclude Secret configuration; original YAML and full project JSON require explicit confirmation whenever their exported source may contain Secrets, independently of persistence opt-in.

## Learning and simulation API

`summarizeConfigurationChange(previous, next)` compares two real `AnalysisResult` objects. It returns `headline`, `details`, and added/removed node/edge IDs. Replica and expected workload totals, relationship endpoints, validation counts, and recursive configuration field paths come from the actual diff. Scalar field values are omitted, so image edits and Secret field changes can be explained without emitting either value.

`simulateScenario(analysis, input)` dispatches six pure scenario evaluators: `scaling`, `pod-failure`, `scheduling`, `networking`, `storage`, and `configuration-errors`. Inputs select actual resource IDs and, for scaling, a nonnegative integer up to 100. Each result has `label: 'Simulated'`, a dynamic summary, an immutable simulation graph, and ordered `{ title, explanation, status, evidence }` steps. Static candidates, blockers, references, and expected reconciliation use the real registry/reference/expansion engine. Live readiness, traffic, binding, image pulls, capacity, and exact scheduler outcomes remain `unknown`.

`toSimulationGraph` deep-clones a graph, removes observed nodes/edges, and marks every remaining node `provenance: 'simulated'`; nested expected group members are included. Architecture diagram and relationship exporters reject simulated graphs. Source YAML and input analyses are not mutated.

`src/learning/catalog.ts` exposes 27 `LessonDefinition` objects in prompt order. Every definition supplies real example YAML, concept/resource/flow content, an occurrence-aware Monaco edit, a knowledge check, and a challenge predicate evaluated against actual analysis. Multi-cluster contexts are analyzed independently. `applyLessonEdit(source, edit)` performs the same occurrence-aware replacement used by contract tests and real Monaco E2E.

`src/learning/progress.ts` loads, updates, resets, and exports `LearningProgressRecord` schema version 1 under `k8scnvs-learning-v1:<projectId>`. Records contain only lesson IDs, completed part IDs, answer IDs/results, challenge completion, and timestamps. Loading and saving sanitize against the real catalog, discard unknown fields/lessons/parts/answers, and recompute answer correctness. `createLearningProgressReport` wraps the sanitized record as `k8scnvs-learning-v1` JSON with project metadata and no source YAML or simulation state.

## Ingestion API

`src/ingestion/archives.ts` exports:

```ts
readZipArchive(data: Uint8Array): Promise<ManifestSource[]>
readFolderFiles(input: File[]): Promise<ManifestSource[]>
```

Both return exact source text with validated relative paths or reject the whole import. ZIP checks run during streamed decompression using actual bytes: at most 500 entries, 4 MiB per YAML file, 16 MiB total output, 200:1 ratio, 10 path segments, and 10 MiB compressed input. Traversal, absolute/drive paths, duplicate paths, invalid UTF-8, and excessive nesting are errors. Non-YAML entries are skipped without decompression.

## Schema API

`src/schema/schema.ts` exports:

```ts
validateManifestSchemas(source: string, fileName?: string): Promise<Diagnostic[]>
schemaCompletions(source: string, offset: number): Promise<SchemaCompletion[]>
formatManifest(source: string): string
```

Validation and completion load the pinned v1.34.12 schema of a resource when it is first needed. Kinds without a schema produce informational `schema unavailable` or no completions, and a schema that cannot be fetched produces a warning. Neither blocks core analysis. Formatting uses the existing YAML AST and throws on invalid YAML instead of replacing it. `KUBERNETES_SCHEMA_VERSION` records the active pin.

## Worker clients

`AnalysisWorkerClient.analyze(files, previousAnalysis, includeSchemas, onAnalysis)` hands the core analysis to `onAnalysis` as soon as it is ready and resolves with the schema diagnostics, which may first have to load. `cancel()` drops a superseded job; it keeps a worker that has loaded, so the files it remembers are not lost; `dispose()` also terminates an idle worker. `runLayout(input)` returns `{ promise, cancel }` for ELK layout. The analysis worker keeps the parsed result of every file (`src/workers/parseCache.ts`), so an edit parses only the file that changed. A worker that has not started a new job within five seconds is stuck in an older one, so it is replaced once and the job is sent again. Both paths have main-thread fallbacks for unavailable/offline workers, and all result handlers ignore obsolete versions. Worker `ErrorEvent`s are consumed after recovery so Vite does not report them as unhandled; Monaco's raw worker event has the same bounded handling.

## Rendering client and comparison API

`src/rendering/client.ts` exports:

```ts
checkHelperHealth(): Promise<void>
renderWithHelper(input: RenderInput, signal?: AbortSignal): Promise<RenderResult>
```

`RenderInput` is a discriminated Helm/Kustomize union over `{ jobId?, files: [{ path, source }] }`. Helm options are `root`, `releaseName`, `namespace`, `kubeVersion`, `apiVersions`, and ordered chart-root-relative `valuesFiles`; Kustomize options contain `root`. The client pairs through the development-only same-origin `/__k8scnvs/helper-session` middleware, accepts only literal `127.0.0.1` URLs with explicit ports, and keeps the session token in `sessionStorage` under `k8scnvs-helper-session-v1`. Pairing, authentication, network, and response failures never include source or token text.

Pairing/error JSON is streamed with a 64 KiB cap and 10-second deadline. Render JSON has a 9 MiB cap and 15-second deadline. Document, warning, provenance, path, and aggregate source limits are validated after reading; malformed warning codes and raw error text are rejected/suppressed. Caller cancellation sends `{ version: 1, jobId, operation: 'job.cancel' }` best-effort and returns `AbortError`. A stale pairing is cleared so the next explicit operation can pair again; renders are not automatically retried.

`src/rendering/redact.ts` applies core Secret redaction again to every rendered YAML document before analysis or Monaco. The helper rejects YAML aliases and merge keys with `INVALID_RENDERED_OUTPUT` instead of partially supporting them. `analyzeRenderedDocuments` maps validated documents to `analyzeManifestSet`. `buildRenderComparison(previous, next)` returns the real `ConfigurationChangeSummary` plus a union of current/previous nodes and edges tagged `added`, `removed`, `modified`, or `unchanged`. `ConfigurationChangeSummary.modifiedNodeIds` is additive; all previous added/removed fields remain, and no old/new scalar values are emitted.

`commitRenderedFiles({ variantId?, name, files, allowEmpty? })` is the store's atomic rendered-variant boundary. It creates or replaces a separate variant only for valid analysis, preserves layout, and returns its ID or `null`. `allowEmpty: true` permits an intentional empty render to remove all resources; the default empty-input rejection remains. One redundant post-commit analysis preserves the render summary, while subsequent edits/variant switches compute normal diffs.

## Loopback helper HTTP API

The helper binds `127.0.0.1` on an ephemeral port. Actual requests require POST, exact Host/Origin, `application/json`, and `X-K8scnvs-Session`. Exact preflight permits only the same two POST headers and never authenticates a request. Routes are `/v1/health`, `/v1/render/helm`, `/v1/render/kustomize`, `/v1/jobs/status`, and `/v1/jobs/cancel`.

Render JSON is `{ version: 1, jobId, operation: 'helm.render' | 'kustomize.render', files, helm? , kustomize? }`. Success is `{ jobId, status: 'complete', documents: [{ fileName, source }], warnings: [], provenance: { tool, version, rendered: true } }`; warnings are always an array, including when empty. Errors are `{ jobId, status: 'failed' | 'cancelled', error: { code, message, retryable } }` with stable safe messages. Status/cancel use `job.status`/`job.cancel` operations. Jobs are limited to two active plus eight queued with a 10-second deadline. Actual SDK work runs in a bounded same-executable worker; the parent owns the isolated directory, caps worker output, terminates/waits for the process tree on timeout/cancel, and cleans up. Windows uses a verified 512 MiB Job Object limit; POSIX uses process groups and rlimits.

## Virtual-file ingestion

`src/ingestion/renderFiles.ts` exports `readRenderFolder`, `readRenderArchive(name, bytes)`, and `readRenderArchiveFile(file)`. They retain chart/overlay text, `.env` and extensionless inputs, and unpack packed vendored chart dependencies. Compressed input is capped before `File.arrayBuffer()` at 10 MiB; actual streamed output is limited to 200 logical entries, 1 MiB per file, 8 MiB source, 200:1 ratio, ten path segments, 16 MiB inflated tar stream, and four packed-chart levels. Traversal, links, duplicates, collisions, invalid UTF-8, remote paths, and malformed `Chart.yaml` errors are rejected without source excerpts. Existing YAML-only `readZipArchive`/`readFolderFiles` behavior is unchanged.

## Cluster helper HTTP API

The separate cluster helper binds only `127.0.0.1` on an ephemeral port and pairs through `/__k8scnvs/cluster-session`. Its independently generated 256-bit per-start token is cached under `k8scnvs-cluster-session-v1`; Rendering-helper pairing and tokens are not shared. Every operation requires an exact Host/Origin, POST `application/json`, `X-K8scnvs-Session`, and the exact two-header preflight. Requests use versioned strict JSON with no unknown fields. Kubeconfig and provider credentials are request/process secrets, never URL parameters or log/persistence fields.

Cluster routes are `/v1/cluster/contexts`, `/v1/cluster/snapshot`, `/v1/cluster/watch`, and `/v1/cluster/disconnect`, plus `/v1/health`. Operations are `cluster.contexts`, `cluster.snapshot`, `cluster.watch`, and `cluster.disconnect`. Context selection uses an explicitly uploaded virtual kubeconfig; no arbitrary host-path, proxy, exec, impersonation, write, log-download, or Secret route exists. API access is discovery/Get/List/Watch only over the documented resource allowlist with optional namespace scoping.

A snapshot returns `{ jobId, status: 'complete', resources, warnings, provenance }`. Each observed resource has canonical `id`, `apiVersion`, `kind`, `name`, actual empty-or-namespaced `namespace`, `uid`, `resourceVersion`, `generation`, `observedAt`, `source: 'cluster'`, `context`, and raw object data with `managedFields` removed. Cluster-scoped IDs use `<cluster>` only in the ID segment. Provenance includes server version, collection start/completion/observation timestamps, and an actual per-GVR `resourceVersions` map from successful LIST responses. Limits include 500 objects, bounded pages/raw bytes/response size, and explicit partial-access warnings.

Watch input adds `resourceVersions`. NDJSON events have `jobId`, `type`, `gvr`, `resourceVersion`, and `observedAt`. `ADDED`, `MODIFIED`, and `DELETED` carry one full observed resource; `BOOKMARK` advances the baseline; `RECONNECT` carries a safe status and last-good resourceVersion; `ERROR` carries a stable safe error. `RELIST` uses ordered one-based `chunk` and boolean `complete`, with the same new list resourceVersion for every chunk. Only a final `complete: true` chunk applies the complete list. Watch limits are 1 MiB per event, 9 MiB per connection, a 256-event queue, 1,024 events per job, two active jobs, and three reconnect attempts. Synthetic initial events establish their baseline only from the marked initial-events-end bookmark, not individual object RV order.

Telemetry routes are `/v1/telemetry/providers` and `/v1/telemetry/query`. Startup flags `--telemetry-prometheus-url` and `--telemetry-opentelemetry-url`, populated by the corresponding `K8SCNVS_*_URL` launcher variables, approve only exact HTTP(S) literal-loopback origins with explicit ports. No request destination exists. Query input is `{ version: 1, jobId, operation: 'telemetry.query', provider, query, rangeSeconds, stepSeconds }`; instant uses zero range/step, while ranges are 30–3600 seconds with 5–300-second steps. Results preserve provider, vector/matrix type, metric names (empty for unnamed function results), allowlisted labels, actual timestamp/value strings, warnings, and query provenance. Limits are a 5-second deadline, two active jobs, 1 MiB upstream JSON, 32 series, 120 points per series, and 1,000 total points. Empty results are valid but never imply healthy traffic. The browser requires matching observed Services and a finite positive actual point before drawing a distinct telemetry edge.

AI routes are `/v1/ai/status` and `/v1/ai/complete`. `K8SCNVS_AI_PROVIDER`, `K8SCNVS_AI_MODEL`, and OpenAI-only `K8SCNVS_AI_API_KEY` come only from the helper process environment. OpenAI uses fixed HTTPS `https://api.openai.com:443`; Ollama uses fixed `http://127.0.0.1:11434`. Status never includes a key and reports `unavailable` or `not-verified`.

Completion requires `{ version: 1, jobId, operation: 'ai.complete', question, consent: true, context }`. The question is at most 2,048 UTF-8 bytes and rejects sensitive/PEM/manifest content. Context contains at most eight resources and eight telemetry series, with at most three actual points per series and 64 KiB total serialized JSON. Resource IDs must match canonical group/kind/effective-namespace/name identity; observed payloads require actual observation metadata. Top-level resource labels preserve nonempty declared labels when present and otherwise use observed labels; desired and observed payloads remain separate and are never merged. Secrets, credentials, annotations, `status`, `managedFields`, nested variants of those fields, Unicode/format-character evasions, and embedded manifests are rejected before provider access. The detached validated context is exactly what the user previews and what the provider receives.

AI responses are bounded to 64 KiB and report provider, model, local/remote processing, and `verification: 'not-verified'`. One active AI job has a 30-second deadline; transient provider/network failures retry at most twice with bounded backoff. Provider messages contain only the grounded system/user messages, fixed model options, and no tools, functions, or action path. AI output cannot verify observation, drift, traffic, or exports. Credential-bearing cluster, telemetry, and AI Playwright configurations set `trace: 'off'` so request headers/bodies cannot be retained in network traces.
