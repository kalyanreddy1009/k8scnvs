# Proposed M6 design and threat model — live cluster, telemetry and optional AI

**Status: approved; cluster read path implementation in progress. M7 is not approved.** Docker Desktop installation failed with an administrator/UAC prompt and will not be bypassed; envtest is the active real-API-server test bed. No M7 implementation is authorized.

## Scope and hard boundary

M6 may add read-only observed Kubernetes state, desired-versus-observed comparison, real telemetry providers, and an optional grounded AI assistant. It must preserve every M1–M5 browser-local capability and never turn static `status`, desired fields, or simulations into observed evidence.

The M5 helper remains unchanged and network-denied. Use a **separate opt-in `kubecanvas-cluster-helper` executable and launcher** for any cluster or telemetry connection. A user who starts only `npm run dev` or the M5 helper never acquires cluster capability. Docker and kind require a new explicit installation approval before test-cluster work.

Recommended sequence, each with failing tests first:

1. Record client-go/credential dependency versions, licences, runtime cost, RBAC requirements, and obtain approval.
2. Implement the separate helper's loopback/session/origin/preflight boundary, virtual kubeconfig selection, API-server allowlist, and read-only client with hostile server tests.
3. Add bounded discovery/Get/List and observed-resource ingestion with resourceVersion/observed-at/source provenance.
4. Add watch/reconnect/resume, desired/observed identity matching, and normalization-aware drift without false defaults.
5. Add explicit Prometheus/OpenTelemetry providers and observed-traffic views only from real returned series.
6. Add optional AI provider adapters with per-request consent, source grounding, redaction and no action/tools capability.
7. Complete real kind/RBAC/watch/reconnect E2E after separate Docker/kind approval, accessibility/performance gates, and independent security review.

## Transport and credential design

- Bind the cluster helper only to `127.0.0.1` on an ephemeral port. Require a new 256-bit per-start session token, exact app Origin/Host, constant-time authentication, strict JSON, and exact two-header preflight. Reuse the M5 same-origin no-store pairing pattern, with a different sessionStorage key and no shared session token.
- Permit only typed routes such as `cluster.contexts`, `cluster.connect`, `cluster.snapshot`, `cluster.watch`, `cluster.cancel`, `telemetry.query`, and `ai.complete`. Every operation has a versioned discriminated envelope and strict option allowlists. No generic proxy, arbitrary URL, arbitrary Kubernetes verb, exec, filesystem, environment, shell, log-download, or credential-read endpoint exists.
- Kubeconfig enters through an explicit user-selected virtual file or an operator-approved startup file, never an arbitrary browser-supplied host path. The user selects a context before any connection. Context discovery returns only sanitized context/cluster/namespace labels required for selection.
- Kubeconfig, client certificates/keys, bearer tokens and auth secrets remain in memory, never in source editors, IndexedDB, localStorage, project/learning exports, logs, errors, URLs, screenshots, or AI/telemetry payloads. Do not persist them by default. Disconnect and helper shutdown close watches and wipe references where practical.
- Disable kubeconfig exec/auth plugins, impersonation, proxy-url indirection, and automatic credential prompts by default. TLS verification is mandatory unless the user makes a separate informed exception for a local test cluster; record its exact scope and never offer a global insecure toggle.
- The selected API server is the only allowed cluster destination. Resolve and validate redirects/DNS behavior, reject credential forwarding to another origin, and prevent proxy/SSRF bypass. Telemetry and AI require their own separately approved destination allowlists; selecting a cluster never grants access to other loopback/LAN services.

## Read-only Kubernetes access

- Use pinned official `k8s.io/client-go` after dependency approval. Allow discovery plus Get/List/Watch only. No Create/Update/Patch/Delete, eviction, exec, port-forward, attach, proxy, logs, secret write, scale, approval, or impersonation operation is exposed.
- Start with a documented read-only resource allowlist and namespace scoping. Do not watch or list Secret resources by default. If a user explicitly enables Secret observation later, redact before transport to the browser and retain default-deny persistence/export behavior.
- Bound concurrent clusters, namespaces, requests, list pages, response bytes, objects, watch events, reconnect attempts and queues. Use pager limits and server-side timeouts; do not materialize unbounded LIST responses or watch histories.
- Record `resourceVersion`, UID, generation, API group/kind/namespace/name, context fingerprint, collection start/end and observed-at time. A resource is observed only when returned by the selected API server; discovery defaults and static YAML status never count as observation.
- Watches start from an explicit snapshot resourceVersion, handle bookmarks, 410 Gone, full relist, backoff/jitter, cancellation and reconnect. Stale events cannot overwrite newer resourceVersions, and reconnect cannot duplicate observed nodes. Disconnect removes observed state from the active view only after clear user notice; it never deletes desired source.

