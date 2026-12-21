import { compile, simulate } from '@casefit/physics';
import { expect, it } from 'vitest';
import {
  assess,
  currentBoard,
  localAccess,
  starter,
  parchmentStarter,
  saveRevision,
  prepareReview,
  type Board,
} from '@casefit/studio';
import { assessLayout } from '@casefit/optimizer';

function valid() {
  const d = starter(localAccess);
  d.plan.layout.objects[0]!.assignedCaseId = 'case-c';
  return d;
}
it('requires a fresh measurement ID even when rebinding happens in a later revision', () => {
  const a = saveRevision(undefined, valid(), 0, localAccess, 'now');
  const changed = structuredClone(a.draft);
  changed.plan.layout.cases[2]!.leakageAch = 0.9;
  const b = saveRevision(a, changed, 1, localAccess, 'now');
  const renewal = structuredClone(b.draft);
  const e = renewal.evidence.at(-1)!;
  e.configurationId = renewal.plan.layout.cases[2]!.configurationId;
  expect(() => saveRevision(b, renewal, 2, localAccess, 'now')).toThrow(/new evidence revision/);
  e.evidenceId += '-copy';
  expect(() => saveRevision(b, renewal, 2, localAccess, 'now')).toThrow(/new evidence revision/);
  e.evidenceId = b.draft.evidence.at(-1)!.evidenceId;
  e.revisionId += '-renewed';
  expect(saveRevision(b, renewal, 2, localAccess, 'now').draft.evidence.at(-1)?.version).toBe(2);
});
it('requires a rerun for assessments stored under an older validator', () => {
  const b: Board = saveRevision(undefined, valid(), 0, localAccess, 'now');
  b.job = { id: 'old', started: 'now', status: 'done', result: assess(b.draft) };
  b.job.result!.validation.validatorVersion = '0.7.0';
  expect(currentBoard(b).job).toBeUndefined();
  expect(() => prepareReview(b, localAccess, 'rejected', 'now', 'marker')).toThrow(/Run checks/);
});
it('clips lux and dose to overlapping display and clause dates, even between output samples', () => {
  const d = valid();
  const { layout, interval } = d.plan;
  const env = layout.environment,
    obj = layout.objects[0]!;
  const at = (seconds: number) => new Date(Date.parse(interval.start) + seconds * 1000).toISOString();
  obj.displayInterval = { start: at(900), end: at(3600) };
  env.objectLight = [{ objectId: obj.objectId, transmission: 0.5 }];
  // After transmission the lamp delivers 100 lux for each scheduled pulse.
  env.lights.push({
    zoneId: 'zone-1',
    id: 'lamp',
    xM: 9.6,
    yM: 5,
    heightM: 3.08,
    powerW: 1,
    intensityCd: 200,
    aimX: 0,
    aimY: 0,
    aimZ: -1,
    schedule: [
      [0, 900],
      [1200, 1560],
      [2700, 3600],
    ].map(([startS, endS]) => ({ startS: startS!, endS: endS!, fraction: 1 })),
  });
  for (const metric of ['illuminance_lux', 'lux_hours'] as const) {
    const units = metric === 'lux_hours' ? 'lux-hours' : 'lux';
    d.clauses.push({
      ...d.clauses[0]!,
      clauseId: metric,
      metric,
      units,
      effectiveDates: { start: at(0), end: at(1200) },
      bounds: { min: 0, max: 1 },
    });
    d.evidence.push({ ...d.evidence.at(-1)!, evidenceId: metric, metric, units, range: { min: 0, max: 1 } });
    layout.cases[2]!.evidenceIds.push(metric);
  }
  const check = () => assessLayout(layout, d.clauses, d.evidence, d.scenarios);
  expect(check().overallStatus).toBe('meets_checked_conditions');
  for (const c of d.clauses.slice(-2)) c.effectiveDates = { start: at(1380), end: at(2700) };
  const findings = check().findings.slice(-2);
  expect(findings.map((f) => f.status)).toEqual(Array(2).fill('conflicts_with_checked_conditions'));
  expect(findings[0]!.reasons[0]).toContain('100.00');
  expect(findings[1]!.reasons[0]).toContain('5.00');
  // A pulse starting exactly at the exclusive display end cannot contribute.
  obj.displayInterval.end = at(2700);
  for (const c of d.clauses.slice(-2)) c.effectiveDates = { start: at(1560), end: at(3600) };
  expect(check().overallStatus).toBe('meets_checked_conditions');
  expect(assess(d).optimization.candidates[0]?.validation.overallStatus).toBe('meets_checked_conditions');
});
it('keeps the configuration for a move, retires old evidence for a changed specification', () => {
  const d = valid();
  const a = saveRevision(undefined, d, 0, localAccess, 'now');
  d.plan.layout.environment.placements[2]!.xM = 10;
  const b = saveRevision(a, d, 1, localAccess, 'now');
  expect(assess(b.draft).validation.overallStatus).toBe('meets_checked_conditions');
  d.plan.layout.cases[2]!.leakageAch = 0.9;
  const c = saveRevision(b, d, 2, localAccess, 'now');
  expect(c.draft.plan.layout.cases[2]!.configurationId).not.toBe('cfg-c-v1');
  expect(assess(c.draft).validation.overallStatus).toBe('needs_evidence_indeterminate');
});
it('requires object light transmission and respects predicted exposure even when accepted evidence fits', () => {
  const d = valid();
  d.plan.layout.objects[0]!.displayInterval = { ...d.plan.interval, end: '2027-01-16T00:00:00.000Z' };
  const env = d.plan.layout.environment;
  const m = 'lux_hours';
  d.clauses.push({
    ...d.clauses[0]!,
    clauseId: 'dose',
    metric: m,
    bounds: { min: 0, max: 100 },
    units: 'lux-hours',
  });
  d.evidence.push({
    ...d.evidence.at(-1)!,
    metric: m,
    range: { min: 0, max: 50 },
    units: 'lux-hours',
    evidenceId: 'dose-ev',
  });
  d.plan.layout.cases[2]!.evidenceIds.push('dose-ev');
  expect(assess(d).validation.overallStatus).toBe('needs_evidence_indeterminate');
  env.objectLight = [{ objectId: d.plan.layout.objects[0]!.objectId, transmission: 0.5 }];
  expect(assess(d).validation.overallStatus).toBe('needs_evidence_indeterminate');
  env.lights.push({
    zoneId: 'zone-1',
    id: 'lamp',
    xM: 9.6,
    yM: 5,
    heightM: 3,
    powerW: 15,
    intensityCd: 0.01,
    aimX: 0,
    aimY: 0,
    aimZ: -1,
  });
  expect(assess(d).validation.overallStatus).toBe('meets_checked_conditions');
  env.lights[0]!.intensityCd = 80;
  const result = assess(d);
  expect(result.validation.overallStatus).toBe('conflicts_with_checked_conditions');
  expect(result.optimization.candidates).toHaveLength(0);
  env.lights[0]!.intensityCd = 10;
  const options = assess(d).trials;
  expect(options[0]?.change).toMatchObject({ kind: 'case', field: 'xM', from: 9.6, to: 10.1 });
  expect(env.placements[2]!.xM).toBe(9.6);
  d.plan.layout.objects[0]!.pinned = true;
  expect(assess(d).trials).toHaveLength(0);
});
it('accounts for reported uncertainty at the edge of a lender limit', () => {
  const d = valid();
  d.evidence.at(-1)!.uncertainty = 0.03;
  expect(assess(d).validation.overallStatus).toBe('conflicts_with_checked_conditions');
});
it('requires measured weather coverage for a measured run', () => {
  const d = valid();
  d.scenarios[0]!.provenance = 'measured_logger';
  expect(() => saveRevision(undefined, d, 0, localAccess, 'now')).toThrow(/coverage/);
});

