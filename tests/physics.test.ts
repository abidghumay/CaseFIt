import { describe, it, expect } from 'vitest';
import { createSharedIntegrationFixture as fixture } from '@casefit/contracts';
import {
  compile,
  simulate,
  prepareVenue,
  humidityRatioFromTRH as humidity,
  type PhysicalLayout,
  type PhysicalScenario,
} from '@casefit/physics';

function layout(): PhysicalLayout {
  const l = fixture().plan.layout;
  l.cases = l.cases.slice(0, 1);
  l.cases[0]!.leakageAch = 0.3 / 24;
  l.zones[0]!.baselineHumidityRatio = humidity(293.15, 0.65);
  return { ...l, environment: { rooms: [{ zoneId: 'zone-1', prescribed: true }] } };
}
function run(l: PhysicalLayout, overrides: Partial<PhysicalScenario> = {}, steps = 97, maxStepSeconds = 60) {
  const model = compile(l);
  return simulate(
    model,
    {
      scenarioId: 'check',
      provenance: 'representative_synthetic',
      weather: [],
      timestepSeconds: 3600,
      modelVersion: model.modelVersion,
      seed: 1,
      unsupportedConditions: [],
      initialCases: [{ caseId: 'case-a', tempK: 293.15, humidityRatio: humidity(293.15, 0.5) }],
      ...overrides,
    },
    { mode: 'full_assessment', steps, maxStepSeconds },
  );
}
const pose = { caseId: 'case-a', xM: 6, yM: 4, widthM: 1.4, depthM: 1, heightM: 1.2 };
const pos = { zoneId: 'zone-1', xM: 1, yM: 2 };
const weather = [0, 3600].map((t) => ({
  timestamp: new Date(t * 1000).toISOString(),
  outdoorTempK: 293.15,
  dewPointK: 281,
  dniWm2: 0,
  dhiWm2: 0,
  windSpeedMs: 0,
}));
const windowPort = {
  ...pos,
  xM: 0,
  id: 'w',
  widthM: 1,
  heightM: 1,
  sillM: 1,
  normalDeg: 180,
  discharge: 0.6,
  leakageAreaM2: 0,
  openFraction: 1,
};
const vents = [
  {
    ...pos,
    widthM: 1,
    heightM: 1,
    baseM: 0,
    id: 'in',
    kgDryPerS: 0.3,
    direction: 'supply' as const,
    supplyTempK: 293.15,
    supplyHumidityRatio: 0.008,
  },
  {
    ...pos,
    widthM: 1,
    heightM: 1,
    baseM: 0,
    id: 'out',
    xM: 11,
    kgDryPerS: 0.5,
    direction: 'extract' as const,
  },
];

