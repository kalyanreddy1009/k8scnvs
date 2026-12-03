# Roadmap

This roadmap uses the original **Phase 0–8** numbering. “Implemented” describes the verified vertical slice, not production completion. The acceptance record remains conditional where browser, accessibility, responsive, and performance checks are incomplete.

## Phase 0 — Foundation and contracts

**Status: Complete**

- Vite, React, strict TypeScript, npm lockfile, ESLint, and Vitest/jsdom.
- Plain-CSS tokens, local fonts, documented module boundaries, provenance, and security rules.
- Executable core, store, and component tests replace the initial no-test foundation.

## Phase 1 — Functioning shell and basic file handling

**Status: PARTIAL — the local single-file shell works; persistence and backend work remain deferred**

- Dark/light workbench, navigation rail, searchable resource explorer, graph/editor/inspector/diagnostics regions.
- Local Monaco bundle and worker; YAML editing, source navigation, import up to 1 MiB, unsaved-change confirmation, and source download.
- Future navigation destinations are disabled honestly.
- Only theme preference persists. Multi-file projects, saved/persistent projects, accounts, and a backend are not implemented.

## Phase 2 — Deployment + Service live graph milestone

**Status: Implemented and verified within the documented limits**

- Pure YAML parsing, normalization, renderer-independent graph DTOs, and source-located diagnostics.
- Declared Deployment and Service nodes; expected Deployment → ReplicaSet → Pod expansion with `inferred` edges.
- Declared Pod containers and exact same-namespace Service → Pod `selector` edges with `matchedLabels`.
- Default replica count 1, 100 expected-Pod rendering cap with warning, and no-match Service warnings.
- Zustand last-valid-on-error snapshots, 350 ms reanalysis, stale-result banner, and valid recovery.
- Resource/relationship inspection and Secret graph/inspector redaction with hostile-input regressions.
- Automated tests and manual production-preview workflows are recorded in [Acceptance](ACCEPTANCE.md).

The milestone does not fabricate observed Pods, endpoints, traffic, health, rollout status, or controller activity. It is not a claim of full production readiness.

## Phase 3 — Broader Kubernetes resource coverage

**Status: Partial; next functional phase**

Implemented now:

- Generic normalization and declared-node rendering for arbitrary known or unknown kinds with valid identity fields.
- Declared Pod container summaries and selector participation.
- Category styling for a set of common kinds and neutral styling for unknown kinds.

Still to do:

- Kind-specific semantics and relationships beyond Deployment, Service, and Pod.
- Semantic support for StatefulSet, DaemonSet, Job, Ingress, ConfigMap, and other kinds; generic rendering alone does not provide it.
- Stronger Kubernetes validation, broader fixtures, and explicitly documented relationship rules.

Helm and Kustomize are **not** part of this phase and remain in Phase 4.

## Phase 4 — Helm and Kustomize integration

**Status: Not done**

- Evaluate an optional local Go helper for rendering explicitly selected Helm charts and Kustomize overlays.
- Keep browser-local YAML analysis usable without the helper.
- Go, Helm, Kustomize, kubectl, and Docker are absent in the current environment; no helper or integration exists.

## Phase 5 — Learning and simulation

**Status: Not done**

- Structured Learning Lab modules, contextual explanations, guided exercises, and progress tracking.
- Replica scaling, Pod failure, scheduling, networking, storage, and configuration-error scenarios.
- Simulation outcomes must remain clearly distinct from observed events and real scheduler results.

No learning engine, simulation engine, or fake runtime events exist.

## Phase 6 — Live cluster integration and desired versus actual state

**Status: Not done**

- Explicit kubeconfig/context selection through a narrowly scoped, read-only local integration boundary.
- Observed resources and relationships with source and collection-time provenance, watches, and resilient refresh/reconnection.
- Clear declared/expected/observed comparison without turning static `status` text or API defaults into live evidence or false drift.

