import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as physics from '@casefit/physics';
import { createAirflow } from '../packages/physics/src/airflow.js';
import { rollingSwing } from '../packages/physics/src/metrics.js';
import { compile, simulate, gallery, galleryInputs, level, type PhysicalLayout } from '@casefit/physics';

const run = (
  layout: PhysicalLayout,
  seconds = 60,
  weather = galleryInputs('A', true).scenario.weather,
  ceiling = 60,
) => {
  const model = compile(layout);
  return simulate(
    model,
    {
      ...galleryInputs('A', true).scenario,
      weather,
      modelVersion: model.modelVersion,
      timestepSeconds: seconds,
      initialCases: [{ caseId: 'case-a', tempK: 293.15, humidityRatio: 0.002 }],
    },
    { mode: 'stress_test', steps: 2, maxStepSeconds: ceiling },
  );
};

it('includes both endpoints for one full day but excludes more distant extremes', () => {
  const values = Float64Array.of(0.4, 0.45, 0.5, 0.55, 0.6);
  expect(rollingSwing(values, 21599)).toBeNull();
  expect(rollingSwing(values, 21600)).toBeCloseTo(0.2, 12);
  expect(rollingSwing(values, 21601)).toBeCloseTo(0.15, 12);
});

it('reuses frozen venue geometry without carrying displaced air into the next placement', () => {
  const { layout } = galleryInputs('A', true);
  const configure = physics.prepareVenue(layout.zones, layout.environment!.cellSizeM);
  const a = configure(layout);
  const other = galleryInputs('B', true).layout;
  const b = configure(other);
  expect(a.faces).toBe(b.faces);
  expect(a.cells[0]!.polygon).toBe(b.cells[0]!.polygon);
  expect(Object.isFrozen(a.cells[0]!.polygon[0])).toBe(true);
  expect(a.cells).not.toBe(b.cells);
  expect(b).toStrictEqual(compile(other));
  expect(a).toStrictEqual(compile(layout));
});

it('clips the last row and column on a clockwise rectangular grid', () => {
  const { layout } = galleryInputs('A', true);
  layout.environment!.cellSizeM = 5;
  layout.zones[0]!.polygonM.reverse();
  const model = compile(layout);
  expect(model.cells.map((c) => c.areaM2)).toEqual([25, 25, 10, 15, 15, 6]);
  expect(model.cells[5]!.polygon).toEqual([
    [10, 5],
    [12, 5],
    [12, 8],
    [10, 8],
    [10, 5],
  ]);
  expect(model.faces).toHaveLength(7);
  expect(model.cases[0]!.contacts).toEqual([{ cell: 1, weight: 1 }]);
});

it('checks the same maximum residual as a full face sweep after flow reuse', () => {
  const { model, scenario } = gallery('A', true);
  const solver = createAirflow(model);
  solver.prepare(0, scenario.weather[0]);
  const y = new Float64Array(model.cells.length);
  for (const temperature of [293.15, 294.1, 307.2, 290.7]) {
    const { flows, faces, maxResidual } = solver.airflow(y.fill(temperature));
    const residual = new Float64Array(y.length);
    for (const { from, to, kgS } of flows) {
      if (from >= 0) residual[from]! -= kgS;
      if (to >= 0) residual[to]! += kgS;
    }
    for (let i = 0; i < faces.count; i++) {
      residual[faces.from[i]!]! -= faces.kgS[i]!;
      residual[faces.to[i]!]! += faces.kgS[i]!;
    }
    expect(maxResidual).toBe(Math.max(...residual.map(Math.abs)));
  }
  expect(solver.stats.distributionReuses).toBeGreaterThan(0);
});

it('refreshes stack flow at each stage and clears inactive ports and face transport at an event', () => {
  const { layout, scenario } = galleryInputs('A', true);
  const schedule = [{ startS: 0, endS: 90, fraction: 1 }];
  const env = layout.environment!;
  for (const item of [...env.vents!, ...env.openings!]) Object.assign(item, { schedule, leakageAreaM2: 0 });
  const model = compile(layout);
  const solver = createAirflow(model);
  const temp = new Float64Array(model.cells.length).fill(293.15);
  solver.prepare(0, scenario.weather[0]);
  const first = solver.airflow(temp);
  const pressure = first.pressurePa[0];
  expect(first.faces.count).toBeGreaterThan(0);
  const second = solver.airflow(temp.fill(303.15));
  expect(second.pressurePa[0]).not.toBe(pressure);
  expect(second.faces).toBe(first.faces);
  solver.prepare(90, scenario.weather[0]);
  const closed = solver.airflow(temp);
  expect(closed.faces.count).toBe(0);
  expect(closed.flows.every((f) => f.kgS === 0)).toBe(true);
  expect(closed.exchanges.every((e) => e.inKgS === 0 && e.outKgS === 0)).toBe(true);
  expect(closed.pressurePa).toEqual([0]);
});

