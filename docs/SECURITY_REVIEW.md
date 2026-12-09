# M2 persistence and ZIP security review

## Independent review and reproduction

An independent read-only reviewer inspected persistence and ingestion at commit `359719a`. It reported no critical findings, two high findings, and six medium findings. The reviewer then received the fixes for verification. All remediation tests below were executed in this session; the independent verification result is recorded at the end.

| Finding | Severity | Remediation and executed evidence |
| --- | --- | --- |
| Stale `savedSource` bypassed default-deny after a Secret-to-safe edit | High | Repository independently classifies `source` and `savedSource`; stale saved source is removed even when current source is safe. `repository scrubs stale savedSource after a Secret-to-safe edit` passes and checks the full stored record for the sentinel. |
| Anchored or tagged malformed Secrets evaded classification | High | Conservative Secret-kind pattern now accepts YAML anchors, tags, and quotes before `Secret`. Anchored/tagged malformed fixtures fail the pre-fix test and now pass in `src/persistence/secrets.test.ts`. |
| Version 1 migration backups retained unsanitized Secrets and survived revocation/deletion | Medium | Migration sanitizes both the main record and readable backup. Non-opt-in saves sanitize an existing backup, and project deletion removes both records. Migration, revocation, and deletion E2E pass. |
| A later save erased omitted-Secret tombstones and falsely showed Saved | Medium | Sanitization preserves omission markers for hydrated empty files. `repository preserves an omitted-Secret tombstone after a hydrated empty file is saved again` passes. |
| Inactive-variant Secrets and edits lost unsaved-change protection | Medium | Secret/not-saved and dirty selectors now cover every variant, not only active files. `keeps not-saved and dirty protection for inactive variants` passes. |
| Initialization could overwrite edits made while storage loaded | Medium | Initialization compares a project/source fingerprint before hydration and saves the changed in-memory project under its own ID instead of replacing it. Real IndexedDB race E2E passes. |
| Synchronous inflation could allocate a full bomb output before the app limit callback | Medium | ZIP ingestion now uses `AsyncUnzipInflate`, 256-byte feeds, cooperative yields, per-callback actual-byte limits, and termination. The implementation invariant and 32 MiB rejection test pass; the browser allocation check also passes. |
| Quoted Secret kinds bypassed parser-error redaction | Medium | Parser-error detection now recognizes quoted/anchored/tagged Secret kinds. `redacts parser errors for quoted Secret kinds` proves the unresolved-alias value is absent from diagnostics. |

## Regression result after remediation

```text
npm test
Test Files  21 passed (21)
Tests       149 passed (149)

npm run typecheck
(exit 0)

npm run lint
(exit 0)

npm run build -- --logLevel error
(exit 0)

npm run test:bundle
initialGzipBytes: 212825
limit: 350000
forbiddenLanguages: []
forbiddenWorkers: []

npm run test:e2e
Running 46 tests using 1 worker
46 passed (3.3m)
```

All original 97 unit/component and 18 browser tests remain in these totals. No test was removed or weakened to obtain the result.

## Independent verification

The fixes were returned to the same independent reviewer through two verification rounds. The second round identified folded/multiline Secret detection, regex backtracking, and layout-initialization residuals; failing-first tests were added and those issues were fixed.

**Final verdict: no critical or high findings remain, with no remaining path:line finding.** The reviewer explicitly confirmed:

- Folded, multiline anchored, and multiline tagged Secret detection and parser redaction are closed by the shared conservative scanner.
- The greedy expression is gone; the linear replacement passes the 50,000-prefix case.
- `layoutRevision` is persisted, hydrated with a legacy default, included in the initialization fingerprint, incremented for user edits, and excluded for automatic ELK output. Source and layout initialization races pass.
- The original stale `savedSource`, migration backup, tombstone, all-variant, and ZIP-allocation findings remain closed.

The reviewer worked read-only and did not execute tests. All test results quoted in this document were executed separately in the main session.

# M3 export security review

