# KubeCanvas

KubeCanvas is a **local-first Kubernetes architecture visualizer and learning workbench**. Edit multi-file Kubernetes YAML, persist projects safely, validate supported resources, explore seven views, export redacted reports, complete 27 lessons, run analytical scenarios, and render local Helm charts or Kustomize overlays through an optional official-SDK helper. A separate opt-in cluster helper adds read-only observed resources, resumable watches, six-state drift, real Prometheus/OpenTelemetry telemetry, and explicitly consented AI.

M6 is **accepted at `1c76ca9`**. M7 is the approved final planned milestone and is currently **in progress, not accepted**. No live AI provider or real GKE/EKS authentication has been verified. Kind real-Pod/RBAC/watch/reconnect checks passed after the user-approved `C:\Users\Masan\.wslconfig` change to `kernelCommandLine = cgroup_no_v1=all` and Docker restart; no `failCgroupV1: false` workaround was used and every test cluster was deleted.

## Run

Requirements: Node.js 26 and npm 11 (verified with `v26.13.1` and `11.20.0`).

```sh
npm ci
npm run dev
```

For a production build and preview:

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

Open the local URL printed by Vite. No KubeCanvas backend, account, API key, or Kubernetes cluster is required for ordinary browser workflows.

Optional Helm/Kustomize rendering requires the pinned Go toolchain in `docs/DEPENDENCIES.md` and the explicit helper launcher:

```sh
npm run helper:dev -- --host 127.0.0.1 --port 5173
```

The helper binds only an ephemeral `127.0.0.1` port and renders local virtual files through official Go SDKs. Remote chart dependencies and remote Kustomize bases are never downloaded.

Optional M6 cluster, telemetry, and AI workflows use a **separate executable and per-start session**:

```sh
npm run cluster:dev -- --host 127.0.0.1 --port 5173
```

Starting ordinary `npm run dev` or M5 `npm run helper:dev` does not enable this helper. In Cluster Explorer, explicitly choose a kubeconfig file or construct an in-memory short-lived ServiceAccount-token configuration, then select a context. The helper permits discovery/Get/List/Watch only over its resource allowlist; it never reads Secret resources or performs writes. Kubeconfig credentials are not persisted in projects, browser storage, logs, telemetry, or AI context. GKE/EKS exec remains rejected by default; the separate M7 prepare/confirmation path accepts only the reviewed ADC-GKE and fixed AWS command shapes. See `docs/CLUSTER_CREDENTIALS.md`.

Telemetry and AI are configured only when the cluster helper starts. Safe, non-secret examples are:

| Environment name | Example or constraint |
| --- | --- |
| `KUBECANVAS_PROMETHEUS_URL` | `http://127.0.0.1:9090` |
| `KUBECANVAS_OTEL_URL` | `http://127.0.0.1:19090` (an OpenTelemetry Collector Prometheus exporter) |
| `KUBECANVAS_AI_PROVIDER` | `ollama` or `openai`; omit to disable AI |
| `KUBECANVAS_AI_MODEL` | `llama3.2` is a non-secret Ollama example |
| `KUBECANVAS_AI_API_KEY` | OpenAI only; read directly from the process environment, never persisted or displayed. Ollama requires it to be absent. |

```sh
KUBECANVAS_PROMETHEUS_URL=http://127.0.0.1:9090 \
KUBECANVAS_OTEL_URL=http://127.0.0.1:19090 \
KUBECANVAS_AI_PROVIDER=ollama \
KUBECANVAS_AI_MODEL=llama3.2 \
npm run cluster:dev -- --host 127.0.0.1 --port 5173
```

Telemetry destinations must be exact HTTP(S) literal-loopback origins with explicit ports. AI has no configurable destination: OpenAI uses fixed HTTPS `https://api.openai.com:443`; Ollama uses fixed loopback `http://127.0.0.1:11434`. Before every AI request, the UI shows the exact sanitized context and requires fresh consent. AI has no tools or actions, and every answer is labelled **NOT VERIFIED**. The implementation's provider path has fixture coverage only; a live AI provider was not called.

## What works

