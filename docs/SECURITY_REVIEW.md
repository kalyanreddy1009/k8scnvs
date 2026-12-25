# Security review

This page sets out the threat model, the controls that address it, the residual risks, and the findings closed in the most recent pre-release audit.

## Trust boundaries

- **Input is untrusted.** YAML, charts, overlays, archives, kubeconfigs, cluster responses, telemetry and AI output are all treated as hostile data.
- **The browser app** analyses YAML locally. Its storage is not secure credential storage.
- **The same-origin server** (Vite in development, `scripts/production-server.mjs` in production) serves the app. It proxies only an exact list of POST routes to the helpers.
- **Loopback helpers.** The rendering helper and the cluster helper each listen on `127.0.0.1` only, on a random port, with a per-start 256-bit session token.
- **External services.** The Kubernetes API server, Prometheus, the OpenTelemetry Collector, Ollama and OpenAI are reached only from the cluster helper, and only through fixed or startup-approved destinations.

## Threat model and controls

| Threat | Controls |
| --- | --- |
| DNS rebinding, cross-site requests, wrong Origin or Host | Loopback-only listener. Exact Host and Origin checks, with no reflected CORS. Exact preflight for two headers. Typed routes only. |
| Stolen session token | Random 256-bit token, compared in constant time. Held in memory only. Not written to logs, URLs, projects or exports. Rotated on restart. |
| Another local OS account | Not blocked by headers. Operators must run helpers only with one trusted OS principal per network namespace, and they must not run on shared multi-user hosts. See [Architecture](ARCHITECTURE.md). |
| Command or flag injection | Typed SDK calls with strict fields. No shell and no render subprocess. Unknown operations and options fail. |
| Path traversal, symlinks, junctions, hard links | Virtual paths validated as normalised relative POSIX paths. Job directories are current-user only (`0700` on POSIX, protected DACL on Windows). Writes reject reparse points and containment escapes. |
| Decompression and resource exhaustion | Actual-byte, ratio, count, depth and output limits, checked while reading. Bounded queues. Deadlines and cancellation. Worker process trees are killed (Job Object on Windows, process group and rlimits on POSIX). |
| Remote dependency or base fetch | Vendored content only. Remote fetches fail closed. Helm DNS and cluster lookups are unavailable. Plugins and post-renderers are disabled. Tests check for zero outbound requests. |
| Secret disclosure | Secrets are kept out of browser storage by default. Helper and browser both redact Secret fields. Errors and logs carry no source, values or host paths. |
| Cluster write or privilege escalation | Discovery, Get, List and Watch only, over an allowlist. Secret resources are excluded. No exec, logs, proxy or impersonation routes. |
| Credential forwarding or SSRF | The selected API server is the only cluster destination. TLS verification is required and insecure-skip-verify is refused. Exec and auth plugins are off by default. Cloud exec needs exact command confirmation. |
| Malicious API server or watch flood | Bounded pages, objects, bytes, events and queues. Resource-version ordering. Relist after HTTP 410. Reconnect with backoff. |
| Telemetry abuse | Destinations fixed at helper start, and must be literal loopback origins. Typed queries with bounds. Missing data is shown as missing, never as zero traffic. |
| Prompt injection and data exfiltration | Only selected, sanitised context is sent. Per-request consent. Exact preview. Secrets and unsafe content are rejected before any call. No tools. Output labelled unverified. |
| Helper absent or compromised | The core app works without helpers. Each helper is separate and opt-in. Unavailable states are explicit and show no fake results. |

Each control is covered by unit, integration or browser tests. Credential-bearing test configurations turn tracing off so that tokens are not stored in traces.

## Pre-release audit findings

All findings below are fixed.

| Finding | Severity | Fix |
| --- | --- | --- |
| A Secret whose `kind` used a YAML escape could pass classification when the document had parse errors or more than 100 aliases. | Medium | Both paths now fail closed when the source has a backslash and the text `kind`. Regression tests cover these cases. |
| Pairing relied only on `Host` and `Sec-Fetch-Site`, which non-browser clients can forge. | Medium | The server binds to `K8SCNVS_BIND_HOST` (default `0.0.0.0`, validated as an IP literal). The container guide says to publish only on `127.0.0.1`. Filtering by remote address was not added, because Docker NATs the source address and the check would give false assurance. |
| No security headers on static or JSON responses. | Medium | Every response sends `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. The policy has no `'unsafe-eval'`, because schema validators are precompiled at build time. |
| The legacy-database migration copied records without sanitising them. | Low | Migrated records and backups go through the same scrubbing as a normal save. An unreadable backup is not copied. |
| A slow migration in another tab could block the first render. | Low | The migration has a 3-second timeout. On timeout the app logs a warning and continues. |
| The helper session token was cached in `sessionStorage`. | Low | Tokens are held in memory only. A reload pairs again. |

Earlier audits of persistence, ZIP import, export, the rendering helper, the cluster helper and the AI boundary found critical or high issues. Those were fixed and re-verified before release. The fixes are covered by regression tests.

## Residual risks

These are known and accepted, or deferred. The audit did not assign a severity to them.

- **Client-attested consent.** Consent for AI requests and cloud-exec confirmation are UI controls. They do not stop a compromised page that holds the session token.
- **Kustomize load restrictions.** Kustomize runs with unrestricted loading on disk. Containment depends on the preflight checks. An in-memory filesystem would be stronger.
- **Link-local cluster URLs.** A cluster server URL may point at a link-local address. Requests are GET-only and limited to allowlisted paths.
- **POSIX process containment.** A `setsid` descendant of an AWS `credential_process` can escape the process-group kill.
- **Monaco advisories.** The `dompurify` override fixes the reported advisories. Upstream Monaco upgrades should be re-checked.
- **Unverified providers.** Real GKE and EKS exec, and live OpenAI and Ollama calls, have not been tested. They are labelled NOT VERIFIED in the app and docs.
- **Helper hardening on Windows.** Helper Job Object and DACL behaviour is tested on Windows. Linux helper binaries are executed only by the container smoke test.

## Reporting

Report suspected vulnerabilities privately to the maintainer rather than in a public issue. Include the version, the steps to reproduce, and whether any Secret value was exposed.
