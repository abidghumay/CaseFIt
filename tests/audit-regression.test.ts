import { it, expect } from 'vitest';
import { createSharedIntegrationFixture, type CaseEvidence } from '@casefit/contracts';
import {
  proposeClausesFromText,
  extractClausesWithOptionalAi,
  verifyClause,
  decideProposal,
  type LlmExtractionProvider,
} from '@casefit/intelligence';
import { assessLayout, optimize, validate, assessAndOptimize } from '@casefit/optimizer';
import { ENGINE_VERSION, compile, simulate, createDisplayRunner, simulateDisplay } from '@casefit/physics';

const pass = 'meets_checked_conditions',
  unknown = 'needs_evidence_indeterminate',
  conflict = 'conflicts_with_checked_conditions';
const budget = { maxStates: 500, maxTimeMs: 5000, maxCandidates: 10 };
function fixture() {
  const { plan, clauses, evidence } = createSharedIntegrationFixture();
  const layout = plan.layout,
    obj = layout.objects[0]!;
  obj.assignedCaseId = 'case-c';
  const rh = evidence[4]!,
    opening = evidence[3]!,
    c = layout.cases[2]!;
  const report = () => validate(null, clauses, layout, evidence);
  return { plan, layout, obj, c, clauses, evidence, opening, rh, report };
}
it.each(['observation', 'setpoint_capability'] as const)(
  'cannot pass by replacing an accepted envelope with %s',
  (kind) => {
    const f = fixture();
    f.rh.kind = kind;
    expect(f.report().overallStatus).toBe(unknown);
  },
);
it('resolves only the newest linked revision, independently of input order', () => {
  const f = fixture();
  const newer = { ...f.rh, version: 2, revisionId: 'new', range: { min: 0.5, max: 0.7 } };
  f.evidence.push(newer);
  expect(f.report().overallStatus).toBe(conflict);
  f.evidence.reverse();
  expect(f.report().overallStatus).toBe(conflict);
  f.c.evidenceIds = [f.opening.evidenceId];
  expect(f.report().overallStatus).toBe(unknown);
});
it('does not pick between conflicting records with identical evidence ID and version', () => {
  const f = fixture();
  f.evidence.push({ ...f.rh, revisionId: 'ambiguous' });
  expect(f.report().overallStatus).toBe(unknown);
});
it.each([
  { applicableObjectIds: ['another'] },
  { timeCoverage: { start: '2020-01-01T00:00:00Z', end: '2021-01-01T00:00:00Z' } },
  { kind: 'observation' as const },
  { units: 'cm' },
])('checks opening evidence scope %o', (change) => {
  const f = fixture();
  Object.assign(f.opening, change);
  expect(f.report().overallStatus).toBe(unknown);
});
it('checks both verified dimensions in addition to the object requirement', () => {
  const f = fixture();
  const [proposal] = proposeClausesFromText({
    sourceDocumentId: 'd',
    sourceRevision: '1',
    objectId: f.obj.objectId,
    effectiveDates: f.plan.interval,
    rawText: '85 x 65 cm clear opening',
  });
  f.clauses.push(verifyClause(proposal!, 'reviewer', 'verified'));
  expect(f.report().overallStatus).toBe(conflict);
  f.opening.measuredClearOpeningM!.heightM = 0.7;
  expect(f.report().overallStatus).toBe(pass);
  f.clauses[1]!.bounds.min = 0.95;
  expect(f.report().overallStatus).toBe(conflict);
});
it('requires an assignment even for an object with no clauses', () => {
  const f = fixture();
  f.layout.objects.push({ ...f.obj, objectId: 'second', assignedCaseId: undefined });
  expect(f.report().overallStatus).toBe(unknown);
});
it('ignores rejected proposals without treating an empty set as verified', () => {
  const f = fixture();
  f.clauses.push({ ...f.clauses[0]!, clauseId: 'rejected', state: 'rejected' });
  expect(f.report().overallStatus).toBe(pass);
  f.clauses.splice(0, 2);
  expect(f.report().overallStatus).toBe(unknown);
});
it('checks each load and its RH limits only during simultaneous display', () => {
  const f = fixture(),
    mid = '2027-02-15T00:00:00.000Z';
  f.layout.cases = [f.c];
  f.c.maxLoadKg = 15;
  f.obj.displayInterval = { ...f.plan.interval, end: mid };
  f.layout.objects.push({
    ...f.obj,
    objectId: 'second',
    displayInterval: { ...f.plan.interval, start: mid },
  });
  f.clauses.push({
    ...f.clauses[0]!,
    objectId: 'second',
    clauseId: 'second-rh',
    bounds: { min: 0.3, max: 0.4 },
  });
  f.rh.applicableObjectIds = [f.obj.objectId];
  const extra: CaseEvidence = {
    ...f.rh,
    evidenceId: 'extra',
    revisionId: 'extra1',
    applicableObjectIds: ['second'],
    range: { min: 0.32, max: 0.36 },
  };
  f.c.evidenceIds.push(extra.evidenceId);
  f.evidence.push(extra);
  const result = optimize(f.layout, f.clauses, f.evidence, []);
  expect(result.candidates).toHaveLength(1);
  expect(f.report().overallStatus).toBe(pass);
  f.layout.objects[1]!.displayInterval = { ...f.plan.interval };
  expect(f.report().overallStatus).toBe(conflict);
  expect(optimize(f.layout, f.clauses, f.evidence, []).candidates).toHaveLength(0);
});
it('counts rejected partial branches against the search budget', () => {
  const f = fixture();
  f.obj.weightKg = 100;
  const result = optimize(f.layout, f.clauses, f.evidence, [], { ...budget, maxStates: 1 });
  expect(result.searchStatus).toBe('truncated');
  expect(result.diagnostics.prunedStates).toBeLessThanOrEqual(1);
  expect(result.diagnostics.exploredStates).toBe(1);
});
it('retains the safer Pareto alternative beyond the display cap', () => {
  const f = fixture();
  f.evidence[1]!.measuredClearOpeningM!.widthM = 0.88;
  f.rh.range = { min: 0.48, max: 0.55 };
  const result = optimize(f.layout, f.clauses, f.evidence, [], { ...budget, maxCandidates: 1 });
  expect(result.candidates).toHaveLength(1);
  expect(result.paretoCandidates).toHaveLength(2);
});
const scenario = {
  scenarioId: 'test',
  provenance: 'representative_synthetic' as const,
  weather: [],
  modelVersion: ENGINE_VERSION,
  timestepSeconds: 900,
  seed: 0,
  unsupportedConditions: [],
};
it('reuses only equivalent thermal runs and preserves each independent report', () => {
  const f = fixture();
  f.obj.displayInterval = { ...f.plan.interval, end: '2027-01-16T00:00:00Z' };
  f.evidence[1]!.measuredClearOpeningM!.widthM = 0.88;
  const scenarios = [scenario, { ...scenario, scenarioId: 'other', pressurePa: 101000 }];
  const result = assessAndOptimize(f.layout, f.clauses, f.evidence, scenarios, budget, 5);
  expect(result.optimization.diagnostics.simulations).toBe(2);
  expect(result.optimization.candidates).toHaveLength(2);
  for (const candidate of result.optimization.candidates) {
    const layout = {
      ...f.layout,
      objects: [{ ...f.obj, assignedCaseId: candidate.assignments[f.obj.objectId] }],
    };
    expect(candidate.validation).toEqual(assessLayout(layout, f.clauses, f.evidence, scenarios, 5));
  }
});
it('keeps light receivers assignment specific', () => {
  const f = fixture();
  f.obj.displayInterval = { ...f.plan.interval, end: '2027-01-16T00:00:00Z' };
  f.evidence[1]!.measuredClearOpeningM!.widthM = 0.88;
  const layout = {
    ...f.layout,
    environment: { objectLight: [{ objectId: f.obj.objectId, transmission: 0.6 }] },
  };
  const r = optimize(layout, f.clauses, f.evidence, [scenario]);
  expect(r.diagnostics.simulations).toBe(2);
});
const request = {
  sourceDocumentId: 'loan',
  sourceRevision: '1',
  objectId: 'obj',
  effectiveDates: createSharedIntegrationFixture().plan.interval,
  rawText: '48-55% RH',
};
it('keeps separate source clauses distinct and targets one exact proposal version', () => {
  const a = proposeClausesFromText(request)[0]!,
    b = proposeClausesFromText({ ...request, sourceRevision: '2' })[0]!;
  expect(a.clauseId).not.toBe(b.clauseId);
  const prior = { ...a, version: 1, state: 'superseded' as const },
    next = { ...a, version: 2 };
  expect(decideProposal([prior, next, b], a.clauseId, 2, 'human', 'verified').map((c) => c.state)).toEqual([
    'superseded',
    'verified',
    'proposed',
  ]);
  expect(() => decideProposal([a, a], a.clauseId, 1, 'human', 'verified')).toThrow();
});
it('keeps unclassified and restricted source text local even if a provider exists', async () => {
  const provider = {
    id: 'trusted',
    async extractClauses() {
      throw Error('external call');
    },
  };
  const policy = { permittedProviderIds: ['trusted'], redact: () => 'redacted' };
  for (const classification of [undefined, 'restricted'] as const) {
    const result = await extractClausesWithOptionalAi({ ...request, classification }, provider, policy);
    expect(result[0]?.state).toBe('proposed');
  }
});
it('sends only redacted content to an allowlisted provider and binds source identity locally', async () => {
  let sent: unknown;
  const provider: LlmExtractionProvider = {
    id: 'trusted',
    async extractClauses(r) {
      sent = r;
      return [
        {
          ...proposeClausesFromText(request)[0]!,
          source: { sourceDocumentId: 'wrong', sourceRevision: 'bad' },
          state: 'verified',
          verifier: 'fake',
        },
      ];
    },
  };
  const req = { ...request, classification: 'public' as const };
  await extractClausesWithOptionalAi(req, provider, { permittedProviderIds: [], redact: () => 'safe' });
  expect(sent).toBeUndefined();
  const result = await extractClausesWithOptionalAi(req, provider, {
    permittedProviderIds: ['trusted'],
    redact: () => 'safe',
  });
  expect(sent).toEqual({ rawText: 'safe' });
  expect(result[0]?.source.sourceDocumentId).toBe('loan');
  expect(result[0]?.state).toBe('proposed');
  expect(result[0]?.verifier).toBeUndefined();
});

