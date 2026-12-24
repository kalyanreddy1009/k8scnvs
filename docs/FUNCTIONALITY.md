# Functionality inventory

This inventory was recorded before M2 and is rechecked at each milestone. It proves the M1/M2 feature set has not regressed and records each addition with evidence. The M2 development long-task miss remains documented; the M3 production target passes.

## Current user-visible features

| Feature | Implementation | Proof |
| --- | --- | --- |
| Secret-safe YAML inspection | `src/core/index.ts` redaction plus `src/components/Inspector.tsx` | M1.1 annotation, nested List, parser-error, and rendered-inspector tests |
| Located label/selector validation | `src/core/index.ts` string-map validation | M1.2 non-string label/selector tests, including version `1` versus `"2"` |
| Workload selector validation | `src/core/index.ts` matchLabels and matchExpressions evaluation | M1.3 tests for required selectors, mismatch, and all four operators |
| Selectorless, ExternalName, and scaled-to-zero explanations | `src/core/index.ts` Service diagnostics | M1.4 tests distinguish intentional endpoint management, CNAME, zero replicas, and wrong selectors |
| API-group + kind semantics and scope | `src/core/index.ts` resource maps | M1.5 Knative test and M1.8 scope/unknown-CR tests |
| List expansion and generated identity | `src/core/index.ts` item normalization and placeholders | M1.6 List, null-replica, and generateName tests |
| YAML merge keys and interoperability warnings | `src/core/index.ts` parser options and scalar checks | M1.7 merge and quoted/unquoted scalar tests; `docs/ARCHITECTURE.md` YAML differences |
| targetPort diagnostics | `src/core/index.ts` definition and resolution checks | M1.9 numeric, named, invalid, unresolved, and valid port tests |
| Per-document current/stale analysis | `src/core/index.ts` document results and `src/store/workspace.ts` snapshots | M1.10 and store snapshot tests |
| Previous-project import isolation | `src/store/workspace.ts` `importSource` and App empty state | `src/store/m1.test.ts`; both-theme bad-import E2E |
| Global expected-node cap and expandable Pod groups | `src/core/index.ts` global budget and `src/components/GraphCanvas.tsx` expansion | `src/core/m1-graph.test.ts`; advanced group E2E |
| Stable dragged positions and viewport | `src/components/graphUtils.ts` and incremental GraphCanvas layout | `src/components/graphUtils.test.ts`; advanced layout E2E |
| Keyboard node/edge inspection and ARIA tabs | `src/components/GraphCanvas.tsx`, `src/components/Inspector.tsx`, `src/App.tsx` | `src/components/Inspector.tabs.m1.test.tsx`, `src/App.m1.test.tsx`, keyboard E2E |
| Accessible mobile explorer and resize fitting | `src/components/TopBar.tsx`, native dialog in `src/App.tsx`, GraphCanvas ResizeObserver | App drawer test, 375px E2E, advanced resize-fit check |
| Accessible dark/light themes and increased contrast | `src/index.css`, Monaco themes, category tokens | `src/styles/contrast.test.ts`; axe at 375/768/1280 in both themes |
| Ordered Pods, non-overlapping labels, complete legend | `src/components/graphUtils.ts` and GraphCanvas adapters | `src/components/graphUtils.test.ts`; advanced label/order/legend E2E |
| Unsaved-change and not-saved warning | `src/App.tsx` `beforeunload` listener plus Secret/storage states | `src/App.m1.test.tsx` M1.18; persistence workflow tests for safe-save, blocked-Secret, and storage-failure warnings |
| Automated unit/component validation | `src/core`, `src/store`, `src/components`, `src/styles`, `src/docs` tests | `npm test`: 13 files, 97 tests passed |
| Browser and accessibility validation | `e2e/workflows.spec.ts`, `responsive.spec.ts`, `graph-advanced.spec.ts` | `npm run test:e2e`: 18 tests passed |
| Phase 1 marked partial | `docs/ROADMAP.md` | `src/docs/roadmap.test.ts` |

## M2 capabilities and evidence