An independent read-only audit inspected `src/components/ExportMenu.tsx`, `TopBar.tsx`, every `src/exporters/` production module, and their unit/browser fixtures after commit `722d49f`. The review contract required redacted diagrams/reports, exact graph relationships, safe XML/binary output, and per-action source/project Secret confirmation independently of persistence consent.

**Final verdict: no critical or high findings.** The reviewer confirmed:

- Project confirmation covers the exact exported object and every variant's `source` and `savedSource`; cancellation returns before download.
- YAML cancellation prevents both download and `markSaved()`.
- Inventory/node DTOs exclude raw manifests and specs; relationship output uses existing graph edges only.
- SVG uses display metadata, escapes XML text/attributes, and does not serialize Secret configuration.
- Rasterization revokes object URLs on success/failure; PDF embeds JPEG bytes with generated lengths and byte-accurate offsets.
- Blob/JSON download helpers provide no alternate disclosure path.

Residual risk: raster/download have no dedicated unit tests; their principal paths are covered by the real Playwright export workflow, including decoded nonblank PNG and PDF structure. The reviewer changed no files and ran no suites. Main-session final results were 219 unit/component tests, 61 browser tests, and 16 dedicated accessibility tests, all passing.

# M3 task 3/4 carry-over review

An independent reviewer inspected seven graph views and applicable inspector tabs after earlier provider 429s. It found two high layout-preservation defects and medium issues covering tab recovery, selection state, collapse keys, API-group boundaries, scope, and synthetic annotations. `1fbd6d0` fixed all findings with failing-first unit and themed browser regressions. Saved positions now survive filtered views and empty filters, and synthetic/custom resources no longer inherit incorrect semantics. No critical/high issue remains from that review.

# M4 simulation provenance and progress/export review

An independent read-only M4 review inspected simulation functions, graph diffs, learning progress, learning export, and both lab implementations. It found no critical/high findings and four medium correctness findings: grouped workloads, standalone/observed Pod failure, stale analysis, and storage binding wording.

`125382c` fixed those four with real regressions. A verification round found one remaining selector-threshold case, fixed by `88422c4` with 11→12, 11→10, and grouped-failure evidence. **Final independent verdict: no critical, high, or medium findings remain.** The reviewer worked statically and did not execute suites; main-session checks passed with 311 unit/component tests, 75 browser tests, and 8 focused M4 accessibility tests.

# M5 helper, API and Secret review

The independent browser review found one critical Monaco model-URI collision and high/medium resource-control/diff issues. Regressions and fixes cover namespaced editor models, streamed response caps/deadlines, strict warning codes, intentional empty renders, `.env` sources, archive preflight, stale-import isolation, summary preservation and keyboard tabs. Helper interoperability corrections cover exact preflight, health version, chart-root values, project-internal base containment, empty warning arrays and accessible select names.

The independent helper review initially returned **FAIL with four high findings**: legacy generator `env` host-file reads, incomplete remote matching/Git descendants, lack of hard SDK render resource/cancellation isolation, and expanded-input/IO resource gaps. `98edc2c` added the bounded worker, `e86bd47` scrubbed its environment, and `2eb7a3e` added canonical typed preflight, incremental expansion limits and fail-closed typed lists. Follow-up case/Unicode/merge/alias findings were closed in `a62c461`, `6666f98`, and finally `8d39277`, which explicitly rejects YAML aliases and merge keys instead of offering unsafe partial compatibility.

The independent browser/API/Secret review found **no critical or high findings** and three medium findings. Malformed embedded-Secret annotations, the M3 pending-import edit race, and unbounded health/cancel requests were fixed in `e74fcae` with failing-first regressions. Main-session unit/static checks now pass 409 tests. **Independent follow-up verdict: all three medium findings are closed and no critical/high issue remains in that scope.**

Earlier review attempts hit provider queue/overload failures and were retried rather than skipped. **Final independent helper verdict at `8d39277`: CLOSED — no critical, high, or medium findings remain in the inspected scope.** The reviewer verified rejection of every YAML alias/merge key before redaction or serialization, including the previous merged-field and case-sensitive merge triggers. Reviewers worked statically; main-session tests were executed separately.

