# Environmental twin study guide

The [local demo](PHYSICS.md) has two separate modes. The room preview uses the original gallery configuration. **Layout stress test** compares both placements using the north window state and its own operating schedules. This keeps the original preview reproducible. The detailed CFD snapshots stay independent of both room simulations.

## What the comparison means

Select **Compare both positions**. One window setting gives 60 simulations. Each position has six synthetic days and five input settings per day. Switching windows clears this study and stops any active worker. Switching position or preview conditioning leaves this comparison of both positions intact. The limit slider reuses the results. A limit such as 55% is illustrative and carries no conservation recommendation.

| Day | Change from the synthetic reference |
|---|---|
| Normal | 24 hours starting at midnight UTC, room and case at 20 °C, case initially at 48% RH |
| Heatwave | Outdoor dry bulb rises 8 K from 03:00 to 15:00 UTC |
| Humidity spike | Outdoor dew point rises from 16 to 20 °C from 04:00 to 10:00 UTC |
| Visitor surge | Triple the sensible and moisture loads from 03:00 to 11:00 UTC |
| HVAC outage | Room conditioning off from 05:00 to 09:00 UTC, with the external air supply still operating |
| Cold arrival | Lining starts at 6 °C, case air still at 20 °C |

The reference leakage is 0.20 exchanges per hour. The reference reciprocal mixing rate is 0.009 kg/(m²·s) of shared cell face. Vary each separately by ±50%. A sensitivity value subtracts the low-input peak RH from the high-input peak RH. The other input stays at its reference value. A positive result means the larger input raised the peak.

The band spans the five peaks, including the reference. A missing or unsupported member suppresses the full band. Each paired effect requires two valid members. Counts include only complete, supported days. A strict crossing means RH **above** the selected value at an accepted step, including time zero. The separate outage clock uses reported 15-minute readings from 05:00 through 09:00 UTC. Zero minutes means the first reading was already above the limit. Effects use percentage points. The tested ranges have no probability interpretation. Simultaneous changes in multiple parameters, interactions and measured forecast errors remain unquantified.

## Optional physical inputs

```ts
import { compile, galleryTrials, runGalleryStudy, summarizeStudy } from '@casefit/physics';

const rows = runGalleryStudy(true);
const summaries = summarizeStudy(rows, 0.55);
const trial = galleryTrials(true)[0]!;
const model = compile(trial.layout);
console.log(model.modelVersion, summaries[0]);
```

The local layout extension accepts one lining per case. The study uses the following synthetic example.

```ts
const lining = {
  caseId: 'case-a',
  capacityJK: 8000,
  conductanceWK: 3,
  initialTempK: 293.15,
  buffer: { kgPerRh: 0.02, responseS: 7200, initialRh: 0.48 },
};
```