| Capability | Implementation and acceptance proof |
| --- | --- |
| Versioned local projects | Native IndexedDB schema v2 with create, rename, import, reopen, delete, autosave, variants, saved layouts, and design view mode. Real migration/reload/reopen/delete E2E proves preservation and stale-revision rejection. |
| Secret persistence consent | `src/persistence/secrets.ts` and repository sanitization cover direct, List, annotation, and unparseable suspects. File/project Not saved states and leave warnings persist without opt-in; other files save; revocation deletes stored source. Persistence workflow E2E and 7 classification tests. |
| Storage failure/concurrency handling | Explicit quota, blocked upgrade, unavailable IndexedDB, and conflict states. Real two-tab E2E proves no stale overwrite; migration backup and no-loss project-switch tests. |
| Multiple files and tabs | Versioned files, accessible tabs, dirty tracking, source-aware navigation, and one variant-wide graph with cross-file selectors. `src/core/m2-files.test.ts`, store tests, and multi-file E2E. |
| Exact resource identity and variants | API group + kind + namespace + name only; no version/path. Located duplicates name both declarations; independent variants allow the same identity. Core tests and duplicate E2E. |
| Folder and ZIP import | `src/ingestion/archives.ts` uses streamed `fflate` with actual-byte size/count/depth/ratio checks and exact source preservation. 11 ingestion tests plus valid/traversal/bomb/folder E2E; rejected imports preserve the graph. |
| Offline schema editing | Bundled v1.34.12 Pod/Service/Deployment strict schemas, Ajv diagnostics, completion, and formatting. Unknown resources report `schema unavailable` and stay editable. Offline E2E has zero external HTTP(S) requests. |
| Core module split | `model`, `parser`, `relationships`, `graph`, `redaction`, and `analysis` modules behind `src/core/index.ts`; all original imports/tests pass and no UI imports exist in core. |
| Cancellable workers | Core/schema analysis and ELK use Workers with active-job termination, latest-result commits, and safe fallbacks. Real obsolete-result E2E and existing layout/viewport tests pass. |
| Monaco/bundle optimization | Lazy SourceEditor, YAML contribution, and required controllers only. `npm run test:bundle`: 212,825 gzip bytes, no non-YAML assets; blocked-chunk E2E proves graph-first initialization. |
| Performance proof | Final worker analysis median/max 84/109.3 ms, passing <200 ms. **Main-thread target missed:** 8 tasks over 100 ms, longest 665 ms, in development React rendering. Exact evidence is in `docs/M2_PERFORMANCE.md`; no target/test was changed. |
| Backend boundary contract | Documentation-only Host/Origin/session/argument/timeout/cancellation/isolation contract and threat model. `src/docs/backend-contract.test.ts`; no backend or cluster capability. |

## Inventory difference at M2 completion

No M1 functionality was removed: all 97 original unit/component tests and 18 original browser tests still pass. M2 adds the capabilities above, with the stated main-thread limitation. Current exact totals and command output are recorded in `WORKLOG.md` and `docs/ACCEPTANCE.md`. No M3 feature is claimed in this historical M2 section.

## M3 capabilities and evidence

| Capability | Implementation and acceptance proof |
| --- | --- |
| Kind registry and expanded schemas | Separate API-group + kind modules cover section 8 resources with 27 lazy, pinned v1.34.12 schemas. CRDs, Gateway resources, Knative, and custom resources explicitly return `schema unavailable`. Registry/schema contracts retain all earlier tests. |
| Complete resource/reference semantics | Actual-field explicit, selector, inferred, and unresolved references include grants, RBAC, storage, scaling, NetworkPolicy, and scheduling. StatefulSet ordinals/claims, ReplicaSet/Job expansion, and eligible-node DaemonSet scheduling preserve provenance; CronJobs and empty Node sets invent no Pods. Missing targets say exactly `not found in this project`. |
| Seven views of one graph | `src/components/graphViews.ts` filters the same node/edge IDs for Application, Network, Workload, Cluster, Storage, Security, and Namespace modes. Manual positions persist across modes and reload; query filtering, relationship highlighting, and viewport-portal namespace/Node boundaries work in dark/light E2E. |
| Applicable inspector tabs | Registry summaries/explanations, redacted annotations/configuration, source relationships, and synthetic-resource behavior determine visible tabs. Roving Arrow/Home/End navigation and axe pass every applicable tab at 375/768/1280 in both themes. |
| Safe exports | Standalone SVG, decoded nonblank PNG, single-page PDF, allowlisted inventory/relationship JSON, exact source YAML, and full project JSON are downloaded as real browser files. Reports/diagrams exclude Secret configuration; source/project confirmation is per action and scans every variant's current/saved source. Independent export review ended with no critical/high findings. |
| Production rendering target | Secret-hint prefiltering avoids unnecessary main-thread YAML parsing; full layouts over 200 nodes commit in frame-aligned 100-node chunks without changing final IDs/edges/positions. The unchanged 500-node production assertion passes with analysis max 63.1 ms, worker max 92.1 ms, and 0 tasks over 100 ms (maximum 81 ms). See `docs/M3_PERFORMANCE.md`. |