it('damps a fast isolated lining mode even where midpoint step doubling agrees at the wrong value', () => {
  const { layout } = galleryInputs('A', true);
  Object.assign(layout.cases[0]!, { uaWK: 0, leakageAch: 0 });
  layout.environment = {
    linings: [{ caseId: 'case-a', capacityJK: 15000, conductanceWK: 1000, initialTempK: 292.15 }],
  };
  const r = run(layout);
  const a = r.cases['case-a']!;
  expect(r.status).toBe('completed');
  expect(a.tempK[1]! - a.surface!.tempK[1]!).toBeCloseTo(Math.exp(-8), 3);
  expect(a.tempK[1]! + a.surface!.tempK[1]!).toBeCloseTo(585.3, 8);
});

it('splits supply and exhaust symmetrically across a cell boundary', () => {
  const { layout } = galleryInputs('A', false);
  const { vents, openings } = layout.environment!;
  layout.environment = { cellSizeM: 2, vents, openings: [openings![0]!] };
  layout.cases[0]!.uaWK = layout.cases[0]!.leakageAch = 0;
  vents![0]!.supplyTempK = 303.15;
  const r = run(layout, 10);
  expect(r.status).toBe('completed');
  expect(r.cells['zone-1#6']!.tempK[1]).toBeGreaterThan(293.15);
  expect(r.cells['zone-1#12']!.tempK[1]).toBeCloseTo(r.cells['zone-1#6']!.tempK[1]!, 10);
  expect(r.diagnostics.maxDryAirResidualKgS).toBeLessThan(1e-7);
});

it('apportions an off-centre vent by length and conserves door flow on different grids', () => {
  const { layout } = galleryInputs('A', false);
  const { vents, openings } = layout.environment!;
  const main = layout.zones[0]!;
  layout.zones.push({
    ...main,
    zoneId: 'other',
    polygonM: main.polygonM.map((p) => ({ xM: p.xM + 12, yM: p.yM + 1 })),
  });
  vents![0]!.yM = 4.5;
  layout.environment = {
    vents,
    cellSizeM: 2,
    openings: [
      { ...openings![0]!, widthM: 4, toZoneId: 'other' },
      { ...openings![0]!, id: 'outside', xM: 24, zoneId: 'other' },
    ],
  };
  const model = compile(layout);
  expect(model.vents[0]!.ports.map((p) => p.weight)).toEqual([0.25, 0.75]);
  expect(model.openings[0]!.paths.map((p) => p.weight)).toEqual([0.25, 0.25, 0.25, 0.25]);
  const r = run(layout, 10);
  expect(r.status).toBe('completed');
  for (const port of r.diagnostics.finalOpeningFlows) expect(port.outKgS - port.inKgS).toBeCloseTo(0.192, 7);
  expect(r.diagnostics.maxDryAirResidualKgS).toBeLessThan(1e-7);
});

it.each(['site', 'weather'])(
  'withholds thermal validity without solar %s even for closed windows',
  (missing) => {
    const { layout, scenario } = galleryInputs('A', false);
    const { openings, site } = layout.environment!;
    layout.environment = { openings: [openings![1]!], site: missing === 'site' ? undefined : site };
    const r = run(layout, 60, missing === 'weather' ? [] : scenario.weather);
    expect(r.status).toBe('unsupported');
    expect(r.validityFlags.reasons.join(' ')).toMatch(/solar/i);
  },
);
it('does not start another solar day before midnight', () => {
  const { scenario } = galleryInputs('A', true);
  for (const row of scenario.weather.slice(11)) {
    expect([row.dniWm2, row.dhiWm2, row.outdoorTempK]).toEqual([0, 0, 293.15]);
  }
});

it('integrates moving direct sun inside a reporting interval', () => {
  const { layout, scenario } = galleryInputs('A', false);
  const { openings, placements, site } = layout.environment!;
  layout.environment = {
    site: { ...site!, latitude: 0, longitude: 90 },
    placements,
    openings: [
      { ...openings![0]!, widthM: 7, sillM: 0, heightM: 4, openFraction: 0, visibleTransmittance: 1 },
    ],
  };
  scenario.weather.forEach((w) => {
    w.dniWm2 = 500;
    w.dhiWm2 = 0;
  });
  const dose = (h: number) => run(layout, 3600, scenario.weather, h).cases['case-a']!.luxHours!;
  const reference = dose(5);
  expect(reference).toBeGreaterThan(100);
  expect(Math.abs(dose(900) - reference)).toBeLessThan(10);
});

