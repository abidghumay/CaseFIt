import { expect, it } from 'vitest';
import { compile } from '../packages/physics/src/compiler.js';
import { galleryInputs } from '../packages/physics/src/gallery.js';
import { galleryTrials } from '../packages/physics/src/robustness.js';
import { simulate, simulateStudy } from '../packages/physics/src/simulator.js';
import {
  humidityRatioFromTRH,
  isSupersaturated,
  relativeHumidityFromTW,
} from '../packages/physics/src/psychrometrics.js';

it('screens room humidity exactly at the saturation threshold across pressures', () => {
  for (const pressure of [50000, 101325, 120000]) {
    for (const temp of [173, 224.99, 273.15, 292, 292.999999, 310.15, 330, 373]) {
      for (const rh of [0, 0.5, 1, 1 + 0.99e-9, 1 + 1e-9, 1 + 1.01e-9, 1.2]) {
        const w = humidityRatioFromTRH(temp, rh, pressure);
        expect(isSupersaturated(temp, w, pressure)).toBe(relativeHumidityFromTW(temp, w, pressure) > 1 + 1e-9);
      }
    }
  }
});

it('detects a temporary room risk even when both reporting samples are dry', () => {
  const { layout, scenario } = galleryInputs('A', true);
  layout.environment = {
    cellSizeM: 2,
    mixingKgPerM2S: 0,
    sources: [-4000, 4000].map((sensibleW, i) => ({
      id: 'pulse-' + i,
      zoneId: 'zone-1',
      xM: 1,
      yM: 1,
      sensibleW,
      moistureKgS: 0,
      schedule: [{ startS: i * 60, endS: (i + 1) * 60, fraction: 1 }],
    })),
  };
  const model = compile(layout);
  const full = simulate(model, scenario, { mode: 'stress_test', steps: 2 });
  const room = full.cells['zone-1#0']!;
  expect(room.rhFraction).toHaveLength(2);
  expect(Math.max(...room.rhFraction)).toBeLessThan(1);
  expect(room.rhRange.max).toBeGreaterThan(1);
  expect(full.status).toBe('unsupported');
  expect(simulateStudy(model, scenario, 2)).toStrictEqual({ ...full, cells: {} });
});

it.each(['normal', 'cold', 'saturated room'] as const)(
  'omits only cell reports while preserving all case results and warnings for %s',
  (condition) => {
    const { layout, scenario } = galleryTrials(true).find(
      (t) => t.stress === (condition === 'cold' ? 'cold' : 'normal'),
    )!;
    if (condition === 'saturated room') layout.zones[0]!.baselineHumidityRatio = 0.018;
    const model = compile(layout);
    const full = simulate(model, scenario, { mode: 'stress_test', steps: 97 });
    expect(Object.keys(full.cells)).toHaveLength(model.cells.length);
    if (condition === 'saturated room')
      expect(full.validityFlags.reasons.some((r) => r.startsWith('Supersaturation at zone-1#'))).toBe(true);
    if (condition === 'cold') expect(full.cases['case-a']!.surface!.firstRiskS).toBe(0);
    if (condition === 'normal') expect(full.status).toBe('completed');
    expect(simulateStudy(model, scenario, 97)).toStrictEqual({ ...full, cells: {} });
  },
);