## Inventory difference at M3 completion

No `docs/FUNCTIONALITY.md` entry or earlier test was removed. The legacy `design` view mode migrates to `application`; inspector keyboard tests now include the applicable Configuration tab; migration tests explicitly prove the old value remains in the readable backup. These are intentional M3 behavior changes, not lost functionality. Exact final totals and command output are in `WORKLOG.md` and `docs/ACCEPTANCE.md`.

## M4 capabilities and evidence

| Capability | Implementation and acceptance proof |
| --- | --- |
| Complete interactive curriculum | All 27 prompt.md section 13 modules (8 beginner, 10 intermediate, 9 advanced) have real manifests and all eight parts: concept, editable YAML, live graph, resources, flow, experiment, knowledge check, and practical challenge. Data-driven tests validate every experiment/challenge through the real analyzer. No whole module or required part is deferred to M5/M6. |
| First three lessons and scenario G | Deployments/replicas, Services/selectors, and ConfigMaps/Secrets run end to end in dedicated lesson variants with saved 8/8 progress, restored Architecture source, and reload/resume. Six themed Playwright tests use real Monaco Find/Replace and native edit contexts. Scenario G shows removed selector edges as a `Disconnected relationships (Simulated overlay)` and restores them on repair. |
| Every analytical simulation | Pure core functions cover scaling, Pod failure, scheduling, networking, storage, and configuration errors (selectors, missing ConfigMaps/Secrets/keys, wrong namespaces, ports/targetPorts, PVC/PV/StorageClass/volumes, resource requests, and image-pull uncertainty). Results always say Simulated, provide ordered evidence, and mark live outcomes unknown. PodGroups flatten correctly; standalone/observed targets cannot invent replacements. |
| Real configuration change summaries | Analysis commits compare actual previous/next nodes, relationships, replicas, expected containers, validation, and recursive field paths. Scalar values are omitted, including both old and new Secret values. Editor and lesson experiments share the same What changed region and full diff. |
| Secret-safe progress and learning export | LocalStorage records are sanitized against the catalog and contain only lesson/part/answer IDs, completion, and timestamps. Per-lesson/global reset and reload/resume work. `k8scnvs-learning-v1` JSON excludes source, simulation, and Secret values. Diagram/relationship exporters reject simulated graphs. |
| Accessible Learning and Simulation Labs | Shared navigation uses the real store, variants, Monaco, GraphCanvas, and Inspector. Every scenario passes both-theme axe; responsive lab/curriculum/multi-cluster checks pass at 375/768/1280 in both themes. Invalid/stale input is blocked rather than simulated or used to complete challenges. |
| Lessons and simulations that match Kubernetes | Catalog tests require every lesson to show the resources it teaches in the view it opens, and every lesson manifest to pass the bundled v1.34 schemas. Simulations report what a project does not declare but a cluster normally supplies (EndpointSlices, Nodes, StorageClasses) as automatic or unknown, never as blocked; a missing or unmatched backend still blocks the path. |
| M3 carry-over and M4 independent reviews | M3 tasks 3/4 received independent review; two high layout defects and all reported medium issues were fixed with regressions in `1fbd6d0`. M4 simulation/progress/export review ended with no critical/high/medium findings remaining; grouped Pods, standalone/observed failure, stale analysis, storage-intent, and selector-threshold findings were fixed in `125382c` and `88422c4`. |
| Production performance | `docs/M4_PERFORMANCE.md` records the unchanged 500-node production assertion: direct analysis max 75.5 ms, worker max 100.1 ms, 0 tasks over 100 ms (maximum 92 ms), and 243,828 initial gzip bytes. |

