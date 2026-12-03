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
