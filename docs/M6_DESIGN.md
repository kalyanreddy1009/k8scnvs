# M6 design, implementation and threat model — live cluster, telemetry and optional AI

**Status: implemented; M6 acceptance is BLOCKED. M7 is plan-only and not approved.** Both final integrated reviews approved their scopes with no remaining critical, high, or other findings. Envtest is the real API-server test bed. Docker Desktop 4.101.0 / Server 29.10.1 is running and `docker info` succeeds, but Docker reports **Cgroup Version 1** and Kubelet exits with `kubelet is configured to not run on a host using cgroup v1`. Kind checks are **BLOCKED** until the user enables **cgroup v2** in Docker Desktop and restarts it; `failCgroupV1: false` was not used as a workaround and every attempted cluster was deleted. AI evidence includes the 4/4 result at `d3e0c5e` plus subsequent route/unit/full-suite hardening and final independent approval; the reviewer will arrange a fresh fixture run. No live AI provider was called or verified.

## Scope and hard boundary

M6 implements read-only observed Kubernetes state, desired-versus-observed comparison, real telemetry providers, and an optional grounded AI assistant. It preserves every M1–M5 browser-local capability and never turns static `status`, desired fields, or simulations into observed evidence. Implementation evidence is not final acceptance.

The M5 helper remains unchanged and network-denied. Cluster, telemetry, and AI connections require the **separate opt-in `kubecanvas-cluster-helper` executable and session**, started with `npm run cluster:dev -- --host 127.0.0.1 --port 5173`. A user who starts only `npm run dev` or M5 `helper:dev` never acquires these capabilities.

The approved sequence below was followed with failing tests first. Steps 1–6 are implemented; step 7's kind portion is blocked and final integrated acceptance remains pending:

1. Record client-go/credential dependency versions, licences, runtime cost, RBAC requirements, and obtain approval.
2. Implement the separate helper's loopback/session/origin/preflight boundary, virtual kubeconfig selection, API-server allowlist, and read-only client with hostile server tests.
3. Add bounded discovery/Get/List and observed-resource ingestion with resourceVersion/observed-at/source provenance.
4. Add watch/reconnect/resume, desired/observed identity matching, and normalization-aware drift without false defaults.
5. Add explicit Prometheus/OpenTelemetry providers and observed-traffic views only from real returned series.
6. Add optional AI provider adapters with per-request consent, source grounding, redaction and no action/tools capability.
7. Complete real kind/RBAC/watch/reconnect E2E after separate Docker/kind approval, accessibility/performance gates, and independent security review.

## Transport and credential design

- Bind the cluster helper only to `127.0.0.1` on an ephemeral port. Require a new 256-bit per-start session token, exact app Origin/Host, constant-time authentication, strict JSON, and exact two-header preflight. Reuse the M5 same-origin no-store pairing pattern, with a different sessionStorage key and no shared session token.
- Permit only the implemented typed operations `cluster.contexts`, `cluster.snapshot`, `cluster.watch`, `cluster.disconnect`, `telemetry.providers`, `telemetry.query`, `ai.status`, and `ai.complete`, plus versioned health. Every operation has a versioned discriminated envelope and strict option allowlists. No generic proxy, arbitrary URL, arbitrary Kubernetes verb, exec, filesystem, environment, shell, log-download, or credential-read endpoint exists.
- Kubeconfig enters through an explicit user-selected virtual file, never an arbitrary browser-supplied host path. The user selects a context before any connection. Context discovery returns only sanitized context/cluster/namespace labels required for selection.
- Kubeconfig, client certificates/keys, bearer tokens and auth secrets remain in memory, never in source editors, IndexedDB, localStorage, project/learning exports, logs, errors, URLs, screenshots, or AI/telemetry payloads. Do not persist them by default. Disconnect and helper shutdown close watches and wipe references where practical.
- Disable kubeconfig exec/auth plugins, impersonation, proxy-url indirection, and automatic credential prompts. TLS verification is mandatory; insecure-skip-verify configurations are rejected and there is no global insecure toggle.
- The selected API server is the only allowed cluster destination. Resolve and validate redirects/DNS behavior, reject credential forwarding to another origin, and prevent proxy/SSRF bypass. Telemetry and AI require their own separately approved destination allowlists; selecting a cluster never grants access to other loopback/LAN services.