it('isolates the manuscript humidity conflict and rechecks Case C', () => {
  const editor = { ...localAccess, verify: false };
  const draft = parchmentStarter(editor);
  const saved = saveRevision(undefined, draft, 0, editor, 'now').draft;
  const report = assess(saved);
  expect(report.validation.findings.map((f) => [f.metric, f.status])).toEqual(
    expect.arrayContaining([
      ['relative_humidity', 'conflicts_with_checked_conditions'],
      ['clear_opening', 'meets_checked_conditions'],
    ]),
  );
  const obj = saved.plan.layout.objects[0]!;
  expect(report.optimization.candidates[0]?.assignments[obj.objectId]).toBe('case-c');
  obj.assignedCaseId = 'case-c';
  expect(assess(saved).validation.overallStatus).toBe('meets_checked_conditions');
  saved.clauses.find((c) => c.metric === 'relative_humidity')!.bounds.max = 0.51;
  expect(assess(saved).validation.overallStatus).toBe('conflicts_with_checked_conditions');
  draft.evidence.find((e) => e.caseId === 'case-b' && e.range)!.range!.max = 0.52;
  expect(() => saveRevision(undefined, draft, 0, editor, 'now')).toThrow(/verifiers/);
});

it('models a delayed excursion in B and stable conditions in C from equal starting RH', () => {
  const d = parchmentStarter(localAccess);
  const r = simulate(compile(d.plan.layout), d.scenarios[0]!, { mode: 'interactive_preview', steps: 289 });
  expect(r.status).toBe('completed');
  const b = r.cases['case-b']!.rhFraction;
  const c = r.cases['case-c']!.rhFraction;
  expect(b[0]).toBeCloseTo(0.52);
  expect(c[0]).toBeCloseTo(0.52);
  expect(b.findIndex((v) => v > 0.55)).toBeGreaterThan(192);
  expect(b[288]).toBeGreaterThan(0.55);
  expect(Math.max(...c)).toBeLessThan(0.53);
});

