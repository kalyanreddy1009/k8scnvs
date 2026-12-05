# M4 production performance

## Method

`node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m4-performance.json` was run against the M4 production build served by `vite preview`, using the unchanged 500-Pod workload in five List documents. The harness measures seven direct analyses, seven worker round trips, real import and ELK layout, all main-thread long tasks, and production bundle bytes. The assertion was not changed.

Environment: Windows_NT 10.0.26300 x64, Intel Core i7-8750H at 2.20 GHz (12 logical CPUs), 15.9 GiB RAM, Node v26.13.1, Chromium 159.0.8154.6, 1280×900. Raw results and the CPU profile are stored as `docs/m4-performance.json` and `docs/m4-performance-cpu.json`.

## Result

| Measurement | M3 final | M4 final | Target |
| --- | ---: | ---: | ---: |
| Direct analysis median / max | 59.5 / 63.1 ms | 57.6 / 75.5 ms | max <200 ms |
| Worker analysis median / max | 63.6 / 92.1 ms | 62.6 / 100.1 ms | max <200 ms |
| Import + layout wall time | 2199 ms | 2283 ms | Record only |
| Import + layout long tasks | 53, 81, 72 ms | Maximum 92 ms | None >100 ms |
| All measured tasks over 100 ms | 0 | **0** | **0** |
| Initial JavaScript gzip, zlib level 9 | 221,334 bytes | 243,828 bytes | <350,000 bytes |

The assertion exited 0. M4's catalog, graph diffing, Learning/Simulation Labs, and learning export did not regress the analysis or main-thread targets. The 500-node import also exercises recursive configuration diffing during analysis commit.

This remains one Chromium/machine measurement, not a cross-browser guarantee. Detailed scenario correctness is covered by pure unit fixtures and real-browser lab flows; the benchmark does not attempt to turn simulation into a real scheduler or control plane.
