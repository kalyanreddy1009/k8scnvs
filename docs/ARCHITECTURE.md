# Architecture

See also [Design](DESIGN.md) for the design system and UX model, and [Features](FEATURES.md) for the feature list.

## Status and boundary

k8scnvs is a **local-first browser application** with an optional loopback-only rendering helper and a separate opt-in cluster helper. YAML analysis and graph generation run in the browser. Official Helm/Kustomize rendering runs in the rendering helper when explicitly enabled; ordinary browser workflows need no backend. Only `npm run cluster:dev` starts the distinct cluster helper executable and session for read-only cluster state, telemetry, and optional AI.

The application distinguishes declared configuration, expected Kubernetes behavior, and observed state returned by the explicitly selected API server. Static YAML `status`, simulations, and AI output never become observed evidence. Open gaps are listed in [Roadmap](ROADMAP.md).

## Technology decisions

| Decision | Rationale | Consequence |
| --- | --- | --- |
| React 19 + strict TypeScript + Vite | Available Node 26 toolchain and strong editor/graph ecosystem. | Browser-only delivery for the current slice. |
| Pure TypeScript analysis core | Keeps local YAML functionality usable without Go or a cluster. | The same DTOs can later cross a local-helper API boundary. |
| `yaml` + Ajv | Multi-document AST, source offsets, alias limits, and real JSON-schema semantics. | Structural analysis remains distinct from the bundled v1.34.12 Pod/Service/Deployment schemas. |
| Zustand | One shared store for active project/variant/files, analysis, selection, and snapshots. | There is one active resource graph, not one graph per file or persisted store. |
| React Flow 13 + ELK workers | Interactive rendering and cancellable directed layout without Kubernetes rules in the renderer. | ELK runs in a Worker with a main-thread fallback; positions and viewport remain stable. |
| Monaco + local fonts/workers | IDE-grade editing without runtime CDN dependencies. | Editor and YAML contributions are lazy; current initial non-Monaco JavaScript is 259,407 gzip bytes. |
| Native IndexedDB | Versioned local projects without a storage dependency or migration abstraction. | Revisions, migration backups, conflict detection, and failure states are explicit. |
| Plain semantic CSS tokens | Precise dark/light design without a component-framework dependency. | Components must use the established tokens and provenance patterns. |
| Optional Go helper + official SDKs | Helm/Kustomize need actual official rendering without a JavaScript template imitation. | The loopback-only rendering helper renders virtual files in-process; ordinary browser YAML workflows never require it and this executable has no cluster capability. |
| Separate cluster helper + client-go | Cluster credentials and network access must not be acquired by ordinary development or rendering. | A distinct executable, launcher, and per-start session provide allowlisted discovery/Get/List/Watch, typed telemetry, and environment-configured AI only after explicit opt-in. |

These choices keep local analysis independent from optional helpers and allow each network boundary to be reviewed separately.

## Architecture diagrams

All diagrams are GitHub-rendered Mermaid. Every box and arrow below corresponds to code in this repository; the links point to the files each diagram depicts. Optional components (helpers, telemetry, AI) are off unless the user starts them.

### 1. System context

```mermaid
flowchart LR
  user["User"]
  subgraph machine["User machine, loopback only"]
    browser["k8scnvs browser app<br/>React, Web Workers, IndexedDB"]
    m5["k8scnvs-helper<br/>optional, Helm and Kustomize rendering"]
    ch["k8scnvs-cluster-helper<br/>optional, cluster, telemetry and AI"]
    ollama["Ollama<br/>127.0.0.1 port 11434"]
    prom["Prometheus or OTel Collector<br/>literal loopback URL"]
    plugin["Cloud exec plugin<br/>gke-gcloud-auth-plugin or aws"]
  end
  kube["Kubernetes API server<br/>chosen kubeconfig context"]
  openai["OpenAI API<br/>api.openai.com port 443"]

  user --> browser
  browser -->|"POST /v1/render/*"| m5
  browser -->|"POST /v1/cluster, telemetry, ai"| ch
  ch -->|"discovery, Get, List, Watch"| kube
  ch -->|"PromQL queries"| prom
  ch -->|"consented prompt"| ollama
  ch -->|"consented prompt, HTTPS"| openai
  ch -->|"confirmed exec only"| plugin
```

The browser app performs all YAML analysis on its own. The two helpers are separate executables: `k8scnvs-helper` renders Helm charts and Kustomize overlays in-process and has no cluster capability, while `k8scnvs-cluster-helper` is the only component that talks to a Kubernetes API server, Prometheus/OpenTelemetry, or an AI provider. The Ollama and OpenAI destinations are fixed in code, and Prometheus/OpenTelemetry URLs come from `K8SCNVS_PROMETHEUS_URL` and `K8SCNVS_OTEL_URL` at helper start.

Sources: [`helper/cmd/k8scnvs-helper/main.go`](../helper/cmd/k8scnvs-helper/main.go), [`helper/cmd/k8scnvs-cluster-helper/main.go`](../helper/cmd/k8scnvs-cluster-helper/main.go), [`helper/internal/clusterapp/server.go`](../helper/internal/clusterapp/server.go), [`helper/internal/clusterapp/ai_provider.go`](../helper/internal/clusterapp/ai_provider.go), [`helper/internal/cluster/exec.go`](../helper/internal/cluster/exec.go).