**M5 is accepted.** Native Go tests/vet/gofmt/tidy and Linux compilation, 409 unit/component tests, 80 helper-free browser tests, 10 helper-enabled browser tests, production assertions, and `npm audit --omit=dev` with 0 vulnerabilities all pass on the final candidate.

# M6 cluster, credential, Secret, telemetry and AI review

## Component review results

Independent read-only component reviews inspected the M6 helper, typed clients, drift/watch UI, telemetry providers/UI, AI adapters/client/panel, and real envtest/Prometheus/OTLP/provider fixtures. Every reviewed component reached **APPROVE with no open critical/high finding** before integration. Main-session tests were executed separately from those reviews.

| Area | Independent findings and closed remediation |
| --- | --- |
| Cluster read/watch | Fixed synthetic initial-event resourceVersion ordering that could drop existing objects; envelope-aware ordered RELIST chunks with one exact timestamp per relist; real 103-object paginated 410 relist/resume; bounded normal-close reconnects and stale-bookmark filtering. Final watch review found no critical/high/medium findings. |
| Watch concurrency and backpressure | Added a shared atomic emitter so multi-GVR RELIST chunks cannot interleave, rolling write deadlines plus propagated flush errors for stalled clients, cancellation-aware one-encoding-per-resource chunk sizing, and a two-snapshot-job bound with stable 429 and cleanup. Final independent verification approved all fixes with no remaining findings. |
| Kind real workloads and resume proof | With user approval, `%USERPROFILE%\.wslconfig` uses `kernelCommandLine = cgroup_no_v1=all`; Docker reports CgroupVersion 2. Real kind checks prove a Running Pod, owner/EndpointSlice UID links, seven observed resources, five RBAC denials, ConfigMap lifecycle and reconnect. `c7d6f31` requires reconnect RV to equal or exceed the deleted event RV, and independent checker review approved it. Every test cluster was deleted. |
| Observed identity and lifecycle | Canonicalized cluster-scoped IDs to `<cluster>` while preserving an empty observed namespace. Serialized refresh/start/disconnect behind the exact in-flight watch cleanup promise and locked controls through disconnect. Final client/UI reviews found no remaining critical/high findings. |
| Desired/observed drift | Closed observed-only and snapshot staleness, admission-sidecar positional false drift, custom-API-group default suppression, required per-resource state labels, and relative initContainer ordering. Final drift review approved all six states and Secret/value safety. |
| Telemetry | Closed destination/transport/DTO/cap issues, strict metric syntax with only an exact empty-name exception for real function results, full nanosecond timestamp handling, unnamed-rate presentation, and trace retention that could otherwise persist uploaded kubeconfigs/session tokens. Both credential-bearing cluster and telemetry configs now use `trace: 'off'`. |
| AI/provider boundary | Closed post-validation mutation, Unicode-escaped/nested/forbidden payload keys, NFKC/format-character bypasses, canonical-ID/provenance failures, global AI-abort disconnect side effects, quoted and whitespace/Unicode-escaped embedded JSON/YAML reaching the provider, duplicate AI-status keys, UTF-8 question limits, valid surrogate-pair decoding, and ill-formed UTF-16 rejection. Exact OpenAI/Ollama local payload tests and final independent verification found no remaining findings. |
| AI preview/cancellation contract | Removed per-request global disconnect so unrelated watch/telemetry/replacement jobs survive AI cancellation. Shared Go-compatible canonical serialization now makes preview and provider context byte-identical across `<cluster>`, HTML-sensitive text, unsorted/numeric map keys, empty labels, and detached DTOs. |
| AI browser evidence | Real Monaco/envtest plus a private Ollama-compatible fixture proves exact raw sanitized payloads, observed UID/resourceVersion/timestamps, fresh consent/reset, unverified output, Secret zero-call rejection, axe, responsive layouts, and cleanup. The negative fixture now starts from a valid grounded request and mutates only the field under test. |