it('reevaluates pressure-driven transport within a step', () => {
  const { layout, scenario } = galleryInputs('A', true);
  layout.environment = { openings: [{ ...layout.environment!.openings![0]!, widthM: 5, heightM: 3 }] };
  scenario.weather.forEach((w) => (w.outdoorTempK = 305));
  const end = (h: number) => run(layout, 60, scenario.weather, h).cells['zone-1#0']!.tempK[1]!;
  expect(Math.abs(end(60) - end(0.5))).toBeLessThan(0.01);
});

it('looks up a late schedule interval without walking the history', () => {
  let reads = 0;
  const schedule = Array.from({ length: 1024 }, (_, i) => ({
    get startS() {
      reads++;
      return 2 * i;
    },
    endS: 2 * i + 1,
    fraction: 0.7,
  }));
  expect(level(schedule, 2046)).toBe(0.7);
  expect(reads).toBeLessThan(25);
  expect(level(schedule, 2047)).toBe(0);
  expect(level(schedule, 0)).toBe(0.7);
});

it('protects compiled inputs and rejects altered derived state at both consumers', () => {
  const { model, scenario } = gallery('A', true);
  expect(Reflect.set(model.cases[0]!.pose!, 'xM', 2)).toBe(false);
  const changed = structuredClone(model);
  changed.cells[0]!.airVolumeM3 = 0.2;
  expect(() => simulate(changed, scenario, { mode: 'stress_test', steps: 2 })).toThrow(/compile/i);
  expect(() =>
    physics.airflowSnapshot(changed, scenario, {
      revision: 1,
      candidateId: 'A',
      planeM: 1,
      effectiveViscosityM2S: 0.02,
    }),
  ).toThrow(/compile/i);
});

it('binds the delivered field to independently pinned bytes', async () => {
  const { snapshot } = gallery('A', true);
  const raw = readFileSync('app/ui/public/airflow/A-open.json', 'utf8').trim();
  const sha = createHash('sha256').update(raw).digest('hex');
  expect(typeof physics.checkAirflowArtifact).toBe('function');
  expect((await physics.checkAirflowArtifact(snapshot, raw, 0.1, sha)).field).toBeTruthy();
  const changed = JSON.parse(raw);
  changed.uMs[50] = -changed.uMs[50] || 0.001;
  expect((await physics.checkAirflowArtifact(snapshot, JSON.stringify(changed), 0.1, sha)).field).toBeNull();
});

it('declines excessive aggregate work before resolving a layout', () => {
  const { layout } = galleryInputs('A', true);
  const lamp = layout.environment!.lights![0]!;
  layout.environment!.lights = Array.from({ length: 600 }, (_, i) => ({ ...lamp, id: 'lamp' + i }));
  layout.cases = Array.from({ length: 500 }, (_, i) => ({ ...layout.cases[0]!, caseId: 'c' + i }));
  layout.environment!.placements = [];
  layout.objects = [];
  expect(() => compile(layout)).toThrow(/budget|limit/i);
});

it('leaves flow diagnostics empty when there is no airflow network', () => {
  const { layout } = galleryInputs('A', true);
  layout.environment = {};
  const r = run(layout);
  expect(r.status).toBe('completed');
  expect(r.diagnostics.finalRoomGaugePa).toEqual([]);
  expect(r.diagnostics.finalOpeningFlows).toEqual([]);
});

it('stops when the execution budget has elapsed', () => {
  const { model, scenario } = gallery('A', true);
  const r = simulate(model, scenario, { mode: 'stress_test', steps: 97, timeoutMs: 0.000001 });
  expect(r.status).toBe('unsupported');
  expect(r.validityFlags.reasons.join(' ')).toMatch(/deadline/i);
  expect(r.coverage.samples).toBe(0);
  expect(r.diagnostics.finalRoomGaugePa).toEqual([]);
  expect(r.diagnostics.finalOpeningFlows).toEqual([]);
  expect(r.electricalJ).toBeNull();
});

it('requires a complete supporting solar input only when a gain is requested', () => {
  const { layout } = galleryInputs('A', false);
  const north = layout.environment!.openings![1]!;
  layout.environment = { openings: [{ ...north, solarGainFraction: 0 }] };
  expect(run(layout, 60, []).status).toBe('completed');
});