### 2. Runtime view: development server and container

```mermaid
flowchart TB
  subgraph dev["Development: npm run dev, helper:dev or cluster:dev"]
    vite["Vite dev server<br/>127.0.0.1 port 5173"]
    pair["Pairing middleware<br/>/__k8scnvs/helper-session and cluster-session"]
    hd["scripts/helper-dev.mjs<br/>go build then spawn k8scnvs-helper"]
    cd["scripts/cluster-dev.mjs<br/>go build then spawn k8scnvs-cluster-helper"]
    devm5["k8scnvs-helper<br/>ephemeral 127.0.0.1 port"]
    devch["k8scnvs-cluster-helper<br/>ephemeral 127.0.0.1 port"]
    sf1["private session file"]
    hd --> devm5
    cd --> devch
    devm5 --> sf1
    devch --> sf1
    vite --- pair
    pair -->|"reads"| sf1
  end

  subgraph img["Docker image: node 26 slim, USER node, EXPOSE 8080"]
    ep["docker/entrypoint.sh<br/>exec node, so Node is PID 1"]
    ps["scripts/production-server.mjs<br/>static dist plus exact-route proxy"]
    dist["dist/<br/>built app"]
    cm5["helpers/k8scnvs-helper<br/>only if K8SCNVS_ENABLE_RENDER_HELPER=1"]
    cch["helpers/k8scnvs-cluster-helper<br/>only if K8SCNVS_ENABLE_CLUSTER_HELPER=1"]
    sf2["private session files<br/>temporary directory"]
    ep --> ps
    ps -->|"serves"| dist
    ps -->|"spawns, --session-file"| cm5
    ps -->|"spawns, --session-file"| cch
    cm5 --> sf2
    cch --> sf2
    ps -->|"POST /v1/* proxied to loopback"| cm5
    ps -->|"POST /v1/* proxied to loopback"| cch
  end

  browserdev["Browser"] -->|"http 127.0.0.1:5173"| vite
  browserdev -->|"direct POST with session header"| devm5
  browserdev -->|"direct POST with session header"| devch
  browserimg["Browser"] -->|"http 127.0.0.1:8080, published on loopback"| ps
```

In development the Vite server only serves the app and, when the launcher sets the session-file environment variables, a same-origin pairing endpoint; the browser then calls the helper's ephemeral loopback port directly. In the image, Node is PID 1 (via `exec` in the entrypoint) so Docker's SIGTERM reaches the cleanup handler that stops both optional children. The production server listens on `0.0.0.0:8080` inside the container, but every helper stays on a container-loopback port that is never published; the browser reaches helpers only through the same-origin proxy, which allows POST to an exact list of `/v1/...` routes. Helper startup in the image is opt-in through `K8SCNVS_ENABLE_RENDER_HELPER` and `K8SCNVS_ENABLE_CLUSTER_HELPER`.

Sources: [`scripts/helper-dev.mjs`](../scripts/helper-dev.mjs), [`scripts/cluster-dev.mjs`](../scripts/cluster-dev.mjs), [`vite.config.ts`](../vite.config.ts), [`vite.helper.ts`](../vite.helper.ts), [`scripts/production-server.mjs`](../scripts/production-server.mjs), [`Dockerfile`](../Dockerfile), [`docker/entrypoint.sh`](../docker/entrypoint.sh), [Container guide](CONTAINER.md).

### 3. Browser components

```mermaid
flowchart LR
  subgraph ui["UI components, src/components"]
    top["TopBar, Import and Export menus, CommandCenter"]
    rail["NavigationRail"]
    explorer["ProjectExplorer"]
    editor["SourceEditor, lazy Monaco"]
    gcanvas["GraphCanvas, React Flow"]
    inspector["Inspector and DiagnosticsPanel"]
    labs["LearningLab and SimulationLab"]
    helm["HelmExplorer"]
    clusterui["ClusterExplorer"]
  end

  store["Workspace store<br/>src/store/workspace.ts, Zustand"]
  core["Core analyzer<br/>src/core, pure TypeScript"]
  schema["Schema validation<br/>src/schema, Ajv, lazy"]

  subgraph workers["Web Workers, src/workers"]
    aw["analysis.worker.ts<br/>via AnalysisWorkerClient"]
    lw["layout.worker.ts<br/>ELK via runLayout"]
  end

  subgraph persist["Persistence"]
    repo["ProjectRepository<br/>native IndexedDB"]
    secrets["Secret classifier<br/>src/persistence/secrets.ts"]
  end

  exporters["Exporters<br/>src/exporters"]
  ingest["Ingestion<br/>src/ingestion/archives.ts"]
  clients["Helper clients<br/>src/rendering, src/cluster, src/ai"]

  top --> ingest
  ingest -->|"importFiles"| store
  editor -->|"setSource"| store
  explorer --> store
  rail --> store
  labs --> store
  store -->|"debounced analyze"| aw
  aw --> core
  aw --> schema
  aw -->|"AnalysisResult"| store
  store --> gcanvas
  gcanvas -->|"layout job"| lw
  store --> inspector
  store --> repo
  repo --> secrets
  top --> exporters
  exporters --> store
  helm --> clients
  clusterui --> clients
  helm -->|"commitRenderedFiles"| store
```

