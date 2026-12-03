KubeCanvas: Existing Project Enhancement and Feature Integration

Primary instruction

An existing KubeCanvas application has already been developed using an earlier product specification and build prompt.

Your task is NOT to create KubeCanvas from scratch.

Your task is to inspect, understand, enhance and extend the existing KubeCanvas implementation by integrating the additional capabilities described in this specification.

Treat the existing repository as the source of truth for the current application architecture, technology stack, implemented features and design decisions.

The goal is to evolve the existing application into a comprehensive Kubernetes architecture visualization, engineering, simulation, observability and learning platform without unnecessarily rewriting or destabilizing what already works.

Timing and precedence

Run this only after Milestone 1 (M1: correctness and safety) is complete and reported. If M1 work is still in progress, finish it first.

When instructions conflict, follow this order:

1. My latest direct message.
2. This file.
3. The M1-M7 milestones (the M1 prompt you already received, and section 8 below).
4. prompt.md, which remains the full product specification.

The repository is the source of truth for what exists today. prompt.md and documented Kubernetes behaviour decide what is correct. Incorrect behaviour is a bug to fix, not functionality to preserve.

No-loss guarantee

* No working feature may be removed, hidden, disabled or reduced. If a change appears to require it, stop and ask me.
* No requirement in prompt.md may be dropped. Anything not built yet must be assigned to a milestone and tracked.
* Before each milestone, record a functionality inventory in docs/FUNCTIONALITY.md: each user-visible feature, where it is implemented, and the test or manual check that proves it. Recheck it at the end of the milestone and report any difference.
* Correcting wrong results, leaked Secrets or misleading warnings is not a loss. List such changes explicitly.

1. Mandatory rules

1. Do not recreate the project.
2. Do not replace the existing technology stack without a documented technical justification.
3. Do not discard or rewrite working features simply to match a proposed architecture.
4. Do not assume that a feature is missing before inspecting the source code.
5. Do not introduce duplicate implementations of existing capabilities.
6. Reuse existing components, services, APIs, state models and utilities wherever practical.
7. Preserve the existing UI design language and improve it consistently rather than redesigning everything.
8. Maintain compatibility with existing projects, saved configurations and workflows. Saved projects are introduced in M2; from then on, version all saved data, test migrations and never lose user data.
9. Avoid unnecessary dependency additions.
10. Implement changes incrementally and test existing functionality throughout.
11. Do not use mock implementations as substitutes for production functionality.
12. Clearly distinguish implemented, partially implemented, planned and unsupported capabilities.
13. Write a failing test before each fix or behaviour change. Never weaken, skip or delete a test to get a pass. If a test encodes wrong Kubernetes behaviour, explain why before changing it.
14. Keep declared, expected, simulated and observed state distinct. Never invent runtime state or draw relationships based on similar names.
15. Keep src/core independent of React, Zustand, Monaco and React Flow. Identify resources by API group and kind, not kind alone.
16. Never expose Secret values outside the source editor and source download.
17. Use small commits. Do not push, rewrite history or delete user files.
18. Do not install system tools (Go, Helm, Kustomize, kubectl, Docker) without asking me.

2. Initial repository audit

2.1 Verify M1

Do not rely on WORKLOG.md or your own earlier report. Check all 20 M1 items against the code, the tests and the running app. If the M1 prompt is no longer in your context, ask me to paste it; do not reconstruct it.

* For each item, report done, partial or not done, with a test name or file and line.
* Run unit tests, typecheck, lint, build and end-to-end tests. Quote the real results.
* Test adversarially: Secret redaction in annotations, nested Lists, diagnostics and parser errors; numeric labels; importing a broken file; failure isolation between documents; the global node cap; keyboard inspection; accessible names on mobile.
* Fix any M1 gap, then rerun every check. Do not start M2 with an M1 item incomplete unless I accept it.

2.2 Repository audit

Reuse findings from existing documentation after checking them against the code. M1 gap fixes are the only source changes allowed during the audit.

Before modifying source code, inspect the existing repository.

Understand:

* Frontend framework and application structure.
* Backend architecture, if present.
* Existing state management.
* Existing resource models.
* YAML parsing and validation.
* Kubernetes resource relationship detection.
* Architecture graph rendering.
* Existing Helm support.
* Local persistence.
* Import and export.
* Existing integrations.
* UI component library and design system.
* Existing tests and development scripts.
* Deployment and build configuration.
* Existing technical limitations.

Read the existing documentation and inspect the relevant implementation files.

Do not rely solely on the README or project description.

3. Feature gap analysis

Create a feature assessment table with:

Capability	Current state	Existing implementation	Required enhancement	Dependencies	Milestone

Classify each capability as:

* Already implemented.
* Partially implemented.
* Missing.
* Implemented but requiring improvement.
* Blocked by an architectural limitation.

Cover every section of prompt.md (including 5-23 and the scenarios in 26), every milestone in section 8 and anything I list in section 9. Every row that is not already implemented needs a milestone. Save the table in docs/ROADMAP.md.

Identify opportunities to extend existing components instead of creating new ones.

Provide a concise technical assessment before substantial modifications.

4. Architecture preservation

Use the existing architecture as the starting point.

Before introducing new services, modules, packages or databases, determine whether the existing application already provides the required capability.

Preserve the existing Kubernetes resource model and architecture graph wherever possible.

If an architectural extension is necessary:

* Explain why it is needed.
* Identify affected modules.
* Explain compatibility implications.
* Define a migration strategy.
* Preserve existing correct behavior.
* Add appropriate regression tests.

Do not refactor unrelated modules during feature implementation. Refactors named in section 8 are approved when their milestone begins.

5. Integration strategy

The development strategy is to extend KubeCanvas independently and selectively integrate established open-source technologies.

Research and recommend reusable libraries, APIs, SDKs and tools for each additional capability.

Evaluate:

* Technical compatibility.
* License.
* Project maintenance.
* Security.
* API stability.
* Integration complexity.
* Runtime requirements.
* Performance.
* Long-term maintenance cost.

Do not adopt a dependency merely because it exists.

Prefer official Kubernetes APIs and maintained projects where appropriate.

Research in depth only what the current milestone needs. For every dependency added, record the need, alternatives considered and bundle cost.

6. Implementation workflow

After the audit:

1. Present the existing implementation assessment.
2. Present the feature gap analysis.
3. Recommend an integration architecture.
4. Identify dependencies and implementation order.
5. Use the milestones in section 8 and define one runnable acceptance check per task. You may recommend reordering milestones; do not reorder them without my approval.
6. Identify migration and compatibility risks.
7. Present the detailed M2 plan, then stop and wait for my approval.
8. After approval, implement that milestone in small, testable increments.

Once a milestone is approved, do not stop at a proposal or partial result: complete all of it. Stop early only when blocked or when a decision is mine to make. At the end of each milestone, report, present the plan for the next one and wait for approval.

M5 and M6 each also need a design and threat model approved by me before any code is written.

After each feature group:

* Run relevant tests.
* Run existing regression tests.
* Fix introduced regressions.
* Update documentation.
* Update the implementation checklist.
* Report completed and remaining work.

At the end of each milestone also report: status of each item with evidence, exact check results, functionality inventory differences, what was not verified and why, known limitations and the next step.

7. Definition of success

The final result must be the original KubeCanvas application enhanced with the requested capabilities.

Existing functionality must continue to work.

New features must integrate with the existing application rather than exist as disconnected prototypes.

The application should evolve without unnecessary rewrites, duplicate subsystems or loss of existing user data.

A milestone is complete only when:

* Every item has passing evidence, and all earlier tests still pass.
* Typecheck, lint, build, end-to-end and accessibility checks pass.
* The functionality inventory shows no loss.
* Features share one resource graph and store.
* Data saved by earlier versions still opens (from M2 on).
* Security-relevant changes have had a separate review with no open critical or high issue.
* README, ROADMAP, SUPPORTED_RESOURCES, ARCHITECTURE, API and WORKLOG match the code.