## Inventory difference at M4 completion

No `docs/FUNCTIONALITY.md` entry was removed. M4 adds the capabilities above and corrects related engine behavior: HTTPRoute rules backendRefs resolve, DaemonSet eligibility uses the Pod template, dense labels keep separation, compact primary buttons retain contrast, and storage summaries describe declared intent rather than actual binding. Standalone Pod replacement is now explicitly unknown instead of fabricated. Exact final counts and command output are recorded in `WORKLOG.md` and `docs/ACCEPTANCE.md`.

## M5 capabilities and evidence

| Capability | Implementation and acceptance proof |
| --- | --- |
| Official Helm rendering | The optional Go helper uses `helm.sh/helm/v3@v3.20.0` in-process for Chart.yaml, templates/helpers, values, ordered overrides, release name, namespace, Kubernetes version, API capabilities, and local vendored dependencies. Official CLI goldens and real browser renders prove actual output; no template imitation or Helm CLI execution exists in the helper. |
| Official Kustomize rendering | `sigs.k8s.io/kustomize/api@v0.21.3` renders bases/overlays, patches, ConfigMap/Secret generators, namespace/common-label and image transformations. Project-internal `../` bases work only after every file-bearing reference is contained; plugins, Helm inflation, exec functions and remote loads are disabled. |
| Local-only dependency behavior | Remote chart repositories and Kustomize bases/resources are never contacted. Vendored remote dependencies render with a not-downloaded/no-network warning; missing remote content fails explicitly without a fake graph. HTTP canary tests observe zero requests and Helm DNS/cluster lookup is unavailable. |
| Authenticated loopback helper | Literal `127.0.0.1` ephemeral listener, exact Host/Origin/session validation, constant-time token comparison, strict JSON and route allowlists, exact two-header preflight, bounded bodies, two active/eight queued jobs, 10-second deadlines, status/cancel routes, and no exec/filesystem/environment/cluster endpoint. Actual POSTs remain authenticated after preflight. |
| Windows and POSIX isolation | Windows job directories have protected current-user-only DACLs; real junction/reparse tests prove no outside writes. Actual SDK workers start suspended, join kill-on-close Job Objects with verified 512 MiB limits, and terminate as a tree on timeout/cancel. POSIX uses 0700/0600, process groups and rlimits. Native tests cover allocation failure, cleanup and descendant termination; Linux build/test compilation passes. |
| Bounded chart/overlay ingestion | Separate virtual-file APIs preserve templates, values, `.env` and extensionless text and unpack vendored packed charts. Folder/ZIP/tar/tgz enforce pre-read compressed size, actual streamed bytes/ratio/count/depth, links, duplicates/collisions, UTF-8, 16 MiB tar streams and four packed levels. Existing YAML-only import behavior is unchanged. |
| Lazy Helm Explorer | Real Monaco values/patch editing uses project/renderer/file model namespaces. Chart structure, Helm options, overlay selection, cancellation, named snapshots, accessible tabs and responsive layouts work in both themes. No helper request runs at application startup. |
| Atomic rendered variants | Only validated output creates/replaces separate workspace variants. Invalid/failed/stale output preserves current source and graph; intentional empty renders remove resources. Generated files use the existing analysis/redaction/graph/persistence/export path, while original chart/overlay inputs stay in memory and are not silently serialized into project JSON. |
| Real visual render comparisons | Named Helm or Kustomize snapshots use actual graph/resource diffs for added/removed/modified resources and relationships, including replicas, images, ports, requests/limits and configuration references. A read-only React Flow projection retains removed entries and never turns comparisons into observed state or exports. Scalar old/new values remain omitted. |
| Layered Secret safety | Helper redaction is followed by browser YAML redaction before analysis, Monaco or storage. Case-varied fields, Unicode duplicate folds, malformed lists and manifest-bearing annotations are handled; YAML aliases and merge keys are rejected explicitly instead of risking shadowed values. Warning codes, provenance and errors use strict allowlists/browser-owned text. Response JSON is streamed with 64 KiB/9 MiB caps and 10/15-second deadlines. Existing source/project export confirmations and default-deny persistence remain unchanged. |
| Helper-absent compatibility | Ordinary `npm run dev` has no pairing middleware or helper. YAML editing, projects, graph, learning, simulation and exports remain usable; Helm Explorer shows an explicit unavailable state without fake rendering. The complete 80-test helper-free suite passes. |
| M4 worker/Monaco carry-over | Analysis/layout handlers consume recovered worker ErrorEvents. A separately reproduced Monaco raw worker Event is consumed only at Monaco's global boundary while genuine errors retain Monaco's original handler. The original Vite `[object Event]` no longer appears; direct and offline regressions pass. |
| Go dependency and gate evidence | Official winget tools and all 117 direct/transitive Go modules are version/licence/purpose documented. Native Go tests, vet and gofmt pass; Linux compilation passes without execution. Race was attempted and is unsupported because CGO is disabled and no C compiler is installed. |
| Production performance | The unchanged 500-node production assertion passes on rerun: direct max 80.5 ms, worker max 100.7 ms, 0 tasks over 100 ms (maximum 100 ms), and 244,716 initial gzip bytes. An immediately preceding identical run reported 1 task at 102 ms; the miss and passing rerun are both retained in `docs/M5_PERFORMANCE.md`. |

