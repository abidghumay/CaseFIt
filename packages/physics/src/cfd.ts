import { computeCanonicalHash } from '@casefit/contracts';
import type { PhysicsModel } from './compiler.js';
import { invalid, level, type PhysicalScenario } from './inputs.js';
import { RHO } from './airflow.js';
import { z } from 'zod';

// v1 supports a forced-flow slice with a west supply and pressure outlets.
// Refuse unsupported geometry rather than silently idealizing another room.
export function airflowSnapshot(
  model: PhysicsModel,
  scenario: PhysicalScenario,
  options: { revision: number; candidateId: string; planeM: number; effectiveViscosityM2S: number },
) {
  const r = model.zones[0]!;
  const x = Math.max(...r.polygonM.map((p) => p.xM)),
    y = Math.max(...r.polygonM.map((p) => p.yM));
  if (
    model.zones.length !== 1 ||
    !r.polygonM.every((p) => p.xM >= 0 && p.yM >= 0) ||
    Math.abs(r.floorAreaM2 - x * y) > 1e-7
  )
    invalid('CFD v1 needs one rectangular room at the origin');
  const { planeM, effectiveViscosityM2S } = options;
  if (
    !(
      planeM > 0 &&
      planeM < r.ceilingHeightM &&
      effectiveViscosityM2S > 0 &&
      Number.isFinite(effectiveViscosityM2S)
    )
  )
    invalid('Invalid slice parameters');
  const v = model.vents[0];
  if (
    !v ||
    model.vents.length !== 1 ||
    v.direction !== 'supply' ||
    v.xM !== 0 ||
    !(v.baseM < planeM && planeM < v.baseM + v.heightM)
  )
    invalid('Expected one west supply crossing the plane');
  const exits = model.openings.filter((o) => o.openFraction * level(o.schedule, 0) > 0);
  const east = exits.find((o) => o.xM === x),
    north = exits.find((o) => o.yM === y);
  if (
    !east ||
    east === north ||
    exits.length !== (north ? 2 : 1) ||
    model.openings.some((o) => o.leakageAreaM2 !== 0) ||
    exits.some(
      (o) =>
        o.openFraction * level(o.schedule, 0) !== 1 || planeM <= o.sillM || planeM >= o.sillM + o.heightM,
    )
  )
    invalid('CFD v1 requires open east and optional north pressure outlets');
  if (model.cases.some((c) => !c.pose)) invalid('CFD requires all case footprints');
  const obstacles = model.cases.flatMap(({ pose: p }) =>
    p && planeM > p.baseM && planeM < p.baseM + p.heightM ? [p] : [],
  );
  const data = {
    schema: 'casefit.airflow.v1',
    ...options,
    geometryInput: model.inputHash,
    scenarioId: scenario.scenarioId,
    scenarioHash: computeCanonicalHash(scenario),
    timeS: 0,
    widthM: x,
    heightM: y,
    speedMs: (v.kgDryPerS * level(v.schedule, 0)) / (RHO * v.widthM * v.heightM),
    west: { centreM: v.yM, widthM: v.widthM },
    east: { centreM: east.yM, widthM: east.widthM },
    north: north ? { centreM: north.xM, widthM: north.widthM } : null,
    obstacles,
  };
  return { ...data, snapshotId: computeCanonicalHash(data) };
}

const num = z.number().finite();
const Field = z.object({
  snapshotId: z.string(),
  solver: z.literal('D2Q9-BGK-1'),
  status: z.literal('completed'),
  dxM: num.positive(),
  nx: num.int().positive(),
  ny: num.int().positive(),
  uMs: z.array(num),
  vMs: z.array(num),
  pressurePa: z.array(num),
  solid: z.array(z.boolean()),
  diagnostics: z.object({
    relativeFluxError: num.nonnegative().lt(0.005),
    relativeChange: num.nonnegative().lt(0.0002),
    iterations: num.int().positive(),
    peakSpeedMs: num.nonnegative(),
    eastKgPerSM: num,
    northKgPerSM: num,
    inletKgPerSM: num.positive(),
  }),
});

export function checkAirflow(snapshot: ReturnType<typeof airflowSnapshot>, raw: unknown) {
  const parsed = Field.safeParse(raw);
  if (!parsed.success) return { reason: 'CFD unavailable or unconverged', field: null };
  const f = parsed.data;
  if (f.snapshotId !== snapshot.snapshotId) return { reason: 'CFD belongs to another snapshot', field: null };
  if (
    Math.abs(f.dxM * f.nx - snapshot.widthM) > 1e-7 ||
    Math.abs(f.dxM * f.ny - snapshot.heightM) > 1e-7 ||
    [f.uMs, f.vMs, f.pressurePa, f.solid].some((a) => a.length !== f.nx * f.ny)
  )
    return { reason: 'Invalid airflow mesh', field: null };
  return { reason: null, field: f };
}
