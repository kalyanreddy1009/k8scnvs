# Architecture

## Status and boundary

KubeCanvas is a **local-first browser application** with an optional loopback-only M5 rendering helper and a separate opt-in M6 cluster helper. YAML analysis and graph generation run in the browser. Official Helm/Kustomize rendering runs in the M5 helper when explicitly enabled; ordinary browser workflows need no backend. Only `npm run cluster:dev` starts the distinct M6 executable/session for read-only cluster state, telemetry, and optional AI.

The application distinguishes declared configuration, expected Kubernetes behavior, and observed state returned by the explicitly selected API server. Static YAML `status`, simulations, and AI output never become observed evidence. M6 is accepted at `1c76ca9`; M7 implementation is committed and final acceptance is in progress.

## Technology decisions

| Decision | Rationale | Consequence |
| --- | --- | --- |
| React 19 + strict TypeScript + Vite | Available Node 26 toolchain and strong editor/graph ecosystem. | Browser-only delivery for the current slice. |
| Pure TypeScript analysis core | Keeps local YAML functionality usable without Go or a cluster. | The same DTOs can later cross a local-helper API boundary. |
| `yaml` + Ajv | Multi-document AST, source offsets, alias limits, and real JSON-schema semantics. | Structural analysis remains distinct from the bundled v1.34.12 Pod/Service/Deployment schemas. |
| Zustand | One shared store for active project/variant/files, analysis, selection, and snapshots. | There is one active resource graph, not one graph per file or persisted store. |
| React Flow 13 + ELK workers | Interactive rendering and cancellable directed layout without Kubernetes rules in the renderer. | ELK runs in a Worker with a main-thread fallback; positions and viewport remain stable. |
| Monaco + local fonts/workers | IDE-grade editing without runtime CDN dependencies. | Editor and YAML contributions are lazy; current initial non-Monaco JavaScript is 244,859 gzip bytes. |
| Native IndexedDB | Versioned local projects without a storage dependency or migration abstraction. | Revisions, migration backups, conflict detection, and failure states are explicit. |
| Plain semantic CSS tokens | Precise dark/light design without a component-framework dependency. | Components must use the established tokens and provenance patterns. |
| Optional Go helper + official SDKs | Helm/Kustomize need actual official rendering without a JavaScript template imitation. | The M5 loopback-only helper renders virtual files in-process; ordinary browser YAML workflows never require it and this executable has no cluster capability. |
| Separate M6 helper + client-go | Cluster credentials and network access must not be acquired by ordinary development or M5 rendering. | A distinct executable, launcher, and per-start session provide allowlisted discovery/Get/List/Watch, typed telemetry, and environment-configured AI only after explicit opt-in. |

These choices keep local analysis independent from optional helpers and allow each network boundary to be reviewed separately.

## Processing pipeline

```text
YAML/folder/ZIP files
  → safe ingestion (original sources preserved)
  → active variant file collection
  → analysis worker: parse + normalize + optional bundled schemas
  → one ResourceGraph
  → layout worker: ELK positions
  → React Flow, explorer, inspector, diagnostics
                    ↕
       versioned IndexedDB project adapter

Optional local chart/overlay sources
  → bounded virtual-file ingestion → loopback Go helper (official SDKs)
  → redacted rendered documents → the same analysis/graph/export pipeline

Explicit M6 opt-in
  → separate cluster helper/session → discovery + paginated List + Watch
  → typed observed resources → six-state desired/observed drift
  → real Prometheus/OTLP series → measured-traffic overlays
  → exact sanitized AI context preview + per-request consent → NOT VERIFIED answer
```

