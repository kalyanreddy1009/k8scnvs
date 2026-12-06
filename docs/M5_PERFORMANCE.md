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
| Direct analysis median / max | 57.6 / 75.5 ms | **49.7 / 63.5 ms** | <200 ms |
| Worker analysis median / max | 62.6 / 100.1 ms | **61.6 / 109.6 ms** | <200 ms |
| Import + layout wall time | 2283 ms | 2218 ms | Record only |
| Import + layout longest task | 92 ms | 86 ms | None >100 ms |
| All measured tasks over 100 ms | 0 | **0** | **0** |
| Initial JavaScript gzip, zlib level 9 | 243,828 bytes | **244,617 bytes** | <350,000 bytes |

`npm run test:bundle` independently reported 244,617 gzip bytes, with `forbiddenLanguages: []` and `forbiddenWorkers: []`. M5 added 789 bytes to the measured initial entry, well inside the budget.

The lazy M5 additions are outside that initial entry: `HelmExplorer` 23.18 kB raw / 7.99 kB gzip, bounded `renderFiles` 11.27 kB / 4.08 kB, and its CSS 5.14 kB / 1.43 kB. Monaco and schema assets remain lazy. The optional Go helper is not included in the browser bundle and is not started by ordinary development or production-preview commands.

## Limits

This benchmark measures the helper-free production application. It does not measure Helm/Kustomize SDK render time inside Go, cross-browser performance, or every chart/archive size. Helper jobs have separate 10-second deadlines, two active/eight queued limits, source/output budgets, and cancellation tests. Go race execution is unavailable on this host because CGO is disabled and no C compiler is installed.