There is no cluster connection, Go service, kubeconfig reader, watch pipeline, or observed-state comparison.

## Phase 7 — Observability and optional AI

**Status: Not done**

- Telemetry provider abstraction, Prometheus/OpenTelemetry integrations, and observed-traffic visualization only when backed by real telemetry.
- Optional context-aware AI with source grounding, Secret redaction, provider abstraction, and no invented runtime facts.
- Durable project/cloud workflows are also future enhancements, not current capabilities.

No telemetry, observed traffic, AI integration, account system, or project service exists.

## Phase 8 — Hardening and production readiness

**Status: Ongoing; not production complete**

Completed hardening in this slice includes fail-closed Secret field handling, prototype-pollution regression coverage, local asset serving, input limits, and production-preview smoke checks.

Remaining work includes:

- Complete keyboard and reduced-motion audits; reliable Monaco undo/redo verification.
- Verify empty-canvas pan and minimap viewport interaction.
- Exercise the responsive matrix and add automated browser/E2E coverage.
- Profile large-graph rendering, consider moving layout off the main thread, and split the approximately 6.26 MB main JavaScript chunk.
- Reassess security and distribution before any production claim.

See [Acceptance](ACCEPTANCE.md) for the conditional decision and precise unexecuted checks.

## Enhancement audit and M2 plan

M1 is independently verified: 97 unit/component tests and 18 browser tests pass, including all adversarial requirements. The following assessment extends the existing architecture rather than replacing it. No M2 implementation has started.

### Existing implementation assessment

- React 19, strict TypeScript, Vite, Zustand, React Flow/ELK, Monaco, and `yaml` are established and working.
- `src/core/index.ts` is UI-independent and provides parsing, normalization, relationships, graph models, and redaction.
- One in-memory manifest, one store, and one graph connect the explorer, editor, inspector, and diagnostics.
- The M1 suite proves selectors, scope, per-document stale state, Secret safety, grouping, keyboard behavior, responsive layout, and accessibility.
- There is no backend, persistent project store, multi-file model, bundled schema service, worker pipeline, Helm integration, or cluster integration.
- ELK and parsing run on the main thread, and the Monaco-containing bundle is approximately 6.26 MB. These are M2 performance constraints, not reasons to replace the working stack.

### Feature gap assessment