UI components read and write one Zustand store, which owns the active project, variants, files, selection, and the latest analysis. Analysis runs off the main thread in `analysis.worker.ts`, which calls the pure core analyzer and, when requested, the schema validator, which loads each Kubernetes schema only when a file needs it; layout runs in a second worker. The store autosaves to IndexedDB through `ProjectRepository`, whose Secret classifier decides which file sources may be stored. The Helm Explorer feeds rendered documents into the same store through `commitRenderedFiles`; the Cluster Explorer builds its own observed and drift graph and does not write into the workspace graph. The Learning Lab and Simulation Lab use the same store and analyzer.

Sources: [`src/App.tsx`](../src/App.tsx), [`src/store/workspace.ts`](../src/store/workspace.ts), [`src/workers/analysisClient.ts`](../src/workers/analysisClient.ts), [`src/workers/analysis.worker.ts`](../src/workers/analysis.worker.ts), [`src/workers/layoutClient.ts`](../src/workers/layoutClient.ts), [`src/persistence/projectRepository.ts`](../src/persistence/projectRepository.ts), [`src/persistence/secrets.ts`](../src/persistence/secrets.ts), [`src/ingestion/archives.ts`](../src/ingestion/archives.ts), [`src/exporters/reports.ts`](../src/exporters/reports.ts), [`src/components/GraphCanvas.tsx`](../src/components/GraphCanvas.tsx).

### 4. Sequence diagrams

#### 4.1 Import YAML to rendered graph

```mermaid
sequenceDiagram
  actor U as User
  participant TB as TopBar
  participant ST as Workspace store
  participant APP as App effect
  participant AW as Analysis worker
  participant GC as GraphCanvas
  participant LW as Layout worker
  participant RP as ProjectRepository

  U->>TB: Import YAML manifest, folder or ZIP
  TB->>ST: importSource or importFiles
  ST->>ST: clear previous analysis and schema snapshots
  APP->>ST: analyzeNow after 350 ms debounce
  ST->>AW: analyze files, previous analysis, includeSchemas
  Note over AW: parse, normalize, relationships, expected Pods, schema diagnostics
  AW-->>ST: AnalysisResult, only the newest job commits
  ST->>GC: displayed graph
  GC->>LW: layout job for new nodes
  LW-->>GC: ELK positions
  GC-->>U: React Flow graph
  ST->>RP: autosave with revision check
```

The worker keeps parsed documents from earlier runs (a parse cache), so only files whose source changed are parsed again. A run that a newer edit overtakes is cancelled. The diagram appears as soon as the analysis is ready; schema results follow in a second message. A newer edit or import stops an analysis in progress and ignores late schema results, so a stale result can never replace the latest source. If the YAML is invalid, the store keeps the previous valid graph and marks it stale rather than showing partial data. Folder and ZIP imports go through the bounded reader in `archives.ts` before `importFiles`.

Sources: [`src/components/TopBar.tsx`](../src/components/TopBar.tsx), [`src/App.tsx`](../src/App.tsx), [`src/store/workspace.ts`](../src/store/workspace.ts), [`src/workers/analysisClient.ts`](../src/workers/analysisClient.ts), [`src/core/analysis.ts`](../src/core/analysis.ts), [`src/components/GraphCanvas.tsx`](../src/components/GraphCanvas.tsx).

#### 4.2 Helm or Kustomize render through the helper

```mermaid
sequenceDiagram
  actor U as User
  participant HE as HelmExplorer
  participant RC as rendering client
  participant SRV as Vite or production server
  participant H as k8scnvs-helper
  participant W as Worker process
  participant ST as Workspace store

  U->>HE: Render
  HE->>RC: renderWithHelper
  RC->>SRV: GET /__k8scnvs/helper-session
  Note over SRV: requires Host, Sec-Fetch-Site same-origin, valid session file
  SRV-->>RC: origin, url, sessionToken
  RC->>H: POST /v1/render/helm with X-K8scnvs-Session
  Note over H: Host, Origin, token and JSON checks
  H->>W: start worker in job directory, Job Object or process group
  W-->>H: rendered manifests
  H->>H: redact Secrets, strict warning allowlist
  H-->>RC: documents, warnings, provenance
  RC-->>HE: RenderResult
  HE->>HE: redactRenderedDocuments in the browser
  HE->>ST: commitRenderedFiles as a rendered variant
  U->>HE: Cancel render
  HE->>RC: abort
  RC->>H: POST /v1/jobs/cancel
  H->>W: terminate worker tree
```

The session token is delivered by the pairing step, held in `sessionStorage`, and sent in `X-K8scnvs-Session` on every helper request. The helper runs the official SDK work in a same-executable child process inside a fresh job directory and kills the whole process tree on timeout or cancellation. Rendered output is redacted twice (helper, then browser) before it reaches the analysis pipeline, and only validated output creates or replaces a rendered variant.

Sources: [`src/components/HelmExplorer.tsx`](../src/components/HelmExplorer.tsx), [`src/rendering/client.ts`](../src/rendering/client.ts), [`src/rendering/redact.ts`](../src/rendering/redact.ts), [`vite.helper.ts`](../vite.helper.ts), [`scripts/production-server.mjs`](../scripts/production-server.mjs), [`helper/internal/app/server.go`](../helper/internal/app/server.go), [`helper/internal/app/worker.go`](../helper/internal/app/worker.go), [`helper/internal/app/redact.go`](../helper/internal/app/redact.go), [`helper/internal/isolate/process.go`](../helper/internal/isolate/process.go).

