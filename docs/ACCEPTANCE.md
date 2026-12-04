# M1 acceptance: correctness and safety

## Decision

**M1 is complete.** All 20 required items have implementation and test evidence. This is not a claim that the full KubeCanvas product or later milestones are complete.

| Run metadata | Value |
| --- | --- |
| Baseline | `f7d4600` (`chore: baseline before M1 hardening`) |
| Date and executor | 2026-12-03; OpenCode main session with delegated implementation/review agents |
| Node / npm | Node `v26.13.1`; npm `11.20.0` |
| OS / browser | Windows x64; Playwright Chromium at 375, 768, and 1280 px in dark/light themes |
| Unit/integration result | 13 files, 97 tests passed |
| Browser result | 18 Playwright tests passed |
| Visual evidence | `docs/kubecanvas-dark.png`, `docs/kubecanvas-light.png` |

## Item evidence

| Item | Status | Test or evidence |
| --- | --- | --- |
| 1. Secret redaction everywhere outside source editing/download | Done | `src/core/m1.test.ts` M1.1 for annotations, nested Lists, and parser errors; `src/components/Inspector.m1.test.tsx` for rendered YAML. Serialized graph and all diagnostics exclude fixture values. |
| 2. Non-string label/selector values | Done | M1.2 rejects invalid values with located paths and creates no selector edge, including Service `{app:a,version:1}` versus Pod `version:"2"`. |
| 3. Workload selector validation | Done | M1.3 covers required/mismatched selectors, In, NotIn, Exists, DoesNotExist, invalid operators/values, and mismatch semantics for every operator. |
| 4. Selectorless/ExternalName/scaled-to-zero Services | Done | M1.4 verifies factual EndpointSlice/CNAME explanations and distinguishes scaled-to-zero from a wrong selector. |
| 5. Knative Service is not a core Service | Done | M1.5 proves `serving.knative.dev/v1` receives no core selector or warning behavior. |
| 6. List expansion, null replicas, generateName | Done | M1.6 verifies per-item locations, null replica default, and explicit placeholder identity. |
| 7. YAML merge keys and 1.1/1.2 differences | Done | M1.7 proves merge-derived selectors and warns only for unquoted yes/no/on/off. `docs/ARCHITECTURE.md` documents merge and scalar differences. |
| 8. Cluster scope by group + kind | Done | M1.8 covers every requested cluster-scoped kind, same-kind other-group rejection, and unknown CR scope. |
| 9. targetPort validation | Done | M1.9 covers informational numeric mismatch, invalid numeric definition, unresolved named port, and valid named port. |
| 10. Failure isolation per document | Done | M1.10 and `src/store/workspace.test.ts` prove current good documents coexist with stale previous versions; single-invalid documents remain empty. |
| 11. Import isolation | Done | `src/store/m1.test.ts` verifies immediate clearing and no valid state for wholly invalid imports; E2E confirms no previous graph in both themes. |
| 12. Global expected-node cap and groups | Done | `src/core/m1-graph.test.ts` enforces 500 expected nodes including members; advanced E2E expands 26 ordered Pods. |
| 13. Positions, viewport, incremental layout | Done | `src/components/graphUtils.test.ts` and advanced E2E verify dragged positions and viewport survive edits; only new nodes are laid out. |
| 14. Keyboard interaction and ARIA tabs | Done | `src/components/Inspector.tabs.m1.test.tsx`, `src/App.m1.test.tsx`, and E2E prove Enter/Space, Escape/focus restore, and roving tabs. |
| 15. Accessible names, mobile drawer, resize fitting | Done | App drawer test, E2E 375px drawer/focus behavior, and advanced resize-fit check. Import/Download names pass axe at every width. |
| 16. Contrast, text size, increased contrast | Done | `src/styles/contrast.test.ts` measures muted/comment/line-number colors; all text is at least 11px; `prefers-contrast: more` exists; axe passes every width/theme. |
| 17. Edge labels, Pod ordering, legend | Done | `src/components/graphUtils.test.ts` and advanced E2E prove numeric Pod order, no label overlap, and inferred + selector legend entries. |
| 18. Unsaved-change warning | Done | `src/App.m1.test.tsx` M1.18 verifies `beforeunload` prevention and listener cleanup. |
| 19. Playwright and axe | Done | 18 tests: required workflows, 375/768/1280 widths in both themes, and advanced group/layout checks. |
| 20. Phase 1 marked PARTIAL | Done | `src/docs/roadmap.test.ts` requires `PARTIAL`; `docs/ROADMAP.md` matches it. |

