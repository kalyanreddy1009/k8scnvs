# Architecture

## Status and boundary

KubeCanvas is a **local-first browser application** with a working Deployment + Service vertical slice. YAML analysis and graph generation run in the browser. There is no KubeCanvas backend, cluster connection, Helm/Kustomize renderer, telemetry source, or AI provider.

The application distinguishes declared configuration from expected Kubernetes behavior. It does not produce observed state.

## Technology decisions

| Decision | Rationale | Consequence |
| --- | --- | --- |
| React 19 + strict TypeScript + Vite | Available Node 26 toolchain and strong editor/graph ecosystem. | Browser-only delivery for the current slice. |
| Pure TypeScript analysis core | Keeps local YAML functionality usable without Go or a cluster. | The same DTOs can later cross a local-helper API boundary. |
| `yaml` package | Multi-document AST, source offsets, alias limits, browser support. | This is structural parsing, not Kubernetes OpenAPI validation. |
| Zustand | Small shared workspace store for source, analysis, selection, and last-valid snapshots. | Current source remains distinct from the last successfully analyzed graph. |
| React Flow 13 + ELK | Interactive rendering and automatic directed layout without Kubernetes rules in the renderer. | ELK currently runs asynchronously on the main thread. |
| Monaco + local fonts/workers | IDE-grade editing without runtime CDN dependencies. | Large initial JavaScript bundle remains an optimization target. |
| Plain semantic CSS tokens | Precise dark/light design without a component-framework dependency. | Components must use the established tokens and provenance patterns. |
| No backend yet | Go, Helm, Kustomize, kubectl, and Docker are absent; browser-only YAML visualization does not need them. | Phase 4+ capabilities require an explicitly designed local helper. |

These choices are reversible. They do not prevent a future Go implementation for Helm, Kustomize, and read-only client-go access.

## Processing pipeline

```text
YAML source
  → parseManifest
  → NormalizedResource[]
  → buildResourceGraph
  → ResourceGraph
  → React Flow adapter + ELK layout
  → interactive renderer
```

1. **Parser:** applies input limits, parses YAML 1.2 documents, reports syntax/structural diagnostics, and records source locations.
2. **Normalized model:** preserves identity, labels, annotations, `spec`, source `raw`, and declared provenance. Duplicate identities are errors.
3. **Relationship/graph engine:** derives expected Deployment controllers/Pods and exact Service selector relationships from actual fields.
4. **Renderer adapter:** converts renderer-independent DTOs into React Flow nodes/edges. Kubernetes parsing and selector rules never enter React components.
5. **Layout:** ELK computes top-down positions. Layout races are ignored using cancellation/version checks; manual positions remain until graph topology changes or auto-layout is requested.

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
    workspace.ts             # Zustand source/analysis/selection state
    workspace.test.ts        # Valid commit, invalid retention, recovery
  components/
    App-level views           # Explorer, graph, editor, inspector, diagnostics
    *.test.tsx               # Rendered inspector/diagnostics regressions
  App.tsx                    # Theme, debounce, workspace composition
  main.tsx                   # Local font imports and React entry
  index.css                  # Semantic tokens, layout, components, themes