## Inventory difference at M5 completion

No `docs/FUNCTIONALITY.md` entry or earlier test was removed. M5 adds the capabilities above. Related corrections preserve behavior: Monaco models are isolated by workspace/render namespace, helper responses are bounded before JSON parsing, empty renders are explicit, `.env` and extensionless sources are retained, archive Files are size-checked before reading, stale imports cannot cross renderers, render summaries survive the post-commit analysis, renderer tabs support roving keyboard focus, no-warning responses use `warnings: []`, and exact browser preflight does not bypass authentication. Final independent review results and exact commands are recorded in `docs/SECURITY_REVIEW.md`, `docs/ACCEPTANCE.md`, and `WORKLOG.md`.

## M6 watch/drift capabilities and evidence

This section records the completed watch/drift stage only; M6 is not accepted.

| Capability | Implementation and acceptance proof |
| --- | --- |
| Resumable read-only watches | `971c9fb` adds helper watches. Real envtest covers bookmarks, HTTP `410` resource-version expiry and relist, 103-object pagination, chunked relists, and reconnect/resume behavior. |
| Canonical observed identity | `6aca1c5` canonicalizes cluster-scoped observed IDs so drift comparisons use stable resource identity across watch and relist paths. |
| Typed bounded watch client | `f6e57cb` adds the browser watch client with typed events and bounded processing; independent client review approved it with no open critical/high findings. |
| Live observed drift and stale handling | `1533bc4` updates Cluster Explorer from actual `ADDED`, `MODIFIED`, and `DELETED` watch events in both themes. Drift exposes `matching`, `modified`, `desired-only`, `observed-only`, `stale`, and `unknown`; stale observed data is not presented as current. |
| Independent stage reviews | Watch, client, drift, and UI reviews all approved the completed stage with no open critical/high findings. |
| Central gates | `npm test`: 51 files, 615 tests passed; cluster Playwright: 16 passed; original helper-free browser suite: 81 passed; M5 helper-enabled suite: 10 passed. Full Go tests, vet, gofmt, module-tidy verification, Linux build/test-package compilation, production build, typecheck, and lint passed. Linux binaries were not executed. Existing ResizeObserver, Monaco worker, and chunk messages were non-fatal warnings, not failures. |

## Inventory difference at M6 watch/drift completion

No earlier functionality entry or evidence was removed. Telemetry and AI remain next and are not complete. kind/Docker end-to-end validation remains blocked by Docker's administrator/UAC requirement. M6 acceptance is still pending, and M7 remains plan-only and not approved.

## M6 telemetry and consented AI capabilities and current evidence

The preceding watch/drift section is retained as stage history. This append-only section supersedes its “telemetry and AI remain next” statement; it does not declare M6 accepted.