- Multi-file, multi-document YAML parsing with per-file limits, located diagnostics, accessible editor tabs, and cross-file selector relationships. Resource identity is API group + kind + namespace + name; duplicates name both declarations.
- Versioned local projects and variants with create, rename, import, reopen, delete, autosave, saved layouts, revision conflicts, migration backups, and explicit quota/unavailable/blocked states.
- Default-deny Secret persistence with direct/List/annotation detection, clear Not saved states, other-file saving, explicit opt-in, and revocation deletion. No encryption claim is made.
- Safe folder and streamed ZIP ingestion with actual-byte size, count, depth, and compression-ratio limits. Failed imports preserve the current graph.
- Twenty-seven lazy, pinned v1.34.12 schemas with validation and completion, plus YAML formatting. CRDs, Gateway resources, Knative, and custom resources explicitly report `schema unavailable` and stay editable.
- Registry-driven workload expansion for Deployments, ReplicaSets, StatefulSets, DaemonSets, and Jobs, with stable ordinals, per-ordinal claims, scheduling evidence, groups, and global caps. CronJobs and DaemonSets never receive invented replica counts.
- Declared references, selector evidence, ReferenceGrants, unresolved targets, storage, RBAC, scaling, and scheduling relationships from actual resource fields. Missing targets say `not found in this project`; names alone never create relationships.
- Cancellable analysis/schema and ELK workers with safe fallbacks. Invalid YAML preserves the last valid graph; valid documents/files remain current beside stale invalid ones.
- Monaco YAML editing with local workers, syntax highlighting, folding, search/replace, schema markers, completion, and formatting. Only the editor API and required YAML assets are loaded.
- Seven React Flow views over one graph: Application, Network, Workload, Cluster, Storage, Security, and Namespace. Stable IDs/positions, pan/zoom, dragging, multi-select, fit, auto-layout, minimap, filters, highlighting, and namespace/Node boundaries are shared across modes.
- Applicable inspector tabs with redacted configuration, annotations, source relationships, and registry explanations. SVG, PNG, single-page PDF, inventory, relationship, YAML, and project-configuration exports are available locally.
- Twenty-seven beginner/intermediate/advanced lessons with real Monaco examples, live graphs, resource explanations, execution flows, experiments, knowledge checks, and validated challenges. Dedicated lesson variants preserve Architecture source and progress survives reload/reset.
- Six pure simulation families: scaling, Pod failure, scheduling, networking, storage, and configuration errors. Every result is labelled Simulated with ordered evidence and unknown runtime states; source YAML and observed state are never changed or invented.
- Real previous/next configuration summaries cover replicas, resources, relationships, validation, and recursive field paths while omitting scalar values. Sanitized learning-progress JSON is available alongside the other exports.
- Helm charts with helpers, ordered values overrides, vendored dependencies, release/namespace/version/capability controls, and Kustomize bases/overlays with patches, generators, labels, namespaces, and image transforms render through official SDKs. Real Monaco editing, named render snapshots, visual added/removed/modified diffs, and generated Architecture variants are available in both themes.
- Explicit kubeconfig/context selection or an in-memory manual short-lived ServiceAccount-token configuration produces observed resources with source, collection-time, UID, generation, and resourceVersion provenance. Paginated snapshots and typed watches handle bookmarks, reconnect/resume, HTTP `410` expiry, and chunked relists without unbounded history. Drift reports `matching`, `modified`, `desired-only`, `observed-only`, `stale`, and `unknown`; stale observations remain visibly stale rather than current. Opt-in GKE/EKS plans require exact per-context command confirmation; bare GKE token-cache mode is rejected and real clouds remain unverified.
- Real PromQL queries return validated Prometheus series or OTLP-produced series exposed by an OpenTelemetry Collector's Prometheus exporter. Provider, recording window, timestamps, values, and warnings remain visible. Prometheus and OpenTelemetry traffic overlays stay distinct, and no-series, empty-point, unresolved, unavailable, and partial states never become healthy zero-traffic claims.
- Optional OpenAI/Ollama completions use only explicitly selected sanitized drift entries and current telemetry. The exact outbound context is previewed, each request requires consent, and no shell, cluster write, network fetch, project mutation, or other tool exists. AI output cannot verify observation, drift, traffic, or exports.

