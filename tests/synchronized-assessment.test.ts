import { describe, expect, it } from 'vitest';
import { createSharedIntegrationFixture, type RunScenario } from '@casefit/contracts';
import {
  compile,
  ENGINE_VERSION,
  humidityRatioFromTRH,
  simulate,
  simulateDisplay,
  type PhysicalLayout,
} from '@casefit/physics';
import { assessLayout, optimize, validate } from '@casefit/optimizer';
import { applyPlanUpdate, createReviewPublication, runCandidateSearch } from '../app/forge/src/service.js';

const baseline: RunScenario = {
  scenarioId: 'baseline',
  provenance: 'representative_synthetic',
  modelVersion: ENGINE_VERSION,
  timestepSeconds: 900,
  seed: 0,
  weather: [],
  unsupportedConditions: [],
};

function stress(rh: number): RunScenario {
  return {
    ...baseline,
    scenarioId: 'humid-arrival',
    provenance: 'stress_test',
    initialCases: [{ caseId: 'case-c', tempK: 293.15, humidityRatio: humidityRatioFromTRH(293.15, rh) }],
  };
}

function example() {
  const { plan, clauses, evidence } = createSharedIntegrationFixture();
  const layout: PhysicalLayout = {
    ...plan.layout,
    objects: plan.layout.objects.map((o) => ({
      ...o,
      assignedCaseId: 'case-c',
      displayInterval: { ...o.displayInterval, end: '2027-01-16T00:00:00.000Z' },
    })),
  };
  return { layout, clauses, evidence };
}

