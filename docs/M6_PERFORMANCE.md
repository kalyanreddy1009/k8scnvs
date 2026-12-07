# M6 production performance evidence

## Method

After the AI implementation and production build, the unchanged M5 carry-over harness ran five consecutive times:

```sh
node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m6-after-ai-<run>.json
```

Each run analyzes and lays out the same 500-Pod fixture at 1280×900, serves the real `dist` build through `vite preview`, uses the unchanged production assertions, and records raw results plus a CPU profile. No fixture, harness, assertion, or measurement method changed. The runs were consecutive and all exited 0.

Environment: Windows 10.0.26300 x64, Intel i7-8750H, 12 logical CPUs, 15.9 GiB RAM, Node v26.13.1, Chromium 159.0.8154.6. This is one Windows/Chromium measurement, not a cross-browser guarantee.

## Five consecutive runs

| Run | Import + layout longest task | Tasks over 100 ms | Result |
| --- | ---: | ---: | --- |
| `docs/m6-after-ai-1.json` | **53 ms** | 0 | Pass |
| `docs/m6-after-ai-2.json` | **76 ms** | 0 | Pass |
| `docs/m6-after-ai-3.json` | **53 ms** | 0 | Pass |
| `docs/m6-after-ai-4.json` | **56 ms** | 0 | Pass |
| `docs/m6-after-ai-5.json` | **58 ms** | 0 | Pass |

**Maximum across all five runs: 76 ms**, satisfying the required **≤85 ms** M5 carry-over margin. Raw CPU profiles are committed beside each result as `docs/m6-after-ai-<run>-cpu.json`.

Direct analysis maxima were 56.1, 74.8, 72.8, 90.3, and 74.5 ms. Worker analysis maxima were 81.4, 77.3, 122.7, 77.5, and 96.2 ms. All direct/worker measurements remained below their separate 200 ms targets; the 122.7 ms worker maximum is not hidden or conflated with the ≤85 ms import/layout requirement.

## Bundle and limits

`npm run test:bundle` reported **244,859 initial JavaScript gzip bytes**, below the 350,000-byte limit, with `forbiddenLanguages: []` and `forbiddenWorkers: []`. Cluster, telemetry, and AI modules are lazy-loaded; optional Go helpers and real provider services are not included in the initial browser bundle or started by ordinary development commands.

This benchmark does not measure provider latency, Go race behavior, Linux runtime performance, cross-browser performance, or every cluster/chart size. Go race execution is unavailable on this host because CGO is disabled and no C compiler is installed.
