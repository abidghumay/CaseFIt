import { it, expect } from 'vitest';
import { galleryTrials, assessTrial, summarizeStudy, compile, gallery } from '@casefit/physics';

it('builds a balanced sensitivity design without mutating baseline inputs', () => {
  const trials = galleryTrials(true);
  expect(trials).toHaveLength(60);
  expect(new Set(trials.map((x) => [x.position, x.stress, x.variant].join('/'))).size).toBe(60);
  for (const p of ['A', 'B']) {
    const nominal = trials.filter((x) => x.position === p && x.variant === 'reference');
    const find = (id: string) => nominal.find((t) => t.stress === id)!;
    expect(
      find('heat').scenario.weather[6]!.outdoorTempK - find('normal').scenario.weather[6]!.outdoorTempK,
    ).toBe(8);
    expect(find('humidity').scenario.weather[6]!.dewPointK).toBe(293.15);
    expect(find('visitors').layout.environment!.sources![0]!.sensibleW).toBe(1920);
    expect(find('normal').layout.environment!.sources![0]!.sensibleW).toBe(640);
    expect(find('outage').layout.environment!.equipment![0]!.schedule![1]!.startS).toBe(32400);
    expect(find('cold').layout.environment!.linings![0]!.initialTempK).toBe(279.15);
    expect(find('normal').layout.cases[0]!.leakageAch).toBe(0.2);
  }
  expect(gallery('A', true).model.env.linings).toBeUndefined();
});
it('flags incomplete coverage instead of counting it as a low peak', () => {
  const { model, scenario } = gallery('A', true);
  const bad = assessTrial(model, { ...scenario, weather: scenario.weather.slice(0, 2) }, 'case-a', 97);
  expect(bad.peakRh).toBeNull();
  expect(bad.reasons.join(' ')).toMatch(/weather/i);
});
it('keeps an invalid member from silently shortening a range or a matched pair', () => {
  const g = gallery('A', true);
  const ref = assessTrial(g.model, g.scenario, 'case-a', 97);
  const rows = galleryTrials(true)
    .filter((t) => t.stress === 'normal' && t.position === 'A')
    .map((t) => ({
      ...ref,
      position: t.position,
      stress: t.stress,
      variant: t.variant,
      open: t.open,
      completedS: t.variant === 'leakageHigh' ? 3600 : 86400,
    }));
  const a = summarizeStudy(rows, 0.45)[0]!;
  expect(a.tested).toBe(4);
  expect(a.above).toBe(4);
  expect(a.range).toBeNull();
  expect(a.leakageDelta).toBeNull();
});
it('computes paired changes in RH fraction and preserves unknowns', () => {
  const g = gallery('A', true);
  const summary = assessTrial(g.model, g.scenario, 'case-a', 97);
  const rows = galleryTrials(true).map((t) => ({
    ...summary,
    position: t.position,
    stress: t.stress,
    variant: t.variant,
    open: t.open,
    peakRh:
      t.stress === 'cold'
        ? null
        : t.variant === 'leakageHigh'
          ? 0.61
          : t.variant === 'leakageLow'
            ? 0.51
            : 0.55,
  }));
  const result = summarizeStudy(rows, 0.55);
  const a = result.find((r) => r.position === 'A' && r.stress === 'normal')!;
  expect(a.above).toBe(1);
  expect(a.tested).toBe(5);
  expect(a.range).toEqual({ min: 0.51, max: 0.61 });
  expect(a.leakageDelta).toBeCloseTo(0.1);
  expect(a.mixingDelta).toBe(0);
  const cold = result.find((r) => r.stress === 'cold')!;
  expect(cold.tested).toBe(0);
  expect(cold.range).toBeNull();
  expect(cold.leakageDelta).toBeNull();
  expect(() => summarizeStudy([...rows, rows[0]!], 0.55)).toThrow();
  expect(() => summarizeStudy(rows, 1.4)).toThrow();
});
it('reports an earlier-than-completion risk without declaring a successful prediction', () => {
  const cold = galleryTrials(true).find((t) => t.stress === 'cold')!;
  const m = compile(cold.layout);
  const r = assessTrial(m, cold.scenario, 'case-a', 97);
  expect(r.surfaceRiskS).toBe(0);
  expect(r.peakRh).toBeNull();
  expect(r.marginK).toBeLessThan(0);
  expect(r.completedS).toBe(86400);
});
it('rejects combining candidates from different window settings', () => {
  const normal = galleryTrials(true).filter((t) => t.stress === 'normal' && t.position === 'A');
  const g = gallery('A', true);
  const result = assessTrial(g.model, g.scenario, 'case-a', 97);
  const rows = normal.map((t, i) => ({
    ...result,
    position: t.position,
    stress: t.stress,
    variant: t.variant,
    open: i !== 0,
  }));
  expect(() => summarizeStudy(rows, 0.55)).toThrow(/window/i);
});