Expected Pods are capped at 100 per Deployment and 500 expected nodes globally, with explicit warnings. Analysis recomputes the active variant graph rather than applying incremental relationship patches.

## Provenance and safety

KubeCanvas distinguishes **declared** configuration, **expected** Kubernetes behavior, and **observed** state returned by the explicitly selected API server. Expected controllers and Pods are dashed and labelled; static YAML `status` and simulations are never promoted to observations. Telemetry overlays come only from actual returned series. No traffic, health, readiness, endpoints, or runtime status is fabricated when a provider or cluster is absent.

Secret `data` and `stringData` values are redacted at the graph boundary and fail closed for mapping and non-mapping values. Prototype-free cloning also prevents the tested `__proto__` inherited-property disclosure bypass. Diagrams and inventory/relationship reports use allowlisted DTOs without raw Secret configuration. Original YAML and full project exports require explicit per-action confirmation when any exported source may contain Secrets, independently of storage consent. Source YAML remains in memory for editing and those confirmed exports, so the editor and downloaded source can intentionally contain user-supplied Secret values. Do not treat the application as encrypted credential storage.

## Commands

```sh
npm run dev        # Development server
npm run build      # Typecheck and production build
npm run preview    # Serve the production build
npm run typecheck  # Strict TypeScript checks
npm run lint       # ESLint
npm test           # Vitest once
npm run test:watch # Vitest watch mode
npm run test:e2e   # Helper-free Playwright workflows and axe checks
npm run test:e2e:helper # Official helper rendering in both themes + axe
npm run cluster:dev  # Separate opt-in M6 cluster helper + Vite
npm run test:e2e:cluster # Real envtest cluster/watch/drift workflows
npm run test:e2e:telemetry # Real Prometheus + OTLP telemetry workflows
npm run test:e2e:ai  # Consented AI fixture workflows; no live provider
npm run test:go    # Native Go helper tests
npm run test:go:race # Go race tests where CGO/compiler support exists
npm run vet:go     # Go static analysis
npm run fmt:go     # Fail if gofmt -l reports a file
npm run test:bundle # Initial JavaScript and Monaco asset budget
```

Current M6 implementation evidence:

- `npm test`: **873 tests passed in 57 files**.
- `npm run test:e2e`: **81 original helper-free Playwright tests passed**; `npm run test:e2e:helper`: **10 M5 helper tests passed**. These suites retain all earlier workflows.
- M6 acceptance reported `npm run test:e2e:cluster`: **16 tests passed**; `npm run test:e2e:telemetry`: **4 tests passed**; `npm run test:e2e:ai`: **5 tests passed**. Credential-bearing cluster, telemetry, and AI Playwright configurations set `trace: 'off'` so network credentials cannot be retained in traces.
- Full native Go tests, `npm run vet:go`, `npm run fmt:go`, module-tidy verification, and Linux build/test-package compilation passed. Linux binaries were not executed. Race execution remains unsupported on this host because CGO is disabled and no C compiler is installed.
- Production `npm run build`, `npm run typecheck`, and `npm run lint` passed. M6 `npm run test:bundle` passed at **244,863 gzip bytes**, under the 350,000-byte target, with no forbidden Monaco assets.
- M6 independent production longest tasks were **59, 62, 64, 84, and 82 ms**, maximum **84 ms**, with zero tasks over 100 ms; one earlier loaded run measured **89 ms** and remains recorded. See `docs/M6_PERFORMANCE.md`.

M1 correctness/safety, M2 integration, M3 resources/views/exports, and M4 learning/simulation are complete. M5 is **complete and accepted**. M6 is **accepted at `1c76ca9`** with independent unit, Go, browser, kind, security, and performance approval. The reviewer reran AI **5/5** with Ollama paused by approval and then restarted; live AI remains unverified. M7 is approved and in progress: reproducible kind, reduced-motion, reviewed cloud-exec backend, real manual-token workflows, CI, non-root container smoke, and deployment documentation are implemented, but final full-matrix/performance/security acceptance has not completed.