it('enforces the six general display limits and keeps the synthetic opening requirement separate', () => {
  const d = parchmentStarter(localAccess);
  expect(d.clauses.map((c) => [c.metric, c.bounds.min, c.bounds.max])).toEqual([
    ['relative_humidity', 0.45, 0.55],
    ['clear_opening', 0.7, Number.MAX_SAFE_INTEGER],
    ['temperature', 291.15, 294.15],
    ['temperature_change_24h', 0, 2],
    ['rh_change_24h', 0, 0.05],
    ['illuminance_lux', 0, 50],
    ['uv_per_lumen', 0, 0],
  ]);
  const layout = d.plan.layout;
  layout.objects[0]!.assignedCaseId = 'case-c';
  const report = () => assessLayout(layout, d.clauses, d.evidence, d.scenarios);
  const status = (metric: string) => report().findings.find((f) => f.metric === metric)!.status;
  expect(report().overallStatus).toBe('meets_checked_conditions');
  const uv = d.evidence.find((e) => e.caseId === 'case-c' && e.metric === 'uv_per_lumen')!;
  uv.range!.max = 0.1;
  expect(status('uv_per_lumen')).toBe('conflicts_with_checked_conditions');
  uv.range!.max = 0;
  uv.uncertainty = 0.01;
  expect(status('uv_per_lumen')).toBe('conflicts_with_checked_conditions');
  d.evidence = d.evidence.filter((e) => e !== uv);
  expect(status('uv_per_lumen')).toBe('needs_evidence_indeterminate');
  layout.environment.lights.find((l) => l.id === 'lamp-case-c')!.intensityCd = 500;
  expect(status('illuminance_lux')).toBe('conflicts_with_checked_conditions');
  layout.environment.objectLight = [];
  expect(status('illuminance_lux')).toBe('needs_evidence_indeterminate');
});
it('detects rapid climate changes separately from absolute bounds', () => {
  const d = parchmentStarter(localAccess);
  const layout = d.plan.layout;
  layout.objects[0]!.assignedCaseId = 'case-c';
  const initial = d.scenarios[0]!.initialCases.find((c) => c.caseId === 'case-c')!;
  initial.tempK = 291.25;
  layout.zones[0]!.baselineTempK = 294.05;
  const results = assessLayout(layout, d.clauses, d.evidence, d.scenarios);
  expect(results.findings.find((f) => f.metric === 'temperature')!.status).toBe('meets_checked_conditions');
  expect(results.findings.find((f) => f.metric === 'temperature_change_24h')!.status).toBe(
    'conflicts_with_checked_conditions',
  );
  expect(results.findings.find((f) => f.metric === 'rh_change_24h')!.status).toBe(
    'conflicts_with_checked_conditions',
  );
});
