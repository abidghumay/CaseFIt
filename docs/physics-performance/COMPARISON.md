# CaseFit simulator performance recovery

15 December 2026 · Windows · Intel Core i5-1135G7 · Node 24.21.0

**Both 60-trial batches together took 2.568 s, down from 4.232 s (39.3% less time).** All 300 paired runs produced identical results, including every diagnostic. All three 24-hour simulation medians also beat the older version that preceded the ten fixes.

[Offline demo builder](../../tools/offline-twin.mjs) · [120 paired trials](paired-results.csv) · [Numerical evidence](study-paired.json) · [Whole-study timings](study-times.json) · [Benchmark summary](timings.json) · [Reproduction guide](../../docs/PHYSICS.md)

## What was compared

The main baseline is the corrected working tree saved before optimization. Both versions use `0.3.0-multizone.3` and `0.3.0-multizone.4`. Each compiled its own models. The older `e8767f0` revision serves as a second timing reference because its equations, weather and safeguards differ. Its numerical changes are documented in the [previous comparison](../physics-fixes/COMPARISON.md).

The study benchmark ran the same procedure as the study worker, including layout preparation, placement, integration and summaries. Each version ran one warmup and four measured repetitions of all 120 trials. The order alternated. Every run rebuilt the study and recomputed all results. Each pair of summaries passed strict equality outside the timer. The measurement excludes worker startup, UI rendering and offline CFD. The measured ranges were 4.10–4.54 s before and 2.34–2.81 s after.

## Latency in milliseconds

Three fresh Node processes per comparison alternated execution order within each workload. Each process used six warmups and 30 timed runs per engine. The table reports the median of the three medians and the median of the three p95 values. Change uses unrounded medians. The three 24-hour cases time the solver with an already compiled layout.

| Workload | Corrected | Optimized | Time change | p95 before | p95 after |
|---|---:|---:|---:|---:|---:|
| Compile | 2.308 | 0.734 | −68.2% | 3.609 | 1.299 |
| Reuse prepared venue | 0.821 | 0.421 | −48.7% | 1.473 | 1.154 |
| Four cases | 10.963 | 9.590 | −12.5% | 16.709 | 15.216 |
| Open gallery A | 35.654 | 19.410 | −45.6% | 46.295 | 27.422 |
| A with lining and local RH control | 35.329 | 20.693 | −41.4% | 45.664 | 25.734 |
| 4,096 schedule lookups | 0.545 | 0.552 | +1.1% | 1.020 | 0.799 |

The unchanged schedule code took about six microseconds longer per sweep. CPU load varied between runs, especially in the upper tail. First-call times also include startup and JIT effects. These local measurements describe steady-state performance on synthetic inputs.

[Corrected pair 1](bench-1.txt) · [Pair 2](bench-2.txt) · [Pair 3](bench-3.txt)

### Recovery against the older version

These separate pairs time the original `e8767f0` revision directly against the optimized solver. The optimized column varies from the first table because each pair ran in its own processes.

| Workload | Before the fixes | Optimized with fixes | Time change |
|---|---:|---:|---:|
| Compile | 2.117 | 0.646 | −69.5% |
| Reuse prepared venue | 0.729 | 0.397 | −45.5% |
| Four cases | 10.529 | 9.861 | −6.3% |
| Open gallery A | 22.967 | 20.945 | −8.8% |
| A with lining and local RH control | 20.949 | 18.520 | −11.6% |
| 4,096 schedule lookups | 11.466 | 0.573 | −95.0% |

[Original pair 1](legacy-1.txt) · [Pair 2](legacy-2.txt) · [Pair 3](legacy-3.txt)

## Numerical equivalence

The [comparison tool](../../tools/compare-study.mjs) checks complete simulation results with strict deep equality for matching model versions. This covers every reported time, cell, case, object, temperature, humidity, light exposure, lining state, risk flag, pressure and flow diagnostic, step count, hash and unavailable value. It also compares all 120 compiled enhanced models. All 120 main rows agreed with the [independent run captured before editing](study-before.json).

| Set | Exact matches |
|---|---:|
| Two placements × two window settings × six stress days × five sensitivity variants | 120 / 120 |
| Without lining or local control | 100 / 100 |
| Isolated control, thermal lining and buffered lining | 60 / 60 |
| Reference days capped at 15 seconds | 20 / 20 |

The two versions produced 97 samples over 24 hours per main trial. Both marked 100 trials usable and 20 cold arrivals unsupported from time zero. No numerical failures occurred. Peak usable RH was 49.773% and peak case temperature was 26.962 °C. Four usable trials exceeded 49.5% RH. The maximum dry-air residual stayed at 5.46 × 10⁻¹¹ kg/s against a 10⁻⁷ kg/s limit. Both solvers accepted 201,131 steps and rejected 1,320 across those 120 trials.

