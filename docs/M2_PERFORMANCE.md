# M2 performance evidence

## Baseline (before M2 implementation)

Measured on 2026-12-03 with commit `ddf222b` plus the uncommitted measurement harness. Full machine-readable samples and every JavaScript asset are in [`m2-baseline.json`](m2-baseline.json).

Reproduce after `npm run build`:

```sh
node scripts/measure-m2.mjs --output docs/m2-baseline.json
```

The harness asserts that analysis and the real file-import workflow both produce exactly 500 nodes, checks for browser page errors, and records measurements without asserting the M2 targets.

### Environment and method

- **Machine:** Windows 10.0.26300 x64; Intel Core i7-8750H at 2.20 GHz; 12 logical CPUs; 15.9 GiB RAM.
- **Runtime:** Node v26.13.1; headless Chromium 159.0.8154.6; 1280 × 900 viewport; Vite development server.
- **Workload:** 500 valid core/v1 Pods in five 100-item List documents, producing exactly 500 rendered graph nodes.
- **Analysis:** one warmup followed by seven synchronous `analyzeManifest` runs in Chromium. `performance.now()` measures each call and `PerformanceObserver` records long tasks during the measured runs, including task overhead outside the timed function.
- **Import/layout:** import through the real file input, wait for all 500 React Flow nodes and layout completion, then record wall time and long tasks.
- **Bundle:** read production `dist` JavaScript, gzip each asset with zlib level 9, and identify initial scripts from `dist/index.html`.

### Observed baseline

| Measurement | Result | M2 target |
| --- | ---: | ---: |
| Initial JavaScript | 6,280,893 bytes; **1,702,160 gzip bytes** | Under 350 KB gzip for initial non-Monaco JavaScript |
| All emitted JavaScript | 16,404,883 bytes; 4,041,262 gzip bytes | No regression hidden by chunk movement |
| Analysis median (7 runs) | **46.5 ms** | Under 200 ms |
| Analysis p95 / maximum | 72.3 ms / 72.3 ms | Under 200 ms |
| Analysis longest observed long task | **184 ms** | No main-thread task over 100 ms |
| Import + layout wall time | 1,714 ms | Record only |
| Import + layout longest long task | **498 ms** | No main-thread task over 100 ms |
| Total measured long tasks over 100 ms | **5** | 0 |

The analysis-duration target already passes in this baseline. The main-thread task target does not. Task 7 must improve and remeasure the same workload without changing either target or this method.

## After M2 workers and bundle optimization

Not measured yet. Tasks 7 and 8 will append their actual results here, including any missed targets.
