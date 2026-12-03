# KubeCanvas

KubeCanvas is a **local-first Kubernetes architecture visualizer and learning workbench**. This repository contains a working Phase 0–2 vertical slice: edit Kubernetes YAML and explore the declared resources and expected workload relationships without a cluster.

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

- Multi-document YAML parsing with a 1 MiB input limit, 200-document limit, source locations, and structural diagnostics.
- A normalized resource model with original source configuration retained separately from renderer-safe graph data.
- Generic nodes for unknown Kubernetes kinds; unsupported kinds do not crash analysis.
- Deployment expansion into an **expected** ReplicaSet and expected Pods, including pod-template labels, containers, images, and ports.
- Declared Pod container summaries and exact, same-namespace Service → Pod selector relationships with matched-label evidence.
- Warnings for Service selectors that match no declared or expected Pods. Names alone never create relationships.
- Monaco YAML editing with local workers, syntax highlighting, folding, search/replace, and diagnostic markers. Monaco and both fonts are bundled locally; no editor or font CDN is used.
- A 350 ms editor-to-analysis debounce. Invalid YAML preserves the last valid graph and shows a visible stale-configuration banner.
- React Flow + ELK architecture visualization with top-down layout, pan/zoom support, node dragging, Ctrl/Cmd multi-select, fit view, auto-layout, minimap, and resource search/focus.
- A selection-only inspector with Overview, Relationships, YAML, and Explanation tabs. Expected resources point back to their declaring source.
- Collapsible diagnostics with source locations and declared/expected/relationship counts.
- YAML import with unsaved-change confirmation and local source download.
- Dark and light themes. Only the theme is persisted in `localStorage`; manifests are not persisted.

Expected Pods are capped at 100 per Deployment, with an explicit truncation warning. Analysis currently recomputes the single-file graph rather than applying incremental graph patches.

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
```

Verification for this slice:

- Clean `npm ci`: 258 packages, zero reported vulnerabilities.
- `npm test`: **97 tests passed in 13 files**, including parser, graph, store, inspector, diagnostics, accessibility, and documentation checks.
- `npm run typecheck`, `npm run lint`, and `npm run build`: passed.
- `npm run test:e2e`: **18 Playwright tests passed**, including the required workflows, 375/768/1280 px layouts in both themes, axe checks, and advanced group/layout behavior.

M1 correctness and safety is complete. `docs/ACCEPTANCE.md` contains item-by-item evidence. The full product remains incomplete; later milestones are not implied by this verification.

## Known limitations

- Single in-memory manifest; no multi-file or persistent project system.
- Structural validation only; no complete Kubernetes schema validation or schema autocomplete.
- Semantic relationships are limited to Deployment, Service, and Pod behavior described above. Other kinds are generic nodes.
- No Go backend, Helm, Kustomize, kubeconfig, cluster, learning/simulation, telemetry, or AI modules.
- The main JavaScript bundle is about 6.26 MB (1.72 MB gzip) and has not been optimized.
- ELK runs asynchronously on the main thread. Large-graph rendering has not been benchmarked.
- Optional follow-ups outside M1 acceptance include Monaco undo/redo, pointer-pan, minimap viewport interaction, and reduced-motion-specific checks.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Core API](docs/API.md)
- [Supported resources](docs/SUPPORTED_RESOURCES.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [Acceptance evidence](docs/ACCEPTANCE.md)
- [Worklog](WORKLOG.md)

Production previews:

- [Dark theme](docs/kubecanvas-dark.png)
- [Light theme](docs/kubecanvas-light.png)