1. **Ingestion:** validates real file/archive bytes and paths during streaming decompression, then imports exact source text without replacing the current graph on failure.
2. **Parser:** applies per-file input limits, parses YAML 1.2 documents, reports located diagnostics, and keeps file/document source metadata separate from resource identity.
3. **Schema service:** lazily validates Pod, Service, and Deployment against bundled v1.34.12 strict schemas. Unknown resources return informational `schema unavailable` and are never blocked.
4. **Relationship/graph engine:** derives one variant-wide graph with cross-file selectors, expected Deployment controllers/Pods, per-file failure isolation, and duplicate diagnostics.
5. **Renderer adapter:** converts renderer-independent DTOs into React Flow nodes/edges. Kubernetes parsing and selector rules never enter React components.
6. **Workers and layout:** analysis and ELK jobs are sequenced and cancellable, with safe main-thread fallbacks. Only the newest result commits; manual positions and viewport are preserved.
7. **Persistence:** serializes the settled project/variant/file model into IndexedDB with revision checks, migrations, saved layouts, and explicit storage failures. It is an adapter, not a second source of truth.

**Dependency rule:** rendering depends on core models; core models never import React, Zustand, Monaco, React Flow, ELK, or browser UI APIs.

## YAML 1.1 versus 1.2 behavior

KubeCanvas parses with YAML 1.2 semantics and explicitly enables merge keys. YAML 1.1 commonly enables `<<` merge keys by default; YAML 1.2 implementations may require an opt-in. Aliases are document-local, and the existing `maxAliasCount: 100` guard remains in place to limit expansion attacks.

YAML 1.1 treats unquoted `yes`, `no`, `on`, and `off` as booleans, while the YAML 1.2 core schema treats them as strings. This matters for labels and selectors: Kubernetes expects string values. KubeCanvas accepts those strings under YAML 1.2 but emits a located interoperability warning whenever the source scalar is unquoted, recommending explicit quotes so YAML 1.1 tools do not produce a non-string value. Quoted equivalents do not warn.

## Current repository structure

```text
src/
  core/
    index.ts                 # Stable public DTO and function exports
    model.ts                 # Resource DTOs, identity, scope, categories
    parser.ts                # YAML parsing, normalization, validation
    relationships.ts         # Selector evaluation and relationship DTO creation
    graph.ts                 # Declared/expected graph construction
    redaction.ts             # Recursive Secret and parser-message redaction
    analysis.ts              # Per-document current/stale analysis merge
    *.test.ts                # Parser/graph/security behavior
  store/
    workspace.ts             # Project/variant/files, analysis, selection, autosave
    *.test.ts                # Multi-file, stale, variant, schema, and persistence state
  persistence/
    projectRepository.ts     # Native IndexedDB migrations/revisions/sanitization
    secrets.ts               # Conservative Secret-source classification
  ingestion/
    archives.ts              # Streamed folder/ZIP validation and extraction
  schema/
    schema.ts                # Ajv validation, completion, and formatting
    schemas/                 # Pinned v1.34.12 Pod/Service/Deployment schemas
  workers/
    analysisClient.ts        # Latest-job sequencing and cancellation
    analysis.worker.ts       # Off-thread core and schema analysis
    layoutClient.ts          # Cancellable layout with safe fallback
    layoutEngine.ts          # Shared ELK implementation
    layout.worker.ts         # Off-thread layout
  components/
    App-level views           # Explorer, graph, editor, inspector, diagnostics
    *.test.tsx               # Rendered inspector/diagnostics regressions
  cluster/                   # Pairing, typed snapshot/watch client and watch state
  observed/                  # Observed identity and six-state drift projection
  telemetry/                 # Typed provider client and measured-traffic projection
  ai/                        # Sanitized context, consented client and assistant UI
  App.tsx                    # Theme, debounce, workspace composition
  main.tsx                   # Local font imports and React entry
  index.css                  # Semantic tokens, layout, components, themes
testdata/                    # Real browser-acceptance YAML inputs
docs/                        # Architecture, API, support, design, evidence
helper/                      # Separate M5/M6 Go helpers, typed APIs, isolation and tests
```

