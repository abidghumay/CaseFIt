import { describe, expect, it } from 'vitest';
import { createSharedIntegrationFixture } from '@casefit/contracts';
import {
  compile,
  simulate,
  humidityRatioFromTRH,
  dewPointFromW,
  type PhysicalLayout,
} from '@casefit/physics';

function isolated(): PhysicalLayout {
  const base = createSharedIntegrationFixture().plan.layout;
  return {
    ...base,
    objects: [],
    cases: [{ ...base.cases[0]!, uaWK: 0, leakageAch: 0 }],
    environment: {
      linings: [{ caseId: 'case-a', capacityJK: 15000, conductanceWK: 5, initialTempK: 283.15 }],
    },
  };
}
function trial(layout: PhysicalLayout, rh = 0.3, dt = 1500, steps = 2) {
  const m = compile(layout);
  return simulate(
    m,
    {
      scenarioId: 'sealed',
      modelVersion: m.modelVersion,
      timestepSeconds: dt,
      seed: 0,
      unsupportedConditions: [],
      provenance: 'stress_test',
      weather: [],
      initialCases: [{ caseId: 'case-a', tempK: 293.15, humidityRatio: humidityRatioFromTRH(293.15, rh) }],
    },
    { mode: 'stress_test', steps, maxStepSeconds: 15 },
  );
}
describe('additional lining and moisture balance', () => {
  it('requires rebuilding serialized legacy state from its original layout', () => {
    const l = isolated();
    l.environment = {};
    const model = structuredClone(compile(l));
    Reflect.deleteProperty(model, 'linings');
    const run = () =>
      simulate(
        model,
        {
          scenarioId: 'legacy',
          modelVersion: model.modelVersion,
          timestepSeconds: 60,
          seed: 0,
          unsupportedConditions: [],
          provenance: 'stress_test',
          weather: [],
        },
        { mode: 'interactive_preview', steps: 2 },
      );
    expect(run).toThrow(/compile/i);
    expect(trial(l).cases['case-a']!.surface).toBeNull();
  });
  it('resolves a two-body thermal transient and conserves heat', () => {
    const a = trial(isolated()).cases['case-a']!;
    // Equal capacities, no losses. Temperature difference decays with tau = C/(2G).
    expect(a.tempK[1]).toBeCloseTo(288.15 + 5 / Math.E, 4);
    expect(a.surface!.tempK[1]).toBeCloseTo(288.15 - 5 / Math.E, 4);
    expect(a.tempK[1]! + a.surface!.tempK[1]!).toBeCloseTo(576.3, 9);
  });
  it('tracks separate case linings in reverse input order without corrupting electrical power', () => {
    const l = isolated();
    l.cases.push({ ...l.cases[0]!, caseId: 'second' });
    l.environment!.linings!.unshift({
      caseId: 'second',
      capacityJK: 15000,
      conductanceWK: 5,
      initialTempK: 303.15,
    });
    l.environment!.lights = [
      { zoneId: 'zone-1', id: 'lamp', xM: 1, yM: 1, heightM: 2, powerW: 20, intensityCd: 10 },
    ];
    const r = trial(l);
    expect(r.electricalJ).toBeCloseTo(30000, 6);
    expect(r.cases['case-a']!.surface!.tempK[1]).toBeCloseTo(288.15 - 5 / Math.E, 4);
    expect(r.cases.second!.surface!.tempK[1]).toBeCloseTo(298.15 + 5 / Math.E, 4);
  });
  it('releases moisture and cools a preloaded lining in a sealed case', () => {
    const l = isolated(),
      lining = l.environment!.linings![0]!;
    lining.initialTempK = 293.15;
    lining.buffer = { kgPerRh: 0.02, responseS: 1800, initialRh: 0.65 };
    const a = trial(l, 0.25).cases['case-a']!;
    expect(a.surface!.tempK[1]).toBeLessThan(293.15);
    expect(a.humidityRatio[1]).toBeGreaterThan(a.humidityRatio[0]!);
    expect(a.surface!.storedKg![1]! + 1.152 * (a.humidityRatio[1]! - a.humidityRatio[0]!)).toBeCloseTo(
      0.013,
      10,
    );
  });
  it('conserves total water and sensible plus vapor energy during adsorption', () => {
    const l = isolated(),
      lining = l.environment!.linings![0]!;
    lining.initialTempK = 293.15;
    lining.buffer = { kgPerRh: 0.02, responseS: 1800, initialRh: 0.25 };
    const a = trial(l, 0.6).cases['case-a']!;
    const deltaWater = 1.152 * (a.humidityRatio[1]! - a.humidityRatio[0]!);
    expect(deltaWater).toBeLessThan(-0.0001);
    expect(a.surface!.storedKg![1]! + deltaWater).toBeCloseTo(0.005, 10);
    expect(15000 * (a.tempK[1]! + a.surface!.tempK[1]! - 586.3) + 2.5e6 * deltaWater).toBeCloseTo(0, 5);
    expect(a.surface!.tempK[1]).toBeGreaterThan(293.15);
  });
  it('flags a cold surface at time zero despite unsaturated bulk air', () => {
    const r = trial(isolated(), 0.7);
    const a = r.cases['case-a']!;
    expect(a.supersaturationDetected).toBe(false);
    expect(a.surface!.firstRiskS).toBe(0);
    expect(a.surface!.minMarginK).toBeCloseTo(-4.36, 1);
    expect(r.validityFlags.indeterminate).toBe(true);
    expect(r.status).toBe('unsupported');
  });
  it('keeps unknown surfaces and dry air dew points unavailable', () => {
    const l = isolated();
    l.environment = {};
    expect(trial(l).cases['case-a']!.surface).toBeNull();
    expect(dewPointFromW(0)).toBeNull();
    expect(dewPointFromW(0.00726)! - 273.15).toBeCloseTo(9.26, 1);
    expect(dewPointFromW(0.00726, 90000)!).toBeLessThan(282);
  });
  it('refuses double counting and unbound lining IDs', () => {
    const l = isolated();
    l.cases[0]!.sorbentBufferFactor = 2;
    l.environment!.linings![0]!.buffer = { kgPerRh: 0.02, responseS: 1800, initialRh: 0.25 };
    expect(() => compile(l)).toThrow(/buffer/i);
    l.environment!.linings![0]!.caseId = 'unknown';
    expect(() => compile(l)).toThrow(/unknown/i);
  });
  it('controls RH at actual room temperature when requested', () => {
    const l = isolated();
    l.zones[0]!.baselineTempK = 303.15;
    l.zones[0]!.baselineHumidityRatio = humidityRatioFromTRH(303.15, 0.5);
    l.environment!.equipment = [
      {
        id: 'unit',
        zoneId: 'zone-1',
        xM: 1,
        yM: 1,
        setpointK: 293.15,
        coolingW: 2000,
        heatingW: 0,
        fanW: 0,
        dryAirKgS: 0.01,
        moistureKgS: 0.001,
        maxDeltaK: 1,
        rhSetpoint: 0.5,
        rhControl: 'local',
      },
    ];
    const actual = trial(l, 0.3, 60).cells['zone-1#0']!;
    expect(actual.humidityRatio[1]!).toBeCloseTo(actual.humidityRatio[0]!, 7);
    l.environment!.equipment![0]!.rhControl = 'setpoint';
    expect(trial(l, 0.3, 60).cells['zone-1#0']!.humidityRatio[1]!).toBeLessThan(
      actual.humidityRatio[1]! - 1e-6,
    );
  });
});