#### 4.3 Live cluster snapshot, watch, and cloud exec confirmation

```mermaid
sequenceDiagram
  actor U as User
  participant CE as ClusterExplorer
  participant CC as cluster client
  participant CH as k8scnvs-cluster-helper
  participant PL as Cloud exec plugin
  participant K as Kubernetes API server

  U->>CE: Choose kubeconfig file or paste token
  Note over CE: kubeconfig stays in component memory, never persisted
  CE->>CC: prepareCloudExec
  CC->>CH: POST /v1/cluster/exec/prepare
  CH-->>CE: contexts and sanitized plans, nothing executed
  alt context needs GKE or EKS plugin
    CE->>U: dialog with exact command and API server
    U->>CE: Confirm and read snapshot
  end
  CE->>CC: snapshotCluster with cloudExecConfirmation
  CC->>CH: POST /v1/cluster/snapshot with kubeconfig in body
  opt confirmed plan matches
    CH->>PL: run fixed binary and arguments
    PL-->>CH: ExecCredential token, kept in memory
  end
  CH->>K: discovery then paginated List, allowlisted kinds, no Secrets
  K-->>CH: resources
  CH-->>CE: observed resources with provenance
  U->>CE: Start watch
  CE->>CC: watchCluster
  CC->>CH: POST /v1/cluster/watch
  CH->>K: Watch with resourceVersion
  K-->>CH: ADDED, MODIFIED, DELETED, bookmarks
  CH-->>CE: typed events, relist after HTTP 410
  CE->>CE: update six-state drift
  U->>CE: Disconnect
  CE->>CC: disconnectCluster
  CC->>CH: POST /v1/cluster/disconnect
```

The browser holds the kubeconfig only in memory and sends it in each request body; the helper does not store it. A cloud credential plugin never runs during `prepare`: the user must confirm the exact resolved command and the API server that will receive the generated token, and a mismatch forces a fresh confirmation. Only discovery, Get, List, and Watch are used, with a typed resource allowlist that excludes Secrets. Real GKE and EKS paths are fixture-verified only (**NOT VERIFIED** against real providers).

Sources: [`src/components/ClusterExplorer.tsx`](../src/components/ClusterExplorer.tsx), [`src/cluster/client.ts`](../src/cluster/client.ts), [`src/cluster/watchState.ts`](../src/cluster/watchState.ts), [`src/observed/drift.ts`](../src/observed/drift.ts), [`helper/internal/clusterapp/server.go`](../helper/internal/clusterapp/server.go), [`helper/internal/clusterapp/watch.go`](../helper/internal/clusterapp/watch.go), [`helper/internal/cluster/exec.go`](../helper/internal/cluster/exec.go), [`helper/internal/cluster/collect.go`](../helper/internal/cluster/collect.go), [Cluster credentials](CLUSTER_CREDENTIALS.md).

#### 4.4 AI explain with consent and redaction

```mermaid
sequenceDiagram
  actor U as User
  participant AP as AIAssistantPanel
  participant CTX as ai context builder
  participant CH as k8scnvs-cluster-helper
  participant P as Ollama or OpenAI

  AP->>CH: POST /v1/ai/status
  CH-->>AP: configured, provider, model, destination, processing
  U->>AP: select at most eight drift entries and type a question
  AP->>CTX: buildAIContext then serializeAIContext
  Note over CTX: sanitize, reject Secrets and unsafe content
  CTX-->>AP: exact serialized context
  AP->>U: show exact context and consent checkbox
  U->>AP: tick consent for this request
  AP->>CH: POST /v1/ai/complete with consent true
  Note over CH: re-validate context, compare to canonical bytes
  CH->>P: prompt, no tools
  P-->>CH: answer
  CH-->>AP: completion
  AP->>U: answer labelled UNVERIFIED AI OUTPUT
  AP->>AP: consent cleared after each send
```

The provider and model come only from helper environment variables (`K8SCNVS_AI_PROVIDER`, `K8SCNVS_AI_MODEL`, and `K8SCNVS_AI_API_KEY` for OpenAI). The panel shows the exact serialized context, requires a fresh consent tick for every request (the tick is cleared after a send), and the helper validates the context again before any provider call. The assistant has no tools, and every answer is labelled unverified. No live AI provider was called or verified; AI evidence comes from controlled local fixtures.

Sources: [`src/ai/AIAssistantPanel.tsx`](../src/ai/AIAssistantPanel.tsx), [`src/ai/context.ts`](../src/ai/context.ts), [`src/ai/client.ts`](../src/ai/client.ts), [`helper/internal/clusterapp/ai.go`](../helper/internal/clusterapp/ai.go), [`helper/internal/clusterapp/ai_provider.go`](../helper/internal/clusterapp/ai_provider.go).

### 5. Trust boundaries and controls

