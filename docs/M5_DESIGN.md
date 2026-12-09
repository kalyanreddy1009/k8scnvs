# Approved M5 design and threat model — Helm and Kustomize

**Status: complete and accepted. M6 is not approved.**

## Scope and acceptance boundary

Implement prompt.md sections 10–11 with the official Helm and Kustomize Go SDKs: complete local chart import, values overrides, vendored dependencies, rendered manifests and diagnostics, bases/overlays, transformations, and real visual diffs. Browser YAML editing, imports, graphs, projects, learning, simulation, and exports must remain fully usable when the helper is absent. M4 lessons and simulations never depend on the helper. Live cluster access, telemetry, and AI remain M6.

Implementation order and checks:

1. Reproduce and fix the M4 worker error event with failing-first unit and Chromium regressions.
2. Pin official tools/modules and prove SDK behavior and hostile-input controls with failing Go tests.
3. Add bounded chart/overlay folder, ZIP, and tar/gzip ingestion while preserving existing YAML imports.
4. Add the typed loopback client, lazy Helm Explorer, values editing, rendering, and rendered-variant ingestion.
5. Add real Helm and Kustomize snapshot comparisons and visual graph diffs without scalar values.
6. Complete helper-enabled and helper-absent E2E, Windows isolation tests, Go gates, accessibility, production performance, independent security review, and no-loss documentation.

## Official tooling and process decision

- `helm.sh/helm/v3@v3.20.0` and `sigs.k8s.io/kustomize/api@v0.21.3` execute inside the helper. No independently written Go-template or Kustomize imitation is permitted.
- Helm CLI v3.20.0 and Kustomize CLI v5.8.3 are development test oracles only. Rendering never shells out to them. kubectl is not used by the helper.
- There is no generic command endpoint, caller-controlled executable, shell, flag list, post-renderer, repository update, Helm plugin, Kustomize exec/function/alpha plugin, or Helm inflation. Actual SDK rendering runs in a hidden `render-worker` mode of the same pinned executable, spawned directly with no shell. Parent HTTP code never calls the SDK in-process.
- The parent creates the current-user job directory, validates/expands bounded virtual files, and passes only that operator-owned path plus a bounded request to the worker. Production workers receive a scrubbed environment with empty `PATH`, job-local home/temp directories, and only the required Windows `SystemRoot`; parent credentials are not inherited. It caps worker output, terminates and waits for the entire worker tree on timeout/disconnect/cancel, then cleans the directory. Windows assigns the suspended worker and descendants to a kill-on-close Job Object with a verified 512 MiB process-memory limit; POSIX uses a dedicated process group plus 512 MiB address-space and 10-second CPU limits. POSIX descendants that deliberately call `setsid` remain a documented limitation.

## Transport, pairing, and API

- The optional helper binds only to literal `127.0.0.1` on an ephemeral port. It has no LAN/public listener and no cluster endpoint.
- Startup receives the exact app Origin and an operator-owned session-file path. A crypto-random 256-bit token and actual loopback URL are written to the current-user-only session file, never logged or placed in a URL.
- The separate `npm run helper:dev` launcher gives Vite the session-file path. A development-only same-origin pairing middleware validates the expected Host and same-origin fetch metadata, returns the pairing JSON with `Cache-Control: no-store`, and is absent from the ordinary Vite server and production bundle. The browser stores the token only in `sessionStorage` under `kubecanvas-helper-session-v1`; it never enters localStorage, IndexedDB, project exports, notices, or source.
- Every actual helper route is POST-only and requires the exact loopback Host, exact configured Origin, `Content-Type: application/json`, and a constant-time `X-KubeCanvas-Session` match. Missing/`null`/wildcard Origins, forwarding headers, and DNS-rebinding Hosts are rejected without reflecting CORS permission. Because the helper uses a different loopback port, an exact `OPTIONS` preflight is allowed only for POST with `Content-Type` and `X-KubeCanvas-Session`; hostile or unexpected preflights fail closed, and preflight never substitutes for request authentication. CORS is not authentication.
- Routes are limited to `/v1/health`, `/v1/render/helm`, `/v1/render/kustomize`, `/v1/jobs/status`, and `/v1/jobs/cancel`. There is no filesystem, exec, environment, proxy, log-download, kubeconfig, or credential API.

