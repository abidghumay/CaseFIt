# CaseFit environmental twin

This is a local synthetic demonstration. No measurements, real museum predictions, contractual decisions or installation approvals are implied. The existing evidence workflow remains separate. Work from the repository root.

## Run it

Use Node 24 and npm with the checked-in lock file. The UI includes four offline CFD snapshots. Python is optional unless regenerating them.

```powershell
npm ci
npm run build
npm test
npm run dev --workspace @casefit/ui
```

Choose **Environmental Twin (M1)** or append `/#physics` to the printed local origin. After the build, `node tools/offline-twin.mjs` creates `CaseFit-Twin.html` beside the repository. Pass an output filename to change the destination. The offline file contains the complete UI build and four generated fields. Regenerate it after changing the UI or inputs.

1. Move the case from A at (6, 4) m to B at (6, 1.5) m. Compare the simulated case-top exposure and the humidity trace. Move it back to test reproducibility.
2. Choose Airflow. Compare the open and closed north window. The arrows are a saved steady calculation at the initial operating point. Only the temperature and RH views have a clock.
3. Choose the conditioning outage. The external supply remains on. A matching detailed field is unavailable. The room simulation continues and the UI labels the fallback.
4. In the separate 96 h experiment, change leakage to zero, then back to 0.30 exchanges **per day**. The default scenario starts at 50% RH in a 65% RH room. The first sample above the illustrative 55% line occurs at 32 h 21 min.
5. Under **Layout stress test**, choose **Compare both positions**. Switch to **Humidity spike** and move the illustrative RH limit to 49.5%. Then inspect **Cold arrival**. Changing the north window clears the comparison. See [study design, inputs and verification](SCIENTIFIC_REFINEMENT.md).

## Calling the package

```ts
import { gallery, simulate } from '@casefit/physics';

const { model, scenario, snapshot } = gallery('A', true);
const result = simulate(model, scenario, { mode: 'interactive_preview', steps: 97 });
console.log(result.status, result.coverage, result.cases['case-a']?.rhRange);
console.log(snapshot.snapshotId);
```

For a custom room use `compile(layout)` as before. The optional `PhysicalLayout.environment` and `PhysicalScenario` extensions are local to the physics package pending a shared contract decision. See [inputs](../packages/physics/src/inputs.ts) and the [working gallery fixture](../packages/physics/src/gallery.ts). Pass the full layout to physics. Parsing through the original shared layout schema alone drops extra physical fields. Keep placements, schedules and operating conditions intact across transport. A JSON round trip of typed arrays requires explicit conversion.

For repeated layouts use `const configure = prepareVenue(layout.zones, layout.environment?.cellSizeM)`, then `configure(candidate)`. A changed structural input requires a new preparation. Layout IDs and revision metadata also need checking in the orchestration layer. Domain packages have no Forge dependency.

Compiled models are deeply frozen and registered with the physics module that created them. Keep the editable layout as the persistent input. Recompile after edits and inside each worker or process before calling `simulate` or `airflowSnapshot`. Older serialized models, plain copies and models created by another module instance require recompilation. Set the scenario version from the new model. The gallery now uses a single daylight interval ending at 11 UTC. Explicit positive solar gains require both a site and weather coverage, including for closed glazing.