```mermaid
flowchart LR
  subgraph untrusted["Untrusted input"]
    files["YAML, charts, ZIPs, kubeconfigs"]
    web["Other web origins and local processes"]
  end

  subgraph browserzone["Browser origin"]
    app["k8scnvs app<br/>local assets, no CDN"]
    idb[("IndexedDB<br/>Secret-free by default")]
  end

  subgraph proxyzone["Same-origin server"]
    srv["Vite or production-server.mjs"]
  end

  subgraph helperzone["Loopback helpers"]
    hp["k8scnvs-helper and cluster-helper"]
  end

  ext["Kubernetes API, Prometheus, Ollama, OpenAI"]

  files -->|"size, depth, ratio limits<br/>Secret redaction and classifier"| app
  app -->|"Secret-free unless opted in"| idb
  web -.->|"blocked by Host, Origin<br/>and session token"| hp
  app -->|"pairing GET: Host and Sec-Fetch-Site<br/>then X-K8scnvs-Session on POST"| srv
  srv -->|"exact route allowlist, POST only<br/>loopback targets, 127.0.0.1 only"| hp
  hp -->|"read-only verbs, no Secret kinds<br/>fixed provider destinations"| ext
```

| Edge | Controls | Where |
| --- | --- | --- |
| Input to app | 4 MiB and 1,000 documents per file, alias limit 100, archive entry/size/depth/ratio checks while decompressing, redaction of Secret fields at the core boundary | [`src/core/redaction.ts`](../src/core/redaction.ts), [`src/ingestion/archives.ts`](../src/ingestion/archives.ts) |
| App to IndexedDB | Secret-containing sources are omitted unless the user opts in; revision-checked writes | [`src/persistence/secrets.ts`](../src/persistence/secrets.ts), [`src/persistence/projectRepository.ts`](../src/persistence/projectRepository.ts) |
| Browser to server (pairing) | Exact `Host`, `Sec-Fetch-Site: same-origin`, GET only, `Cache-Control: no-store`, session-file validation | [`scripts/production-server.mjs`](../scripts/production-server.mjs), [`vite.helper.ts`](../vite.helper.ts) |
| Server to helper | Exact route allowlist, POST only, no query string, exact `Host`, loopback-only targets validated against the session file | [`scripts/production-server.mjs`](../scripts/production-server.mjs) |
| Browser or proxy to helper | Literal `127.0.0.1` listener, exact `Host` and single `Origin`, 256-bit random session token compared in constant time, `application/json`, bounded bodies, strict JSON | [`helper/internal/app/server.go`](../helper/internal/app/server.go), [`helper/internal/clusterapp/server.go`](../helper/internal/clusterapp/server.go) |
| Helper to cluster | Discovery/Get/List/Watch only, typed allowlist without Secrets, confirmed and fixed cloud exec command | [`helper/internal/cluster/`](../helper/internal/cluster/) |
| Helper to AI or telemetry | Fixed OpenAI and Ollama destinations, startup-approved loopback telemetry URLs, per-request consent, sanitized context | [`helper/internal/clusterapp/ai_provider.go`](../helper/internal/clusterapp/ai_provider.go), [`helper/internal/telemetry/provider.go`](../helper/internal/telemetry/provider.go) |

The production server sends `Content-Security-Policy` on every response, including `frame-ancestors 'none'`, together with `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. Monaco, schemas, workers and fonts are bundled locally with no runtime CDN, and resource-derived values render through React text. The exact policy and its rationale are in [SECURITY_REVIEW.md](SECURITY_REVIEW.md). Fetch Metadata is not OS-principal authentication, so the optional helpers require one trusted OS principal per network namespace and must not run on shared multi-user hosts.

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

Explicit cluster opt-in
  → separate cluster helper/session → discovery + paginated List + Watch
  → typed observed resources → six-state desired/observed drift
  → real Prometheus/OTLP series → measured-traffic overlays
  → exact sanitized AI context preview + per-request consent → NOT VERIFIED answer
```

1. **Ingestion:** validates real file/archive bytes and paths during streaming decompression, then imports exact source text without replacing the current graph on failure.
2. **Parser:** applies per-file input limits, parses YAML 1.2 documents, reports located diagnostics, and keeps file/document source metadata separate from resource identity.
3. **Schema service:** validates supported kinds against bundled v1.34.12 strict schemas, each loaded when first needed. Unknown resources return informational `schema unavailable` and are never blocked.
4. **Relationship/graph engine:** derives one variant-wide graph with cross-file selectors, expected Deployment controllers/Pods, per-file failure isolation, and duplicate diagnostics.
5. **Renderer adapter:** converts renderer-independent DTOs into React Flow nodes/edges. Kubernetes parsing and selector rules never enter React components.
6. **Workers and layout:** analysis and ELK jobs are sequenced and cancellable, with safe main-thread fallbacks. Only the newest result commits; manual positions and viewport are preserved.
7. **Persistence:** serializes the settled project/variant/file model into IndexedDB with revision checks, migrations, saved layouts, and explicit storage failures. It is an adapter, not a second source of truth.

**Dependency rule:** rendering depends on core models; core models never import React, Zustand, Monaco, React Flow, ELK, or browser UI APIs.

## YAML 1.1 versus 1.2 behavior

k8scnvs parses with YAML 1.2 semantics and explicitly enables merge keys. YAML 1.1 commonly enables `<<` merge keys by default; YAML 1.2 implementations may require an opt-in. Aliases are document-local, and the existing `maxAliasCount: 100` guard remains in place to limit expansion attacks.

