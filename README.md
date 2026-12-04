# KubeCanvas

KubeCanvas is a **local-first Kubernetes architecture visualizer and learning workbench**. This repository contains a working Phase 0–2 vertical slice: edit multi-file Kubernetes YAML, persist local projects safely, validate core resources with bundled schemas, and explore declared resources and expected workload relationships without a cluster.

It is not yet the complete eight-phase product. Helm, Kustomize, live clusters, simulation, telemetry, and AI are not implemented.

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

Open the local URL printed by Vite. No KubeCanvas backend, account, API key, or Kubernetes cluster is required.

## What works

- Multi-file, multi-document YAML parsing with per-file limits, located diagnostics, accessible editor tabs, and cross-file selector relationships. Resource identity is API group + kind + namespace + name; duplicates name both declarations.
- Versioned local projects and variants with create, rename, import, reopen, delete, autosave, saved layouts, revision conflicts, migration backups, and explicit quota/unavailable/blocked states.
- Default-deny Secret persistence with direct/List/annotation detection, clear Not saved states, other-file saving, explicit opt-in, and revocation deletion. No encryption claim is made.
- Safe folder and streamed ZIP ingestion with actual-byte size, count, depth, and compression-ratio limits. Failed imports preserve the current graph.
- Real offline v1.34.12 Pod, Service, and Deployment schema validation and completion, plus YAML formatting. Unknown resources report `schema unavailable` and stay editable.
- Generic nodes for unknown Kubernetes kinds; Deployment expansion into an **expected** ReplicaSet and ordered expected Pods, with groups and global caps.
- Declared Pod summaries and exact, same-namespace Service → Pod selector relationships with matched-label evidence. Names alone never create relationships.
- Cancellable analysis/schema and ELK workers with safe fallbacks. Invalid YAML preserves the last valid graph; valid documents/files remain current beside stale invalid ones.
- Monaco YAML editing with local workers, syntax highlighting, folding, search/replace, schema markers, completion, and formatting. Only the editor API and required YAML assets are loaded.
- React Flow architecture visualization with stable positions/viewport, pan/zoom, dragging, multi-select, fit, auto-layout, minimap, and resource search/focus.
- A selection-only inspector, collapsible diagnostics, accessible dark/light themes, responsive explorer, and local source download.

Expected Pods are capped at 100 per Deployment and 500 expected nodes globally, with explicit warnings. Analysis recomputes the active variant graph rather than applying incremental relationship patches.

## Provenance and safety

KubeCanvas distinguishes **declared** configuration from **expected** Kubernetes behavior. Expected controllers and Pods are dashed and labelled; they are never presented as observed cluster state. No traffic, health, readiness, endpoints, or runtime status is fabricated.

Secret `data` and `stringData` values are redacted at the graph boundary and fail closed for mapping and non-mapping values. Prototype-free cloning also prevents the tested `__proto__` inherited-property disclosure bypass. Source YAML remains in memory for editing and source export, so the editor and downloaded source can intentionally contain user-supplied Secret values. Do not treat the application as encrypted credential storage.

## Commands

```sh
npm run dev        # Development server
npm run build      # Typecheck and production build
npm run preview    # Serve the production build
npm run typecheck  # Strict TypeScript checks
npm run lint       # ESLint
npm test           # Vitest once
npm run test:watch # Vitest watch mode
npm run test:e2e   # Playwright workflows and axe checks
npm run test:bundle # Initial JavaScript and Monaco asset budget
```

Verification for this slice:

- `npm test`: **144 tests passed in 21 files**, including all original M1 checks and the M2 contract/schema/persistence/ingestion suites.
- `npm run typecheck`, `npm run lint`, and `npm run build`: passed.
- `npm run test:e2e`: **45 Playwright tests passed**, including the original workflows and axe matrices plus persistence, ingestion, offline schemas, workers, and lazy loading.
- `npm run test:bundle`: **212,709 gzip bytes** of initial non-Monaco JavaScript, under the 350,000-byte target; no non-YAML Monaco assets.
- Worker analysis at 500 nodes: **68.4 ms median / 90.1 ms maximum**. The separate main-thread long-task target is missed: **6 tasks over 100 ms, longest 582 ms**, with development React profiling evidence.
- `npm audit`: two moderate advisories in Monaco's existing dompurify dependency; no breaking forced downgrade was applied. See `docs/DEPENDENCIES.md`.

M1 correctness/safety and M2 integration are complete except for the explicitly measured main-thread limitation. `docs/ACCEPTANCE.md` contains item-by-item evidence. The full product remains incomplete; later milestones are not implied.

## Known limitations

- Semantic relationships and bundled schemas are limited to Deployment, Service, and Pod behavior described above. Other kinds are generic nodes with `schema unavailable`.
- No Go backend, Helm, Kustomize, kubeconfig, cluster, learning/simulation, telemetry, or AI modules. The future helper is only a documented contract.
- Worker analysis meets the under-200 ms target, but development React rendering still produces 6 long tasks over 100 ms (longest 582 ms). No performance target was changed.
- Offline behavior is verified after local assets are cached; cold-offline installation/service-worker packaging is not implemented.
- Optional follow-ups include Monaco undo/redo, pointer-pan, minimap viewport interaction, reduced-motion-specific checks, and production-rendering profiling.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Core API](docs/API.md)
- [Supported resources](docs/SUPPORTED_RESOURCES.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [Acceptance evidence](docs/ACCEPTANCE.md)
- [Performance evidence](docs/M2_PERFORMANCE.md)
- [Dependency decisions](docs/DEPENDENCIES.md)
- [Functionality inventory](docs/FUNCTIONALITY.md)
- [Worklog](WORKLOG.md)

Production previews:

- [Dark theme](docs/kubecanvas-dark.png)
- [Light theme](docs/kubecanvas-light.png)
