import { expect, it, vi } from 'vitest';
import { getPosition } from 'suncalc';
import { compile } from '../packages/physics/src/compiler.js';
import { galleryInputs } from '../packages/physics/src/gallery.js';
import { createLighting } from '../packages/physics/src/lighting.js';
import { simulate } from '../packages/physics/src/simulator.js';

vi.mock('suncalc', { spy: true });

const noon = Date.UTC(2026, 11, 14, 6);
const minute = 60000;
const sky = {
  timestamp: '2026-12-14T06:00:00Z',
  outdoorTempK: 300,
  dewPointK: 289,
  dniWm2: 500,
  dhiWm2: 60,
  windSpeedMs: 0,
};

it('keeps all open-gallery reporting samples without solving the sun position at every stage', () => {
  const { layout, scenario } = galleryInputs('A', true);
  const model = compile(layout);
  vi.mocked(getPosition).mockClear();
  const result = simulate(model, scenario, { mode: 'interactive_preview', steps: 97 });
  expect(result.status).toBe('completed');
  expect(result.coverage.samples).toBe(97);
  expect(Object.keys(result.cells)).toHaveLength(model.cells.length);
  expect(result.diagnostics.lightingUpdates).toBeGreaterThan(1000);
  const calls = vi.mocked(getPosition).mock.calls.length;
  expect(calls).toBeGreaterThan(0);
  expect(calls).toBeLessThan(100);
});

it('skips sunlight calculations only within ten minutes of a measured back-facing direction', () => {
  const m = compile(galleryInputs('A', true).layout);
  const light = createLighting(m);
  const heat = new Float64Array(m.cells.length);
  vi.mocked(getPosition).mockClear();
  const dark = light(0, noon, { ...sky, dniWm2: 0 }, heat);
  expect(dark.lux[0]).toBeGreaterThan(0);
  expect(getPosition).not.toHaveBeenCalled();
  const before = light(0, noon, sky, heat).lux[0]!;
  const on = light(4 * 3600, noon + 5 * minute, { ...sky, dhiWm2: 80 }, heat);
  expect(on.power).toBe(42);
  expect(on.lux[0]).toBeGreaterThan(before);
  light(0, noon - 4 * minute, sky, heat);
  light(0, noon + 10 * minute, sky, heat);
  expect(getPosition).toHaveBeenCalledTimes(1);
  light(0, noon + 10 * minute + 1, sky, heat);
  expect(getPosition).toHaveBeenCalledTimes(2);
  expect(light(0, noon, undefined, heat).lux[0]).toBeNull();
});

it('rechecks an east window close to grazing incidence when a trial step moves backward', () => {
  const { layout } = galleryInputs('A', true);
  layout.environment!.openings![0]!.solarGainFraction = 0.5;
  const m = compile(layout);
  const light = createLighting(m);
  function watts(at: number) {
    const heat = new Float64Array(m.cells.length);
    light(0, at, { ...sky, dhiWm2: 0 }, heat);
    return heat.reduce((a, b) => a + b, 0);
  }
  expect(watts(noon)).toBe(0);
  expect(watts(noon - 10 * minute)).toBeGreaterThan(0);
});

it('keeps evaluating a sunlit window that transmits visible light alone', () => {
  const { layout } = galleryInputs('A', true);
  layout.environment!.openings![0]!.visibleTransmittance = 0.8;
  const model = compile(layout);
  const evaluate = createLighting(model);
  vi.mocked(getPosition).mockClear();
  for (const t of [0, 60, 120])
    evaluate(t, noon - 3 * 3600000 + t * 1000, sky, new Float64Array(model.cells.length));
  expect(getPosition).toHaveBeenCalledTimes(3);
});

it('matches fresh sun positions across seasons, latitudes, azimuths and changes in diffuse light', () => {
  for (const [latitude, northDeg, month] of [
    [23.81, 90, 11],
    [-45, 135, 5],
    [0, 270, 2],
    [80, 0, 5],
    [-89, 180, 11],
  ] as const) {
    const { layout } = galleryInputs('A', true);
    Object.assign(layout.environment!.site!, { latitude, northDeg });
    const m = compile(layout);
    const warm = createLighting(m);
    for (let t = 0; t <= 86400; t += 180) {
      const at = Date.UTC(2026, month, 21) + t * 1000;
      const weather = { ...sky, dhiWm2: t % 77 };
      const sample = (evaluate: typeof warm) => {
        const heat = new Float64Array(m.cells.length);
        const { power, lux } = evaluate(t, at, weather, heat);
        return { power, lux: [...lux], heat };
      };
      expect(sample(warm)).toStrictEqual(sample(createLighting(m)));
    }
  }
});