- Supply an explicit scenario model version matching the compiled model. Use K, Pa, kg water/kg dry air, seconds and RH fractions. `leakageAch` is hourly. `steps` counts samples including time zero. With 900 s reporting, 97 samples span 24 h. Use the actual display horizon for a full assessment. Mode labels alone do not change coverage.
- Geometry is local x east on the drawing, y upward, metres, positive rotation counterclockwise. A zone is a simple room polygon. Rooms may meet along walls. An explicit opening can connect them. The site angle specifies true north from local +X. Wind direction is clockwise from true north. Weather is piecewise constant until the next timestamp. Schedules are non-overlapping half-open intervals since start. Missing schedule means always active.
- Optional prescribed rooms are fixed reservoirs. All other rooms exchange heat and water. Supply and exhaust are dry-air mass flows. The pressure network uses two heights per opening, wind and approximate stack pressure. A graph Laplacian distributes net flow within the room, with separate reciprocal mixing. Check balance residuals. The network does not resolve turbulent air jets.
- Wall vents and openings split flow by the length of wall intersecting each cell. Doors match overlap on both sides. Interior vents remain point sources. The solver distributes solar heat by the same aperture fractions.
- Midpoint integration uses step doubling and a separate stability limit estimated from heat, moisture and air exchange rates. The accepted solution advances by two half steps. Each stage refreshes pressure-driven flow at its trial temperature and direct sunlight at its trial time. The prescribed weather and schedule stay constant until their next event. Direct sunlight limits steps to at most 60 seconds. Light integration compares midpoint doses with a 0.01 lx·h per-step tolerance. Very brief beam crossings can still fall between samples. Compare smaller steps when needed. Extrema include accepted internal steps. Rolling swings use reported samples.
- A lighting update can rule out direct sunlight without a new solar position when direct irradiance is zero or all windows that admit heat or visible light face sufficiently far away from the sun. Diffuse light, scheduled lamps and missing-input checks still run. The lighting update count includes these checks.
- The direction check uses the projection of the apparent sun direction onto each window normal. With the pinned SunCalc 2.1.4 formulas, over ten minutes the rotation term contributes under 0.044 radians and the solar coordinates move under 0.001 radians. Allowing 0.01 radians for refraction at each endpoint gives a bound under 0.065 on the change in any unit-normal projection. The solver requires a projection below −0.125 on every relevant window, restricts this check to 1900–2149 and angles within ±360°, and measures elapsed time in either direction from the last qualifying direct calculation. Skipped evaluations never extend the interval. Recheck the bound if the solar library changes.
- `result.cases` and `result.cells` contain thermal and humidity traces. A case crossing grid lines retains one state, with exchanges weighted by footprint. Without a pose, contacts use room area weights. Case-top illuminance assumes a horizontal receiver, cosine fixture distribution and simplified direct and diffuse window contributions. Use `environment.objectLight` only with an applicable effective transfer fraction. An object's total is null when the requested display interval is incomplete or inputs are missing.
- Check `status`, `validityFlags`, `coverage`, assumptions and individual nullable metrics. Reject failed runs for assessment. The engine detects air supersaturation. With an explicit lining it also flags possible surface condensation. It cannot predict liquid water or frost. Unknown efficiency or externally conditioned supply prevents a complete electrical total. Energy is joules. The model uses approximate constant heat capacities, density, latent heat, prescribed occupancy loads and idealized local conditioning. Choose either instantaneous buffering or finite-rate storage per case.

## Reproduce detailed airflow

Tested locally with Python 3.12, NumPy and Numba on CPU. Use a dedicated Python environment if required. The first invocation may include compilation. The committed snapshots were produced by the runner and contain no museum data.

```powershell
python -m pip install -r tools/cfd/requirements.txt
python tools/cfd/replay.py
python tools/cfd/check.py
python tools/cfd/test_runner.py -v
python tools/cfd/refine.py --gallery
npm test
npm run build --workspace @casefit/ui
node tools/offline-twin.mjs
```

Run the root build before replay. File-based runs use Node and the built contracts package to verify snapshot identity. Replay exports four JSON snapshots to `tools/cfd/runs`, solves them in one Python process and refreshes `app/ui/public/airflow` after all four converge. The 0.10 m gallery grid (120 × 80) represents the 1.4 × 1 m case and 2 m openings exactly. The UI requests that spacing. Run `python tools/cfd/runner.py --channel` for a standalone Python check. For one gallery snapshot use `python tools/cfd/runner.py tools/cfd/runs/A-open.json tools/cfd/runs/trial.json --dx 0.1`. The general CLI default remains 0.125 m.