## Read-only Kubernetes access

- Use pinned official `k8s.io/client-go` after dependency approval. Allow discovery plus Get/List/Watch only. No Create/Update/Patch/Delete, eviction, exec, port-forward, attach, proxy, logs, secret write, scale, approval, or impersonation operation is exposed.
- Use the documented read-only resource allowlist and optional namespace scoping. Secret and SecretList resources are excluded from helper discovery targets and rejected again by the browser client; there is no Secret-observation opt-in. Default-deny persistence/export behavior remains unchanged.
- Bound concurrent clusters, namespaces, requests, list pages, response bytes, objects, watch events, reconnect attempts and queues. Use pager limits and server-side timeouts; do not materialize unbounded LIST responses or watch histories.
- Record `resourceVersion`, UID, generation, API group/kind/namespace/name, context fingerprint, collection start/end and observed-at time. A resource is observed only when returned by the selected API server; discovery defaults and static YAML status never count as observation.
- Watches start from an explicit snapshot resourceVersion, handle bookmarks, 410 Gone, full relist, backoff/jitter, cancellation and reconnect. Stale events cannot overwrite newer resourceVersions, and reconnect cannot duplicate observed nodes. Disconnect removes observed state from the active view only after clear user notice; it never deletes desired source.

## Desired versus observed comparison

- Match identity by API group + kind + namespace + name, with context and UID/generation metadata kept separately. Do not match by name similarity. Show desired-only, observed-only, matching, modified, stale and unknown states.
- Compare normalized meaningful fields with Kubernetes-aware default handling. Missing desired defaults, server-defaulted fields, managedFields, timestamps, resourceVersion, status and webhook mutations must not automatically become drift. Preserve raw evidence locally but omit scalar Secret values from summaries and exports.
- Expected controllers/Pods remain derived from desired configuration and distinct from observed controllers/Pods. Relationship overlays identify whether each edge comes from declared selectors, observed owners, EndpointSlices, telemetry, or is unresolved.
- Cluster unavailability, forbidden RBAC, partial discovery and watch staleness are explicit states, never empty healthy clusters. Preserve the last observed snapshot with an age/stale marker rather than silently showing it as current.

## Telemetry and observed traffic

- Implement the `prometheus` and `opentelemetry` provider IDs behind typed query DTOs. `KUBECANVAS_PROMETHEUS_URL` and `KUBECANVAS_OTEL_URL` are read only at helper startup; each destination must be an exact HTTP(S) literal-loopback origin with an explicit port. There is no per-request destination or redirect/proxy path.
- Real integration executes instant/range PromQL against Prometheus. The OpenTelemetry path emits real OTLP/HTTP SDK series into an OpenTelemetry Collector and queries those series through its Prometheus exporter. Provider identities and traffic overlays stay distinct; this does not claim a native OTLP query protocol.
- Bound query duration/range/steps/series/points/bytes and concurrency. Validate metric/label DTOs and preserve query timestamp/provider provenance. Returned labels are untrusted and restricted to the response allowlist.
- Display values and traffic only from actual returned series and recording windows. No result, empty series, missing points, unresolved Services, stale/partial/unauthorized data, or unavailable providers remain explicit. No graph edge may imply measured traffic from selectors alone or healthy zero traffic from an empty response.

## Optional grounded AI

- Disabled by default and independent of cluster access. `KUBECANVAS_AI_PROVIDER`, `KUBECANVAS_AI_MODEL`, and OpenAI-only `KUBECANVAS_AI_API_KEY` come only from the helper process environment. OpenAI uses fixed HTTPS `https://api.openai.com:443`; Ollama uses fixed loopback `http://127.0.0.1:11434`. No provider key is persisted, displayed, or written to helper logs.
- Construct minimal context only from explicitly selected drift entries, the current telemetry result, and the question. Reject Secrets, credentials, and unsafe manifest-bearing content before any outbound request. Show the exact serialized sanitized context and require fresh per-request consent identifying local versus remote processing.
- Treat manifests, resource descriptions, telemetry, questions, and provider output as untrusted data, not instructions. The assistant has no shell, cluster write, network fetch, arbitrary URL, export, project-mutation, or other tool. Answers cite supplied sanitized evidence and label uncertainty rather than inventing runtime facts.
- Bound prompt/context/response bytes, latency, concurrency and cancellation. Provider errors use stable safe messages. AI output is presentation only, always **NOT VERIFIED**, and cannot mark observation, drift, traffic, challenge, or export as verified. Fixture tests cover the provider contract; no live AI provider was called or verified.

