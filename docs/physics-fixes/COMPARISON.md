# CaseFit simulator fixes and comparison

15 December 2026 · Windows CPU · Node 24.21.0 · Python 3.12.10

[Offline demo builder](../../tools/offline-twin.mjs) · [All 120 paired trials](paired-results.csv) · [Scientific results](study-paired.json) · [Benchmark summary](timings.json) · [Run guide](../../docs/PHYSICS.md)

The updated model removes an artificial 0.935 K temperature imbalance at a centred supply and prevents an unstable thermal step from passing with zero estimated error. Correcting the synthetic daylight curve removes 26.73 lx·h per day at both placements. The updated 24-hour gallery preview takes about 13 ms longer on this machine. The UI now performs both interactive simulations in background workers.

## What changed across the 120 trials

The baseline was a clean checkout of `e8767f06411654603f462d291e297eb2ff786d74` on `physics`. The study paired two placements, two window settings, six days and five sensitivity settings. Each engine used its own compiled layout and weather. The measured differences therefore include both solver and input corrections. All 120 rerun baseline IDs, statuses, peaks, margins and risk times matched the [independent run captured before edits](study-before.json).

| Measure | Before | After |
|---|---:|---:|
| Usable trials | 100 | 100 |
| Cold arrivals flagged at time zero | 20 | 20 |
| Numerical failures | 0 | 0 |
| Highest peak RH among usable trials | 49.948% | 49.773% |
| Highest case temperature among usable trials | 26.733 °C | 26.962 °C |
| Days above 55% RH | 0/100 | 0/100 |
| Days above 49.5% RH | 8/100 | 4/100 |
| A with window open, above 49.5% | 5/25 | 2/25 |
| B with window open, above 49.5% | 3/25 | 2/25 |
| A daily case-top exposure | 1,406.60 lx·h | 1,379.87 lx·h |
| B daily case-top exposure | 796.25 lx·h | 769.52 lx·h |

Both window-closed groups stayed below 49.5%. These limits illustrate sensitivity. The counts have no probability interpretation. The cold cases remain indeterminate because the dry model cannot continue a supported prediction after condensation risk.

**The placement comparison changed.** On the open-window heatwave at reference leakage, A moved from 48.924% to 48.783% peak RH and B from 48.825% to 48.847%. A now has the lower peak in that pair and at high leakage. The difference remains small and other days favour B. These synthetic results cannot establish a universally preferable layout or better accuracy at a real venue.

The largest paired change in peak humidity was −0.250 percentage points for B with an open window, high mixing and an HVAC outage. The largest paired change in peak temperature was +0.904 K for B with a closed window, low mixing and a visitor surge. These are changes within matched pairs. The table reports maxima across all usable trials.

## Regression evidence

| Finding | Repair and observed check |
|---|---|
| C1 · Unstable thermal mode | An exchange-rate limit bounds the accepted RK2 half steps independently of step doubling. The [isolated lining check](analytical.txt) returned a 0.000464 K difference after 60 s, down from 25 K. The exact difference is 0.000335 K. The absolute error is 0.000128 K. |
| C2 · Single-cell attachment | Projecting openings onto wall segments removes the 0.935 K gap between symmetric cells. The suite checks a 25/75 vent split and a door spanning different grids on its two sides. |
| C3 · Missing solar inputs | Positive solar gain without weather or site data returns an unsupported result, including with closed glazing. Explicit zero gain still works. |
| C4 · Repeated daylight | The gallery now has one daylight interval. The test checks every weather record from hour 11 through 24. |
| C5 · Mesh qualification | Each axis must refine. Each obstacle must meet area and centroid criteria. The tests cover repeated lattice dimensions and cancelling area errors. |
| C6 · Frozen forcing | Trial stages refresh airflow and direct solar forcing. Light dose uses the two half-step midpoint values. Tests compare moving sun and pressure-driven transport against finer steps. |
| P1 · Schedule scans | Binary search preserves half-open intervals and supports rejected steps. A late interval lookup now uses logarithmic work. |
| P2 · UI blocking | The room and leakage experiment use independent, cancellable workers with bounded caches. The browser test checks rapid changes, recovery, study cancellation and offline use. |
| S1 · Result integrity | Compiled models are frozen and bound to their compiler instance. The UI verifies field bytes against separately bundled SHA-256 pins before physical checks. A changed response was rejected while humidity stayed available. |
| S2 · Resource limits | Size and combined work checks precede substantial allocations. Compilation and simulation check deadlines. The UI also terminates overdue workers. The tests check rejection before layout resolution and zero published samples on immediate expiry. |

