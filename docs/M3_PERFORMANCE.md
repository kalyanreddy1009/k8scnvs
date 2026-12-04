# M3 production performance

## Method

Both measurements used `node scripts/measure-m2.mjs --production --profile` against `vite preview`, a fresh headless Chromium page at 1280×900, and 500 valid core/v1 Pods in five 100-item List documents. The final run also used the unchanged `--assert-targets` assertion. The workload waits for exactly 500 React Flow nodes and layout completion; no development modules, mock renderer, or relaxed assertion is used.

Environment for both runs: Windows_NT 10.0.26300 x64, Intel Core i7-8750H at 2.20 GHz (12 logical CPUs), 15.9 GiB RAM, Node v26.13.1, Chromium 159.0.8154.6. Analysis and worker rows are one warmup plus seven measured runs. Raw measurements and CPU profiles are stored beside this document as `m3-performance-before*.json` and `m3-performance-after*.json`.

## Before / after

| Measurement | Before M3 task 6 | After M3 task 6 | Target |
| --- | ---: | ---: | ---: |
| Synchronous analysis median / max | 49.1 / 60.1 ms | 59.5 / 63.1 ms | max <200 ms |
| Worker analysis median / max | 72.2 / 80.1 ms | 63.6 / 92.1 ms | max <200 ms |
| Import + layout wall time | 2257 ms | 2199 ms | Record only |
| Import + layout long tasks | 76, 102, 94, 216 ms | 53, 81, 72 ms | None >100 ms |
| All measured tasks over 100 ms | **2** | **0** | **0** |
| Initial JavaScript gzip, zlib level 9 | 220,114 bytes | 221,334 bytes | <350,000 bytes |

The final assertion exited 0. Analysis remained below 200 ms in every measured run. The final import/layout long tasks were 53, 81, and 72 ms; 81 ms is reported as the maximum rather than rounding it away.

## Changes and limitations

- `sourceMayContainSecret` first applies its conservative Secret-marker guard. Ordinary manifests without any Secret marker no longer incur a second full YAML parse on the main thread. Direct, List-nested, annotation-embedded, anchored, tagged, folded, and malformed suspects still take the existing fail-closed path.
- Full layouts above 200 nodes commit in 100-node, double-animation-frame-aligned chunks. Resource IDs, edge IDs, positions, cancellation versions, and the final 500-node graph are unchanged. Small and incremental updates remain atomic.
- This is one before/after pair on one machine, not a cross-browser guarantee. The benchmark exercises the Application view with 500 standalone Pods, not every possible mixture of resources or an interaction-heavy session.