The runner solves a 2D isothermal D2Q9 lattice Boltzmann model using BGK relaxation, link bounce-back on stationary solids and a reconstruction based on [Zou–He boundaries](https://arxiv.org/abs/comp-gas/9611001). Grid arrays are row-major from the southwest, velocity in m/s, relative pressure in Pa, integrated flow per metre of represented depth. The example uses a plane at 1 m and assumed effective viscosity 0.02 m²/s. It excludes vertical jets, buoyancy, actual turbulence, heat and humidity coupling. Compare opening shares under matching conditions only.

Solver `D2Q9-BGK-2` uses the physical overlap of each opening with each grid face. East and north pressure boundaries retain reflected populations on the closed portion. West inlet momentum is proportional to face coverage. The nominal speed times reference density and vent width gives the target mass flow per metre. Every 200 iterations, the solver adjusts inlet amplitude by half the fractional shortfall in measured transfer. Corrections reaching 20% fail the run. Only the channel test prescribes a velocity profile directly. Obstacle tests use half-open edges in a canonical orientation. Whole-cell solids still approximate arbitrary rotated or off-grid cases. Check mesh sensitivity before comparing small differences.

The runner checks the change in total stored mass against actual population transfers over the boundary. It requires relative velocity change below 0.0002 per 200 iterations, relative flux mismatch below 0.005 and gallery inlet error below 0.0001. The mean speed averages velocity magnitudes over fluid cells. The channel check compares the centre section against a parabolic profile with a 2% relative L2 error limit. Refinement tests compare north share within one percentage point and include a 0.08 m grid with partly covered faces. These engineering checks do not establish real gallery accuracy.

`checkAirflow(snapshot, raw, requestedDxM)` performs structural and physical consistency checks. For fetched or embedded fields use `checkAirflowArtifact(snapshot, text, dxM, pinnedSha256)`. It first compares the SHA-256 digest of the trimmed UTF-8 JSON text with a separately trusted pin, then checks the requested mesh, solver, identity, mask, inlet, speeds and balance. Replay generates the four pins in `app/ui/src/airflow-pins.json` for inclusion in the trusted UI build. Rebuild the hosted and offline UI after replay. Missing Web Crypto or a digest mismatch leaves the independent multizone display available. An external service must supply authenticated job metadata and protect the trusted application bundle. The input ID alone provides no result authentication. Snapshots are limited to 256 KiB and 512 intersecting obstacles. The gallery reader caps decoded fields at 4 MiB.

## Execution limits

The compiler checks input size and aggregate work before expensive operations. The [budget module](../packages/physics/src/budget.ts) sets limits on nested fields, text, cases, objects, zones and projected pair counts. Additional checks cap contact work, clipping, devices, schedule intervals and weather samples. Grid creation and layout configuration each have a cooperative five-second deadline. The solver checks estimated and actual integration work against 200 million weighted operations, alongside the existing output and step limits. Its cooperative deadline defaults to 30 seconds. The `timeoutMs` option accepts positive values up to 60,000. Admission failures reject the input. Exhausting the execution budget during integration produces an unsupported run. Treat incomplete outputs as diagnostic only.

The room preview and the leakage experiment each use a reusable worker with an eight-result cache. Changing a pending input cancels that job. The UI terminates preview jobs at 35 seconds and a complete study at 90 seconds. Server deployments should isolate each job with independent CPU and memory limits because a synchronous library call can overrun a cooperative deadline.

The solver precomputes streaming destinations. Large grids use up to four Numba workers, respecting lower caller limits. Set `NUMBA_NUM_THREADS=1` before starting Python to reproduce serial execution.

## Verification and remaining integration

- For a performance comparison, build the baseline and save its entire set of JavaScript modules in a sibling directory such as `packages/physics/dist/corrected/` before editing. Rebuild after editing. Use the following commands from the repository root.

```powershell
$base = 'packages/physics/dist/corrected/index.js'
node tools/compare-study.mjs $base > study-paired.json
node tools/benchmark-study.mjs $base > study-times.json
node tools/benchmark-physics.mjs $base timings.json
```

The study comparison requires exact equality for matching model versions. It compares all 120 enhanced model inputs and complete results plus 100 original controls, 60 isolated changes and 20 finer-step results. The study benchmark alternates the two versions for one warmup and four measured repetitions of both 60-trial batches, checking equality outside the timed regions. This includes venue preparation, placement, integration and summaries. It excludes browser startup and rendering.

- `node tools/benchmark-physics.mjs` measures compile, placement, two 24-hour previews and a separate preview with lining and local humidity control. It reports the first call separately, then median and p95 for 30 runs after six warmups. Rebuild with `npm run typecheck` after source changes.
- To compare revisions supporting the gallery study, pass a saved physics package entry point as the first argument. Keep its sibling modules together. An optional second argument saves JSON timings. Each engine compiles its own inputs. The benchmark alternates execution order and compares six scenarios. Cross-version differences are reported, while matching engine versions must also satisfy numerical equivalence checks. Timings include a separate sweep of 4,096 lookups across 2,048 schedule intervals. CFD generation, rendering and network latency are excluded.
- `diagnostics.distributionSolves` counts new solutions for flow between cells. `distributionReuses` counts reuse when every net cell source agrees with the last solve within 1e-13 kg/s. Steps requiring no correction increment neither counter. Window flows update separately in both directions. Scratch arrays and the flow cache belong to one simulation.
- Wind, scheduled vent rates and connectivity update at event boundaries. Pressure and stack flow still update at every trial state. When internal face flows can be reused, cells without ports have an unchanged residual. The solver keeps their maximum and recomputes the residual at every port in the original face order. Prepared placements share frozen geometry and retain separate air volumes.
- `python tools/check_twin.py` requires Playwright for Python and its Chromium browser, a UI build and the default offline HTML. It exercises controls, the fallback, offline loading and mobile layout.
- The current search package and Forge resolver still need team integration. Member 2 supplies reproducible physically distinct layouts, then consumes validity, energy and coverage. Member 3 owns job execution, storage, permissions and stale revision checks. The demo uses synthetic alternatives locally. CFD is an independent comparison with no automatic feedback into the multizone solver.
- Validate against held-out measurements before real predictive use. As built, the gallery geometry, equipment, mixing, aperture coefficients, weather, light conversion and exposure assumptions are synthetic. Independent full-scale validation, production deployment, GPU speed and Forge latency remain open.
