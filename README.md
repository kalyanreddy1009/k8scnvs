# KubeCanvas

KubeCanvas is a **local-first Kubernetes architecture visualizer and learning workbench**. Edit multi-file Kubernetes YAML, persist projects safely, validate supported resources, explore seven views, export redacted reports, complete 27 lessons, run analytical scenarios, and render local Helm charts or Kustomize overlays through an optional official-SDK helper.

It is not yet the complete eight-phase product. Live clusters, telemetry, and AI are not implemented; M6 is not approved.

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

Expected Pods are capped at 100 per Deployment and 500 expected nodes globally, with explicit warnings. Analysis recomputes the active variant graph rather than applying incremental relationship patches.

## Provenance and safety

KubeCanvas distinguishes **declared** configuration from **expected** Kubernetes behavior. Expected controllers and Pods are dashed and labelled; they are never presented as observed cluster state. No traffic, health, readiness, endpoints, or runtime status is fabricated.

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
npm run test:go    # Native Go helper tests
npm run test:go:race # Go race tests where CGO/compiler support exists
npm run vet:go     # Go static analysis
npm run fmt:go     # Fail if gofmt -l reports a file
npm run test:bundle # Initial JavaScript and Monaco asset budget
```

Verification for this slice:

- `npm test`: **409 tests passed in 46 files**, including all M1–M4 checks and the M5 rendering/client/ingestion suites.
- `npm run typecheck`, `npm run lint`, and `npm run build`: passed.
- `npm run test:go`, `npm run vet:go`, and `npm run fmt:go`: passed. Linux build/test compilation passed. Race execution was attempted but is unsupported with CGO disabled and no C compiler.
- `npm run test:e2e`: **80 Playwright tests passed**, including all previous workflows, helper absence, the pending-import race, and worker/Monaco error regressions.
- `npm run test:e2e:helper`: **10 Playwright tests passed**, covering both renderers/themes, real Monaco comparisons, axe, and responsive widths.
- `npm run test:bundle`: **244,716 gzip bytes** of initial non-Monaco JavaScript, under the 350,000-byte target; no non-YAML Monaco assets.
- Production analysis at 500 nodes: **54.1 ms median / 80.5 ms maximum** direct and **62.4 / 100.7 ms** worker. The unchanged main-thread assertion passes with **0 tasks over 100 ms; longest 100 ms**. An immediately preceding identical run reported 1 task at 102 ms; that measured miss is retained in the performance evidence.
- `npm audit --omit=dev`: **0 vulnerabilities** after pinning the existing transitive DOMPurify package to 3.5.1 with an npm override; Monaco remains 0.58.0. See `docs/DEPENDENCIES.md`.

M1 correctness/safety, M2 integration, M3 resources/views/exports, and M4 learning/simulation are complete. M5 implementation and technical gates are complete, but M5 is **not accepted**: the independent helper review found four high findings and isolated-worker remediation is implemented and independent re-review is pending. `docs/ACCEPTANCE.md` contains item-by-item evidence and remaining limitations. M6 is not approved.

## Known limitations

- CRDs, Gateway resources, Knative, and custom resources remain editable and graphable but report `schema unavailable`; no substitute schemas or observed state are invented.
- Remote Helm dependencies and remote Kustomize bases/resources are **not downloaded**. Only local and vendored content renders; missing remote content fails explicitly. Plugins, post-renderers, repository updates, and cluster lookup are disabled.
- No kubeconfig, live cluster, telemetry, or AI modules. Learning and simulation remain local and analytical; they do not claim live controller, scheduler, traffic, GitOps, or multi-cluster outcomes.
- Actual SDK rendering runs in a bounded same-executable child worker with parent-enforced timeout/tree cleanup and a 512 MiB Windows Job Object memory limit. POSIX uses process groups and rlimits; a descendant that deliberately calls `setsid` can still escape the POSIX group. Rendered YAML aliases and merge keys are rejected explicitly (`INVALID_RENDERED_OUTPUT`) rather than partially supported. Go race execution is unavailable on this host because CGO is disabled and no C compiler is installed; Linux compilation checks passed without execution.
- Production analysis and main-thread targets pass in `docs/M5_PERFORMANCE.md`. This is one Chromium/machine benchmark, not a cross-browser guarantee; M2 development long-task misses remain historical evidence.
- Full helper-free runs logged a separate `ResizeObserver loop completed with undelivered notifications` warning during the second-tab persistence workflow. It did not fail a test or reproduce the fixed worker `[object Event]`. The isolated second-tab regression passed with no `pageerror`; the longer-sequence warning's root is unconfirmed.
- Diagram export captures the selected view and saved layout, not transient search/highlight/collapse state. PDF is a single-page raster document, not selectable vector text.
- Offline behavior is verified after local assets are cached; cold-offline installation/service-worker packaging is not implemented.
- Optional follow-ups include Monaco undo/redo, pointer-pan, minimap viewport interaction, and reduced-motion-specific checks.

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
- [- [Worklog](WORKLOG.md)

Production previews:

- [Dark theme](docs/kubecanvas-dark.png)
- [Light theme](docs/kubecanvas-light.png)