`src/core/index.ts` is the stable public barrel. Implementation is split into pure model, parser, relationship, graph, redaction, and analysis modules; existing consumers keep their imports unchanged. Dependency direction stays UI → core barrel → implementation modules, with no React, Zustand, Monaco, or React Flow imports in core.

## Resource and provenance model

Every normalized resource retains API version, kind, name, namespace, scope, labels, annotations, `spec`, source `raw`, and source location. Current resources are declared. Scope is keyed by **API group + kind**, never kind alone; unknown custom resources use `scope: unknown` rather than an invented default. Lists expand with item locations, and `generateName` produces a clearly labelled placeholder identity.

Resource identity is exactly **API group + kind + namespace + name**. API version and file path are not identity; path and document are source metadata. Declaring the same identity twice in one variant produces an error naming both locations, including across files and API versions. Different variants may declare the same resource without a duplicate conflict.

Graph nodes add:

- `provenance`: `declared` or `expected` in the current implementation;
- `synthetic`: whether the node was derived rather than explicitly declared;
- `resourceId`: the parent Deployment for expected controllers/Pods;
- category, labels, replica count, and container summaries as applicable.

Relationships retain source/target IDs, relationship type, explanation, and selector `matchedLabels` where relevant. Deployment hierarchy edges are `inferred`; Service-to-Pod edges are `selector`. No name-similarity matching or observed edges exist. Workload selectors support matchLabels plus In, NotIn, Exists, and DoesNotExist, and must match their own template labels.

Selectorless and ExternalName Services receive factual explanations instead of a false no-match warning. Scaled-to-zero workloads are distinguished from wrong selectors. targetPort definitions are validated, but containerPort mismatches remain warnings because containerPort is informational. Knative Services never enter core Service logic.

Expected resources are dashed and labelled in every relevant view. ReplicaSets with more than 10 expected Pods collapse into one ordered expandable `PodGroup`. A global 500 expected-node cap includes group members, with a separate per-Deployment cap of 100. Static `status` text in YAML is not treated as runtime evidence.

## Editor synchronization and per-document state

1. Monaco updates the active `WorkspaceFile` source, revision, Secret classification, and project dirty state. Every file has an accessible tab and independent saved-source state.
2. A 350 ms effect debounce schedules `analyzeManifestSet` in the analysis worker. Superseded active jobs terminate; only the newest result commits.
3. Each file's YAML documents are analyzed independently and merged into one variant graph. Good documents/files replace their current graph even when another file or document is invalid. Invalid input never contributes partial current data.
4. When an invalid file/document has a previous valid version at the same source location, its previous nodes/relationships remain with `stale: true`; otherwise they are omitted with `stale: false`. Other valid files stay current.
5. A later valid edit recomputes unaffected sources and clears stale state on recovery. Cross-file selector edges are evaluated against the combined current/stale graph rather than stitched per-file graphs.
6. Every import clears analysis and schema snapshots immediately, so a previous project cannot appear during analysis. A wholly invalid import shows **No valid configuration yet**.
7. Autosave uses a separate workspace revision. Revision-checked IndexedDB writes never silently overwrite newer data; safe saved files clear their leave-page warning, while blocked Secrets and storage failures retain it.

The whole active variant graph is recomputed for correctness. Analysis and ELK run in workers, and layout reuses existing positions rather than resetting the viewport. `analyzeManifest` remains as the single-file compatibility wrapper.

## Rendering and interaction

The graph is the focal region. The inspector is hidden until a resource or relationship is selected, and can be closed without leaving an empty column. Monaco docks below the graph; diagnostics collapse below the workspace.

The renderer supports node dragging, Ctrl/Cmd multi-select, wheel zoom, fit, auto-layout, expandable Pod groups, and minimap. Existing node positions and viewport survive ordinary edits; only new nodes enter ELK. Full layout runs only on first load, import, empty-state recovery, or explicit Auto layout. Actual container resizes also fit the graph.