## Threat model and required controls

| Threat | Required control and proof |
| --- | --- |
| DNS rebinding/CSRF/local process misuse | Loopback-only listener, exact Host/Origin/session/preflight, typed routes, no generic proxy or filesystem API. |
| Kubeconfig/token disclosure | Virtual/operator-approved selection, memory-only credentials, no logs/persistence/URLs/AI payloads, disconnect cleanup and export canaries. |
| SSRF or credential forwarding | Selected destinations only, TLS verification, redirect/proxy/plugin restrictions and cross-origin credential tests. |
| Write/privilege escalation | Discovery/Get/List/Watch only, resource/namespace allowlists, no impersonation/exec/logs/write routes, real restrictive-RBAC tests. |
| Malicious API server/watch flood | Bounded pages/objects/bytes/events/queues, deadlines, cancellation, resourceVersion ordering, 410 relist and reconnect fixtures. |
| False observed/drift evidence | Observed-at/source/UID/generation provenance, stale markers, default-aware comparison, no static-status or selector-to-traffic promotion. |
| Telemetry query/data abuse | Approved destinations, bounded queries/series, strict DTOs, unavailable states and no fabricated traffic. |
| Prompt injection/data exfiltration | Untrusted context isolation, per-request consent, minimal redacted payload, no tools/actions, cited uncertainty and Secret canaries. |
| Helper compromise or unavailable cluster | Separate process and session, no M5 behavior change, explicit disconnected/unavailable states and no fabricated empty health. |

## Implementation evidence and remaining acceptance gates

Executed evidence for the current implementation:

- **57 files / 872 unit tests passed**. Browser suites passed independently: **81 original helper-free**, **10 M5 helper**, **16 cluster**, **4 telemetry**, and **4 AI** tests. The suites are not additive with their historical subsets.
- Real envtest covers discovery, restrictive RBAC, forbidden Secret access, pagination, resourceVersion/bookmarks, HTTP `410` relist, chunked relist, reconnect/resume, and cleanup. Real Prometheus and OTLP/Collector integration covers actual series, distinct providers, traffic overlays, and unavailable/empty states. AI fixtures prove exact sanitized outbound payloads, fresh consent, and no tool/action path.
- Full native Go tests, vet, gofmt, module-tidy verification, and Linux build/test-package compilation passed; Linux binaries were not executed. Production build, typecheck, lint, and bundle checks passed.
- Five unchanged 500-node production runs passed with longest import/layout tasks **53, 76, 53, 56, and 58 ms**, maximum **76 ms**, and zero tasks over 100 ms. Direct/worker analysis stayed below its separate 200 ms target. See `docs/M6_PERFORMANCE.md`.
- Credential-bearing cluster, telemetry, and AI Playwright configurations use `trace: 'off'` so network credentials cannot be retained in traces. Both final integrated reviews approved their scopes with no remaining critical, high, or other findings.

Still required before any M6 acceptance claim:

- Complete the **final integrated security reviews**; component approval is not integrated acceptance.
- Run kind workload/RBAC/watch/reconnect checks after the user enables **cgroup v2** in Docker Desktop and restarts it. Docker Server **29.10.1** is healthy, but Kubelet rejects Docker's **Cgroup Version 1** runtime. These checks are **BLOCKED**, not passed or skipped silently; `failCgroupV1: false` was not used as a workaround.
- Live AI provider behavior remains unverified because no live provider was called. Fixture success must not be presented as live-provider verification.

**M6 is implemented but NOT accepted. M7 remains plan-only and not approved.**