| Capability | Current state | Existing implementation | Required enhancement | Dependencies | Milestone |
| --- | --- | --- | --- | --- | --- |
| Visual design and workspace | Implemented | Dark/light three-region workbench, explorer, graph, inspector, diagnostics | Preserve it while extending projects and file tabs | Existing CSS/components | M2 |
| Live YAML editor | Partially implemented | Monaco YAML syntax, markers, Find/Replace, debounce | Multi-file tabs, schema validation, autocomplete, formatting, lazy loading | Bundled schemas, Monaco, workers | M2 |
| Resource intelligence | Partially implemented | Deployment/Pod/Service semantics, generic nodes, scope, Lists, selectors | Registry and full kind/reference coverage | Core module split first | M2 split; M3 coverage |
| Architecture graph | Partially implemented | One graph with incremental layout, groups, minimap, keyboard | Seven layout modes, namespace/Node boundaries, filters, exports | Shared graph, export adapters | M3 |
| Helm | Missing | None | Actual official Helm rendering and visual diff | Optional Go helper and approved threat model | M5 |
| Kustomize | Missing | None | Actual official Kustomize rendering and overlay diff | Optional Go helper and approved threat model | M5 |
| Simulation | Missing | None | Pure-function scenarios with explicit Simulated labels | Real resource engine | M4 |
| Learning | Missing | Contextual resource explanations only | Eight-part lessons and saved progress | Real graph/editor, lesson content | M4 |
| Live cluster state | Missing | None | Read-only client, watches, runtime state | kind/k3d, client-go, approved design | M6 |
| Desired versus actual state | Missing | Declared/expected only | Drift-aware comparison without false defaults | Cluster integration | M6 |
| Traffic and observability | Missing | No traffic is fabricated | Real Prometheus/OpenTelemetry/Kiali data with unavailable-state handling | Telemetry providers | M6 |
| Optional AI | Missing | None | Grounded provider-independent assistant with Secret redaction | Project context and provider adapters | M6 |
| Import/export | Partially implemented | Single YAML import with unsaved confirmation; source download | Safe folders/ZIPs and diagram/report exports | Safe archive reader, serializers | M2 ingestion; M3 export |
| Project management | Partially implemented | One unsaved in-memory file | Versioned projects, variants, multiple files/tabs, saved layouts/view mode | IndexedDB and migration tests | M2 |
| Backend architecture | Missing | Browser-only core | Documented loopback helper contract now; implementation only when needed | Approved M5 threat model | M2 contract; M5 helper |
| Security | Implemented for current boundary | Redaction, input limits, safe imports, no source persistence | Secret opt-in persistence, safe ZIPs, separate security review | Versioned storage, archive validation | M2 and M7 |
| Performance and reliability | Implemented but requiring improvement | Incremental graph layout, debounce, cancellation of stale layouts | Cancellable parser/layout workers and measured bundle/latency targets | Web Workers, code splitting | M2 |
| Testing | Implemented for M1 | 97 Vitest and 18 Playwright tests | Preserve all tests and add project/schema/worker/ZIP coverage | Existing Vitest/Playwright/axe | Every milestone |
| Product scenarios A–C | Implemented | Deployment/replicas, multi-container Pods, Service selectors | Preserve with new projects | Existing engine | M2 regression |
| Product scenarios D–G | Missing | No Helm, live cluster, or guided break/fix lesson | Real Helm, read-only cluster, and learning workflows | M4–M6 | M4–M6 |
| Additional capabilities from enhance_prompt section 9 | None listed | Nothing extra invented | No extra scope | None | N/A |

### Integration architecture

```text
Native IndexedDB repository
  ↕ versioned projects/files/layouts/migrations
Workspace store — one project, one resource graph
  ↕
Safe folder/ZIP ingestion → multi-file model → schema/parser worker → relationship graph → ELK worker → existing views
```

- Keep one store and one graph. Persistence is an adapter, not a second source of truth.
- Keep the existing public core API while splitting parser, model, relationships, graph, and redaction into focused modules.
- Keep Secret source out of IndexedDB by default. An explicit opt-in is required before storing raw Secret values, and the UI explains that IndexedDB is not secure credential storage.
- Move expensive parsing/layout into cancellable Web Workers. UI state commits only the newest job result.
- Use bundled versioned schemas only; validation and autocomplete never require network access.
- Document the M5 helper API now, but build no backend before it is needed.

### Dependency assessment

| Choice | Recommendation | Alternatives and cost |
| --- | --- | --- |
| IndexedDB (native browser API) | **Preferred** for projects and migrations: no dependency, no bundle cost, and direct control over schema versions. | Dexie is a credible convenience wrapper but adds dependency surface and another abstraction. Revisit only if native repository code becomes difficult to maintain. |
| `fflate` for ZIP ingestion | **Candidate only when ZIP work starts**: MIT, maintained, and its npm description advertises an 8 kB package. | JSZip is larger and licensed MIT OR GPL-3.0-or-later. Measure actual tree-shaken cost and extraction behavior before choosing; safe limits are mandatory either way. |
| `ajv` for bundled JSON-schema validation | **Candidate for the schema task**: MIT and established for actual schema semantics. | Hand-written checks would not satisfy full-schema validation. Measure validator/schema bundle cost and lazy-load it; do not add it for basic structural checks already present. |
| Existing `yaml`, Monaco, React Flow, and browser Web Workers | **Reuse**; no new dependency is justified for these capabilities. | Do not add a second YAML parser, graph engine, or worker wrapper without measured evidence. |