Graph controls live in the graph header. Fit padding reserves space for the legend/minimap, and the minimap SVG is constrained to its container to prevent cropping. Parallel edge labels receive deterministic offsets, and every displayed relationship type appears in the legend.

Enter/Space opens nodes or relationships. Escape closes the inspector and restores focus to the most recent invoking element. Inspector tabs implement roving tabindex with ArrowLeft/ArrowRight/Home/End. Below 680px, the explorer becomes a native modal drawer with an Escape/focus-restoration path, while Import and Download retain explicit accessible names.

## Security model

- YAML input is limited to 1 MiB and 200 documents per file; YAML aliases use `maxAliasCount: 100`.
- Folder/ZIP ingestion enforces entry count, path traversal/depth, individual/total actual bytes, UTF-8, and compression ratio during streaming. Archive-declared sizes are not used. Non-YAML entries are not decompressed, and failed imports do not replace the graph.
- Unsaved or Secret-blocked work requires confirmation before replacement or project switching. Leave-page warnings remain for blocked Secrets and storage errors.
- Secret persistence is default-deny. Direct, List-nested, embedded-annotation, and unparseable suspect Secrets keep file/project **Not saved** states while other files save. Opt-in is explicit and informed; revocation sanitizes the stored project and deletes Secret source across variants.
- IndexedDB is not secure credential storage. Schema version 2 migrations keep readable backups; revision-checked writes prevent stale-tab overwrites. Quota, unavailable storage, and blocked upgrades are explicit states.
- No manifest is uploaded, logged, or sent to a remote service. Monaco, schemas, workers, and fonts are served locally. The optional M5 helper accepts only authenticated loopback virtual-file jobs and has no remote dependency/base downloads or cluster credentials.
- React text rendering is used for resource-derived values; YAML is never executed. Schema and worker diagnostics do not serialize resource values into messages.
- Every resource's graph `raw` is sanitized at the core boundary. Non-mapping Secret fields fail closed, and prototype-free clones prevent inherited-property bypasses. Secrets nested in Lists, last-applied configuration, and other manifest-bearing annotations are redacted. Parser/conversion details are sanitized when input may contain Secrets.
- Normalized source `raw` intentionally remains available for fidelity. Only the source editor and source download operate on original user source and can contain Secret values.
- A source download uses a local blob and revokes its object URL.

Redaction is a presentation-boundary guarantee, not encryption or secure credential storage.

## M1 and M2 verification

All original M1 tests remain: 97 unit/component tests and 18 Playwright tests, including adversarial Secret cases, keyboard inspection, Pod groups, incremental layout, both themes, and responsive axe checks. M2 adds multi-file identity, real IndexedDB/migration/conflict workflows, streamed malicious archives, offline schemas, worker races, lazy editor loading, and the bundle-budget gate. Current counts and exact output are maintained in `WORKLOG.md` and `docs/ACCEPTANCE.md`.

## Local helper contract and M5 implementation

**Status: implemented for local M5 rendering.** The optional Go helper uses official in-process Helm/Kustomize SDKs and the controls below. There is **no cluster capability**. Browser-only analysis remains fully usable without a helper.

### Threat model

The helper must assume that charts, YAML, archive paths, browser origins, and caller arguments are hostile. Relevant attacks are DNS rebinding/CSRF, another local process calling the listener, arbitrary command execution, host-file disclosure, symlink/traversal escape, zip bombs, resource exhaustion, orphaned subprocesses, and Secret leakage through logs or errors. The browser is not trusted to enforce any helper-side limit.

### Transport and caller authentication