testdata/                    # Real browser-acceptance YAML inputs
docs/                        # Architecture, API, support, design, evidence
server/                      # Not implemented; reserved for a future local helper
```

`src/core/index.ts` is the stable public barrel. Implementation is split into pure model, parser, relationship, graph, redaction, and analysis modules; existing consumers keep their imports unchanged. Dependency direction stays UI → core barrel → implementation modules, with no React, Zustand, Monaco, or React Flow imports in core.

## Resource and provenance model

Every normalized resource retains API version, kind, name, namespace, scope, labels, annotations, `spec`, source `raw`, and source location. Current resources are declared. Scope is keyed by **API group + kind**, never kind alone; unknown custom resources use `scope: unknown` rather than an invented default. Lists expand with item locations, and `generateName` produces a clearly labelled placeholder identity.

Graph nodes add:

- `provenance`: `declared` or `expected` in the current implementation;
- `synthetic`: whether the node was derived rather than explicitly declared;
- `resourceId`: the parent Deployment for expected controllers/Pods;
- category, labels, replica count, and container summaries as applicable.

Relationships retain source/target IDs, relationship type, explanation, and selector `matchedLabels` where relevant. Deployment hierarchy edges are `inferred`; Service-to-Pod edges are `selector`. No name-similarity matching or observed edges exist. Workload selectors support matchLabels plus In, NotIn, Exists, and DoesNotExist, and must match their own template labels.

Selectorless and ExternalName Services receive factual explanations instead of a false no-match warning. Scaled-to-zero workloads are distinguished from wrong selectors. targetPort definitions are validated, but containerPort mismatches remain warnings because containerPort is informational. Knative Services never enter core Service logic.

Expected resources are dashed and labelled in every relevant view. ReplicaSets with more than 10 expected Pods collapse into one ordered expandable `PodGroup`. A global 500 expected-node cap includes group members, with a separate per-Deployment cap of 100. Static `status` text in YAML is not treated as runtime evidence.

## Editor synchronization and per-document state

1. Monaco updates `WorkspaceState.source` and dirty state.
2. A 350 ms effect debounce cancels outdated scheduled analysis.
3. `analyzeManifest` validates each YAML document independently and returns per-document diagnostics and stale metadata.
4. Good documents replace their current graph even when another document is invalid. An invalid document never contributes partial current data.
5. When that invalid document has a previous valid version, its previous nodes/relationships are retained with `stale: true`; without history it is omitted with `stale: false`. A single invalid document without history has an empty graph.
6. A later valid edit recomputes unaffected documents while retaining the stale document version. A valid recovery clears the stale state.
7. Every import clears both analysis snapshots immediately, so a previous project cannot appear during analysis. A wholly invalid import shows **No valid configuration yet**.

Analysis currently recomputes the single-file graph, not incremental graph patches. The core is synchronous and small; a 100-replica smoke analysis produced 103 nodes and 201 edges in about 8 ms on this machine. That is not a rendering benchmark.

## Rendering and interaction

The graph is the focal region. The inspector is hidden until a resource or relationship is selected, and can be closed without leaving an empty column. Monaco docks below the graph; diagnostics collapse below the workspace.

The renderer supports node dragging, Ctrl/Cmd multi-select, wheel zoom, fit, auto-layout, expandable Pod groups, and minimap. Existing node positions and viewport survive ordinary edits; only new nodes enter ELK. Full layout runs only on first load, import, empty-state recovery, or explicit Auto layout. Actual container resizes also fit the graph.

Graph controls live in the graph header. Fit padding reserves space for the legend/minimap, and the minimap SVG is constrained to its container to prevent cropping. Parallel edge labels receive deterministic offsets, and every displayed relationship type appears in the legend.

Enter/Space opens nodes or relationships. Escape closes the inspector and restores focus to the most recent invoking element. Inspector tabs implement roving tabindex with ArrowLeft/ArrowRight/Home/End. Below 680px, the explorer becomes a native modal drawer with an Escape/focus-restoration path, while Import and Download retain explicit accessible names.

## Security model

- Input is limited to 1 MiB and 200 documents; YAML aliases use `maxAliasCount: 100`.
- Imported files are local user-selected `.yaml`/`.yml` files up to 1 MiB. Unsaved changes require confirmation before replacement.
- No manifest is persisted in browser storage. Only the theme is stored, with unavailable-storage handling.
- No manifest is uploaded, logged, or sent to a remote service. Monaco, workers, and fonts are served locally.
- React text rendering is used for resource-derived values; YAML is never executed.
- Every resource's graph `raw` is sanitized at the core boundary. Non-mapping Secret fields fail closed, and prototype-free clones prevent inherited-property bypasses. Secrets nested in Lists, last-applied configuration, and other manifest-bearing annotations are redacted. Parser/conversion details are sanitized when input may contain Secrets.
- Normalized source `raw` intentionally remains available for fidelity. The editor and source download operate on original user source and can contain Secret values.
- A source download uses a local blob and revokes its object URL.

Redaction is a presentation-boundary guarantee, not encryption or secure credential storage.

## M1 verification

The current hardening milestone is covered by 97 Vitest tests and 18 Playwright tests. The browser suite covers replica editing, broken selector repair, invalid YAML retention/recovery, invalid imports, keyboard inspection, Pod groups and incremental layout, plus 375/768/1280 px responsive layouts in both themes with axe checks. TypeScript, ESLint, and the production build pass.

## Future local helper contract (documentation only)

**Status: not implemented.** M2 defines this boundary for the optional M5 Go helper. There is no listener, helper binary, Helm/Kustomize renderer, or cluster client, and this document makes **no cluster capability** claim. Browser-only analysis remains fully usable without a helper.

### Threat model

The helper must assume that charts, YAML, archive paths, browser origins, and caller arguments are hostile. Relevant attacks are DNS rebinding/CSRF, another local process calling the listener, arbitrary command execution, host-file disclosure, symlink/traversal escape, zip bombs, resource exhaustion, orphaned subprocesses, and Secret leakage through logs or errors. The browser is not trusted to enforce any helper-side limit.

### Transport and caller authentication

- Bind only to literal `127.0.0.1` and `::1`, never `0.0.0.0`, a LAN address, or a Unix socket shared with other users. Use an OS-assigned port and HTTP/1.1 JSON with a 1 MiB request limit.
- Validate `Host` as an allowed loopback literal plus the actual port; ignore forwarding headers. Validate `Origin` against an exact allowlist of the running KubeCanvas origin. Reject `*`, `null`, missing browser origins, and unexpected preflights; do not reflect origins.
- Generate a cryptographically random **256-bit** session secret at startup. Require it in the `X-KubeCanvas-Session` header on every request, including health checks. Deliver it through an explicit local pairing step, not a URL, log, screenshot, or persistent project. Keep it in `sessionStorage`, rotate it on restart, and compare in constant time.
- A request needs all three checks: loopback `Host`, exact `Origin`, and valid session header. CORS permission is never authentication by itself. Health, render, and future cluster endpoints use the same checks.

### API and argument allowlist

Initial M5 routes are limited to `POST /v1/health`, `POST /v1/render/helm`, and `POST /v1/render/kustomize`. No generic exec, filesystem, environment, proxy, log-download, or credential endpoint is permitted.

Requests use a versioned envelope with `jobId`, `operation`, and virtual `files: [{ path, source }]`. Reject unknown fields and operations. Paths must be normalized relative POSIX paths: reject absolute paths, drive letters, `..`, nulls, duplicate outputs, excessive depth, and symlink escape. Helm/Kustomize options use a per-operation **argument allowlist**; unknown flags and arbitrary values are errors. Network fetches, plugins, repository updates, and arbitrary kubeconfig flags are disabled by default.

Execution uses structured arguments with **no shell** and no string interpolation. Prefer official Go libraries. If an external binary is unavoidable, invoke it directly with fixed arguments, a scrubbed environment, and no caller-controlled executable path. There is **no arbitrary filesystem** read/write API: only the request's virtual files enter an isolated job directory, and only normalized rendered documents leave it.

Responses contain `{ jobId, documents, warnings, provenance }` or `{ code, message, retryable }`. Errors use stable codes without host paths, command lines, environment values, chart source, or Secret values. Helpers never log manifests, rendered output, session secrets, kubeconfig contents, or request bodies.

### Limits, timeout, and cancellation

- Enforce the same actual-byte archive limits as the browser plus request/file count/output limits. Initial limits are 200 virtual files, 1 MiB per input, 8 MiB total input, and 8 MiB rendered output, checked while reading/writing rather than from declared sizes.
- Allow at most two active jobs and eight queued jobs per session; reject excess work without unbounded queues. Apply per-job memory/CPU limits where the host OS supports them.
- Give every job a deadline (initially 10 seconds) and a server-side **timeout**. Return `504` on deadline and `499` on client cancellation without partial documents.
- Support explicit **cancellation** by `jobId`, request-context cancellation on disconnect, and queue cancellation. Cancel the entire child **process group**, not only the parent, and wait for it before returning or reusing the directory. One job cannot cancel another.

### Isolation and lifecycle

Create a fresh directory with mode `0700` for each job, reject **symlink** components and hard-link tricks, and recursively remove it only after the process group exits. Never follow a path outside that directory. Run with a dedicated unprivileged OS identity where practical, no network namespace by default, and no host mounts. Do not persist charts, rendered source, or credentials.

M6 read-only cluster work requires a separately approved design: explicit kubeconfig/context selection, least-privilege read-only RBAC, no secret-resource watches by default, and observed-at/source provenance. This M2 contract does not enable that work.

### Required future security verification

Before enabling the helper, test missing/wrong Host, Origin, and token; rebinding and preflight rejection; unknown operations/flags; traversal and symlink attacks; actual decompression/output limits; timeout and disconnect cancellation of the full process group; concurrent-job isolation; and proof that logs/errors contain no fixture Secret values or host paths. Browser integration must also prove the app works with the helper absent.

## Technical risks and next decisions

| Risk | Current treatment | Next decision |
| --- | --- | --- |
| Large initial bundle (~6.26 MB / 1.72 MB gzip) | Build succeeds; warning documented. | Profile and split Monaco/editor contributions and graph code. |
| Large graph rendering | Expected Pods capped at 100 per Deployment; async stale-layout results ignored. | Benchmark representative projects, then consider workers, grouping, and virtualization. |
| Full graph recomputation | Correct for the single-file milestone and documented in code. | Introduce incremental parsing/relationship patches only after profiling. |
| Structural validation only | The UI says structural diagnostics; no schema-validation claim. | Add versioned Kubernetes schemas without conflating validation with observed state. |
| Secret source remains in memory | Graph/inspector redaction and hostile-input tests; no source persistence. | Review every new export/AI/telemetry path before adding it. |
| Responsive and accessibility coverage | Basic keyboard controls and both themes checked at 1000×700. | Complete the viewport, reduced-motion, keyboard, and automated E2E matrices. |

The next functional phase is broader Kubernetes resource semantics and fixtures, not a claim that later-phase infrastructure already exists.