| Capability | Implementation and acceptance proof |
| --- | --- |
| Separate opt-in cluster boundary | `npm run cluster:dev` starts a distinct `k8scnvs-cluster-helper` executable and per-start session. Ordinary `npm run dev` and M5 `helper:dev` do not acquire cluster, telemetry, or AI capability. Explicit kubeconfig/context selection permits discovery/Get/List/Watch only over the typed resource allowlist; Secret resources are never listed or watched and no write/exec/log/proxy route exists. |
| Resumable observed state and six-state drift | Snapshots and typed watches retain resourceVersion/source/observed-at provenance, process bookmarks, resume after reconnect, relist after HTTP `410`, and accept paginated/chunked relists within object/byte/event bounds. Drift is `matching`, `modified`, `desired-only`, `observed-only`, `stale`, or `unknown`; stale observations never appear current. Real envtest and 16 cluster Playwright tests cover this path. |
| Real Prometheus telemetry | `K8SCNVS_PROMETHEUS_URL` approves one exact literal-loopback HTTP(S) origin at helper startup. Instant/range PromQL executes against a real Prometheus server and returns typed series with actual timestamps, values, query provenance, and warnings. Queries cannot choose arbitrary URLs. |
| Real OpenTelemetry telemetry | `K8SCNVS_OTEL_URL` approves a separate literal-loopback destination. The integration emits actual OTLP/HTTP SDK metrics into an OpenTelemetry Collector and queries the OTLP-produced series through its Prometheus exporter; Prometheus and OpenTelemetry provider identities and overlays remain distinct. |
| Measured traffic and honest empty states | Traffic overlays require positive actual points and `source`, `destination`, and `namespace` labels resolving to observed core Services. No result, no series, no points, unresolved labels, partial data, or provider failure yields an explicit unavailable/unresolved/partial state rather than healthy zero traffic or an inferred edge. Four real telemetry Playwright tests pass. |
| Environment-only AI configuration | `K8SCNVS_AI_PROVIDER`, `K8SCNVS_AI_MODEL`, and OpenAI-only `K8SCNVS_AI_API_KEY` are read only from the helper process environment. OpenAI uses fixed HTTPS `https://api.openai.com:443`; Ollama uses fixed loopback `http://127.0.0.1:11434`. No arbitrary provider destination or persisted credential exists. |
| Exact preview and per-request consent | Users explicitly select at most eight drift entries; the assistant sanitizes selected desired/observed/drift data and current telemetry, displays the exact serialized context, and requires fresh consent for every send. Secrets, credentials, unsafe manifest text, and unselected resources are rejected or omitted before provider access. |
| Unverified, tool-free AI output | The assistant has no shell, cluster write, arbitrary network fetch, project mutation, export, or other tool. Provider/model/processing are shown and every answer is **NOT VERIFIED**, never observation/drift/traffic/export proof. Four AI Playwright tests pass against controlled fixtures; no live AI provider was called or verified. |
| Current central gates | `npm test`: **57 files, 873 tests passed**. Browser suites: **81 original helper-free**, **10 M5 helper**, **16 cluster**, **4 telemetry**, and **4 AI** tests passed. Full Go tests, vet, gofmt, module-tidy verification, Linux build/test-package compilation, production build, typecheck, lint, and bundle checks passed. Five production longest tasks were **53/76/53/56/58 ms**, maximum **76 ms**, with zero over 100 ms; reviewer-reported independent runs were **50/65/77/59/56 ms**, maximum **77 ms**. |
| Review and acceptance boundary | All independent M6 component reviews approved their scopes. Both final integrated reviews now **APPROVE with no remaining critical, high, or other findings**. Earlier HTTP 429/overload attempts were retried rather than treated as approvals. Credential-bearing cluster, telemetry, and AI Playwright suites use `trace: 'off'`. |

## Inventory difference at current M6 implementation