### Required OS-principal boundary

Loopback binding and Fetch Metadata do **not** authenticate the OS principal behind an arbitrary TCP client. Private session-file permissions protect the file at rest, but the pairing service itself returns that file's token after only caller-supplied HTTP metadata. The optional helpers therefore require **one trusted OS principal per network namespace** and **must not run on shared multi-user hosts**. A process under a different OS account could otherwise reproduce those headers and use the disclosed token for bounded rendering or transient queue displacement. If this precondition cannot be enforced, use browser-only workflows with helpers disabled; do not treat extra headers as a fix or claim OS-peer authentication.

Render envelopes are versioned and strictly decoded with unknown-field rejection:

```text
{ version: 1, jobId, operation, files: [{ path, source }], helm? , kustomize? }
helm = { root, releaseName, namespace, kubeVersion, apiVersions, valuesFiles }
kustomize = { root }
```

Success is `{ jobId, status: "complete", documents: [{ fileName, source }], warnings, provenance }`. Errors are stable `{ code, message, retryable }` values with no SDK raw error, host path, source, scalar Secret, command line, or environment data. Template diagnostics may contain only a validated virtual template path and source position. Responses and request failures are bounded; errors never include raw response bodies.

## Local-only rendering

### Helm

The helper loads only materialized request files and uses real Chart.yaml/templates/values semantics, ordered multiple values-file overrides, release name, namespace, Kubernetes version, API capabilities, and local chart dependencies. DNS template lookups and cluster `lookup` are disabled/unavailable. No plugins, post-renderers, repository updates, or dependency downloads run.

Remote Chart.yaml repositories are never contacted. If the dependency is already vendored, the local copy is rendered and a `REMOTE_DEPENDENCY_NOT_DOWNLOADED` warning explains that no download occurred. If required content is absent, rendering fails with a clear **not downloaded** diagnostic and no partial/fake graph. `file://` dependencies must remain inside the chart root.

### Kustomize

The SDK renders real bases, overlays, patches, generators, namespaces, common labels, and images with root-only load restrictions. Remote bases/resources fail as **not downloaded** before rendering. Exec/function/alpha plugins and Helm inflation are disabled. Helper HTTP transport fails closed as defense in depth; local HTTP canary tests must observe zero requests, and no git process is invoked.

## Isolation, limits, and lifecycle

- Requests contain at most 200 virtual files, 1 MiB per source and 8 MiB total actual source; rendered output has the same 8 MiB ceiling. The HTTP envelope cap includes bounded JSON overhead, resolving the old 1 MiB-versus-8 MiB contract conflict in favor of the approved 8 MiB virtual-file budget.
- Paths are normalized relative POSIX paths. Absolute, drive, UNC, traversal, null, duplicate, over-depth, and option/operation allowlist violations fail before rendering.
- Every job gets a fresh directory. Windows applies a protected current-user DACL rather than relying on POSIX mode bits; POSIX uses `0700`. Safe writes reject symlinks, Windows junctions and other reparse points, hard-link tricks, and containment escapes. Tests create real Windows reparse points where supported and verify that no outside file is written.
- Browser ingestion enforces compressed bytes, entry count, actual output bytes, ratio, depth, UTF-8, tar link/type and nested-packed-chart limits during processing. Existing YAML-only folder/ZIP APIs retain their old filtering behavior.
- At most two jobs are active and eight queued. Each has a 10-second server deadline, request-disconnect cancellation, explicit job-ID cancellation, and immutable per-job files. One job cannot cancel another. Timeout/cancel/error/success all wait for any child tree and recursively clean the job directory.
- The helper never logs manifests, values, output, tokens, kubeconfig, environment, request bodies, or command lines. Secret `data`/`stringData` and manifest-bearing annotations are redacted before rendered documents leave it; the existing browser core redacts again at the graph boundary. Fail-closed non-mapping Secret fields are required. YAML aliases and merge keys are rejected with `INVALID_RENDERED_OUTPUT` rather than receiving incomplete compatibility or risking shadowed values.