- Bind only to literal `127.0.0.1`, never `0.0.0.0`, a LAN address, or a shared socket. IPv6 `::1` is not enabled in this Windows-focused helper. Use an OS-assigned port and HTTP/1.1 JSON with a 10 MiB transport cap (8 MiB source plus bounded JSON overhead).
- Validate `Host` as an allowed loopback literal plus the actual port; ignore forwarding headers. Validate `Origin` against an exact allowlist of the running KubeCanvas origin. Reject `*`, `null`, missing browser origins, and unexpected preflights; do not reflect origins.
- Generate a cryptographically random **256-bit** session secret at startup. Require it in the `X-KubeCanvas-Session` header on every request, including health checks. Deliver it through an explicit local pairing step, not a URL, log, screenshot, or persistent project. Keep it in `sessionStorage`, rotate it on restart, and compare in constant time.
- A request needs all three checks: loopback `Host`, exact `Origin`, and valid session header. CORS permission is never authentication by itself. Health, render, and future cluster endpoints use the same checks.

### API and argument allowlist

M5 routes are limited to `POST /v1/health`, `POST /v1/render/helm`, `POST /v1/render/kustomize`, `POST /v1/jobs/status`, and `POST /v1/jobs/cancel`. Exact `OPTIONS` preflight permits only POST with `Content-Type` and `X-KubeCanvas-Session`; it never authenticates an actual request. No generic exec, filesystem, environment, proxy, log-download, or credential endpoint is permitted.

Requests use a versioned envelope with `jobId`, `operation`, and virtual `files: [{ path, source }]`. Reject unknown fields and operations. Paths must be normalized relative POSIX paths: reject absolute paths, drive letters, `..`, nulls, duplicate outputs, excessive depth, and symlink escape. Helm/Kustomize options use a per-operation **argument allowlist**; unknown flags and arbitrary values are errors. Network fetches, plugins, repository updates, and arbitrary kubeconfig flags are disabled by default.

Execution uses structured arguments with **no shell** and no string interpolation. Prefer official Go libraries. If an external binary is unavoidable, invoke it directly with fixed arguments, a scrubbed environment, and no caller-controlled executable path. There is **no arbitrary filesystem** read/write API: only the request's virtual files enter an isolated job directory, and only normalized rendered documents leave it.

Responses contain `{ jobId, documents, warnings, provenance }` or `{ code, message, retryable }`. Errors use stable codes without host paths, command lines, environment values, chart source, or Secret values. Helpers never log manifests, rendered output, session secrets, kubeconfig contents, or request bodies.

### Limits, timeout, and cancellation

- Enforce the same actual-byte archive limits as the browser plus request/file count/output limits. Initial limits are 200 virtual files, 1 MiB per input, 8 MiB total input, and 8 MiB rendered output, checked while reading/writing rather than from declared sizes.
- Allow at most two active jobs and eight queued jobs per session; reject excess work without unbounded queues. Apply per-job memory/CPU limits where the host OS supports them.
- Give every job a deadline (10 seconds) and a server-side **timeout**. Return `504` on deadline and `499` on client cancellation without partial documents. Actual SDK work runs in a same-executable child worker; the parent kills and waits for the worker tree rather than relying on SDK context cancellation, then cleans the directory.
- Support explicit **cancellation** by `jobId`, request-context cancellation on disconnect, and queue cancellation. Cancel the entire child **process group**, not only the parent, and wait for it before returning or reusing the directory. One job cannot cancel another.

### Isolation and lifecycle

Create a fresh directory for each job: POSIX uses mode `0700`; Windows applies a protected current-user-only DACL. Reject **symlink**, junction/reparse-point and hard-link tricks, and recursively remove the directory only after the worker tree exits. Windows child workers start suspended, join a kill-on-close Job Object with a verified 512 MiB memory limit, then resume; POSIX uses process groups and 512 MiB/CPU rlimits. Project-internal `../` Kustomize bases are allowed only when every file-bearing reference resolves to actual virtual content inside the job root, so remote shorthand cannot reach the SDK. Remote content is never downloaded. Do not persist charts, rendered source, or credentials.

M6 read-only cluster work is implemented in a **separate `kubecanvas-cluster-helper`**, not this M5 helper: explicit kubeconfig/context or in-memory ServiceAccount-token selection, least-privilege read-only RBAC, no Secret-resource reads, and observed-at/source provenance. M7 adds a separately confirmed allowlisted cloud-exec path and a non-root same-origin container proxy; real GKE/EKS remain unverified and final M7 acceptance is pending.

