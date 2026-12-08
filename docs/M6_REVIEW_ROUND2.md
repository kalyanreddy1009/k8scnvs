# M6 review round 2 evidence

## AI browser regression and fix

The reviewer closed Ollama temporarily and ran `npx playwright test -c playwright.ai.config.ts`: **3 passed, 2 failed**. Both theme workflows failed because the captured provider payload omitted the desired `a=first,z=last` labels. The user's Ollama listener was not stopped or taken over for the remaining verification.

Root cause: `buildAIContext` selected labels from the observed resource whenever it existed. The desired ConfigMap has `a`/`z` labels but the observed object has none, so top-level labels disappeared even though desired metadata remained nested. This was an implementation bug, not a wrong test expectation. The documented contract now states that top-level labels preserve nonempty declared labels and otherwise use observed labels; desired and observed payloads remain separate and unmerged.

`d6fd483` implements that selection rule without changing the browser assertion. The new regression proves:

- desired nonempty labels are retained in canonical order;
- observed metadata does not inherit or merge those labels;
- preview and provider context remain byte-identical.

Focused AI context tests: **44/44 passed**. Full unit suite: **57 files, 873 tests passed**. Typecheck, ESLint, and production build pass. Independent label-fix review: **APPROVE**. The reviewer will rerun the real AI browser suite; no fresh browser pass is claimed in this document.

The older statement that `git diff d3e0c5e..HEAD` outside documentation was empty was false and has been removed. Commits including `7caceb7` changed production AI code; the earlier 4/4 run is historical evidence, not an empty-diff claim.

## Kind runtime approval and real checks

With user approval, the reviewer created `C:\Users\Masan\.wslconfig` containing:

```ini
kernelCommandLine = cgroup_no_v1=all
```

The reviewer then ran `wsl --shutdown` and restarted Docker Desktop. `docker info` now reports **CgroupVersion 2**. No `failCgroupV1: false` workaround was used.

The main session independently ran cluster creation and `npm run test:kind` with the pinned v1.37.0 image digest:

```text
PASS admin-context version=v1.37.0
PASS restricted-rbac denials=5
PASS workload-ready pods=1
PASS collect resources=7 version=v1.37.0
PASS watch-lifecycle events=3
PASS watch-reconnect reconnects=1 events=1
PASS watch-cleanup cancelled=1
PASS cleanup namespaces=1 temp-files=1 kind-clusters=0
No kind clusters found.
```

This proves actual controller-created Deployment/ReplicaSet ownership, a Running nginx Pod, Service/EndpointSlice target UID and Pod IP, observed UID/resourceVersion/source timestamps, restrictive Secret Get/List/Watch/Create denials plus ConfigMap Create denial, ConfigMap ADDED/MODIFIED/DELETED, server-timeout reconnect and a subsequent ADDED. Temporary restricted kubeconfig/token files and the test namespace were deleted. Every kind cluster created for the checks was deleted on success or failure.

Independent checker review found that an early version of the reconnect assertion accepted any numeric RV. `c7d6f31` now requires the reconnect RV to equal or numerically exceed the deleted event's RV, while allowing later bookmarks. The complete kind suite was rerun after that correction and passed with zero clusters remaining.

## Reviewer-reported independent verification

At `ddfa0a5`, the reviewer independently reported:

- **872/872** Vitest tests, typecheck, lint, build, and `test:bundle` at **244,867 gzip bytes**;
- audit **0 vulnerabilities**;
- fmt/vet/test Go;
- helper E2E **10/10**, main E2E **81/81**, cluster E2E **16/16**, telemetry E2E **4/4**;
- five production longest tasks **50/65/77/59/56 ms**, maximum **77 ms**.

After the AI label regression and kind checks, the unit total is **873 tests**. M6 was subsequently accepted at `1c76ca9`, including the reviewer's fresh **5/5 AI** browser run and all final gates. M7 is separately approved.

## M7 reproducible kind follow-up

`npm run test:kind` now invokes `scripts/kind-m6.mjs`: it requires Docker cgroup v2 and a dedicated environment with no existing kind clusters, creates the same digest-pinned v1.37.0 cluster, runs the checker, and deletes the cluster in a `finally` path after any creation attempt. `npm run test:kind:existing` retains the former checker-only command. See `docs/KIND.md`.

The main session ran the new managed lifecycle successfully: all eight checker `PASS` lines above passed again and the launcher printed `No kind clusters found.` The preflight refuses existing clusters and does not delete anything unless its own creation has started.