Reducing the step ceiling from 60 to 15 seconds across 20 usable reference days changed the peak RH by at most 0.000075 percentage points, peak temperature by 0.000025 K and minimum surface margin by 0.000022 K in both versions. Exact agreement on these fixtures preserves the established numerical behaviour. Site measurements are still needed for calibration and validation.

A [separate comparison](differential.mjs) matched [36 more runs](differential.txt) covering two rooms, wind changes, a sealing event, sunlight, a room without a flow network and timed vents. It included six cell sizes, rotated cases and reversed winding. The six ordinary benchmark scenarios also matched completely.

## Where the time went

The [initial CPU profile](profile-before.txt) identified heat and moisture transport, pressure-driven flow, face distribution and lighting as the main costs. The [final profile](profile-after.txt) uses the same 110 open-gallery simulations. Profile samples are for locating costs. The uninstrumented paired benchmarks measure the speed change.

- The compiler validates the raw layout once and shares frozen faces and polygons across placements. Each placement owns the air volumes it changes. Integer rectangular grids use exact corners. Other grids retain polygon clipping. Disjoint bounding boxes skip unnecessary intersections.
- The airflow solver prepares schedules, connectivity and wind on events. Every trial state still updates stack pressure and solves the pressure network. The converged solution supplies the strip fluxes. Packed face arrays avoid rebuilding flow lists. When the source vector agrees within the original 10⁻¹³ kg/s tolerance, unchanged interior residuals are retained and every port is rechecked in face order.
- Heat and moisture use double precision. Fixed transfer coefficients and window projections are prepared once. The stability bound updates with state-dependent flows or linings and at all forcing events. Direct sunlight still uses the stage time. One-day humidity swing uses a single pass over the same reported samples.
- The previous stability, aperture, solar, daylight, mesh, trial integration, schedule, worker, integrity and resource-limit protections remain in place. All 84 TypeScript and 12 Python tests passed. Hosted and offline browser checks covered tamper detection, worker cancellation and the full study.

## Native code decision

**Keep TypeScript and Python for this workload.** The interactive solver and stress study run in TypeScript in a worker or Node. A C++ replacement for Python would leave those paths unchanged. The independent [Python CFD runner](../../tools/cfd/runner.py) already compiles its collision and streaming loop with Numba. New native code would require an extra build and parity testing, including a WebAssembly target for the offline browser if it replaced an interactive kernel.

The [paired CFD check](paired-cfd.json) verified identical snapshots from both engines. It alternated their order across four gallery layouts and four grids per layout with one warmed Python solver. All 16 velocity, pressure, mask and diagnostic results matched exactly. The sum of solver times was 31.00 s for the corrected inputs and 30.74 s for the optimized inputs. With identical inputs and code, that small difference is timing variation.

The separate [previous refinement](refine-before.txt) logged 15.45 s of solves and the [current refinement](refine-after.txt) logged 34.19 s. Those unpaired totals illustrate why an isolated CFD timing cannot establish a regression or a gain. All layouts qualified through 0.0625 m. At 0.10 m the channel profile error remained 1.2293%. The four shipped fields, their digest manifest and the mesh report had identical SHA-256 hashes [before](hashes-before.json) and [after](hashes-after.json) replay.

Consider a native prototype if a defined larger workload misses a latency budget after profiling. Measure the whole job including data transfer and initialization, and retain the paired tests as an acceptance check. No C or C++ implementation was needed or benchmarked here.

## Reproduction and evidence

The [baseline source](physics-source-before.zip) and [compiled modules](corrected.zip) are preserved. From the repository root, build first. Restore the baseline directory from the archive if absent, then follow the [run guide](../../docs/PHYSICS.md). The additional commands below reproduce the timing pairs and extra comparisons.

```powershell
npm run build
if (!(Test-Path packages/physics/dist/corrected/index.js)) {
  Expand-Archive docs/physics-performance/corrected.zip packages/physics/dist
}
if (!(Test-Path packages/physics/dist/before-e8767f0/index.js)) {
  Expand-Archive docs/physics-fixes/before-e8767f0.zip packages/physics/dist
}
$base = 'packages/physics/dist/corrected/index.js'
$old = 'packages/physics/dist/before-e8767f0/index.js'
foreach ($i in 1..3) {
  node tools/benchmark-physics.mjs $base "bench-$i.json"
  node tools/benchmark-physics.mjs $old "legacy-$i.json"
}
node tools/benchmark-study.mjs $base > study-times.json
node tools/compare-study.mjs $base > study-paired.json
node docs/physics-performance/differential.mjs
python docs/physics-performance/compare-cfd.py > paired-cfd.json
```

[Build](build-after.txt) · [TypeScript tests](tests-after.txt) · [Python tests](python-after.txt) · [Hosted and offline browser checks](browser.txt) · [Channel check](channel-after.txt) · [CFD replay](replay-after.txt) · [Grid refinement](refine-after.txt)
