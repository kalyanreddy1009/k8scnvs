# Performance

This page describes how k8scnvs is measured, the targets it is held to, and the most recent recorded results, including the runs that missed. The numbers come from one machine and one browser. They are not a cross-browser or loaded-machine guarantee.

## What is measured

The benchmark uses 500 valid `core/v1` Pods in five 100-item List documents. It runs in headless Chromium at 1280 × 900 against the production build served by `vite preview`.

- **Analysis:** one warm-up and seven synchronous analyses of the workload in the browser, then one warm-up and seven round trips through the analysis worker.
- **Import and layout:** the workload is imported through the real file input. The run waits until all 500 resources have a position and the cards in view are drawn. The longest main-thread task in that window is recorded.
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

Measured on 2026-12-27 with `--profile`. Docker was stopped and no other work of ours was running, but the machine was slower than on 2026-12-25: v1.4.0 and this version, run in turns, took 71 and 74 ms (median) for the direct analysis, where the series of 2026-12-25 recorded about 50 ms. Re-run the benchmark before quoting these numbers for a newer version.

Machine: Windows 11 (`Windows_NT 10.0.26300 x64`), Intel Core i7-8750H at 2.20 GHz, 12 logical CPUs, 15.9 GiB RAM. Node.js v26.13.1, Chromium 159.0.8154.6.

| Run | Analysis median / max (direct) | Worker median / max | Import and layout wall time | Longest import and layout task | Tasks over 100 ms | Result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 1 | 71.2 / 99.7 ms | 19.7 / 27.2 ms | 337 ms | none over 50 ms | 0 | Pass |
| 2 | 66.2 / 106.4 ms | 16.7 / 18.5 ms | 381 ms | none over 50 ms | 1 | Miss |
| 3 | 82.6 / 99.1 ms | 16.9 / 20.4 ms | 362 ms | none over 50 ms | 0 | Pass |
| 4 | 73.5 / 106.2 ms | 15.3 / 18.5 ms | 352 ms | none over 50 ms | 1 | Miss |
| 5 | 71.8 / 100.4 ms | 16.6 / 19.0 ms | 351 ms | none over 50 ms | 0 | Pass |

Initial JavaScript for this build is 276,382 bytes gzip by `npm run test:bundle`, under the 350,000-byte budget.

**Outcome:** three of five runs passed the full assertion. Runs 2 and 4 missed it, each with one direct analysis of 106 ms. Two earlier series on the same day, one small change before this build, passed in eight of ten runs: one import task of 108 ms and two direct analyses of over 100 ms missed the target. The app analyzes in a worker; the direct analysis on the main thread is its fallback when a worker is not available. On GitHub's Windows runner, where five runs in a row must pass before every release, the direct analysis of v1.4.0 took 58 ms at most.

Two things changed since the series of 2026-12-25, so the columns are not directly comparable:

- A diagram above 150 resources draws only the cards in view. The run now waits until all 500 resources have a position, and collects long tasks for another 1.5 seconds.
- The worker keeps the parsed documents of the last analysis. The worker column therefore shows a repeated analysis of the same text, not the first one.

On a machine that is busy with other work the same build can miss the 100 ms assertion. Compare builds only when they ran under the same conditions.

## Large projects

Measured on 2026-12-27 on the same machine, in headless Chromium at 1536 × 864, one run for each row and four for the largest project in this version (the row shows a middle run; they took 2.2 to 4.0 seconds). Treat small differences as noise.

- **Generated projects** hold several clusters with many namespaces, and every namespace has workloads, Services, storage, access rules and a Secret with a made-up value.
- **Real projects** are the published manifests of kube-prometheus, Argo CD, cert-manager and the Kubernetes examples repository.
- **Ready** is the time from choosing the files to a usable diagram or project map. **Import pauses** and **typing pauses** add up every main-thread task of more than 50 ms. **Panning** is the average frame rate.

| Project | Version | Ready | Import pauses | Panning | Typing pauses | Page elements |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Generated, 12 files | v1.4.0 | 3.6 s | 886 ms | 45 fps | 124 ms | 12,340 |
| Generated, 12 files | This version | 0.9 s | 105 ms | 60 fps | 0 ms | 3,548 |
| Generated, 45 files | v1.4.0 | 6.1 s | 2,777 ms | 40 fps | 1,027 ms | 47,579 |
| Generated, 45 files | This version | 1.6 s | 163 ms | 55 fps | 68 ms | 5,023 |
| Generated, 110 files | v1.4.0 | 20.4 s | 12,933 ms | 24 fps | 2,742 ms | 109,557 |
| Generated, 110 files | This version | 3.5 s | 313 ms | 60 fps | 249 ms | 8,674 |
| cert-manager, 1 file | v1.4.0 | 1.5 s | 734 ms | 53 fps | 860 ms | 2,097 |
| cert-manager, 1 file | This version | 1.4 s | 304 ms | 60 fps | 131 ms | 1,818 |
| kube-prometheus, 95 files | v1.4.0 | Refused: file over 1 MiB | | | | |
| kube-prometheus, 95 files | This version | 4.5 s | 1,472 ms | 60 fps | 126 ms | 7,236 |
| Argo CD, 1 file | v1.4.0 | Refused: file over 1 MiB | | | | |
| Argo CD, 1 file | This version | 1.9 s | 552 ms | 60 fps | 61 ms | 2,634 |
| Kubernetes examples, 250 files | v1.4.0 | Not measured | | | | |
| Kubernetes examples, 250 files | This version | 4.3 s | 247 ms | 52 fps | 55 ms | 8,133 |

The generated projects of 12, 45 and 110 files make 305, 1,182 and 3,053 cards in the diagram. This version opens them on the project map, where v1.4.0 drew every card at once.

Imported files are checked for cluster credentials and Secrets on the main thread before anything is saved. The page can draw and answer between two files, so the longest single pause is one large file: about 0.26 seconds for kube-prometheus and 0.42 seconds for Argo CD.

## Limits

- One Windows and Chromium machine. Other browsers, operating systems, and slower hardware have not been measured.
- The benchmark does not measure Helm or Kustomize rendering in the optional helper, or provider latency for telemetry and AI.
- The benchmark workload is 500 standalone Pods. The large projects above were measured once by hand and are not checked in the build. Long interactive sessions are not measured.
