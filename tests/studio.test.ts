import { expect, it } from 'vitest';
import { assess, localAccess, starter, saveRevision } from '@casefit/studio';

function valid() {
  const d = starter(localAccess);
  d.plan.layout.objects[0]!.assignedCaseId = 'case-c';
  return d;
}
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