## Final integrated verdict and blockers

**Security verdict: both final integrated reviews APPROVE their scopes with no remaining critical, high, or other findings.** Earlier HTTP 429/overload attempts were retried rather than treated as approvals. The final watch review approved the shared-mutex RELIST, rolling write/flush deadline, cancellation-aware chunk sizing, and snapshot bound. The final AI review approved manifest/Unicode rejection, per-request cancellation, and canonical preview/provider serialization with no remaining findings.

Kind real-workload evidence is complete:

- With user approval, the reviewer created `%USERPROFILE%\.wslconfig` with `kernelCommandLine = cgroup_no_v1=all`, ran `wsl --shutdown`, and restarted Docker Desktop. `docker info` now reports **CgroupVersion 2**; no `failCgroupV1: false` workaround was used.
- The main session independently ran `npm run test:kind`: real Running Pod and owner/EndpointSlice UID links, **7 observed resources**, **5 RBAC denials**, ConfigMap ADDED/MODIFIED/DELETED, reconnect, cancellation, and cleanup all passed. `kind get clusters` reports **No kind clusters found**. See `docs/M6_REVIEW_ROUND2.md`.

AI E2E evidence includes the historical **4/4** run at `d3e0c5e`, subsequent route/unit/full-suite hardening, and the reviewer's final **5/5** acceptance run. Commits including `7caceb7` changed production AI code afterward; the earlier result is historical evidence, not a claim of an empty diff. The user's real Ollama listener was paused by approval for the fixture and then restarted.

M6 independent acceptance reported **873 unit tests**, 81 original browser tests, 10 M5 helper tests, 16 cluster tests, four real telemetry tests, and **5 AI tests**, plus full Go verification, production build/bundle/audit, kind cleanup, and five production runs of **59/62/64/84/82 ms**, maximum **84 ms**. Earlier review-run evidence remains historical context. Live AI remains **NOT VERIFIED**. M6 is accepted at `1c76ca9`; M7 implementation is committed and its final security/performance/AI acceptance is in progress.

# M7 production readiness and cloud exec review

## Completed component reviews

| Area | Independent findings and closed remediation |
| --- | --- |
| Reproducible kind and performance evidence | Managed lifecycle refuses pre-existing clusters, deletes only after its own creation attempt, preserves failure status, and verifies no clusters remain. Baseline **61/73/106/64/100 ms** was retained without changing assertions. Final **116/134/111/93/88 ms** also failed and remains an open acceptance blocker, not a hidden regression claim. |
| Reduced motion and layout | Real frame sampling exposed saved positions preventing explicit Auto layout. The fix forces full layout only for explicit Auto/Retry and preserves saved-layout restoration. Four browser cases passed in both themes at 375/1280 px. |
| Cloud exec backend | Initial review found second-stage GKE PATH hijacking, real `spec` response rejection, bare GKE token caching, unbounded termination, and cancellation-insensitive refresh. GKE is now ADC-only with empty PATH and no bare token-cache mode; real AWS/GKE `spec` shapes pass; process termination and refresh waiting are bounded and independently approved. |
| Cloud exec browser | Review closed prototype-named context confirmation inheritance, stale-plan reuse, incomplete EKS DTO validation, non-vacuous provider-canary proof, and deferred Stop/disconnect commits. Confirmations use Maps, changed plans are prepared again, and all snapshot/watch generation guards passed independent follow-up review. |
| CI and supply chain | Workflow has read-only permissions, no secrets, official full-SHA actions, all supportable gates, bounded artifact retention, and cleanup. SHAs matched the GitHub API; hosted execution is not claimed. |
| Container and proxy | Same-origin exact-route proxy makes private loopback helpers reachable without broadening their bind. Final smoke proves non-root UID, both default-disabled helpers, real M5/cluster health, rejected cloud prepare, credential-safe logs, and all container cleanup. |
| Manual TokenRequest path | Strict server/CA/token/namespace validation precedes helper calls. Real envtest workflows prove actual reads and no credential retention; failure assertions report only token length zero. Deployment docs use short-lived tokens and least-privilege RBAC without Secret access. |