## Exact verification output

```text
npm test
Test Files  13 passed (13)
Tests       97 passed (97)

npm run typecheck
tsc -b --pretty false
(exit 0)

npm run lint
eslint .
(exit 0)

npm run build -- --logLevel error
tsc -b && vite build --logLevel error
(exit 0)

npm run test:e2e
Running 18 tests using 1 worker
18 passed (1.3m)
```

The Playwright run consists of:

- 12 required workflow tests in dark/light themes.
- 6 responsive + axe tests at 375, 768, and 1280 pixels in dark/light themes.
- 2 advanced graph tests in dark/light themes covering groups, ordering, labels, and incremental layout.

## Follow-ups outside M1 acceptance

- Monaco undo/redo, pointer pan, minimap viewport interaction, and reduced-motion-specific checks were not separately verified.
- At M1 completion, M2 features—persistent projects, multi-file/schema support, workers, and bundle optimization—had not started. Their later status is recorded below.
- M3+ resource modules, learning, rendering integrations, cluster, telemetry, and AI remain unimplemented.

M1 stops here. Do not start M2 without the user's explicit `continue` instruction.

# M2 acceptance: projects, editor, and performance

## Decision

**M2 is complete with one explicitly measured limitation.** All ten approved tasks are implemented, every original M1 test remains, and independent persistence/ZIP security review ends with **no critical or high findings**. The under-200 ms analysis and under-350 KB initial-bundle targets pass. The separate main-thread long-task target is missed and is not hidden or redefined. M3 has not started.

## Task evidence

| Task | Status | Evidence |
| --- | --- | --- |
| 1. Baseline measurements | Done | `scripts/measure-m2.mjs`, `docs/m2-baseline.json`, and `docs/M2_PERFORMANCE.md` record machine, Chromium, workload, and gzip method. |
| 2. Core split | Done | Stable `src/core/index.ts` barrel over model/parser/relationships/graph/redaction/analysis; all original imports/tests pass and no UI dependencies enter core. |
| 3. Multi-file model and tabs | Done | `analyzeManifestSet`, versioned files, accessible tabs, cross-file selectors/stale behavior, exact identity, duplicate locations, and independent variants. `src/core/m2-files.test.ts` and multi-file E2E. |
| 4. Versioned persistence | Done | Native IndexedDB v2 with migrations/backups, project operations, variants, saved layouts, revision conflicts, Secret default-deny/revocation, quota/blocked/unavailable states, and no-loss switching. Real repository/workflow E2E. |
| 5. Folder and ZIP ingestion | Done | `fflate@0.8.3` MIT with measured cost in `docs/DEPENDENCIES.md`; async streamed actual-byte limits, traversal/depth/UTF-8 checks, and original-source preservation. 12 ingestion tests plus folder/ZIP/malicious E2E. |
| 6. Offline schema editing | Done | `ajv@8.20.0` MIT and pinned v1.34.12 Pod/Service/Deployment schemas with completion/formatting. Unknown resources report `schema unavailable`. Offline E2E makes zero external HTTP(S) requests. |
| 7. Cancellable workers | Done | Analysis/schema and ELK workers with active-job termination, latest-result commits, safe fallbacks, and race E2E. Final worker analysis median/max **84 / 109.3 ms**, under 200 ms. Main-thread long-task limitation remains below. |
| 8. Monaco/bundle optimization | Done | Lazy SourceEditor with YAML and required controllers only. `npm run test:bundle` passes at **212,825 gzip bytes**, no non-YAML languages/workers. Blocked-chunk E2E proves graph-first initialization. |
| 9. Backend contract | Done | `docs/ARCHITECTURE.md` documents Host/Origin/session/argument/timeout/cancellation/isolation and threat model. `src/docs/backend-contract.test.ts`; no backend exists. |
| 10. Security review and final gates | Done | `docs/SECURITY_REVIEW.md` records two high and six medium findings, failing-first remediation, residual fixes, and final independent verdict of no critical/high findings. All original and added tests pass. |

