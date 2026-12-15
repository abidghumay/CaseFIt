import { computeCanonicalHash } from '@casefit/contracts';
import { requireCompiled, type PhysicsModel } from './compiler.js';
import { scenarioBudget } from './budget.js';
import { invalid, level, parse, ScenarioSchema, type PhysicalScenario } from './inputs.js';
import { RHO } from './airflow.js';
import { z } from 'zod';

// v1 supports a forced-flow slice with a west supply and pressure outlets.
// Refuse unsupported geometry rather than silently idealizing another room.
export function airflowSnapshot(
  model: PhysicsModel,
  scenario: PhysicalScenario,
  options: { revision: number; candidateId: string; planeM: number; effectiveViscosityM2S: number },
) {
  requireCompiled(model);
  scenarioBudget(scenario);
  parse(ScenarioSchema, scenario);
  if (scenario.modelVersion !== model.modelVersion) invalid('Scenario model version mismatch');
  if (scenario.unsupportedConditions.length) invalid('Unsupported CFD scenario');
  if (!Number.isSafeInteger(options.revision) || options.revision < 0 || !options.candidateId?.trim())
    invalid('Invalid CFD revision or candidate');
  if (model.zones.length !== 1) invalid('CFD v1 needs one room');
  const r = model.zones[0]!;
  const x = Math.max(...r.polygonM.map((p) => p.xM)),
    y = Math.max(...r.polygonM.map((p) => p.yM));
  if (!r.polygonM.every((p) => p.xM >= 0 && p.yM >= 0) || Math.abs(r.floorAreaM2 - x * y) > 1e-7)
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
  const speedMs = (v.kgDryPerS * level(v.schedule, 0)) / (RHO * v.widthM * v.heightM);
  if (!(speedMs > 0 && Number.isFinite(speedMs))) invalid('CFD needs an active supply at time zero');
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
    p && planeM > p.baseM && planeM < p.baseM + p.heightM ? [Object.freeze({ ...p })] : [],
  );
  const data = {
    schema: 'casefit.airflow.v1',
    candidateId: options.candidateId,
    revision: options.revision,
    planeM,
    effectiveViscosityM2S,
    geometryInput: model.inputHash,
    scenarioId: scenario.scenarioId,
    scenarioHash: computeCanonicalHash(scenario),
    timeS: 0,
    widthM: x,
    heightM: y,
    speedMs,
    west: Object.freeze({ centreM: v.yM, widthM: v.widthM }),
    east: Object.freeze({ centreM: east.yM, widthM: east.widthM }),
    north: north ? Object.freeze({ centreM: north.xM, widthM: north.widthM }) : null,
    obstacles: Object.freeze(obstacles),
  };
  return Object.freeze({ ...data, snapshotId: computeCanonicalHash(data) });
}

const num = z.number().finite();
type Snapshot = ReturnType<typeof airflowSnapshot>;
const Header = z.object({
  snapshotId: z.string(),
  solver: z.literal('D2Q9-BGK-2'),
  status: z.literal('completed'),
  dxM: num.positive(),
  nx: num.int().min(8),
  ny: num.int().min(8),
  diagnostics: z.object({
    relativeFluxError: num.nonnegative().lt(0.005),
    relativeChange: num.nonnegative().lt(0.0002),
    iterations: num.int().min(400).max(100000).multipleOf(200),
    peakSpeedMs: num.positive(),
    meanSpeedMs: num.positive(),
    relaxationTime: num.min(0.52).max(1.95),
    inletGain: num.gt(0.8).lt(1.2),
    relativeInletError: num.nonnegative().lt(0.0001),
    targetInletKgPerSM: num.positive(),
    westWidthM: num.positive(),
    eastWidthM: num.positive(),
    northWidthM: num.nonnegative(),
    eastKgPerSM: num,
    northKgPerSM: num,
    inletKgPerSM: num.positive(),
  }),
});

type Mesh = z.infer<typeof Header>;

// Use the runner's half-open, local-coordinate mask. Restrict the work to
// each rectangle's bounding box and check overlap before accepting a field.
function expectedMask(snapshot: Snapshot, { nx, ny, dxM: dx }: Mesh) {
  const mask = new Uint8Array(nx * ny);
  const eps = dx * 1e-9;
  for (const b of snapshot.obstacles) {
    const deg = ((b.rotationDeg % 180) + 180) % 180;
    const angle = ((deg % 90) * Math.PI) / 180;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const a = (deg >= 90 ? b.depthM : b.widthM) / 2;
    const d = (deg >= 90 ? b.widthM : b.depthM) / 2;
    const rx = c * a + s * d,
      ry = s * a + c * d;
    let count = 0;
    for (let j = Math.max(0, Math.floor((b.yM - ry) / dx)); j < ny && j * dx < b.yM + ry; j++) {
      const y = (j + 0.5) * dx - b.yM;
      for (let i = Math.max(0, Math.floor((b.xM - rx) / dx)); i < nx && i * dx < b.xM + rx; i++) {
        const x = (i + 0.5) * dx - b.xM;
        const u = c * x + s * y,
          v = c * y - s * x;
        if (u < -a - eps || u >= a - eps || v < -d - eps || v >= d - eps) continue;
        if (!i || !j || i === nx - 1 || j === ny - 1 || mask[j * nx + i]) return null;
        mask[j * nx + i] = 1;
        count++;
      }
    }
    if (!count) return null;
  }
  return mask;
}

