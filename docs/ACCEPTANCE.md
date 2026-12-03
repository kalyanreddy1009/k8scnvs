# First-milestone acceptance: Deployment + Service live graph

## Scope and decision

This record covers only the local Deployment + Service vertical slice. It does not accept Helm, Kustomize, cluster, observed-state, simulation, telemetry, AI, or production-readiness claims.

**Decision: CONDITIONAL.** The functional milestone works and the final production build passes. The complete acceptance matrix is not finished: A-16, M-09, M-10, and M-12 are partial; M-13 is not verified.

| Run metadata | Value |
| --- | --- |
| Working-tree identifier | No Git repository; no commits |
| Date and executor | 2026-12-03; OpenCode main session and delegated implementation/review agents |
| Node / npm | Node `v26.13.1`; npm `11.20.0` |
| OS / browser | Windows x64; in-app Chromium production preview at `http://127.0.0.1:4173` (browser version not captured) |
| Overall result | Conditional acceptance; 40 automated tests pass; documented manual gaps remain |
| Visual evidence | `docs/kubecanvas-dark.png`, `docs/kubecanvas-light.png` |

## Canonical fixture

The default `manifests/app.yaml` contains one Deployment and one Service in `boutique`, three replicas, two pod-template containers, and a matching Service selector. Its initial graph has six nodes: two declared resources, one expected ReplicaSet, and three expected Pods. It has seven relationships: four `inferred` hierarchy edges and three Pod-targeting `selector` edges with matched-label evidence. No observed state is present.

## Automated evidence

| ID | Check | Result / executed evidence |
| --- | --- | --- |
| A-01 | Clean dependency setup | **PASS** — `npm ci`: added 258 packages; `found 0 vulnerabilities`. A Windows preview file lock was resolved by stopping only the preview process and rerunning successfully. |
| A-02 | Strict TypeScript | **PASS** — `npm run typecheck` exited 0. |
| A-03 | Full ESLint | **PASS** — `npm run lint` exited 0. |
| A-04 | Complete unit/component suite | **PASS** — `npm test`: 4 test files, 40 tests passed. |
| A-05 | Production build | **PASS** — `npm run build -- --logLevel error` exited 0. The large Monaco-containing bundle remains a documented limitation. |
| A-06 | Declared identity, provenance, source locations | **PASS** — `src/core/index.test.ts`, `src/store/workspace.test.ts`; browser Service line 46 and expected-Pod Deployment line 2. |
| A-07 | Expected ReplicaSet + 3 Pods and inferred hierarchy | **PASS** — core graph tests and initial browser graph: 6 nodes, 4 inferred edges. |
| A-08 | Both containers on every expected Pod; no health state | **PASS** — core tests and browser DOM checks for all initial/scaled Pods. |
| A-09 | Selector edges and matched-label evidence | **PASS** — core tests, `src/components/Inspector.test.tsx`, and selected browser edge showing `app=storefront`. |
| A-10 | Replicas 3 → 5 | **PASS** — core/store tests plus direct Monaco keyboard edit: 5 Pods, 8 nodes, 11 relationships. |
| A-11 | Selector mismatch warning and no selector edges | **PASS** — core/diagnostics tests and browser: zero selector edges; located `{app=missing}` warning. |
| A-12 | Malformed YAML preserves exact last-valid graph | **PASS** — store identity test and browser before/after graph counts/nodes/edges with stale banner. |
| A-13 | Valid recovery replaces snapshot and clears stale state | **PASS** — store tests and browser recovery: 4 Pods, 9 relationships, no banner/errors. |
| A-14 | Declared and expected source inspection | **PASS** — browser Service and expected-Pod inspector/source checks. |
| A-15 | Declared/expected presentation; no observed claims | **PASS** — core model tests, browser badges/dashed expected nodes, source audit, and relationship explanation. |
| A-16 | Theme/diagnostic/inspector focused regressions | **PARTIAL** — 5 component tests cover Inspector and Diagnostics; store tests cover stale state; both themes were checked manually. No automated theme component test exists. |

Test breakdown: 32 core tests, 3 store tests, and 5 component tests.

Additional core-only smoke benchmark: 100 replicas produced 103 nodes and 201 relationships in about 8 ms on this machine. This is not a rendering-performance result.

## Production-browser evidence

| ID | Procedure | Result / evidence |
| --- | --- | --- |
| M-01 | Initial graph and provenance | **PASS** — 2 declared + 4 expected nodes, 7 relationships; expected labels/dashed outlines; no observed/live status. |
| M-02 | Containers in all expected Pods | **PASS** — every initial and 5-replica expected Pod showed `storefront` and `session-cache`; no running/ready state. |
| M-03 | Selector relationship inspection | **PASS** — selected Service-to-Pod edge exposed type `selector`, matched `app=storefront`, source/target, and a static no-observed-state explanation. |
| M-04 | Scale to 5 | **PASS** — direct Monaco Find + keyboard edit produced 5 expected Pods and 11 relationships; all nodes fit. |
| M-05 | Break Service selector | **PASS** — selector edges disappeared, hierarchy remained, and `{app=missing}` warning identified `selector-mismatch.yaml:46`. |
| M-06 | Resource/source inspection | **PASS** — Service showed `manifests/app.yaml:46`; expected Pod showed parent `apps/v1` Deployment at line 2 and both containers. |
| M-07 | Introduce malformed YAML | **PASS** — prior graph counts/nodes/edges were retained, current source became invalid, and a stale banner plus located syntax error appeared. |
| M-08 | Repair with a valid edit | **PASS** — recovery cleared the banner/errors and produced 4 Pods / 9 relationships. |
| M-09 | Pan, zoom, drag, fit, minimap | **PARTIAL** — wheel zoom, node drag, fit, no-overlap bounds, Ctrl-key two-node multi-select, and all six minimap nodes were verified. Empty-canvas pointer pan and minimap viewport interaction were not verified. |
| M-10 | Monaco editing and local assets | **PARTIAL** — Find, keyboard entry, source navigation, local worker/fonts, no external requests, and no failed local requests passed. Undo/redo was not reliably verified with the browser harness. |
| M-11 | Dark and light themes | **PASS** — final default architecture was inspected in both themes; expected/category meaning survives without colour alone. Evidence screenshots are linked above. |
| M-12 | Keyboard and reduced motion | **PARTIAL** — native controls, source Find, close-inspector, and Ctrl multi-select were exercised. Reduced-motion and a complete keyboard/focus audit were not completed. |
| M-13 | Responsive matrix | **NOT VERIFIED** — the final production UI was measured at 1000×700. The full 1280/1024/800 and cross-browser matrix was not exercised. |
| M-14 | Copy, claims, console, network | **PASS for tested workflows** — no cluster/Helm/traffic/health claims, no application console errors, no external runtime requests, and no failed local asset requests in the final check. |

## Open follow-ups

1. Add an automated theme test and reliable editor undo/redo coverage.
2. Verify empty-canvas pointer pan and minimap viewport interaction.
3. Complete reduced-motion, keyboard/focus, responsive, and cross-browser checks; add an automated browser/E2E suite.
4. Profile large-graph rendering and split the approximately 6.26 MB main JavaScript bundle.
5. Keep later-phase features outside acceptance until their actual dependencies and behavior exist.