### Required future security verification

Before enabling the helper, test missing/wrong Host, Origin, and token; rebinding and preflight rejection; unknown operations/flags; traversal and symlink attacks; actual decompression/output limits; timeout and disconnect cancellation of the full process group; concurrent-job isolation; and proof that logs/errors contain no fixture Secret values or host paths. Browser integration must also prove the app works with the helper absent.

## M4 learning and simulation boundary

The Learning and Simulation Labs reuse the same workspace store, analyzer, registry, graph, Monaco, Inspector, and variant model. Starting a lesson creates or resumes a `lesson:<id>` variant so Architecture Studio source is preserved; returning restores the prior variant. The 27-lesson catalog is data plus real challenge predicates, not a second resource engine. Multi-cluster contexts are analyzed independently rather than merged into colliding resource identities.

Simulation evaluators are pure functions over `AnalysisResult`. They return a cloned graph whose remaining nodes are `simulated`, remove observed inputs, and attach ordered expected/blocked/unknown explanations. They never call `setSource`, persistence, or cluster APIs. The lab keeps results locally instead of writing them into workspace analysis. Diagram and relationship exporters reject simulated graphs as an additional boundary check.

Analysis commits compute a real previous/next graph and normalized-resource field diff. The resulting What changed summary omits scalar values, including Secret fields. Learning progress is a separate localStorage record keyed by project ID and sanitized against the catalog; it contains only IDs, completion, answer results, and timestamps. Learning JSON export wraps that sanitized record and never includes source YAML or simulation state.

Real Helm/Kustomize rendering remains M5. M6 implements read-only observed state, real telemetry, and consented AI, but live controller/scheduler outcomes, GitOps actions, cluster writes, and unverified traffic or AI claims remain outside the product. Static and explicitly simulated lessons do not claim those capabilities.

## Technical risks and next decisions

| Risk | Current treatment | Next decision |
| --- | --- | --- |
| Main-thread rendering | M2 development missed the target. M3 production now measures 0 tasks over 100 ms (maximum 81 ms) after frame-aligned large-layout commits; analysis maxima are 63.1 ms direct and 92.1 ms worker. | Preserve the unchanged benchmark and re-measure future view/rendering changes on production builds. |
| Whole-variant graph recomputation | Correct for current projects; latest-job worker sequencing and position reuse are covered. | Add incremental parsing/relationship patches only with evidence that they preserve stale/duplicate semantics. |
| Schema coverage | M3 has 27 pinned v1.34.12 lazy schemas and separate kind modules. CRDs, Gateway resources, Knative, and custom resources explicitly report `schema unavailable`. | Add schema coverage only with provenance and per-kind bundle evidence; never substitute invented schemas. |
| Offline fallback needs cached local assets | Offline behavior is verified after explicit preload; no service worker or cold-offline install claim exists. | Decide separately whether installable offline packaging is required. |
| Secret source can be persisted or source-exported by explicit consent | Default-deny storage, clear not-saved states, revocation deletion, per-action source/project confirmation, redacted diagrams/reports, and no encryption claim. Independent M3 export review found no critical/high findings. | Review every future AI/telemetry path; do not broaden credential storage or export silently. |
| Existing Monaco dependency advisories | Two moderate dompurify advisories are documented; no breaking downgrade was forced. | Reassess upstream fixes and Monaco upgrades without destabilizing editor behavior. |
| Reduced-motion and complete keyboard audits | Existing keyboard/axe matrices pass; focused reduced-motion tests sample real graph-fit frames and CSS durations in both themes at 375/1280 px. | Preserve those checks without claiming exhaustive accessibility or cross-browser coverage. |

M3 broadened resource semantics and graph modes; M4–M6 infrastructure is implemented and M6 is accepted. M7 final acceptance remains explicitly open.
