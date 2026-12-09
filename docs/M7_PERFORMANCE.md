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

## Final-candidate series at `03ee389` — FAILED

After all M7 implementation commits, the unchanged harness ran five consecutive times with Docker stopped. Raw results and CPU profiles are `docs/m7-final-<run>.json` and `docs/m7-final-<run>-cpu.json`.

| Run | Import + layout longest task | Tasks over 100 ms | Result |
| --- | ---: | ---: | --- |
| `docs/m7-final-1.json` | **116 ms** | 1 | **FAIL** |
| `docs/m7-final-2.json` | **134 ms** | 1 | **FAIL** |
| `docs/m7-final-3.json` | **111 ms** | 2 | **FAIL** |
| `docs/m7-final-4.json` | **93 ms** | 1 | **FAIL** |
| `docs/m7-final-5.json` | **88 ms** | 3 | **FAIL** |

Every run exceeded the 85 ms carry-over and had at least one task over 100 ms somewhere in the measured workload. No assertion, fixture, or measurement setting was changed.

Compared with the baseline failure profile, the final run 2 profile has more `(program)` and garbage-collection samples distributed across existing React/DOM/Monaco paths. Idle time remains dominant, and there is no new dominant M7 function. This does not justify a guessed optimization or a claim that M7 caused or did not cause the slowdown. It is consistent with timing/JIT/system-load variance. A quiet rerun is required, and a real hot-path change would need its own before/after proof. **The M7 performance gate is currently unmet.**

## Acceptance series at `eb558d4` — FAILED

With Docker stopped, no kind clusters, and the real Ollama listener paused for the preceding AI fixture, the unchanged harness ran five more times. Raw results and CPU profiles are `docs/m7-acceptance-<run>.json` and `docs/m7-acceptance-<run>-cpu.json`.

| Run | Import + layout longest task | Tasks over 100 ms | Result |
| --- | ---: | ---: | --- |
| `docs/m7-acceptance-1.json` | **125 ms** | 2 | **FAIL** |
| `docs/m7-acceptance-2.json` | **196 ms** | 4 | **FAIL** |
| `docs/m7-acceptance-3.json` | **170 ms** | 2 | **FAIL** |
| `docs/m7-acceptance-4.json` | **181 ms** | 6 | **FAIL** |
| `docs/m7-acceptance-5.json` | **230 ms** | 3 | **FAIL** |

The largest run 5 task had substantial samples in main-thread YAML `parseDocument`, lexer, and scalar parsing. The source trace led to `27240bd`: closing the escaped-Secret persistence hole removed the existing cheap prefilter and made every ordinary import fully parse YAML in `sourceMayContainSecret`. This was a demonstrated hot path, not a guessed React optimization.

## Profile-led Secret-prefilter series — FAILED

`src/persistence/secrets.ts` now skips that duplicate full parse only when the source has no literal `Secret`, no backslash, and no existing Secret hint. A literal `Secret` is required because independent review supplied a valid explicit-key/comment counterexample that the hint regex misses; any backslash forces full parsing for Unicode escapes and line continuations. The original escaped-Secret regression remains, and new line-continuation and explicit-commented-key regressions pass. No assertion, workload, or target changed.

Raw results and CPU profiles are `docs/m7-optimized-<run>.json` and `docs/m7-optimized-<run>-cpu.json`.

| Run | Import + layout longest task | Tasks over 100 ms | Result |
| --- | ---: | ---: | --- |
| `docs/m7-optimized-1.json` | **104 ms** | 3 | **FAIL** |
| `docs/m7-optimized-2.json` | **103 ms** | 4 | **FAIL** |
| `docs/m7-optimized-3.json` | **100 ms** | 0 | **FAIL** (above 85 ms) |
| `docs/m7-optimized-4.json` | **98 ms** | 2 | **FAIL** |
| `docs/m7-optimized-5.json` | **85 ms** | 0 | Pass |

The prefilter removed the large YAML-parser hotspot and materially improved the series, but only run 5 satisfies both requirements. The remaining largest-task profiles are distributed across `(program)`, existing React/DOM work, DOM measurement, and garbage collection, without a new dominant function. Analysis long tasks also remain in runs 1, 2, and 4. No further optimization is justified by these profiles, and no passing subset is presented as acceptance. **The M7 performance gate remains BLOCKED.**

## Final corrected-source series — FAILED

After independent review added the explicit-key/comment regression and the literal-`Secret` guard, the final source was rebuilt and the same harness ran five more times. Raw results and CPU profiles are `docs/m7-final-current-<run>.json` and `docs/m7-final-current-<run>-cpu.json`.

| Run | Import + layout longest task | Tasks over 100 ms | Result |
| --- | ---: | ---: | --- |
| `docs/m7-final-current-1.json` | **83 ms** | 0 | Pass |
| `docs/m7-final-current-2.json` | **115 ms** | 1 | **FAIL** |
| `docs/m7-final-current-3.json` | **79 ms** | 0 | Pass |
| `docs/m7-final-current-4.json` | **71 ms** | 0 | Pass |
| `docs/m7-final-current-5.json` | **110 ms** | 1 | **FAIL** |

Three of five runs pass, but runs 2 and 5 violate both the 85 ms carry-over target and the zero-tasks-over-100-ms assertion. There was no further source change or rerun after this series. **Final M7 acceptance remains BLOCKED on this performance gate.**

## Quiet-machine series after the agent was stopped (2026-12-09, Claude)

The earlier series ran while the opencode agent's own model loop and tooling were active on the same machine. For this series that agent was stopped, and Docker Desktop, Ollama and kind were all stopped. The source is identical to the final corrected-source series: the uncommitted Secret prefilter, with no other change.

An unprofiled warm-up series of the same harness (without `--assert-targets`, results not committed) recorded import + layout longest tasks of **60/61/65/80/61 ms**, with **0** tasks over 100 ms in every run.

The official command then ran five consecutive times:

```sh
node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m7-quiet-<run>.json
```

| Run | Import + layout longest task | All tasks over 100 ms | Result |
| --- | ---: | ---: | --- |
| `docs/m7-quiet-1.json` | **71 ms** | 1 (synchronous `analysis` benchmark: 145 ms) | **FAIL** |
| `docs/m7-quiet-2.json` | **71 ms** | 0 | Pass |
| `docs/m7-quiet-3.json` | **74 ms** | 0 | Pass |
| `docs/m7-quiet-4.json` | **75 ms** | 0 | Pass |
| `docs/m7-quiet-5.json` | **66 ms** | 0 | Pass |

The import + layout carry-over target (≤85 ms) passed in all ten quiet runs. The one miss was the first profiled run's synchronous main-thread `analyzeManifest` benchmark, not the canvas import path. The earlier failures correlate with the agent's concurrent load. Under the strict rule (five consecutive full passes) the gate is still **not met**. Acceptance is the owner's decision.