YAML 1.1 treats unquoted `yes`, `no`, `on`, and `off` as booleans, while the YAML 1.2 core schema treats them as strings. This matters for labels and selectors: Kubernetes expects string values. k8scnvs accepts those strings under YAML 1.2 but emits a located interoperability warning whenever the source scalar is unquoted, recommending explicit quotes so YAML 1.1 tools do not produce a non-string value. Quoted equivalents do not warn.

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
    CanvasAtmosphere.tsx     # Faint film stills behind the diagram, red haze while there are errors
    FilmPlate.tsx            # One film still as scenery, with no alt text
    graphArrivals.ts         # Which cards and links are new, for their one-off motion
    *.test.tsx               # Rendered inspector/diagnostics regressions
  cluster/                   # Pairing, typed snapshot/watch client and watch state
  observed/                  # Observed identity and six-state drift projection
  telemetry/                 # Typed provider client and measured-traffic projection
  ai/                        # Sanitized context, consented client and assistant UI
  welcome/                   # The welcome page: scenes that take turns, and the film behind them, without React
  App.tsx                    # Theme, debounce, workspace composition
  main.tsx                   # Local font imports and React entry
  index.css                  # tokens.css and component stylesheets, imported here
welcome/index.html           # The welcome page, built as a second entry
testdata/                    # Real browser-acceptance YAML inputs
docs/                        # Architecture, API, support, design, evidence
helper/                      # Go helpers for rendering and cluster access, typed APIs, isolation and tests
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

Relationships retain source/target IDs, relationship type, explanation, and selector `matchedLabels` where relevant. Deployment hierarchy edges are `inferred`; Service-to-Pod edges are `selector`. No name-similarity matching or observed edges exist. Workload selectors support matchLabels plus In, NotIn, Exists, and DoesNotExist, and must match their own template labels. Pod templates of Deployments, ReplicaSets, StatefulSets, DaemonSets, Jobs and CronJobs add `explicit` references to ConfigMaps, Secrets, PersistentVolumeClaims and ServiceAccounts; a missing target is a warning unless the reference is marked optional.

Selectorless and ExternalName Services receive factual explanations instead of a false no-match warning. Scaled-to-zero workloads are distinguished from wrong selectors. targetPort definitions are validated, but containerPort mismatches remain warnings because containerPort is informational. Knative Services never enter core Service logic.

Expected resources are dashed and labelled in every relevant view. Workloads with more expected Pods than the group threshold (10, or 1 above 150 expected Pods in the project) collapse into one ordered expandable `PodGroup`. A global 5,000 expected-node cap includes group members, with a separate per-workload cap of 500 Pods. Static `status` text in YAML is not treated as runtime evidence.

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

The graph is the focal region. The inspector is hidden until a resource or relationship is selected, and can be closed without leaving an empty column. Monaco sits below the diagram, beside it, or is hidden. The choice and the split are kept in localStorage under `k8scnvs-workbench`. The status bar shows what the last edit changed.

The renderer supports node dragging, Ctrl/Cmd multi-select, wheel zoom, fit, auto-layout, expandable Pod groups, and minimap. Existing node positions and viewport survive ordinary edits; only new nodes enter ELK. Full layout runs only on first load, import, empty-state recovery, or explicit Auto layout. Actual container resizes also fit the graph.

Large projects are drawn in steps. Above 200 resources in more than one namespace, `DiagramPane` shows `ProjectMapView`, which has one slab per namespace and never starts a layout. Opening a slab lays out only that namespace and what it is linked to; **Show everything at once** lays out all of it. In a large diagram, cards and links outside the screen leave the DOM, and `useFocusKeeper` moves the keyboard focus to the canvas when that takes the focused card away. Below 42% zoom the cards become short name plates and links become plain lines (`DiagramDetailContext`).

Choosing a card lights the path it belongs to. `connectedPath` in `src/core` works it out from the relationships in the graph, the rest of the diagram steps back, and a caption names the path in order. A light runs along each link three times to show its direction. It is not traffic, and it is off when the system asks for reduced motion or the path has more than 60 links.

Graph controls live in the graph header. Fit padding reserves space for the legend/minimap, and the minimap SVG is constrained to its container to prevent cropping. Parallel edge labels receive deterministic offsets, and every displayed relationship type appears in the legend.

Enter/Space opens nodes or relationships. Escape closes the inspector and restores focus to the most recent invoking element. Inspector tabs implement roving tabindex with ArrowLeft/ArrowRight/Home/End. Below 680px, the explorer becomes a native modal drawer with an Escape/focus-restoration path, while Import and Download retain explicit accessible names.

## Security model