No earlier functionality entry or evidence was removed. M6 now includes the real telemetry and consented AI capabilities above in addition to cluster/watch/drift. With user approval, the reviewer created `%USERPROFILE%\.wslconfig` with `kernelCommandLine = cgroup_no_v1=all`, ran `wsl --shutdown`, and restarted Docker Desktop. Docker reports **CgroupVersion 2**; no `failCgroupV1: false` workaround was used. The main session's kind real-Pod/RBAC/watch/reconnect checks passed, including **7 observed resources**, **5 RBAC denials**, watch lifecycle and reconnect; every test cluster was deleted. AI label regression `d6fd483` is independently approved, and the reviewer completed the fresh **5/5** browser acceptance run. M6 is accepted at `1c76ca9`.

## M7 implementation inventory and current acceptance boundary

The M1–M6 entries and stage history above remain unchanged. M7 is approved and its implementation is committed; this section does not declare M7 accepted.

| Capability | Implementation and current proof |
| --- | --- |
| Reproducible kind lifecycle | `npm run test:kind` requires a dedicated empty kind environment, creates the digest-pinned v1.37.0 cluster, runs the real checker, and always deletes after a creation attempt. `test:kind:existing` retains the checker-only path. Final lifecycle passed all eight checks with zero clusters remaining. |
| Reduced motion and layout correctness | Four Chromium tests sample actual graph-fit frames and CSS durations in both themes at 375/1280 px, with overflow and axe checks. They exposed and fixed an explicit Auto layout saved-position early return without weakening assertions. |
| Manual short-lived credentials | Users can construct an in-memory ServiceAccount TokenRequest kubeconfig from HTTPS server, inline CA, token, and optional namespace. Two real envtest browser workflows prove actual reads and no credential retention in DOM/storage/IndexedDB; token-clearing failures report only length zero. |
| Confirmed GKE/EKS exec | Default Exec/AuthProvider rejection remains. Prepare returns sanitized per-context plans without execution. Exact command and normalized API-server confirmation is required before snapshot/watch, including fresh-plan refresh after mismatch; the generated bearer token is bound to that displayed destination. Approved binaries must also resolve without ancestor links/junctions. GKE accepts only Application Default Credentials mode, avoiding bare gcloud/token-cache behavior; AWS accepts only fixed `eks get-token` arguments. Real GKE/EKS remain **NOT VERIFIED**. |
| CI quality gates | `.github/workflows/quality.yml` covers unit/typecheck/lint/build/bundle/audit, Go fmt/vet/test, all five Playwright suites, five performance assertions, Ubuntu kind, and container smoke with pinned official actions and cleanup. Static contract and action SHAs pass; GitHub-hosted execution is not claimed. |
| Non-root app/helper container | Digest-pinned multi-stage image serves static app and optional helpers as UID 1000 with no baked credentials. Same-origin exact-route proxy makes loopback helpers reachable from the host browser. Final smoke passed default-off pairing, real M5/cluster health, rejected cloud prepare, credential-safe logs, and removal of all four containers. |
| Current central gates | **58 files / 928 unit tests**, **85 main browser**, **10 M5 helper**, **20 cluster**, and **4 real telemetry** tests passed. Full Go fmt/vet/test/tidy/module verification, typecheck, lint, production build, **244,881-byte** initial gzip bundle, and audit 0 passed. AI remains a final fixture step. |
| Performance acceptance | The exact final-source five runs were **83/115/79/71/110 ms**, with **0/1/0/0/1** tasks over 100 ms. Three runs pass and runs 2/5 fail. A profile-led Secret-classification prefilter removed the demonstrated main-thread YAML parse hotspot without weakening escaped, line-continued, or explicit-key Secret detection. All series, profiles, and misses are retained in `docs/M7_PERFORMANCE.md`; the performance gate remains **BLOCKED** and no assertion was changed. |
| Final review boundary | Independent kind, exec backend/browser, CI/container/credential, and reduced-motion reviews approved their scopes after remediation. The final AI fixture passed **5/5** after the user paused Ollama; live AI remains **NOT VERIFIED**. The quick full M1–M7 source audit was unfinished when the build agent stopped, so it carries into M8 and must close with no open critical or high findings before release. **M7 ACCEPTED by the owner on 2026-12-09** on the quiet-machine evidence in `docs/M7_PERFORMANCE.md`: import + layout passed ≤85 ms in 10/10 quiet runs, and the strict five-consecutive rule missed once, on a cold synchronous analysis benchmark (145 ms). |
