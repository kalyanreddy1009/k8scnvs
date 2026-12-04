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

## After M2 workers (task 7)

Measured with the same machine, Chromium version, workload, observer, and gzip method as baseline. Full evidence is in `m2-task7-before.json`, `m2-task7-after.json`, and `m2-task7-profile.json` / `m2-task7-profile-cpu.json`.

| Measurement | Immediately before workers | After workers | Target/result |
| --- | ---: | ---: | --- |
| Direct core analysis median / max | 48.9 / 81.1 ms | 61.8 / 101 ms | Under 200 ms: pass |
| Worker analysis median / max | Not available | **90.5 / 117.5 ms** | Under 200 ms: pass |
| Initial JavaScript gzip | 1,709,402 bytes | **1,259,803 bytes** | 449,599-byte reduction |
| Import + layout longest long task | 482 ms | **665 ms** | Over 100 ms: miss |
| Measured tasks over 100 ms | 5 | **7** | 0: miss |
| Import + layout wall time | 2,196 ms | 3,551 ms | Record only |

Run the unchanged acceptance check with:

```sh
node scripts/measure-m2.mjs --output docs/m2-task7-after.json --assert-targets
```

The command exits with `Main-thread target missed: 7 tasks over 100 ms (target 0)`. No threshold, workload, or test was changed to obtain a different result. The V8 profile identifies development React rendering, especially `jsxDEV`, as the dominant remaining cost; parsing, Ajv validation, and ELK are off the main thread. React transitions did not remove the development-render long tasks.

Worker cancellation is covered by a real rapid-replacement Playwright test. Analysis and layout both have safe main-thread fallbacks for unavailable/offline workers; the offline test preloads local modules and then verifies validation, completion, formatting, graph layout, and unknown resources with zero external HTTP(S) requests.

## After M2 bundle optimization (task 8)

The same measurement harness and environment produced `m2-task8.json`. The dedicated gate is `npm run test:bundle` (`scripts/check-bundle.mjs`) and counts every script/modulepreload in `index.html` using gzip level 9.

| Measurement | Before M2 | After workers | After Monaco/YAML splitting | Target/result |
| --- | ---: | ---: | ---: | --- |
| Initial non-Monaco JavaScript gzip | 1,702,160 bytes | 1,259,803 bytes | **212,436 bytes** | Under 350,000 bytes: pass |
| Initial JavaScript raw | 6,280,893 bytes | 4,832,485 bytes (measured at task 7) | **675,230 bytes** | Record only |
| All emitted JavaScript gzip | 4,041,262 bytes | 4,833,438 bytes | **2,354,423 bytes** | No hidden lazy cost |
| Lazy SourceEditor chunk gzip | Not split | Not split | **806,635 bytes** | `initial: false` |
| Direct core analysis median / max | 46.5 / 72.3 ms | 61.8 / 101 ms | **49.5 / 66.8 ms** | Under 200 ms: pass |
| Worker analysis median / max | Not available | 90.5 / 117.5 ms | **68.4 / 90.1 ms** | Under 200 ms: pass |
| Measured tasks over 100 ms | 5 | 7 | **6** | 0: miss |
| Longest measured import/layout task | 498 ms | 665 ms | **582 ms** | Under/equal 100 ms: miss |

`npm run test:bundle` prints `initialGzipBytes: 212436`, `limit: 350000`, and empty `forbiddenLanguages` / `forbiddenWorkers` arrays. Only Monaco's editor API, YAML contribution, required editing controllers, and editor worker are emitted. A blocked-chunk Playwright test proves the six-node graph initializes while SourceEditor is still loading. Existing offline tests then validate completion, formatting, and graph behavior after local assets are cached.

The main-thread long-task target remains missed in development React rendering. The assertion was not relaxed and the real count is reported.

## Final acceptance sample

After all independent security fixes, `npm run test:bundle` passes at **212,825 gzip bytes** (676,704 raw bytes), still below the unchanged 350,000-byte limit. `forbiddenLanguages` and `forbiddenWorkers` remain empty. Full remediation evidence is in `SECURITY_REVIEW.md`.

`m2-final-performance.json` records the last sample on the same machine/browser/workload:

- Direct core analysis median/max: **64.6 / 88.4 ms**.
- Worker analysis median/max: **84 / 109.3 ms**, passing the unchanged under-200 ms target.
- All emitted JavaScript: **2,355,968 gzip bytes**.
- Import + layout wall time: **3,559 ms**; longest task **665 ms**.
- **8 tasks over 100 ms**. `--assert-targets` exits with `Main-thread target missed: 8 tasks over 100 ms (target 0)`.

This final sample is the acceptance result; earlier task snapshots remain useful for comparison but are not substituted for it.

## Production carry-over measurement before M3

The benchmark now supports `--production`, which serves `dist` with `vite preview` and calls the same `globalThis.KubeCanvas` diagnostics API used by the application. No development modules or mocked analysis paths are used. Results below use the same commit and environment for both modes.

| Measurement | Development (`m2-development-before-m3.json`) | Production (`m2-production-before-m3.json`) |
| --- | ---: | ---: |
| Initial JavaScript gzip | 212,882 bytes | 212,882 bytes |
| All emitted JavaScript gzip | 2,356,029 bytes | 2,356,029 bytes |
| Direct core analysis median / max | 48.2 / 75.8 ms | 48.9 / 64.7 ms |
| Worker analysis median / max | 60.2 / 92.8 ms | 60.6 / 85.1 ms |
| Import + layout wall time | 2,772 ms | **1,730 ms** |
| Longest main-thread task | 491 ms | **177 ms** |
| Tasks over 100 ms | 7 | **2** |

Production command:

```sh
npm run build -- --logLevel error
node scripts/measure-m2.mjs --production --output docs/m2-production-before-m3.json --assert-targets
```

It exits with `Main-thread target missed: 2 tasks over 100 ms (target 0)`. Both analysis targets pass in both modes, and production materially reduces long tasks, but the main-thread target is **not met**. M3 task 6 must fix and remeasure production without changing the target or assertion.