- YAML input is limited to 4 MiB and 1,000 documents per file; YAML aliases use `maxAliasCount: 100`.
- Folder/ZIP ingestion enforces entry count, path traversal/depth, individual/total actual bytes, UTF-8, and compression ratio during streaming. Archive-declared sizes are not used. Non-YAML entries are not decompressed, and failed imports do not replace the graph.
- Unsaved or Secret-blocked work requires confirmation before replacement or project switching. Leave-page warnings remain for blocked Secrets and storage errors.
- Secret persistence is default-deny. Direct, List-nested, embedded-annotation, and unparseable suspect Secrets keep file/project **Not saved** states while other files save. Opt-in is explicit and informed; revocation sanitizes the stored project and deletes Secret source across variants.
- IndexedDB is not secure credential storage. Schema version 2 migrations keep readable backups; revision-checked writes prevent stale-tab overwrites. Quota, unavailable storage, and blocked upgrades are explicit states.
- No manifest is uploaded, logged, or sent to a remote service. Monaco, schemas, workers, and fonts are served locally. The optional rendering helper accepts only authenticated loopback virtual-file jobs and has no remote dependency/base downloads or cluster credentials.
- React text rendering is used for resource-derived values; YAML is never executed. Schema and worker diagnostics do not serialize resource values into messages.
- Every resource's graph `raw` is sanitized at the core boundary. Non-mapping Secret fields fail closed, and prototype-free clones prevent inherited-property bypasses. Secrets nested in Lists, last-applied configuration, and other manifest-bearing annotations are redacted. Parser/conversion details are sanitized when input may contain Secrets.
- Normalized source `raw` intentionally remains available for fidelity. Only the source editor and source download operate on original user source and can contain Secret values.
- A source download uses a local blob and revokes its object URL.

Redaction is a presentation-boundary guarantee, not encryption or secure credential storage.

## Local helper contract

**Status: implemented for local rendering.** The optional Go helper uses official in-process Helm/Kustomize SDKs and the controls below. There is **no cluster capability**. Browser-only analysis remains fully usable without a helper.

### Threat model

The helper must assume that charts, YAML, archive paths, browser origins, and caller arguments are hostile. Relevant attacks are DNS rebinding/CSRF, another local process calling the listener, arbitrary command execution, host-file disclosure, symlink/traversal escape, zip bombs, resource exhaustion, orphaned subprocesses, and Secret leakage through logs or errors. The browser is not trusted to enforce any helper-side limit.

### Transport and caller authentication

- Bind only to literal `127.0.0.1`, never `0.0.0.0`, a LAN address, or a shared socket. IPv6 `::1` is not enabled in this Windows-focused helper. Use an OS-assigned port and HTTP/1.1 JSON with a 10 MiB transport cap (8 MiB source plus bounded JSON overhead).
- Validate `Host` as an allowed loopback literal plus the actual port; ignore forwarding headers. Validate `Origin` against an exact allowlist of the running k8scnvs origin. Reject `*`, `null`, missing browser origins, and unexpected preflights; do not reflect origins.
- Generate a cryptographically random **256-bit** session secret at startup. Require it in the `X-K8scnvs-Session` header on every request, including health checks. Deliver it through an explicit local pairing step, not a URL, log, screenshot, or persistent project. Keep it in `sessionStorage`, rotate it on restart, and compare in constant time.
- A request needs all three checks: loopback `Host`, exact `Origin`, and valid session header. CORS permission is never authentication by itself. Health, render, and future cluster endpoints use the same checks.

### API and argument allowlist

Rendering routes are limited to `POST /v1/health`, `POST /v1/render/helm`, `POST /v1/render/kustomize`, `POST /v1/jobs/status`, and `POST /v1/jobs/cancel`. Exact `OPTIONS` preflight permits only POST with `Content-Type` and `X-K8scnvs-Session`; it never authenticates an actual request. No generic exec, filesystem, environment, proxy, log-download, or credential endpoint is permitted.

Requests use a versioned envelope with `jobId`, `operation`, and virtual `files: [{ path, source }]`. Reject unknown fields and operations. Paths must be normalized relative POSIX paths: reject absolute paths, drive letters, `..`, nulls, duplicate outputs, excessive depth, and symlink escape. Helm/Kustomize options use a per-operation **argument allowlist**; unknown flags and arbitrary values are errors. Network fetches, plugins, repository updates, and arbitrary kubeconfig flags are disabled by default.

Execution uses structured arguments with **no shell** and no string interpolation. Prefer official Go libraries. If an external binary is unavoidable, invoke it directly with fixed arguments, a scrubbed environment, and no caller-controlled executable path. There is **no arbitrary filesystem** read/write API: only the request's virtual files enter an isolated job directory, and only normalized rendered documents leave it.

Responses contain `{ jobId, documents, warnings, provenance }` or `{ code, message, retryable }`. Errors use stable codes without host paths, command lines, environment values, chart source, or Secret values. Helpers never log manifests, rendered output, session secrets, kubeconfig contents, or request bodies.

### Limits, timeout, and cancellation

- Enforce the same actual-byte archive limits as the browser's render import, which are lower than those of a normal import, plus request/file count/output limits. Initial limits are 200 virtual files, 1 MiB per input, 8 MiB total input, and 8 MiB rendered output, checked while reading/writing rather than from declared sizes.
- Allow at most two active jobs and eight queued jobs per session; reject excess work without unbounded queues. Apply per-job memory/CPU limits where the host OS supports them.
- Give every job a deadline (10 seconds) and a server-side **timeout**. Return `504` on deadline and `499` on client cancellation without partial documents. Actual SDK work runs in a same-executable child worker; the parent kills and waits for the worker tree rather than relying on SDK context cancellation, then cleans the directory.
- Support explicit **cancellation** by `jobId`, request-context cancellation on disconnect, and queue cancellation. Cancel the entire child **process group**, not only the parent, and wait for it before returning or reusing the directory. One job cannot cancel another.

