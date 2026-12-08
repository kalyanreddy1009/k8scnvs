# M7 production performance evidence

## Baseline before new main-thread work

The M7 implementation started with five consecutive unchanged 500-Pod production runs after `0637c18` and before any M7 source changes. Each used:

```sh
node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m7-baseline-<run>.json
```

| Run | Import + layout longest task | Tasks over 100 ms | Result |
| --- | ---: | ---: | --- |
| `docs/m7-baseline-1.json` | **61 ms** | 0 | Pass |
| `docs/m7-baseline-2.json` | **73 ms** | 0 | Pass |
| `docs/m7-baseline-3.json` | **106 ms** | 1 | **FAIL** |
| `docs/m7-baseline-4.json` | **64 ms** | 0 | Pass |
| `docs/m7-baseline-5.json` | **100 ms** | 0 | Pass, but above the 85 ms carry-over target |

Two of five results exceeded the ≤85 ms M6 carry-over target, and run 3 also exceeded the separate zero-tasks-over-100-ms assertion. No fixture, harness, assertion, or measurement method was changed. Raw results and CPU profiles are committed beside this document.

## Investigation

The failing run's profile has substantial idle time. Its sampled work is distributed across small DOM measurement operations (`getBoundingClientRect`), React/DOM updates, and Monaco tokenization rather than one dominant function or a new M7 regression. That supports timing/layout variability, not a justified optimization claim. The correct action is to avoid adding unmeasured main-thread work and repeat the unchanged harness after M7 changes; it is not to loosen the target or hide the miss.

The baseline also agrees with the reviewer's independent warning that headroom is shrinking: their five runs were **59/62/64/84/82 ms**, with an earlier loaded run at **89 ms**. Those values remain below 100 ms but approach the 85 ms carry-over boundary. This baseline does not establish a cross-browser or loaded-system guarantee.

## Acceptance requirement for M7 completion

Repeat the same production harness five consecutive times after M7 implementation. Every run must be reported, including misses. The carry-over requirement remains **≤85 ms longest import/layout task and zero tasks over 100 ms**, with no test changes. Docker/Ollama load state must be recorded for each series where relevant.