describe('independent environmental checks', () => {
  it('reuses diffuse light between events and updates at weather and source boundaries', () => {
    const l = layout();
    l.environment!.placements = [pose];
    l.environment!.openings = [
      { ...windowPort, visibleTransmittance: 0.5, diffuseFactor: 0.1, solarGainFraction: 0 },
    ];
    l.environment!.site = { latitude: 0, longitude: 0, northDeg: 90, beamLmW: 100, diffuseLmW: 100 };
    l.environment!.sources = [
      {
        ...pos,
        id: 'people',
        sensibleW: 150,
        moistureKgS: 0,
        schedule: [{ startS: 240, endS: 480, fraction: 1 }],
      },
    ];
    const sky = [0, 1800, 3600].map((t, i) => ({
      ...weather[0]!,
      timestamp: new Date(t * 1000).toISOString(),
      dhiWm2: 10 * (i + 1),
    }));
    const r = run(l, { weather: sky, timestepSeconds: 900 }, 5);
    expect(r.status).toBe('completed');
    const a = r.cases['case-a']!;
    expect(Array.from(a.illuminanceLux!)).toEqual([50, 50, 100, 100, 150]);
    expect(a.luxHours).toBeCloseTo(75, 8);
    expect(r.diagnostics.lightingUpdates).toBe(5);
    sky[1]!.dniWm2 = 10;
    const beam = run(l, { weather: sky, timestepSeconds: 900 }, 5);
    expect(beam.diagnostics.lightingUpdates).toBeGreaterThan(5);
  });
  it('reproduces a controlled case crossing missed by a one-day preview', () => {
    const l = layout(),
      s = run(l),
      a = s.cases['case-a']!;
    expect(s.status).toBe('completed');
    expect(a.rhFraction[24]).toBeCloseTo(0.539, 4);
    expect(a.rhFraction[32]).toBeLessThan(0.55);
    expect(a.rhFraction[33]).toBeGreaterThan(0.55);
    expect(a.rhFraction[96]).toBeCloseTo(0.6049, 4);
    expect(a.rollingDayRhSwing).toBeCloseTo(0.039, 4);
    l.cases[0]!.leakageAch = 0;
    expect(run(l).cases['case-a']!.rhFraction[96]).toBeCloseTo(0.5, 8);
  });
  it('conserves energy and water despite unequal capacities', () => {
    const l = layout();
    l.environment = {};
    l.cases[0]!.leakageAch = 0.8;
    const r = run(l, { initialCases: [{ caseId: 'case-a', humidityRatio: 0.005, tempK: 301 }] }, 3);
    expect(r.status).toBe('completed');
    const z = r.cells['zone-1#0']!,
      c = r.cases['case-a']!;
    expect((z.tempK[2]! - 293.15) * 384 * 1.2 * 1006 + (c.tempK[2]! - 301) * 15000).toBeCloseTo(0, 5);
    expect(
      (z.humidityRatio[2]! - l.zones[0]!.baselineHumidityRatio) * 384 + (c.humidityRatio[2]! - 0.005) * 0.96,
    ).toBeCloseTo(0, 10);
  });
  it('converges to an isolated thermal step response as step shrinks', () => {
    const l = layout(),
      c = l.cases[0]!;
    c.leakageAch = 0;
    c.uaWK = 50;
    const exact = 293.15 + 10 / Math.E,
      model = compile(l);
    const errors = [60, 30, 15].map((maxStepSeconds) =>
      Math.abs(
        exact -
          simulate(
            model,
            {
              scenarioId: 'thermal',
              provenance: 'stress_test',
              weather: [],
              timestepSeconds: 300,
              modelVersion: model.modelVersion,
              seed: 0,
              unsupportedConditions: [],
              initialCases: [{ caseId: 'case-a', tempK: 303.15, humidityRatio: 0.005 }],
            },
            { mode: 'stress_test', steps: 2, maxStepSeconds, toleranceK: 1 },
          ).cases['case-a']!.tempK[1]!,
      ),
    );
    expect(errors[0]! / errors[1]!).toBeGreaterThan(3.5);
    expect(errors[1]! / errors[2]!).toBeGreaterThan(3.5);
  });
  it('flags saturation without clipping', () => {
    const s = run(layout(), { initialCases: [{ caseId: 'case-a', tempK: 293.15, humidityRatio: 0.02 }] }, 2);
    expect(s.validityFlags.indeterminate).toBe(true);
    expect(s.cases['case-a']!.rhRange.max).toBeGreaterThan(1);
  });
  it('excludes rejected steps and aligns to lamp switching between outputs', () => {
    const l = layout();
    l.environment = {
      ...l.environment,
      placements: [pose],
      lights: [
        {
          id: 'lamp',
          ...pos,
          xM: 6,
          yM: 4,
          heightM: 3.2,
          intensityCd: 320,
          powerW: 60,
          schedule: [{ startS: 17, endS: 1817, fraction: 1 }],
        },
      ],
    };
    const result = run(l, {}, 2);
    expect(result.cases['case-a']!.luxHours).toBeCloseTo(40, 6);
    expect(result.electricalJ).toBeCloseTo(108000, 5);
  });
  it('caps HVAC cooling and accounts for efficiency', () => {
    const l = layout();
    l.environment = {
      equipment: [
        {
          ...pos,
          id: 'a',
          setpointK: 280,
          coolingW: 500,
          heatingW: 0,
          dryAirKgS: 1,
          maxDeltaK: 15,
          cop: 2,
          fanW: 0,
        },
      ],
    };
    const r = run(l, { timestepSeconds: 60 }, 2);
    expect(r.electricalJ).toBeCloseTo(15000, 5);
    expect(r.cells['zone-1#0']!.tempK[1]).toBeLessThan(293.15);
  });
});