## Browser integration and comparison

- Helm Explorer is lazy and opens no helper connection during initial application startup. Helm and Kustomize share the destination but use explicit import/render operations; raw templates, values and patches never enter manifest analysis.
- Chart/overlay originals remain in memory, separate from generated variants. Only successful validated rendered documents can create or replace a rendered workspace variant. Failure, disconnect, stale response, or cancellation preserves the existing source and graph.
- Values files use real Monaco input. Re-rendering changed values updates the generated variant through the existing worker/schema/parser/redaction/graph pipeline. Rendered resources remain declared/expected configuration, never observed state.
- Named render snapshots support production/staging values and overlay comparisons. The existing recursive graph diff reports added, removed, and modified resources, replica/image/port/request/limit/reference field paths, and relationship changes without scalar values. A read-only comparison projection retains removed nodes/edges and adds added/removed/modified styling; it never becomes exportable observed state.
- Existing source/project export confirmation remains unchanged. No raw render preview or new Secret-bearing export is added. Original chart values are not silently persisted or included in project JSON.

## Threat model and proof

| Threat | Required control and proof |
| --- | --- |
| DNS rebinding, CSRF, wrong Origin/Host | Loopback bind, exact Host/Origin/session checks, hostile preflight/header tests, same-origin pairing with no-store. |
| Stolen browser session | Random 256-bit token, constant-time comparison, sessionStorage only, no logs/URLs/project persistence. |
| Command/flag injection | Typed SDK calls and strict fields; no render subprocess or shell. Unknown operations/options fail. |
| Traversal, symlink, junction, hard link | Virtual-path validation, current-user job DACL, reparse-point/containment tests, no outside writes. |
| Decompression/resource exhaustion | Actual streamed byte/ratio/count/depth/output limits, bounded queues, deadlines and cancellation cleanup. |
| Remote dependency/base fetch | Vendored-only preflight, fail-closed HTTP, DNS/lookup/plugin controls and zero-request canaries. |
| Secret disclosure | No source/output logging, helper and core redaction, stable errors, canary tests across responses/logs/diffs/exports. |
| Concurrent/stale jobs | Per-job directories and IDs, active/queue limits, disconnect/cancel isolation, latest-only browser commits. |
| Helper absent or compromised | Ordinary Vite app never pairs; explicit unavailable state, no fake render, existing workflows unchanged. |

## Acceptance gates

- `go test ./...`, `go test -race ./...` where supported, `go vet ./...`, and an empty `gofmt -l .`; npm wrappers run the same checks.
- Official-output fixtures cover values, dependencies, overlays and diagnostics. Host/Origin/token, traversal/reparse, archive bombs, remote canaries, timeout/disconnect, concurrency, ACL, Job Object and Secret/log tests pass on Windows; POSIX builds remain compilable.
- Real Monaco helper workflows run in both themes with axe and responsive checks. The default helper-free suite retains every prior workflow and adds explicit helper-unavailable coverage.
- Unit/typecheck/lint/build/bundle and the full browser suites pass. The unchanged production <200 ms analysis and zero >100 ms main-thread assertions are run and any measured miss is reported, not relaxed.
- An independent helper/API/Secret security review ends with no open critical or high finding. Provider failure requires retry, not omission.
- README, ROADMAP, ARCHITECTURE, API, SUPPORTED_RESOURCES, DEPENDENCIES, SECURITY_REVIEW, ACCEPTANCE, FUNCTIONALITY and WORKLOG record actual behavior and limitations. M6 receives a separate design proposal only after M5 is complete.
