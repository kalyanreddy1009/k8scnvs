# Performance

This page describes how k8scnvs is measured, the targets it is held to, and the most recent recorded results, including the runs that missed. The numbers come from one machine and one browser. They are not a cross-browser or loaded-machine guarantee.

## What is measured

The benchmark uses 500 valid `core/v1` Pods in five 100-item List documents. It runs in headless Chromium at 1280 × 900 against the production build served by `vite preview`.

- **Analysis:** one warm-up and seven synchronous analyses of the workload in the browser, then one warm-up and seven round trips through the analysis worker.
- **Import and layout:** the workload is imported through the real file input. The run waits until all 500 graph nodes are rendered and layout has finished. The longest main-thread task in that window is recorded.
- **Main-thread tasks:** every long task over 100 ms in the whole run is counted.
- **Bundle:** each production JavaScript file is gzip-compressed at level 9. The initial entry is the set of scripts that `index.html` loads.

## Targets

| Measurement | Target | Checked by |
| --- | --- | --- |
| Analysis maximum, direct and worker | Under 200 ms | `--assert-targets` |
| Main-thread tasks over 100 ms | Zero | `--assert-targets` |
| Import and layout longest task | 85 ms or less (release margin) | Not asserted by the script; checked by hand |
| Initial JavaScript, gzip | Under 350,000 bytes | `npm run test:bundle` |
| Analysis worker, uncompressed | Under 500,000 bytes | `npm run test:bundle` |

## How to run

Build first, then run the benchmark. Install Chromium once with `npx playwright install chromium`.

```sh
npm run build
node scripts/measure-performance.mjs --production --assert-targets --profile --output performance-run.json
```

- `--production` serves the `dist` build. Without it the benchmark uses the development server, which is not a release measurement.
- `--assert-targets` exits with an error when a target in the table above is missed. The assertions are not relaxed for any run.
- `--profile` also writes a CPU profile next to the result file, as `<name>-cpu.json`.
- `--output` sets the result file. Without it the script writes `test-results/performance-latest.json`.

For release evidence, run the command five times in a row on a quiet machine. Keep the results, including any failed run.

## Latest recorded series

Measured on 2026-12-25 with `--profile` on a quiet machine: Docker was stopped and no other heavy work was running. Re-run the benchmark before quoting these numbers for a newer version.

Machine: Windows 11 (`Windows_NT 10.0.26300 x64`), Intel Core i7-8750H at 2.20 GHz, 12 logical CPUs, 15.9 GiB RAM. Node.js v26.13.1, Chromium 159.0.8154.6.

| Run | Analysis median / max (direct) | Worker median / max | Import and layout wall time | Longest import and layout task | Tasks over 100 ms | Result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 1 | 47.9 / 62.4 ms | 62.7 / 81.7 ms | 1,794 ms | 52 ms | 0 | Pass |
| 2 | 53.8 / 62.9 ms | 57.8 / 69.0 ms | 2,087 ms | 67 ms | 0 | Pass |
| 3 | 53.8 / 63.5 ms | 63.3 / 77.0 ms | 1,783 ms | 51 ms | 0 | Pass |
| 4 | 53.0 / 71.4 ms | 60.5 / 78.8 ms | 1,794 ms | 53 ms | 0 | Pass |
| 5 | 49.2 / 65.0 ms | 54.2 / 70.7 ms | 2,239 ms | 96 ms | 0 | Pass |

Initial JavaScript for this build was 258,710 bytes gzip, under the 350,000-byte budget.

**Outcome:** all five consecutive runs passed the full assertion. Import and layout stayed at or under 67 ms in four runs. Run 5 reached 96 ms, which is within the 100 ms assertion but over the 85 ms release margin that is checked by hand.

On a machine that is busy with other work the same build can miss the 100 ms assertion. Compare builds only when they ran under the same conditions.

## Limits

- One Windows and Chromium machine. Other browsers, operating systems, and slower hardware have not been measured.
- The benchmark does not measure Helm or Kustomize rendering in the optional helper, or provider latency for telemetry and AI.
- The workload is 500 standalone Pods. Mixed resource sets and long interactive sessions are not measured.
