# Proposed M5 design and threat model — Helm and Kustomize

**Status: proposed only. M5 is not approved and no helper, dependency, or system-tool work has started.**

## Scope and acceptance boundary

Implement prompt.md sections 10–11 using actual official Helm and Kustomize behavior: chart dependencies, values overrides, rendered manifests, diagnostics, overlays, and visual diffs. The browser must remain fully usable when the helper is absent. M4 lessons and simulations never depend on this helper. Live cluster access, telemetry, and AI remain M6.

Recommended task order:

1. Record official-tool versions, licences, exact dependency/runtime cost, and obtain dependency/system-tool approval before installation.
2. Implement the loopback helper and security contract with failing malicious-request tests first.
3. Add chart/overlay ingestion with actual-byte, path, count, nesting, timeout, and cancellation limits.
4. Add Helm rendering, values/dependency controls, diagnostics, and rendered graph ingestion.
5. Add Kustomize bases/overlays, transformations, rendered graph ingestion, and variant visual diff.
6. Complete official-output fixtures, helper-absent E2E, Secret review, accessibility, production performance, and acceptance documentation.

## Process and API design

- Run an optional Go helper bound only to `127.0.0.1` on an ephemeral port. Use the existing M2 backend contract; do not expose a listener on LAN or public interfaces.
- Prefer official Helm/Kustomize libraries or pinned official binaries after the approval step. Do not implement a YAML-template imitation. Disable Helm plugins, post-renderers, cluster `lookup`, and Kustomize exec/function plugins.
- Browser operations are job-based: `helm.render`, `kustomize.render`, `job.cancel`, and `job.status`. Requests contain a session ID, operation, relative virtual files, values/overlay options, and a client job ID—not host paths or arbitrary command arguments.
- Responses contain `{ jobId, documents, warnings, provenance }` or stable `{ code, message, retryable }`. Rendered manifests are re-ingested through the existing parser/redaction/graph pipeline. Original files remain separate from rendered variants.
- Limit to two active and eight queued jobs per session, a 10-second deadline, and actual input/output limits shared with browser ingestion. Cancellation and disconnect terminate the entire child process group and wait for cleanup.

## Threat model and required controls

| Threat | Required control and proof |
| --- | --- |
| DNS rebinding, CSRF, wrong Origin/Host | Bind loopback only, require the exact app Origin and Host allowlist, reject preflight/other origins, and test hostile Host/Origin requests. |
| Stolen browser session | Generate a high-entropy per-start session token, require `X-KubeCanvas-Session`, never log it, and reject missing/wrong tokens. Token use is loopback-only and not an encryption claim. |
| Command/flag injection | No shell command construction from user strings. Use an operation and option allowlist with typed values; reject unknown operations, flags, paths, and environment overrides. |
| Chart/overlay traversal and symlink escape | Reject absolute/drive/traversal paths, symlinks and hard-link tricks. Create a fresh `0700` job directory, copy only validated virtual files, and recursively remove it after process exit. |
| Decompression/resource bombs | Enforce actual compressed/uncompressed bytes, entry count, path depth, ratio, CPU/deadline, memory where supported, and output limits while streaming—not from archive metadata. |
| Malicious templates/plugins/cluster calls | Disable plugins/post-renderers and Kustomize exec functions. Do not provide kubeconfig or cluster credentials; fail `lookup` as unavailable rather than contacting a cluster. |
| Secret disclosure in rendered output/logs | Never log manifests, values, rendered output, kubeconfig, environment, request bodies, or command lines. Redact at the graph boundary and preserve M3 confirmation for source/project exports. Errors use stable messages without Secret values or host paths. |
| Concurrent-job data races | Isolate each job directory and immutable input snapshot; cancel the whole process group on timeout/disconnect; one job cannot cancel another. Test concurrent jobs and cleanup. |
| Helper compromise or unavailable helper | Run unprivileged with no host mounts and no network namespace by default where supported. Browser import/edit/graph/export continue with an explicit helper-unavailable state, never a fake render. |

## Verification required before M5 acceptance

- Pin and prove real official Helm/Kustomize output for dependencies, values, overlays, and diagnostics; no snapshot-only imitation.
- Reproduce Host/Origin/token failures, argument injection, traversal, symlink/hard-link attacks, archive bombs, timeout/disconnect, concurrent-job isolation, and log/Secret leakage with failing-first tests.
- Run real browser workflows online and helper-offline in both themes with axe and actual Monaco input.
- Re-run unit/typecheck/lint/build/bundle/E2E and production <200 ms analysis / zero >100 ms main-thread assertions. Report any measured miss without changing the assertion.
- Obtain an independent helper/API/Secret security review and retain the no-loss functionality inventory.

This is a design proposal, not evidence that Helm, Kustomize, a Go helper, or any M5 security control exists.