it('advances an exact equilibrium without RK trials and resumes at an internal schedule edge', () => {
  const f = fixture();
  const options = { mode: 'full_assessment' as const, steps: 5 };
  const constant = simulate(compile(f.layout), scenario, options);
  expect(constant.diagnostics.accepted).toBeLessThanOrEqual(4);
  expect(constant.coverage.completedS).toEqual(3600);
  expect(Array.from(constant.cases['case-c']!.tempK)).toEqual([293.15, 293.15, 293.15, 293.15, 293.15]);
  const source = {
    id: 'load',
    zoneId: 'zone-1',
    xM: 2,
    yM: 2,
    sensibleW: 100,
    moistureKgS: 0,
    schedule: [{ startS: 1201, endS: 1501, fraction: 1 }],
  };
  const model = compile({ ...f.layout, environment: { sources: [source] } });
  const switched = simulate(model, scenario, options);
  const room = switched.cells['zone-1#0']!;
  expect(room.tempK[1]).toBe(293.15);
  expect(room.tempK[2]).toBeGreaterThan(293.15);
  const gained =
    (room.tempK[4]! - 293.15) * 384 * 1.2 * 1006 +
    Object.values(switched.cases).reduce((sum, c) => sum + 15000 * (c.tempK[4]! - 293.15), 0);
  expect(gained).toBeCloseTo(30000, 4);
});
it('does not treat a small nonzero source as equilibrium', () => {
  const f = fixture();
  const model = compile({
    ...f.layout,
    environment: {
      sources: [{ id: 'vapour', zoneId: 'zone-1', xM: 1, yM: 2, sensibleW: 0, moistureKgS: 1e-10 }],
    },
  });
  const r = simulate(model, scenario, { mode: 'full_assessment', steps: 3 });
  expect(r.cells['zone-1#0']!.humidityRatio[2]).toBeGreaterThan(0.0073);
});
it('isolates returned traces and invalidates reuse when the physical inputs change', () => {
  const f = fixture();
  f.obj.displayInterval = { ...f.plan.interval, end: '2027-01-16T00:00:00Z' };
  const runner = createDisplayRunner();
  const first = compile(f.layout);
  const r = runner.run(first, scenario);
  r.cases['case-c']!.tempK[0] = 0;
  f.obj.assignedCaseId = undefined;
  const second = compile(f.layout);
  expect(runner.run(second, scenario)).toEqual(simulateDisplay(second, scenario));
  f.layout.zones[0]!.baselineTempK = 294;
  const third = compile(f.layout);
  expect(runner.run(third, scenario)).toEqual(simulateDisplay(third, scenario));
  expect(runner.stats).toEqual({ simulations: 2, simulationReuses: 1 });
});
it('never returns a conclusive search for invalid state or output limits', () => {
  const f = fixture();
  for (const patch of [{ maxStates: NaN }, { maxTimeMs: -1 }, { maxCandidates: 0 }]) {
    expect(() => optimize(f.layout, f.clauses, f.evidence, [], { ...budget, ...patch })).toThrow();
  }
});
it('accepts only one orientation that satisfies every opening requirement together', () => {
  const f = fixture();
  f.obj.allowedOrientation = 'rotatable_90';
  f.obj.requiredClearOpeningM = { widthM: 0.45, heightM: 0.45 };
  f.clauses.push({
    ...f.clauses[1]!,
    clauseId: 'height',
    bounds: { min: 0, max: 1 },
    requiredClearOpeningM: { widthM: 0.45, heightM: 0.85 },
  });
  // The original clause requires 85 cm width, the second requires 85 cm height.
  expect(f.report().overallStatus).toBe(conflict);
});