describe('geometry and airflow', () => {
  it('keeps 24 cells internal, conserves area and restores A after moving to B', () => {
    const l = layout(),
      prepare = prepareVenue(l.zones, 2);
    l.environment = { cellSizeM: 2, placements: [pose] };
    const a = prepare(l);
    expect(a.zones).toHaveLength(1);
    expect(a.cells).toHaveLength(24);
    expect(a.cells.reduce((sum, c) => sum + c.airVolumeM3, 0)).toBeCloseTo(384 - 1.4 * 1.2, 8);
    expect(a.cases[0]!.contacts).toHaveLength(4);
    for (const contact of a.cases[0]!.contacts) expect(contact.weight).toBeCloseTo(0.25);
    const b = prepare({ ...l, environment: { ...l.environment, placements: [{ ...pose, yM: 1.5 }] } });
    expect(b.cases[0]!.contacts).toHaveLength(2);
    expect(a.inputHash).not.toBe(b.inputHash);
    expect(prepare(l)).toEqual(a);
    expect(() => compile({ ...l, environment: { placements: [{ ...pose, xM: 0 }] } })).toThrow();
  });
  it('does not bridge a gap in a U-shaped room', () => {
    const l = layout();
    l.environment = { cellSizeM: 4 };
    l.zones[0]!.polygonM = [
      [0, 0],
      [4, 0],
      [4, 8],
      [3, 8],
      [3, 2],
      [1, 2],
      [1, 8],
      [0, 8],
    ].map((p) => ({ xM: p[0]!, yM: p[1]! }));
    const m = compile(l);
    expect(m.cells).toHaveLength(3);
    expect(m.faces).toHaveLength(2);
    expect(m.zones[0]!.floorAreaM2).toBe(20);
  });
  it('balances HVAC through a window and flags a sealed room', () => {
    const l = layout();
    l.environment = { cellSizeM: 2, vents, openings: [windowPort] };
    const r = run(l, { weather, timestepSeconds: 60 }, 2);
    expect(r.status).toBe('completed');
    const f = r.diagnostics.finalOpeningFlows[0]!;
    expect(f.inKgS - f.outKgS).toBeCloseTo(0.2, 6);
    expect(r.diagnostics.maxDryAirResidualKgS).toBeLessThan(1e-7);
    l.environment.openings = [{ ...windowPort, openFraction: 0 }];
    const failed = run(l, { weather }, 2);
    expect(failed.status).toBe('unsupported');
    expect(failed.validityFlags.reasons[0]).toMatch(/sealed/);
  });
  it('reuses the cell flow while updating both window streams and retaining the initial reading', () => {
    const l = layout();
    l.environment = { ...l.environment, cellSizeM: 2, vents, openings: [windowPort] };
    const changing = [0, 60, 120].map((t) => ({
      ...weather[0]!,
      timestamp: new Date(t * 1000).toISOString(),
      outdoorTempK: t ? 303.15 : 293.15,
    }));
    const r = run(l, { weather: changing, timestepSeconds: 60 }, 3);
    expect(r.status).toBe('completed');
    const d = r.diagnostics;
    expect(d.distributionReuses).toBeGreaterThan(0);
    expect(d.initialOpeningFlows[0]!.outKgS).toBe(0);
    const last = d.finalOpeningFlows[0]!;
    expect(last.outKgS).toBeGreaterThan(0);
    expect(last.inKgS - last.outKgS).toBeCloseTo(0.2, 7);
    expect(d.maxDryAirResidualKgS).toBeLessThan(1e-7);
  });
  it('recomputes the internal flow when a vent schedule changes the cell sources', () => {
    const l = layout();
    const supply = { ...vents[0]!, schedule: [{ startS: 0, endS: 90, fraction: 1 }] };
    // Moving the supply off the window cell changes the required internal flow.
    l.environment = {
      ...l.environment,
      cellSizeM: 2,
      vents: [{ ...supply, xM: 5 }, vents[1]!],
      openings: [windowPort],
    };
    const r = run(l, { weather, timestepSeconds: 60 }, 4);
    expect(r.status).toBe('completed');
    const d = r.diagnostics;
    expect(d.distributionSolves).toBeGreaterThanOrEqual(2);
    expect(d.initialOpeningFlows[0]!.inKgS).toBeCloseTo(0.2, 7);
    expect(d.finalOpeningFlows[0]!.inKgS).toBeCloseTo(0.5, 7);
    expect(d.maxDryAirResidualKgS).toBeLessThan(1e-7);
  });
  it('keeps the last balanced reading when a scheduled window closure seals the room', () => {
    const l = layout();
    l.environment = {
      cellSizeM: 2,
      vents,
      openings: [{ ...windowPort, schedule: [{ startS: 0, endS: 90, fraction: 1 }] }],
    };
    const r = run(l, { weather, timestepSeconds: 60 }, 4);
    expect(r.status).toBe('unsupported');
    expect(r.validityFlags.reasons.join(' ')).toMatch(/sealed/);
    expect(r.coverage.samples).toBe(2);
    expect(r.diagnostics.finalOpeningFlows[0]!.inKgS).toBeCloseTo(0.2, 7);
  });
  it('has two streams at zero net flow when indoor and outdoor temperatures differ', () => {
    const l = layout();
    l.environment = { openings: [windowPort] };
    const r = run(l, { weather: weather.map((w) => ({ ...w, outdoorTempK: 300 })), timestepSeconds: 60 }, 2);
    const f = r.diagnostics.finalOpeningFlows[0]!;
    expect(f.inKgS).toBeGreaterThan(0);
    expect(f.inKgS).toBeCloseTo(f.outKgS, 6);
  });
});
describe('handoff checks', () => {
  it('computes only the covered part of the display with explicit transmission', () => {
    const l = layout(),
      obj = l.objects[0]!;
    obj.assignedCaseId = 'case-a';
    obj.displayInterval = { start: '2026-01-01T00:15:00Z', end: '2026-01-01T00:45:00Z' };
    l.environment = {
      placements: [pose],
      lights: [{ id: 'lamp', ...pos, xM: 6, yM: 4, heightM: 3.2, intensityCd: 320, powerW: 0 }],
      objectLight: [{ objectId: obj.objectId, transmission: 0.5 }],
    };
    const r = run(l, { startUtc: '2026-01-01T00:00:00Z' }, 2);
    expect(r.objects[obj.objectId]!.luxHours).toBeCloseTo(20);
    expect(run(l, { startUtc: '2026-01-01T00:30:00Z' }, 2).objects[obj.objectId]!.luxHours).toBeNull();
  });
  it('separates closed rooms and conserves water through an internal door', () => {
    const l = layout();
    const z = l.zones[0]!;
    l.cases = [];
    l.zones.push({
      ...z,
      zoneId: 'annex',
      baselineHumidityRatio: 0.004,
      baselineTempK: 297.15,
      polygonM: z.polygonM.map((p) => ({ ...p, xM: p.xM + 12 })),
    });
    l.environment = {};
    const runOnce = () => run(l, { initialCases: [], timestepSeconds: 60 }, 2);
    expect(runOnce().cells['annex#0']!.humidityRatio[1]).toBe(0.004);
    l.environment.openings = [{ ...windowPort, xM: 12, normalDeg: 0, toZoneId: 'annex' }];
    const r = runOnce();
    expect(r.status).toBe('completed');
    const a = r.cells['annex#0']!.humidityRatio[1]!;
    expect(a).toBeGreaterThan(0.004);
    expect(a + r.cells['zone-1#0']!.humidityRatio[1]!).toBeCloseTo(0.004 + z.baselineHumidityRatio, 9);
  });
  it('rejects misplaced ports and case footprints across a wall', () => {
    const l = layout();
    expect(() => compile({ ...l, environment: { openings: [{ ...windowPort, xM: 5 }] } })).toThrow(/wall/);
    expect(() => compile({ ...l, environment: { placements: [{ ...pose, yM: 0.1 }] } })).toThrow(/boundary/);
  });
  it('reverses wind and responds to an HVAC outage without mutating the model', async () => {
    const { gallery } = await import('@casefit/physics');
    const { model, scenario } = gallery('A', true);
    const options = { mode: 'interactive_preview' as const, steps: 2 };
    const l = layout();
    const openings = [
      { ...windowPort, windCoefficient: 0.4 },
      { ...windowPort, windCoefficient: 0.4, xM: 12, id: 'other', normalDeg: 0 },
    ];
    l.environment = { site: model.env.site, openings };
    const wind = (windFromDeg: number) =>
      run(l, { weather: weather.map((w) => ({ ...w, windSpeedMs: 1, windFromDeg })), timestepSeconds: 10 }, 2)
        .diagnostics.initialOpeningFlows[0]!;
    expect(wind(270).inKgS).toBeGreaterThan(0);
    expect(wind(90).outKgS).toBeGreaterThan(0);
    const outage = gallery('A', true, true);
    options.steps = 41;
    const before = simulate(model, scenario, options);
    const after = simulate(outage.model, outage.scenario, options);
    expect(after.cases['case-a']!.tempRangeK.max).toBeGreaterThan(before.cases['case-a']!.tempRangeK.max);
    expect(simulate(model, scenario, options)).toEqual(before);
  });
});

it('keeps thermal solar gain independent of missing photometry', () => {
  const l = layout();
  l.environment = {
    openings: [{ ...windowPort, openFraction: 0, solarGainFraction: 0.6 }],
    site: { latitude: 0, longitude: 0, northDeg: 90, beamLmW: 100, diffuseLmW: 110 },
    placements: [pose],
  };
  const result = run(l, { weather: weather.map((w) => ({ ...w, dhiWm2: 100 })), timestepSeconds: 60 }, 2);
  expect(result.cells['zone-1#0']!.tempK[1]).toBeGreaterThan(293.15);
  expect(result.cases['case-a']!.luxHours).toBeNull();
});

it('does not publish fabricated samples when initial airflow is impossible', () => {
  const l = layout();
  l.environment = { vents };
  const result = run(l, {}, 2);
  expect(result.status).toBe('unsupported');
  expect(result.timestampsS).toHaveLength(0);
  expect(result.cases).toEqual({});
  expect(result.cells).toEqual({});
  expect(result.electricalJ).toBeNull();
});