## Exact final verification output

```text
npm test
Test Files  21 passed (21)
Tests       149 passed (149)

npm run typecheck
tsc -b --pretty false
(exit 0)

npm run lint
eslint .
(exit 0)

npm run build -- --logLevel error
tsc -b && vite build --logLevel error
(exit 0)

npm run test:bundle
initialGzipBytes: 212825
limit: 350000
forbiddenLanguages: []
forbiddenWorkers: []

npm run test:e2e
Running 46 tests using 1 worker
46 passed

npx playwright test e2e/responsive.spec.ts e2e/multi-file.spec.ts --grep "axe|preserve the graph viewport"
Running 7 tests using 1 worker
7 passed
```

The 46 browser tests include all original 18 tests, every persistence/repository/workflow case, malicious ingestion, offline schemas, worker cancellation, lazy loading, and responsive + axe matrices. The dedicated axe command includes six width/theme combinations and the multi-file workflow.

## Final performance measurements

Environment: Windows 10.0.26300 x64; Intel i7-8750H; 12 logical CPUs; 15.9 GiB RAM; Node v26.13.1; Chromium 159.0.8154.6; 500 Pods in five List documents at 1280×900. Full evidence: `docs/m2-final-performance.json`.

```text
Direct core analysis median/max: 64.6 / 88.4 ms
Worker analysis median/max: 84 / 109.3 ms
Initial JavaScript: 212,825 gzip bytes
All emitted JavaScript: 2,355,968 gzip bytes
Import + layout wall time: 3,559 ms
Import + layout longest task: 665 ms
Main-thread tasks over 100 ms: 8

node scripts/measure-m2.mjs --output docs/m2-final-performance.json --assert-targets
AssertionError: Main-thread target missed: 8 tasks over 100 ms (target 0)
```

Analysis and bundle targets pass. The main-thread target fails with real numbers; no target, workload, or assertion was changed. The V8 profile attributes the remaining development cost primarily to React rendering.

## Functionality differences and no-loss check

- Added multi-file variants/projects, safe persistence, streamed folder/ZIP import, offline schemas, workers, lazy Monaco, and the backend contract described above.
- Resource IDs changed to the required API group + kind + namespace + name form, excluding API version/path. Duplicate declarations now name both locations.
- Persistence is deliberately default-deny for Secret source; Not saved states are a safety feature, not data loss. Opt-in and revocation are explicit.
- No `docs/FUNCTIONALITY.md` entry was removed. All 97 original unit/component and 18 original browser tests are included in the final totals.
- `docs/DEPENDENCIES.md` records the approved dependencies' licences and measured costs plus two moderate Monaco/dompurify advisories. No breaking downgrade was forced.

## Not verified and limitations

- Development main-thread long-task target is missed: 8 tasks over 100 ms, longest 665 ms. Production rendering should be profiled in M3.
- Offline operation is verified after local assets are cached; cold-offline installation/service-worker packaging is not implemented.
- Schemas cover Pod, Service, and Deployment only. Other kinds report `schema unavailable`.
- Monaco undo/redo, pointer pan, minimap viewport interaction, and reduced-motion-specific checks were not separately verified.
- M3 resource/views, M4 learning/simulation, M5 Helm/Kustomize, and M6 cluster/telemetry/AI remain unimplemented.

## Proposed M3

The detailed plan is in `docs/ROADMAP.md`: kind registry/schema expansion, complete resource/reference fixtures, seven views of one graph, applicable inspector tabs, redacted SVG/PNG/PDF/project exports, and production rendering/incremental-update profiling. It begins only after an explicit user instruction.