No dependency is installed by this plan. Every candidate requires a one-line justification and an actual bundle measurement at implementation time.

### M2 task sequence and acceptance checks

1. **Baseline inventory and measurements**
   - Record current bundle and 500-node analysis/main-thread metrics.
   - Acceptance: baseline evidence is committed, and all 97 unit/component plus 18 browser tests still pass.

2. **Versioned IndexedDB project repository**
   - Add create, rename, import, reopen, delete, autosave, variants, saved layouts, and selected view mode.
   - Acceptance: reload/migration tests preserve data; every operation has E2E coverage; Secret-containing files are not persisted without explicit opt-in and the consequence is explained in the UI.

3. **Multi-file model and editor tabs**
   - Add versioned files, dirty states, tabs, and cross-file relationships while preserving per-document stale behavior.
   - Acceptance: Deployment and Service in separate files connect correctly; editing one file updates the graph without reviving a stale document.

4. **Safe folder and ZIP ingestion**
   - Add path-traversal, entry-count, individual/total-size, nesting, and compression-ratio limits while preserving originals.
   - Acceptance: malicious traversal, oversized entries, excessive entry counts, and zip bombs are rejected with located diagnostics; valid folders and archives open.

5. **Core module split with API compatibility**
   - Split parser, model, relationships, graph, and redaction behind the existing public API, without moving React dependencies into core.
   - Acceptance: every existing import and all 97 tests remain valid, and `src/core` contains no React, Zustand, Monaco, or React Flow imports.

6. **Offline schema validation and editing**
   - Bundle a pinned Kubernetes schema version and add validation, autocomplete, and formatting.
   - Acceptance: schema errors, completion, and formatting work with network disabled and across supported resource kinds; no runtime schema download occurs.

7. **Cancellable incremental parser and layout workers**
   - Move analysis and ELK into Web Workers, commit only the newest result, and preserve positions/viewport.
   - Acceptance: stale jobs cannot overwrite newer edits; at 500 rendered nodes analysis is under 200 ms and no main-thread task exceeds 100 ms, with before/after measurements.

8. **Monaco and bundle optimization**
   - Lazy-load only the YAML editor assets required by KubeCanvas.
   - Acceptance: initial non-Monaco JavaScript is under 350 KB gzip, the editor still works offline, and the production build records the before/after sizes.

9. **Backend boundary contract (documentation only)**
   - Define the future helper's loopback, origin check, session token, argument allowlist, timeout, cancellation, and isolation contract.
   - Acceptance: `docs/ARCHITECTURE.md` contains the contract and threat model; no helper is built before M5 and no cluster capability is claimed.

10. **Final regression, accessibility, and documentation gates**
    - Update supported resources, API, functionality inventory, acceptance evidence, and migration notes.
    - Acceptance: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:e2e`, and axe all pass, with no functionality inventory loss.

### Migration and compatibility risks

- **Secret persistence:** raw source is needed for exact re-opening, but storing it also stores Secret values. Default-deny persistence for Secret-containing files and require explicit informed opt-in; never pretend redacted persistence is equivalent to secure storage.
- **Schema migrations:** version saved data, write forward migrations with fixtures, and keep a readable backup before migration. Never silently discard projects or layouts.
- **Cross-file identity:** include normalized path, group, kind, namespace, and name in identity to avoid collisions; never match by kind or filename alone.
- **Worker races:** sequence and cancel jobs so an old parser/layout result cannot replace newer source state.
- **API compatibility:** split the core only behind its existing public API; no UI-owned parsing or relationship logic is allowed to migrate into core.
- **Bundle regressions:** compare initial and lazy chunks rather than claiming a target from dependency size alone.
- **No-loss verification:** recheck `docs/FUNCTIONALITY.md` at the end of M2 and report every added, corrected, or removed behavior explicitly.

### Approval gate

This is the proposed M2 plan only. No M2 source implementation has begun. Await explicit approval before task 1.
