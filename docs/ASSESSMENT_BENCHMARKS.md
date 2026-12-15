# Physics and assignment benchmarks

Measured on 2026-12-15 with Node.js v24.21.0 on the same Windows machine. Each pair compares the build of `dbe70f3` with the local changes. [Timing data](assessment-timings.json) includes the individual assessment and stress-study runs and the solver summary.

The [open-gallery follow-up](#open-gallery-follow-up) has the latest timings. The first tables record the initial assessment changes. The [stress study follow-up](#follow-up-on-the-120-trial-stress-study) covers the subsequent physics fix and all repeated measurements.

## Assess the current layout and search for alternatives

Both runs used one warmup and five timed iterations per build, alternating which build ran first. Each cell shows the median in milliseconds before and after the changes. The speedup uses the second run.

| Workload | Candidates | First run (ms) | Repeat (ms) | Speedup |
| --- | ---: | ---: | ---: | ---: |
| shared-90d | 1 | 365.10 → 12.79 | 382.83 → 11.81 | 32.4× |
| four-objects-7d | 16 | 262.96 → 33.61 | 274.74 → 32.72 | 8.4× |
| four-objects-90d | 16 | 3868.98 → 59.22 | 3830.50 → 52.30 | 73.2× |
| scheduled-7d | 16 | 345.08 → 62.50 | 342.46 → 55.53 | 6.2× |

The benchmark uses a synthetic shared fixture. The four-object workloads widen case B's opening to 0.86 m and allow 16 assignments across B and C. The scheduled workload adds 4 W and 0.0000001 kg/s of moisture for two hours each day. The 30-second search budget lets the baseline finish even on the 90-day workload. Both versions had limits of 5,000 states and 100 candidates.

The script checked that each search finished and that the current status and ranges matched. It also compared ordered assignments, candidate statuses, input hashes, time coverage, ranges, energy and objective scores. All comparisons passed.

The new assessment ran one simulation per workload and reused it for each thermally equivalent candidate. Each assignment still has its own validation. The solver can also advance directly to the next event or output time at exact equilibrium in eligible models. Layouts with different heat or moisture inputs, object-specific lighting or large outputs may see smaller gains.

## Standalone physics and stress study

Six warmups preceded 30 alternating measurements per build. The table shows milliseconds before and after the changes.

| Operation | Median (ms) | 95th percentile (ms) |
| --- | ---: | ---: |
| compile | 0.923 → 0.876 | 2.905 → 1.516 |
| place | 0.545 → 0.525 | 1.265 → 1.008 |
| 24h four cases | 10.178 → 9.430 | 17.430 → 14.173 |
| 24h gallery A open | 19.077 → 19.027 | 21.849 → 25.289 |
| 24h A with lining + local RH | 20.821 → 20.801 | 24.951 → 26.147 |
| 4096 schedule lookups | 0.602 → 0.651 | 0.921 → 1.016 |

The 120-trial stress study took **2,447.59 → 2,511.80 ms** at the median over four runs per build after one warmup, a 2.6% slowdown. A few standalone 95th-percentile times also increased. The largest measured gains apply to repeated layout assessment.

Six solver comparison fixtures showed zero differences across the measured physical outputs. All 300 study results matched exactly, including 120 enhanced, 100 original, 60 isolated and 20 finer-step results. Of the 120 enhanced trials, 20 still had indeterminate risk. Agreement with the baseline checks regression behavior. Physical accuracy still requires independent validation.

## Initial verification and tradeoffs

The workspace build, 119 TypeScript tests, 12 Python tests, CFD checks and browser checks passed. The dependency audit reported zero known vulnerabilities. The UI JavaScript bundle increased from 379.46 to 415.67 kB (116.73 to 130.42 kB gzipped). The build emitted warnings about removing Zod purity annotations.

## Follow-up on the 120-trial stress study

The original four-pair comparison showed a 2.6% slowdown. Rerunning the unchanged builds produced 2.3% and 3.0% slowdowns. Swapping the builds' load and warmup order reduced the difference to 0.08%. Two separately loaded copies of the **same** pre-fix build differed by 7.4%. These controls show that run-to-run variation can exceed the original gap. The original measurement cannot isolate a particular code change as the cause.

The gallery study calls the solver directly. Its openings and vents exclude the equilibrium shortcut, and it never calls the optimizer's assignment cache. Profiling identified avoidable reporting work. Each trial built full temperature and humidity histories, ranges and rolling statistics for every room cell, then kept only case results and warnings.

The study now retains case reports and checks every room state at each accepted step. When vapor pressure is below saturation pressure at the next lower whole kelvin, saturation at the actual temperature is impossible. Other states use the full formula at the actual temperature with the same tolerance. Integration, step control, pressure balances, risk flags and public simulation outputs are unchanged. The experiment with reusing solar positions showed no clear gain and was left out.

### Final comparisons

Each row used one warmup and ten measured pairs with alternating execution order. Each measurement covered all 60 open and 60 closed trials. Wall times varied substantially across sessions. During the longer comparison Windows reported a CPU frequency of about 1 GHz at one spot check. Compare the two builds within each row. The median paired change uses the ten individual percentage differences, which can differ from the change in medians. Negative changes indicate less time spent.

| Baseline | Baseline median (ms) | Fixed median (ms) | Change in medians | Median paired change | Faster pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original main | 9273.79 | 9110.40 | -1.8% | -1.9% | 6/10 |
| Local build before this fix | 9178.94 | 8823.16 | -3.9% | -2.3% | 6/10 |

The study benchmark required exact agreement of both sets of 60 study rows in every pair. A separate check compared the internal study path with the full simulator for all 120 trials. Every field except the intentionally omitted room histories matched exactly. The study avoided 2,880 room histories and 4,830,024 calls to Math.exp while screening 4,830,024 room states. Call counts were recorded by counting Math.exp calls in a separate untimed Node process.

Both comparisons favored the fix in six of ten pairs. The timing gain is modest relative to the variation in these measurements. The reduction in reporting work was consistent across the study.

### Other benchmarks rerun against main

The standalone simulator still records all room histories. Each row uses 30 timed iterations per build after six warmups. Timings in milliseconds are shown before and after.

| Operation | Median (ms) | 95th percentile (ms) |
| --- | ---: | ---: |
| compile | 4.140 → 3.506 | 6.517 → 7.199 |
| place | 2.815 → 2.677 | 5.346 → 4.843 |
| 24h four cases | 40.534 → 36.821 | 59.248 → 52.224 |
| 24h gallery A open | 78.092 → 83.865 | 98.230 → 112.314 |
| 24h A with lining + local RH | 76.041 → 77.359 | 94.064 → 98.070 |
| 4096 schedule lookups | 2.195 → 2.338 | 3.134 → 3.961 |

Assessment medians use five timed iterations after one warmup.

| Workload | Baseline (ms) | Fixed (ms) | Speedup |
| --- | ---: | ---: | ---: |
| shared-90d | 1627.34 | 33.34 | 48.8× |
| four-objects-7d | 1200.28 | 168.14 | 7.1× |
| four-objects-90d | 14662.88 | 205.97 | 71.2× |
| scheduled-7d | 1270.01 | 236.82 | 5.4× |

[Follow-up timing data](stress-timings.json) contains the controls, both study comparisons, the standalone timing summary and individual assessment runs.

## Stress-study verification

The build and 124 TypeScript tests passed, including five new tests for the study path. The full solver matched the baseline in all six fixtures and all 300 study comparisons. These are numerical regression checks on synthetic inputs. The open-gallery full-report median rose from 78.09 to 83.86 ms, and the lined gallery median rose from 76.04 to 77.36 ms. The four-case median fell from 40.53 to 36.82 ms. The final UI JavaScript bundle was 415.74 kB (130.46 kB gzipped).

## Open-gallery follow-up

The earlier 7.4% slowdown was inconsistent. Before changing lighting, a repeat of the same 30-pair suite gave 37.15 ms on main and 34.42 ms locally. In an isolated 60-run comparison the two versions each won 30 runs. A separate copy of the local build differed from the original by 2.5% in median paired time. Machine and run variation preclude attributing the original 7.4% to one code change.

A CPU profile showed about 31% of samples in heat and moisture balances. Two experiments on transfer indexing and heat coefficients showed no consistent improvement. The useful change was in lighting. The synthetic east window admits neither heat nor visible light, and the north window faces away from the direct sun during the simulated daylight. Previously every lighting update still called the solar position library.

The [lighting rule](PHYSICS.md) cut solar position calls from **2,924 to 60**. A separate instrumented run verified that all 2,924 lighting updates and all 97 samples for each of 24 room cells were preserved. The entire simulated result matched exactly. Sunlit windows and windows near grazing incidence still trigger fresh calculations.

Each comparison below alternated which solver ran first. The two suite runs used six warmups per build. The isolated run measured just the open gallery after twelve warmups. Compare within rows because machine speed varied during testing. Negative changes mean less time spent. The change in medians and the median of individual paired changes are separate statistics.

| Open gallery baseline | Median (ms) | Change | 95th percentile (ms) | Median paired change | Faster pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original main | 42.44 → 35.26 | -16.9% | 61.93 → 55.79 | -16.0% | 43/60 |
| Local build before lighting fix | 30.55 → 27.93 | -8.6% | 40.38 → 36.93 | -7.6% | 40/60 |
| Local build, isolated run | 31.66 → 29.61 | -6.5% | 47.42 → 41.86 | -9.8% | 86/120 |

The four-case workload without windows was mixed. Its median rose from 15.10 to 16.17 ms against the previous local build, with the new build faster in 28 of 60 pairs. Against main its median fell from 23.54 to 20.65 ms. These workloads do not benefit from the direct sunlight check.

The complete 120-trial study took 4547.71 → 3571.34 ms against main (-21.5%). The fixed build was faster in 4 of 4 pairs. Each pair produced identical study rows. Assignment assessment and search also preserved the benchmark results.

| Assessment | Main median (ms) | Fixed median (ms) | Speedup |
| --- | ---: | ---: | ---: |
| shared-90d | 714.46 | 25.64 | 27.9× |
| four-objects-7d | 641.04 | 71.94 | 8.9× |
| four-objects-90d | 6641.25 | 125.40 | 53.0× |
| scheduled-7d | 546.32 | 106.16 | 5.1× |

The build, 129 TypeScript tests, six solver comparisons and all 300 study comparisons passed. The tests include 2,405 comparisons of lighting against fresh solar positions. [Open-gallery timing data](gallery-timings.json) includes the paired samples and controls.

To reproduce the final 60-pair comparison with the baseline path set as below, run `node tools/benchmark-physics.mjs "$base/physics/dist/index.js" build/gallery-main.json 60`. The study rerun used four measured pairs.

## Reproduce

Build the baseline revision separately with its own dependencies. Set `$base` to that build's `node_modules/@casefit` directory. Run these commands in the updated repository.

```powershell
npm run build
npm test
node tools/benchmark-assessment.mjs "$base/optimizer/dist/index.js"
node tools/benchmark-physics.mjs "$base/physics/dist/index.js" build/physics-paired.json
node tools/benchmark-study.mjs "$base/physics/dist/index.js" 10
node tools/compare-study.mjs "$base/physics/dist/index.js"
```