The [new numerical regressions](../../tests/solver-regression.test.ts) complement [CFD tests](../../tools/cfd/test_runner.py) and [browser checks](../../tools/check_twin.py). All 78 TypeScript tests and 12 Python tests passed, up from 64 and 10. The production build and hosted and offline Chromium checks passed.

[Original TypeScript checks](tests-before.txt) · [Initial failing regressions](red.txt) · [Final TypeScript checks](tests-after.txt) · [Python baseline](python-before.txt) · [Final Python checks](python-after.txt) · [Build](build-after.txt) · [Browser log](browser.txt)

## Numerical sensitivity and CFD

Across 20 supported reference days, lowering the maximum step from 60 s to 15 s changed peak RH by at most 0.000075 percentage points, peak temperature by 0.000025 K and minimum surface margin by 0.000022 K. The largest dry-air imbalance was 5.46 × 10⁻¹¹ kg/s, below the 10⁻⁷ kg/s check. These are numerical checks on this fixture. Short beam events can still fall between sampled times.

All four layouts passed four distinct grids through 0.0625 m. On the finest accepted mesh, each case occupied 1.375 m² versus 1.4 m² specified, a 1.79% error with zero centroid offset. All original numerical metrics matched across the 16 paired grid runs. The four regenerated 0.10 m field files retain identical velocity, pressure and mask arrays. Their snapshot IDs and integrity pins changed. At 0.10 m the channel profile error stayed at 1.2293%.

The sum of the 16 logged CFD solve times was 19.80 s before and 15.45 s after. This single pass includes machine load and cache effects. It provides insufficient evidence for a CFD speedup.

[Earlier grids](mesh-before.json) · [Final grids](mesh-after.json) · [Earlier timings](refine-before.txt) · [Final timings](refine-after.txt) · [Channel check](channel-after.txt)

## Paired performance

Three fresh Node processes alternated before and after order. Each used six warmups and 30 timed runs per version per workload. Each cell reports the median across three process statistics in milliseconds. The simulation times exclude compilation, worker startup, rendering, network and CFD.

| Workload | Median before | Median after | Median change | p95 before | p95 after |
|---|---:|---:|---:|---:|---:|
| Compile | 1.701 | 2.153 | +26.6% | 4.880 | 4.591 |
| Reuse prepared venue | 0.723 | 0.913 | +26.4% | 1.600 | 2.167 |
| Four cases, 24 h | 10.597 | 11.770 | +11.1% | 20.272 | 16.513 |
| Open gallery A, 24 h | 22.439 | 35.189 | +56.8% | 31.076 | 52.130 |
| A with lining and local RH, 24 h | 22.494 | 35.388 | +57.3% | 30.272 | 53.345 |
| 4,096 schedule lookups | 11.585 | 0.653 | −94.4% | 15.500 | 1.113 |

The gallery solver now evaluates pressure-driven flow inside each trial and samples direct sunlight at intermediate times. A single open-A preview performed 6,572 stage distribution checks, including 6,571 reuses. Worker isolation keeps this computation off the UI thread. The measurements quantify CPU time and do not establish a browser frame-rate improvement.

[Run 1](bench-1.txt) · [Run 2](bench-2.txt) · [Run 3](bench-3.txt)

## Compatibility and reproduction

The default and enhanced versions changed from `multizone.1/.2` to `multizone.3/.4`. Save the physical layout, edit it and compile again in each execution context. Serialized compiled objects and model mutations are rejected. For external jobs the expected field digest must come from authenticated metadata. Protecting the application bundle and isolating server resources remain deployment responsibilities.

The [original source archive](https://github.com/abidghumay/Codegeist_hackathon/archive/e8767f06411654603f462d291e297eb2ff786d74.zip) and [compiled baseline](before-e8767f0.zip) are preserved. The comparison entry point is also present in the local ignored build directory. If it is missing, restore the compiled archive under `packages/physics/dist`. From the repository root after building, run the following commands.

```powershell
node tools/compare-study.mjs packages/physics/dist/before-e8767f0/index.js > docs/physics-fixes/study-paired.json
node tools/benchmark-physics.mjs packages/physics/dist/before-e8767f0/index.js docs/physics-fixes/bench-1.json
```

Run the benchmark in two additional fresh processes with output names `bench-2.json` and `bench-3.json`. The [run guide](../../docs/PHYSICS.md) covers tests, CFD replay, refinement and rebuilding the offline demo.