The final full-M1–M7 quick source audit is still in progress. Recon identified review hooks including Windows reparse-point verification, deployment-sensitive loopback publication, parser/ingestion bounds, and platform-dependent process controls. These are not final findings until independently hunted and validated. The final AI fixture remains blocked by the user's real listener on `127.0.0.1:11434`; reviewer/user must pause and restart it. **M7 is not accepted and no final no-critical/high verdict is claimed.**


# M8 audit (2026-12-09)

Findings from the pre-release security audit and their fixes.

| Finding | Severity | Fix |
|---|---|---|
| `sourceMayContainSecret` missed a Secret whose `kind` is written with a YAML escape (for example a unicode escape for the first letter) when the document had parse errors or `toJS` threw (more than 100 aliases). | Medium | Both paths now fail closed: they also return true when the source contains a backslash and the text `kind`. Regression tests cover the escaped kind with an invalid line, the escaped kind with more than 100 aliases (asserting `toJS` throws), the valid escaped case, and ordinary invalid YAML without a backslash, which still returns false. |
| The pairing endpoints depend only on the `Host` header and `Sec-Fetch-Site: same-origin`, which any non-browser client can forge. | Medium | `K8SCNVS_BIND_HOST` (default `0.0.0.0`, validated as an IP literal, fail fast otherwise) was added, and `docs/CONTAINER.md` now warns to publish only as `-p 127.0.0.1:8080:8080` and never on a shared or untrusted network. `remoteAddress` filtering was deliberately not added: Docker port publishing NATs the source address, so every client, local or remote, appears as the bridge gateway and the check would be unreliable and give false assurance. The loopback-only publish is the control. |
| No security headers on static or JSON responses. | Medium | Every response now sends a `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `X-Content-Type-Options: nosniff` (also on proxied helper responses). Tests assert them on JSON responses, `/`, the SPA fallback and a static asset. A real-browser check (import `testdata/folder/deployment.yaml`, graph and Monaco rendered) recorded 0 `securitypolicyviolation` events and no console messages. |
| The legacy-database migration copied records with a raw `put`. | Low | Records now pass through `sanitizeProject` (exported from the repository), the same scrubbing a normal save applies. Migration backups are scrubbed the same way, and an unreadable backup is not copied. A test seeds a Secret-bearing legacy project and verifies it is scrubbed. |
| The migration was awaited before the first render with no time limit, so another tab holding the old database could stop the app from rendering. | Low | A 3 s timeout (`MIGRATION_TIMEOUT_MS`) now guards the project migration; on timeout it logs a warning and continues. Tested with fake timers. |
| The helper session token was cached in `sessionStorage`. | Low | Both clients keep it in module memory only; a reload pairs again. The storage keys were removed and the client tests updated. |

CSP justification: `script-src` is `'self'` only, with no `'unsafe-eval'`. `src/schema/schema.ts` loads Ajv standalone validators precompiled by `scripts/compile-schemas.mjs` into `src/schema/compiled/` (committed; regenerate with `npm run schemas:compile`, staleness is gated by `scripts/compile-schemas.test.mjs`), so nothing uses `new Function` at runtime. The browser check against the production server reported 0 CSP violations and 0 console errors, and schema diagnostics still appear. Monaco (bundled ESM, workers from `'self'` or `blob:`) and React Flow inline styles (`style-src 'unsafe-inline'`) needed nothing else.

Documented, not fixed:

- Consent and cloud-exec confirmation are client-attested UI controls. They are not a boundary against a compromised page that holds the session token.
- Kustomize runs with `LoadRestrictionsNone` on disk, and containment relies on the preflight checks. Future hardening: an in-memory filesystem.
- Cluster server URLs may point at link-local addresses. Requests are GET-only and limited to allowlisted paths.
- A `setsid` descendant of the AWS `credential_process` can escape the POSIX process-group kill.