- Put the lining in `layout.environment.linings`. Its thermal capacity is additional to the existing case capacity. Avoid counting the same material twice. Without `initialTempK` the lining starts at case air temperature. Omitting the buffer gives a purely thermal lining.
- Heat into the lining is conductance times the air-to-lining temperature difference. The case loses the same heat. Water uptake per second is the difference between equilibrium and stored water divided by the response time. Equilibrium water is `kgPerRh` times RH at the lining temperature and case vapour pressure, bounded to the storage interval. RH is a fraction. At 48%, this example starts with 9.6 g of stored water.
- Case vapour loses the amount stored. Uptake heats the lining at an assumed 2.5 MJ/kg. Release reverses both signs. The tests check total water and simplified sensible plus latent energy in a sealed case. A dynamic buffer cannot also use a nonzero `sorbentBufferFactor`. This project uses a single first-order storage model. The [EnergyPlus moisture storage reference](https://bigladdersoftware.com/epx/docs/26-2/engineering-reference/effective-moisture-penetration-depth-empd.html) gives context for the coupling between moisture and heat.
- Set `rhControl: 'local'` on equipment with an RH target to compute its target humidity ratio at each local air temperature. Default control uses the temperature setpoint. Supply, heating, cooling and water rates are still bounded. External supply energy remains unknown.
- The package selects `-multizone.4` for lining or local control and `-multizone.3` for default inputs. Set the scenario version from the compiled model. Shared contract validators do not preserve these extensions.

## Surface screen and numerical checks

For each specified lining, `result.cases[id].surface` holds temperature, stored water if modeled, case air dew point, minimum margin in K and first risk time in seconds. A missing surface or dry air leaves the corresponding measurement unavailable. The dew point uses the inverse of the same liquid-water saturation approximation as the case RH calculation. See the [National Weather Service dew point explanation](https://www.weather.gov/arx/why_dewpoint_vs_humidity).

The screen compares lining temperature with dew point at time zero and accepted step endpoints. A nonpositive margin within numerical tolerance means possible condensation, even if the case air is below 100% RH. The solver may finish for diagnostics, but flags the run as unsupported. The comparison withholds the affected RH and temperature peaks. There is no liquid mass, frost, spatial cold spot or post-condensation prediction. A sampled first risk time can be later than the continuous crossing.

The analytical test uses two equal heat capacities of 15 kJ/K connected by 5 W/K. With no losses, their 10 K initial difference decays by a factor of e after 1,500 seconds and their mean stays at 288.15 K. Other tests cover water uptake and release, air and material energy, power, multiple linings, missing inputs and time-step sensitivity.

The solver packs static transfer coefficients once per run. It reuses scheduled inputs and light when no direct beam is present between events. Direct sunlight and temperature-dependent airflow update as the state advances. `diagnostics.lightingUpdates` counts lighting evaluations.

## Reproduction

Use the dependencies and Node version in the [run guide](PHYSICS.md). From the checkout root, run the following commands.

```powershell
npm run build
npm test
node tools/compare-study.mjs > study.json
node tools/benchmark-physics.mjs
python tools/cfd/test_runner.py -v
python tools/cfd/check.py
python tools/cfd/refine.py --gallery
npm run build --workspace @casefit/ui
node tools/offline-twin.mjs
python tools/check_twin.py
```

The study runs 120 trials. The 100 supported comparisons include the current solver without the extra lining and local control in `withoutLiningOrLocalControl`. To compare full revisions, pass the same saved physics `index.js` to both Node tools as their first argument and keep its other modules beside it. The baseline must export `galleryTrials`. Both solvers use their own compiler, weather and model version. Each paired row includes a `previous` result. For 20 supported references the script also isolates the three modelling changes and reduces the maximum step from 60 to 15 seconds. It checks peak RH within 0.01 percentage points, peak temperature and surface margin within 0.01 K. These are project regression bounds for this fixture.

## Airflow refinement

After exporting the gallery, run an individual refinement with `python tools/cfd/refine.py tools/cfd/runs/A-open.json tools/cfd/runs/sample-refined.json`. For custom grids pass three to eight decreasing spacings in metres after `--spacings`. Each must satisfy the underlying solver geometry and size limits.

The gallery tries 0.125, 0.10, 0.08, 0.0625 and, if needed, 0.05 m. At least four gallery grids must be tested. The general CLI requires at least three. Every field must pass its own convergence and mass checks. Two successive changes must each stay below the following limits.

| Measure | Limit |
|---|---:|
| North outlet fraction | 1 percentage point |
| Peak speed relative to finer grid | 5% |
| Mean speed relative to finer grid | 3% |
| Relative L2 of the velocity vectors over common fluid | 10% |

Both integer lattice dimensions must increase at every refinement. The velocity comparison partitions both grids at their combined cell edges, weights by overlap area and excludes solids on either grid. The final total and each individual obstacle area must agree with the specified values within 3%. Every centroid must be within half a cell diagonal of its specified position. These checks provide a practical stopping rule. They cannot establish the continuum solution or validate the venue. An unresolved study produces `mesh_unresolved`, a reason and no usable velocity arrays.

The gallery command writes refined fields under `tools/cfd/runs` and updates [the small UI report](../app/ui/src/mesh-study.json). The displayed 0.10 m fields remain unchanged because they represent the case dimensions and openings exactly. The UI checks snapshot identity, solver version and displayed share before attaching a report. It warns when the A–B gap is smaller than the share span across tested grids. For a closed outlet, inspect the velocity change because the north fraction is identically zero.

The comparison runs on demand in a browser worker. The offline build embeds the same worker. Chromium has been tested locally. Deployment permissions, shared model transport, real-venue calibration and optimizer integration remain open.