### Isolation and lifecycle

Create a fresh directory for each job: POSIX uses mode `0700`; Windows applies a protected current-user-only DACL. Reject **symlink**, junction/reparse-point and hard-link tricks, and recursively remove the directory only after the worker tree exits. Windows child workers start suspended, join a kill-on-close Job Object with a verified 512 MiB memory limit, then resume; POSIX uses process groups and 512 MiB/CPU rlimits. Project-internal `../` Kustomize bases are allowed only when every file-bearing reference resolves to actual virtual content inside the job root, so remote shorthand cannot reach the SDK. Remote content is never downloaded. Do not persist charts, rendered source, or credentials.

Cluster access is separate: read-only cluster work runs in a **separate `k8scnvs-cluster-helper`**, not in the rendering helper: explicit kubeconfig/context or in-memory ServiceAccount-token selection, least-privilege read-only RBAC, no Secret-resource reads, and observed-at/source provenance. Cloud exec runs only through a separately confirmed, allowlisted command, and the container proxy is a non-root, same-origin, exact-route allowlist. Real GKE and EKS remain NOT VERIFIED.

### Operating-system principal boundary

Loopback binding and Fetch Metadata do not authenticate the OS principal behind a TCP client. Both helpers therefore require **one trusted OS principal per network namespace** and **must not run on shared multi-user hosts**. Where that cannot be enforced, keep the helpers disabled and use browser-only workflows.

### Required future security verification

Before enabling the helper, test missing/wrong Host, Origin, and token; rebinding and preflight rejection; unknown operations/flags; traversal and symlink attacks; actual decompression/output limits; timeout and disconnect cancellation of the full process group; concurrent-job isolation; and proof that logs/errors contain no fixture Secret values or host paths. Browser integration must also prove the app works with the helper absent.

## Learning and simulation boundary

The Learning and Simulation Labs reuse the same workspace store, analyzer, registry, graph, Monaco, Inspector, and variant model. Starting a lesson creates or resumes a `lesson:<id>` variant so Architecture Studio source is preserved; returning restores the prior variant. The 27-lesson catalog is data plus real challenge predicates, not a second resource engine. Multi-cluster contexts are analyzed independently rather than merged into colliding resource identities.

Simulation evaluators are pure functions over `AnalysisResult`. They return a cloned graph whose remaining nodes are `simulated`, remove observed inputs, and attach ordered expected/blocked/unknown explanations. They never call `setSource`, persistence, or cluster APIs. The lab keeps results locally instead of writing them into workspace analysis. It draws a before-and-after diagram and keeps the text list under "Resources and relationships as a list". Diagram and relationship exporters reject simulated graphs as an additional boundary check.

Analysis commits compute a real previous/next graph and normalized-resource field diff. The resulting What changed summary omits scalar values, including Secret fields. It is shown in the status bar at the bottom of the page and can be dismissed. Learning progress is a separate localStorage record keyed by project ID and sanitized against the catalog; it contains only IDs, completion, answer results, and timestamps. Learning JSON export wraps that sanitized record and never includes source YAML or simulation state.

Helm and Kustomize rendering runs in the rendering helper. Read-only observed state, real telemetry, and consented AI run in the cluster helper. Live controller/scheduler outcomes, GitOps actions, cluster writes, and unverified traffic or AI claims remain outside the product. Static and explicitly simulated lessons do not claim those capabilities.

## Technical risks and next decisions

| Risk | Current treatment | Next decision |
| --- | --- | --- |
| Main-thread rendering | Analysis of 500 Pods stays under 200 ms in recorded runs. Large layouts commit in frame-aligned chunks. Import and layout do not always meet the 85 ms margin; see [Performance](PERFORMANCE.md). | Keep the benchmark unchanged and re-measure production builds after rendering changes. |
| Whole-variant graph recomputation | Correct for current projects; latest-job worker sequencing and position reuse are covered. | Add incremental parsing or relationship patches only with evidence that they preserve stale and duplicate semantics. |
| Schema coverage | 27 pinned v1.34.12 lazy schemas for supported kinds. CRDs, Gateway resources, Knative, and custom resources explicitly report `schema unavailable`. | Add schema coverage only with provenance and per-kind bundle evidence; never substitute invented schemas. |
| Offline fallback needs cached local assets | Offline behaviour is verified after explicit preload; no service worker or cold-offline install claim exists. | Decide separately whether installable offline packaging is required. |
| Secret source can be persisted or source-exported by explicit consent | Default-deny storage, clear not-saved states, revocation deletion, per-action source and project confirmation, redacted diagrams and reports, and no encryption claim. | Review every future AI or telemetry path; do not broaden credential storage or export silently. |
| Existing Monaco dependency advisories | The `dompurify` override pins a patched release; no breaking downgrade is used. | Reassess upstream fixes and Monaco upgrades without destabilising editor behaviour. |
| Reduced-motion and complete keyboard audits | Keyboard and axe matrices pass; focused reduced-motion tests sample real graph-fit frames and CSS durations in both themes at 375 and 1280 px. | Preserve those checks without claiming exhaustive accessibility or cross-browser coverage. |

Open gaps before release are listed in [Roadmap](ROADMAP.md).