describe('Synchronized physics and assignment search', () => {
  it('verifies the actual 90-day fixture and reproduces the same report independently', () => {
    const { plan, clauses, evidence } = createSharedIntegrationFixture();
    const scenarios = [{ ...baseline, startUtc: plan.interval.start }];
    const state = { plan: { ...plan, revision: 7 }, clauses, evidence, scenarios, reviews: [] };
    const result = runCandidateSearch(state);
    expect(result.candidates).toHaveLength(1);
    const candidate = result.candidates[0]!;
    expect(candidate.assignments['obj-mounted-1']).toBe('case-c');
    const layout = {
      ...plan.layout,
      objects: plan.layout.objects.map((o) => ({
        ...o,
        assignedCaseId: candidate.assignments[o.objectId],
      })),
    };
    const independent = simulate(compile(layout), scenarios[0]!, { mode: 'full_assessment', steps: 8641 });
    expect(candidate.validation).toEqual(validate(independent, clauses, layout, evidence, 7));
    expect(candidate.validation.scenarios[0]?.completedS).toBe(90 * 86400);
    expect(candidate.validation.scope).toBe('simulation');
    expect(plan.layout.objects[0]?.assignedCaseId).toBeUndefined();
  });

  it('keeps every scenario and uses the worst simulated margin without replacing evidence', () => {
    const { layout, clauses, evidence } = example();
    const scenarios = [baseline, stress(0.549)];
    const candidate = optimize(layout, clauses, evidence, scenarios).candidates[0]!;
    expect(candidate.validation.scenarios.map((r) => r.scenarioId)).toEqual(['baseline', 'humid-arrival']);
    expect(candidate.objectiveScores.conservationMargin).toBeCloseTo(0.001, 6);
    expect(candidate.validation).toEqual(assessLayout(layout, clauses, evidence, scenarios));
    const missing = evidence.filter((e) => e.metric !== 'relative_humidity');
    expect(assessLayout(layout, clauses, missing, scenarios).overallStatus).toBe(
      'needs_evidence_indeterminate',
    );
    const a = { ...layout, objects: layout.objects.map((o) => ({ ...o, assignedCaseId: 'case-a' })) };
    expect(assessLayout(a, clauses, evidence, scenarios).overallStatus).toBe(
      'conflicts_with_checked_conditions',
    );
  });

  it('rejects a real humidity excursion, including when the baseline passes', () => {
    const { layout, clauses, evidence } = example();
    const result = optimize(layout, clauses, evidence, [baseline, stress(0.7)]);
    expect(result.candidates).toHaveLength(0);
    expect(result.diagnostics.rejectedReasons.join(' ')).toContain(
      '[humid-arrival] Simulated relative_humidity',
    );
  });

  it('rejects missing cases, previews, partial coverage and stale placement or assignments', () => {
    const { layout, clauses, evidence } = example();
    const model = compile(layout);
    const good = simulateDisplay(model, baseline);
    const short = simulate(
      model,
      { ...baseline, startUtc: good.coverage.startUtc! },
      { mode: 'full_assessment' },
    );
    const check = (s: typeof good, l = layout) => validate(s, clauses, l, evidence).overallStatus;
    expect(check(good)).toBe('meets_checked_conditions');
    for (const result of [
      short,
      { ...good, cases: {} },
      { ...good, mode: 'interactive_preview' as const },
      { ...good, status: 'numerical_failure' as const },
      { ...good, coverage: { ...good.coverage, completedS: 3600 } },
    ])
      expect(check(result)).toBe('needs_evidence_indeterminate');
    const moved = {
      ...layout,
      environment: { placements: [{ caseId: 'case-c', xM: 3, yM: 4, widthM: 1.4, depthM: 1, heightM: 1.2 }] },
    };
    expect(check(good, moved)).toBe('needs_evidence_indeterminate');
    expect(assessLayout(moved, clauses, evidence, [baseline]).overallStatus).toBe('meets_checked_conditions');
    const reassigned = {
      ...layout,
      objects: layout.objects.map((o) => ({ ...o, assignedCaseId: 'case-b' })),
    };
    expect(validate(good, clauses, reassigned, evidence).unknowns).toContain('Stale simulation layout');
  });

  it('marks unsupported or absent scenarios as unverified and preserves evidence-only search', () => {
    const { layout, clauses, evidence } = example();
    for (const scenarios of [
      [],
      [{ ...baseline, modelVersion: 'wrong' }],
      [{ ...baseline, startUtc: '2027-01-15T12:00:00.000Z' }],
    ]) {
      expect(assessLayout(layout, clauses, evidence, scenarios).overallStatus).toBe(
        'needs_evidence_indeterminate',
      );
    }
    const invalid = optimize(layout, clauses, evidence, [{ ...baseline, modelVersion: 'wrong' }]);
    expect(invalid.verification).toBe('incomplete');
    expect(invalid.provedOptimalMoves).toBe(false);
    expect(invalid.candidates).toHaveLength(0);
    const staticCandidate = optimize(layout, clauses, evidence, []).candidates[0]!;
    expect(staticCandidate.validation.scope).toBe('evidence_only');
    expect(staticCandidate.objectiveScores.operatingEnergyJ).toBeNull();
    expect(() => runCandidateSearch({ ...createSharedIntegrationFixture(), reviews: [] })).toThrow(
      /scenario/,
    );
  });

  it('uses real energy and distinguishes unavailable electrical consumption from zero', () => {
    const { layout, clauses, evidence } = example();
    const equipment = {
      id: 'fan',
      xM: 1,
      yM: 1,
      zoneId: 'zone-1',
      setpointK: 293.15,
      coolingW: 0,
      heatingW: 0,
      dryAirKgS: 0.01,
      maxDeltaK: 2,
      fanW: 1,
    };
    const energy = (cop?: number) =>
      optimize(
        {
          ...layout,
          environment: { equipment: [{ ...equipment, cop }] },
        },
        clauses,
        evidence,
        [baseline],
      ).candidates[0]!.objectiveScores.operatingEnergyJ;
    expect(energy(3)).toBeCloseTo(86400);
    expect(energy()).toBeNull();
  });

  it('refreshes Forge validation when a scenario changes and invalidates a previous review', () => {
    const { layout, clauses, evidence } = example();
    const { plan } = createSharedIntegrationFixture();
    const state = { plan: { ...plan, layout }, clauses, evidence, scenarios: [baseline], reviews: [] };
    const first = applyPlanUpdate(state, 1, state.plan, clauses, evidence);
    const review = createReviewPublication(first, 'curator', 'approved', '2026-12-15T00:00:00.000Z');
    const next = applyPlanUpdate({ ...first, reviews: [review] }, 1, state.plan, clauses, evidence, [
      stress(0.7),
    ]);
    expect(next.reviews[0]?.state).toBe('stale');
    expect(first.lastValidation?.overallStatus).toBe('meets_checked_conditions');
    expect(next.lastValidation?.overallStatus).toBe('conflicts_with_checked_conditions');
    expect(next.lastValidation?.validationHash).not.toEqual(first.lastValidation?.validationHash);
    expect(runCandidateSearch(next).candidates).toHaveLength(0);
  });
});