## Known limitations

- CRDs, Gateway resources, Knative, and custom resources remain editable and graphable but report `schema unavailable`; no substitute schemas or observed state are invented.
- Remote Helm dependencies and remote Kustomize bases/resources are **not downloaded**. Only local and vendored content renders; missing remote content fails explicitly. Plugins, post-renderers, repository updates, and cluster lookup are disabled.
- Real GKE/EKS authentication and installed-provider behavior remain **NOT VERIFIED**. Only the reviewed ADC-GKE and fixed AWS exec shapes are accepted; bare GKE token-cache mode is rejected. The container does not include cloud CLIs. Live AI also remains unverified. Learning and simulation remain local and analytical; they do not claim live controller, scheduler, traffic, GitOps, or multi-cluster outcomes.
- Optional helpers require **one trusted OS principal per network namespace** and **must not run on shared multi-user hosts**. Loopback and fetch metadata do not authenticate another local OS account, and pairing can disclose the session token for bounded rendering or transient queue displacement. Use browser-only workflows with helpers disabled where that precondition cannot be enforced.
- Actual SDK rendering runs in a bounded same-executable child worker with parent-enforced timeout/tree cleanup and a 512 MiB Windows Job Object memory limit. POSIX uses process groups and rlimits; a descendant that deliberately calls `setsid` can still escape the POSIX group. Rendered YAML aliases and merge keys are rejected explicitly (`INVALID_RENDERED_OUTPUT`) rather than partially supported. Go race execution is unavailable on this host because CGO is disabled and no C compiler is installed; Linux compilation checks passed without execution.
- Production performance records are Chromium/machine-specific, not cross-browser guarantees. M7's unchanged baseline is **61/73/106/64/100 ms**: two results exceed the 85 ms carry-over and run 3 has one task over 100 ms. Those misses are preserved in `docs/M7_PERFORMANCE.md`; no assertion was loosened and final M7 performance acceptance is pending.
- Full helper-free runs logged a separate `ResizeObserver loop completed with undelivered notifications` warning during the second-tab persistence workflow. It did not fail a test or reproduce the fixed worker `[object Event]`. The isolated second-tab regression passed with no `pageerror`; the longer-sequence warning's root is unconfirmed.
- Diagram export captures the selected view and saved layout, not transient search/highlight/collapse state. PDF is a single-page raster document, not selectable vector text.
- Offline behavior is verified after local assets are cached; cold-offline installation/service-worker packaging is not implemented.
- Focused reduced-motion Chromium checks now cover real graph-fit frames and CSS durations in both themes at 375/1280 px. This is not exhaustive accessibility or cross-browser coverage. Optional follow-ups include Monaco undo/redo, pointer-pan, and minimap viewport interaction.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Core API](docs/API.md)
- [Supported resources](docs/SUPPORTED_RESOURCES.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [Acceptance evidence](docs/ACCEPTANCE.md)
- [M2 performance history](docs/M2_PERFORMANCE.md)
- [M3 production performance](docs/M3_PERFORMANCE.md)
- [M4 production performance](docs/M4_PERFORMANCE.md)
- [M5 production performance](docs/M5_PERFORMANCE.md)
- [M5 design and threat model](docs/M5_DESIGN.md)
- [Dependency decisions](docs/DEPENDENCIES.md)
- [All M5 Go module licences](docs/M5_GO_DEPENDENCIES.md)
- [Proposed M6 design and threat model](docs/M6_DESIGN.md)
- [Functionality inventory](docs/FUNCTIONALITY.md)
- [Deployment and troubleshooting](docs/DEPLOYMENT.md)
- [Cluster credentials and cloud exec](docs/CLUSTER_CREDENTIALS.md)
- [Container build/run](docs/CONTAINER.md)
- [Reproducible kind verification](docs/KIND.md)
- [CI workflow](docs/CI.md)
- [M7 performance evidence](docs/M7_PERFORMANCE.md)
- [Worklog](WORKLOG.md)

Production previews:

- [Dark theme](docs/kubecanvas-dark.png)
- [Light theme](docs/kubecanvas-light.png)
