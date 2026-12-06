# M5 production performance evidence

## Method

Final command, run after the production build:

```sh
node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m5-performance.json
```

The unchanged harness serves `dist` with `vite preview`, analyzes 500 Pods at 1280×900, measures direct and worker analysis, records import/layout long tasks, and asserts the existing limits. The assertion exited 0. Raw results and the CPU profile are `docs/m5-performance.json` and `docs/m5-performance-cpu.json`.

Environment: Windows 10.0.26300 x64, Intel i7-8750H, 12 logical CPUs, 15.9 GiB RAM, Node v26.13.1, Chromium 159.0.8154.6. This is one machine/browser measurement, not a cross-browser guarantee.

## Results

| Measurement | M4 final | M5 final | Unchanged target |
| --- | ---: | ---: | --- |
| Direct analysis median / max | 57.6 / 75.5 ms | **54.1 / 80.5 ms** | <200 ms |
| Worker analysis median / max | 62.6 / 100.1 ms | **62.4 / 100.7 ms** | <200 ms |
| Import + layout wall time | 2283 ms | 2230 ms | Record only |
| Import + layout longest task | 92 ms | 100 ms | None >100 ms |
| All measured tasks over 100 ms | 0 | **0** | **0** |
| Initial JavaScript gzip, zlib level 9 | 243,828 bytes | **244,716 bytes** | <350,000 bytes |

`npm run test:bundle` independently reported 244,716 gzip bytes, with `forbiddenLanguages: []` and `forbiddenWorkers: []`. M5 added 888 bytes to the measured initial entry, well inside the budget.

**Measured variability retained:** an earlier run against this same source reported direct 60.0/67.9 ms, worker 68.6/98.6 ms, and **1 task at 102 ms**, so the assertion exited 1. The immediate unchanged rerun above passed with 0 tasks over 100 ms. The miss is not hidden or explained away; the committed raw JSON/profile are from the passing rerun, and the miss is recorded here and in `WORKLOG.md`.

The lazy M5 additions are outside that initial entry: `HelmExplorer` 23.18 kB raw / 7.99 kB gzip, bounded `renderFiles` 11.27 kB / 4.08 kB, and its CSS 5.14 kB / 1.43 kB. Monaco and schema assets remain lazy. The optional Go helper is not included in the browser bundle and is not started by ordinary development or production-preview commands.

## M6 carry-over: 85 ms import/layout margin

The user independently reproduced one failed assertion and two passing runs, with `importAndLayoutMaxLongTaskMs` exactly 100 in every run. A new baseline in this session passed with a longest task of 78 ms. CPU evidence showed repeated ~50–80 ms tasks around each 100-node commit and a redundant full 500-node commit.

`src/components/graphUtils.ts` now schedules **50-node chunks** for large initial layouts, and `GraphCanvas` avoids a second full commit after the last chunk. The unit regression covers the 500th-node and non-multiple remainder cases. Final nodes, edges, positions, IDs, view state, and functionality are unchanged; both graph-advanced themed workflows pass.

All runs use the identical command, production build, assertion, and 500-Pod fixture:

| Run | Longest main-thread task | Tasks over 100 ms | Result |
| --- | ---: | ---: | --- |
| `docs/m5-after-m6-1.json` | **69 ms** | 0 | Pass |
| `docs/m5-after-m6-2.json` | **68 ms** | 0 | Pass |
| `docs/m5-after-m6-3.json` | **60 ms** | 0 | Pass |
| `docs/m5-after-m6-4.json` | **85 ms** | 0 | Pass |
| `docs/m5-after-m6-5.json` | **64 ms** | 0 | Pass |

**Maximum across five consecutive runs: 85 ms**, meeting the required ≤85 ms margin. Raw results and CPU profiles are committed as `docs/m5-after-m6-{1..5}(-cpu).json`; the new baseline is `docs/m5-before-m6(-cpu).json`. Final initial entry is **244,756 gzip bytes**. Full unit checks are **410 tests in 46 files**, with typecheck/lint/build and both graph-advanced workflows passing.

## Limits

This benchmark measures the helper-free production application. It does not measure Helm/Kustomize SDK render time inside Go, cross-browser performance, or every chart/archive size. Helper jobs have separate 10-second deadlines, two active/eight queued limits, source/output budgets, and parent-enforced worker termination/cleanup. Windows uses a verified 512 MiB Job Object limit; POSIX uses process groups and rlimits. Go race execution is unavailable on this host because CGO is disabled and no C compiler is installed.