function diagnosticsMatch(s: Snapshot, { diagnostics: d, dxM }: Mesh) {
  const inlet = d.inletKgPerSM,
    target = RHO * s.speedMs * s.west.widthM;
  const outlet = d.eastKgPerSM + d.northKgPerSM;
  const tau = 0.5 + (3 * s.effectiveViscosityM2S) / (dxM * (s.speedMs / 0.045));
  return (
    outlet > 0 &&
    (s.north !== null || d.northKgPerSM === 0) &&
    Math.abs(d.westWidthM - s.west.widthM) < 1e-8 &&
    Math.abs(d.eastWidthM - s.east.widthM) < 1e-8 &&
    Math.abs(d.northWidthM - (s.north?.widthM ?? 0)) < 1e-8 &&
    Math.abs(d.relaxationTime - tau) < 1e-10 &&
    Math.abs(d.targetInletKgPerSM / target - 1) < 1e-10 &&
    Math.abs(Math.abs(inlet - target) / target - d.relativeInletError) < 1e-10 &&
    Math.abs(Math.abs(inlet - outlet) / inlet - d.relativeFluxError) < 1e-10
  );
}

export function checkAirflow(snapshot: Snapshot, raw: unknown, requestedDxM?: number) {
  if (!raw || typeof raw !== 'object') return { reason: 'CFD unavailable', field: null };
  const data = raw as Record<string, unknown>;
  if (data.snapshotId !== snapshot.snapshotId)
    return { reason: 'CFD belongs to another snapshot', field: null };
  const { snapshotId, ...body } = snapshot;
  if (computeCanonicalHash(body) !== snapshotId) return { reason: 'Changed CFD snapshot', field: null };
  const parsed = Header.safeParse(data);
  if (!parsed.success) return { reason: 'CFD unavailable or unconverged', field: null };
  const f = parsed.data;
  const n = f.nx * f.ny;
  if (
    n > 50000 ||
    (requestedDxM !== undefined && requestedDxM !== f.dxM) ||
    Math.abs(f.dxM * f.nx - snapshot.widthM) > 1e-7 ||
    Math.abs(f.dxM * f.ny - snapshot.heightM) > 1e-7
  )
    return { reason: 'Invalid airflow mesh', field: null };
  const bad = { reason: 'Inconsistent airflow field', field: null };
  if (!diagnosticsMatch(snapshot, f)) return bad;
  const { uMs, vMs, pressurePa, solid } = data;
  if (
    !Array.isArray(uMs) ||
    !Array.isArray(vMs) ||
    !Array.isArray(pressurePa) ||
    !Array.isArray(solid) ||
    [uMs, vMs, pressurePa, solid].some((a) => a.length !== n)
  )
    return bad;
  const mask = expectedMask(snapshot, f);
  if (!mask) return bad;
  const scale = snapshot.speedMs / 0.045,
    d = f.diagnostics;
  let peak = 0,
    sum = 0,
    fluid = 0;
  for (let i = 0; i < n; i++) {
    const u = uMs[i],
      v = vMs[i],
      p = pressurePa[i];
    if (!Number.isFinite(u) || !Number.isFinite(v) || !Number.isFinite(p) || solid[i] !== Boolean(mask[i]))
      return bad;
    if (mask[i]) {
      if (u !== 0 || v !== 0 || p !== 0) return bad;
      continue;
    }
    const rho = 1 + (3 * p) / (RHO * scale ** 2);
    if (!(rho > 0.8 && rho < 1.2)) return bad;
    if (i % f.nx === 0) {
      const y = Math.floor(i / f.nx) * f.dxM;
      const { centreM, widthM } = snapshot.west;
      const span = Math.min(y + f.dxM, centreM + widthM / 2) - Math.max(y, centreM - widthM / 2);
      if (
        span > 1e-10 * f.dxM &&
        (v !== 0 || Math.abs(u * rho - (snapshot.speedMs * d.inletGain * span) / f.dxM) > 1e-6)
      )
        return bad;
    }
    const speed = Math.sqrt(u * u + v * v);
    peak = Math.max(peak, speed);
    sum += speed;
    fluid++;
  }
  // Velocity components are rounded to six places in the file.
  if (
    !fluid ||
    !peak ||
    peak > 0.16 * scale + 8e-7 ||
    Math.abs(peak - d.peakSpeedMs) > 8e-7 ||
    Math.abs(sum / fluid - d.meanSpeedMs) > 8e-7
  )
    return bad;
  return {
    reason: null,
    field: {
      ...f,
      uMs: uMs.slice() as number[],
      vMs: vMs.slice() as number[],
      pressurePa: pressurePa.slice() as number[],
      solid: solid.slice() as boolean[],
    },
  };
}

// The caller supplies a pin from a trusted build or authenticated job record.
// Structural validation alone cannot establish where a result came from.
export async function checkAirflowArtifact(
  snapshot: Snapshot,
  raw: string,
  dxM: number,
  pinnedSha256: string,
) {
  const unavailable = { field: null, reason: 'Unverified CFD artifact' };
  if (typeof raw !== 'string' || raw.length > 4 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(pinnedSha256))
    return unavailable;
  const runtime = globalThis as unknown as {
    crypto?: { subtle?: { digest(name: string, data: Uint8Array): Promise<ArrayBuffer> } };
    TextEncoder: new () => { encode(value: string): Uint8Array };
  };
  if (!runtime.crypto?.subtle) return unavailable;
  const bytes = new runtime.TextEncoder().encode(raw.trim());
  if (bytes.length > 4 * 1024 * 1024) return unavailable;
  const hash = new Uint8Array(await runtime.crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, (x) => x.toString(16).padStart(2, '0')).join('') !== pinnedSha256) return unavailable;
  try {
    return checkAirflow(snapshot, JSON.parse(raw), dxM);
  } catch {
    return unavailable;
  }
}