The fundamental principle: extend the existing product, preserve what works, and integrate new capabilities through the smallest technically sound changes.

8. Milestones

These are minimum scopes. prompt.md requirements assigned in section 3 are added to them, not replaced by them.

M2 - Projects, editor and performance (finish Phases 1 and 2)

* Local projects (IndexedDB): create, rename, import, reopen, delete, autosave, configuration variants, saved layouts and selected view mode. Do not persist Secret values without explicit opt-in, and explain the consequence in the UI.
* Multiple files, folders and tabs. Import folders and ZIPs with path traversal, size, entry count and compression ratio limits. Preserve original files. Resolve references across files.
* Versioned Kubernetes schemas bundled locally, schema validation, autocomplete and formatting.
* Split src/core/index.ts into parser, model, relationships, graph and redaction while keeping its public API.
* Incremental updates. Parsing and layout in cancellable Web Workers. Lazy-load Monaco with only the languages needed.
* Targets: initial JS under 350 KB gzip excluding lazy Monaco; at 500 rendered nodes, analysis under 200 ms and no main-thread task over 100 ms. Report before and after measurements.
* Phase 1 backend foundation: define the module boundary and API contract now. The helper itself is built in M5, where it is first needed.

M3 - Kubernetes resources and views (finish Phase 3)

* A registry with one module per kind: summary, references, expansion, diagnostics and explanation.
* Every kind in prompt.md 8.1 and every relationship in 8.3, including StatefulSet ordinals and volumeClaimTemplates, DaemonSet (no invented Pod count without Nodes), Job, CronJob, init and native sidecar containers, EndpointSlice, quotas, limits, security contexts, affinity, taints, CRDs and custom resources.
* Missing targets shown as unresolved with the wording "not found in this project". Respect optional references and built-ins.
* Positive, missing-target and wrong-namespace fixtures for each kind where applicable.
* All seven layout modes in section 9 as views of one graph; namespace and Node boundaries, grouping, expand/collapse, filters and relationship highlighting.
* Complete the inspector in section 6, showing only applicable tabs.
* Export SVG, PNG and PDF with title and legend, plus resource inventory, relationship data, YAML and project configuration. Exported reports and diagrams never contain Secret values; YAML and project exports that include source Secrets require explicit confirmation.

M4 - Learning and simulation (Phase 5)

* First deliver three complete lessons using the real engine: Deployments and replicas, Services and selectors, ConfigMaps and Secrets. Each has all eight parts in section 13 and saved progress. Then build every remaining module in section 13.
* Every scenario in section 12 as pure functions with step-by-step explanations: scaling, Pod failure, scheduling, networking, storage and configuration errors. Always labelled "Simulated".
* A plain-language summary after each configuration change.

M5 - Helm and Kustomize (Phase 4)

* Optional local Go helper using official tooling: loopback only, origin check, session token, argument allowlist, timeouts and isolation. The browser app stays fully usable without it.
* Everything in sections 10 and 11, including dependencies, values overrides, overlays, rendered manifests, diagnostics and visual diff.

M6 - Cluster, observability and AI (Phases 6 and 7)

* Read-only cluster access, watches, reconnection, live status and desired versus actual comparison (sections 14 and 15). Verify with kind or k3d; never claim cluster features work without a real run.
* Then telemetry (section 16): Prometheus, OpenTelemetry and optional Kiali. Show traffic only when backed by real data; show missing metrics as unavailable.
* Then the optional, provider-independent AI assistant (section 17), grounded in project data with Secrets redacted. The app must work fully without it.

M7 - Production readiness (Phase 8)

* Security review, performance testing, accessibility and responsive matrix, cross-browser tests, error handling, CI, Docker, deployment documentation and final acceptance of scenarios A-G in section 26.

9. Additional capabilities

In this file, "additional capabilities" means the unimplemented requirements of prompt.md, the milestones above and anything listed here:

* None yet.

Do not invent others. Assign anything listed here to a milestone and define its acceptance check before building it.

10. Begin

Start with section 2.1, then 2.2 and section 3. Present the results and the M2 plan, then stop for approval.