## Desired versus observed comparison

- Match identity by API group + kind + namespace + name, with context and UID/generation metadata kept separately. Do not match by name similarity. Show desired-only, observed-only, matching, modified, stale and unknown states.
- Compare normalized meaningful fields with Kubernetes-aware default handling. Missing desired defaults, server-defaulted fields, managedFields, timestamps, resourceVersion, status and webhook mutations must not automatically become drift. Preserve raw evidence locally but omit scalar Secret values from summaries and exports.
- Expected controllers/Pods remain derived from desired configuration and distinct from observed controllers/Pods. Relationship overlays identify whether each edge comes from declared selectors, observed owners, EndpointSlices, telemetry, or is unresolved.
- Cluster unavailability, forbidden RBAC, partial discovery and watch staleness are explicit states, never empty healthy clusters. Preserve the last observed snapshot with an age/stale marker rather than silently showing it as current.

## Telemetry and observed traffic

- Implement provider interfaces for Prometheus and OpenTelemetry before any provider-specific UI. Kiali may be a later adapter, not a requirement to fabricate service-mesh telemetry.
- Require explicit provider selection and destination approval. Bound query duration/range/steps/series/points/bytes and concurrency. Validate metric/label DTOs and preserve query timestamp/provider provenance.
- Prometheus queries may be textual but run only against the selected provider with no URL concatenation or arbitrary fetch. Treat returned labels/exemplars as untrusted and omit high-cardinality/sensitive values from reports unless separately approved.
- Display rates, latency, errors and traffic only when supported by real series and recording windows. Missing, stale, partial or unauthorized data is labelled unavailable/unknown. No graph edge may imply measured traffic from selectors alone.

## Optional grounded AI

- Disabled by default and independent of cluster access. Require an explicit provider, destination, model, per-request consent, and clear indication of local versus remote processing. No provider key is persisted or sent to the loopback helper logs.
- Construct a minimal context from user-selected resources/questions. Redact Secrets and manifest-bearing annotations before any outbound request; raw projects, kubeconfigs, tokens and provider responses never enter logs. Show exactly which sanitized context will leave the machine before sending.
- Treat manifests, resource descriptions, telemetry and tool output as untrusted data, not instructions. The assistant has no shell, cluster write, network fetch, arbitrary URL, export or project-mutation tool. Answers cite the supplied sanitized evidence and label uncertainty rather than inventing runtime facts.
- Bound prompt/context/response bytes, latency, concurrency and cancellation. Provider errors use stable safe messages. AI output is presentation only and cannot mark an observation, drift, challenge or export as verified.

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

## Verification required before M6 acceptance

- Native Go test/vet/gofmt plus race where supported; Linux/Windows isolation compile/runtime coverage as applicable. Pin every new module/tool with version, licence, source and purpose.
- Host/Origin/session/preflight attacks, malicious kubeconfigs/contexts, TLS/redirect/proxy/plugin attacks, RBAC denial, oversized LIST/watch streams, stale/out-of-order events, disconnect cleanup and Secret/log/export canaries.
- Real kind workflows after explicit Docker/kind approval: restrictive service account, discovery, snapshot, watch/reconnect/410, desired/observed diff, forbidden Secrets, and no write operations.
- Real telemetry fixtures plus unavailable/partial data; AI provider tests prove exact sanitized outbound payloads and no tool/action path.
- Real Monaco/browser workflows in both themes with axe/responsive coverage, helper/cluster-absent compatibility, full M1–M5 regressions, unchanged production assertions, and independent cluster/credential/Secret/AI security review with no open critical or high finding.

This document is a proposal, not evidence of any cluster, telemetry, AI, Docker, or kind capability.
