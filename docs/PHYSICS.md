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

- Supply an explicit scenario model version matching the compiled model. Use K, Pa, kg water/kg dry air, seconds and RH fractions. `leakageAch` is hourly. `steps` counts samples including time zero. With 900 s reporting, 97 samples span 24 h. Use the actual display horizon for a full assessment. Mode labels alone do not change coverage.
- Geometry is local x east on the drawing, y upward, metres, positive rotation counterclockwise. A zone is a simple room polygon. Rooms may meet along walls. An explicit opening can connect them. The site angle specifies true north from local +X. Wind direction is clockwise from true north. Weather is piecewise constant until the next timestamp. Schedules are non-overlapping half-open intervals since start. Missing schedule means always active.
- Optional prescribed rooms are fixed reservoirs. All other rooms exchange heat and water. Supply and exhaust are dry-air mass flows. The pressure network uses two heights per opening, wind and approximate stack pressure. A graph Laplacian distributes net flow within the room, with separate reciprocal mixing. Check balance residuals. The network does not resolve turbulent air jets.
- The integration uses second-order midpoint steps with step doubling, a default 60 s ceiling and independent temperature and moisture tolerances. Forcing, pressure flow and light are frozen within one accepted step. Schedules split steps at events. Compare smaller time steps for rapidly changing conditions. Extrema include accepted internal steps. Rolling swings use reported samples.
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

`checkAirflow(snapshot, raw, requestedDxM)` rejects stale identities, old solver versions, mismatched dimensions, inconsistent diagnostics, invalid masks, impossible speeds and failed convergence. Pass the optional spacing when a job requests a particular mesh. Snapshot IDs support reproducibility. External jobs still need authenticated storage and trusted job metadata. Snapshots are limited to 256 KiB and 512 intersecting obstacles. The gallery reader caps decoded fields at 4 MiB and caches validated results for the four bundled layouts. Failed checks leave the independent multizone display available.

The solver precomputes streaming destinations. Large grids use up to four Numba workers, respecting lower caller limits. Set `NUMBA_NUM_THREADS=1` before starting Python to reproduce serial execution.

## Verification and remaining integration

- `node tools/benchmark-physics.mjs` measures compile, placement, two 24-hour previews and a separate preview with lining and local humidity control. It reports the first call separately, then median and p95 for 30 runs after six warmups. Rebuild with `npm run typecheck` after source changes.
- To compare compatible solver revisions, pass the path to a saved, compiled physics package entry point as the only argument. Keep its sibling modules together. The benchmark alternates both solvers on the same compiled inputs and checks six scenarios against absolute tolerances. This measures the multizone solver. CFD generation, rendering and network latency are excluded.
- `diagnostics.distributionSolves` counts new solutions for flow between cells. `distributionReuses` counts reuse when every net cell source agrees with the last solve within 1e-13 kg/s. Steps requiring no correction increment neither counter. Window flows update separately in both directions. Scratch arrays and the flow cache belong to one simulation.
- `python tools/check_twin.py` requires Playwright for Python and its Chromium browser, a UI build and the default offline HTML. It exercises controls, the fallback, offline loading and mobile layout.
- The current search package and Forge resolver still need team integration. Member 2 supplies reproducible physically distinct layouts, then consumes validity, energy and coverage. Member 3 owns job execution, storage, permissions and stale revision checks. The demo uses synthetic alternatives locally. CFD is an independent comparison with no automatic feedback into the multizone solver.
- Validate against held-out measurements before real predictive use. As built, the gallery geometry, equipment, mixing, aperture coefficients, weather, light conversion and exposure assumptions are synthetic. Independent full-scale validation, production deployment, GPU speed and Forge latency remain open.
