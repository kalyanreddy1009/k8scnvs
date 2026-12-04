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
