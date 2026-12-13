import { describe, expect, it } from 'vitest';
import {
  cmToMeters,
  createSharedIntegrationFixture,
  rhPercentToFraction,
} from '@casefit/contracts';
import { compile, simulate } from '@casefit/physics';
import { optimize, validate } from '@casefit/optimizer';
import { explainValidationReport, proposeClausesFromText } from '@casefit/intelligence';
import {
  applyPlanUpdate,
  createReviewPublication,
  type StoredProjectState,
} from '../app/forge/src/service.js';

describe('Mandatory cross-track integration test (Blueprint p. 18)', () => {
  it('T1: Original fixture — only Case C passes; A fails RH, B fails opening width', () => {
    const { plan, clauses, evidence } = createSharedIntegrationFixture();

    const opt = optimize(plan.layout, clauses, evidence, []);
    expect(opt.searchStatus).toBe('exact_complete');
    expect(opt.candidates).toHaveLength(1);
    expect(opt.candidates[0]?.assignments['obj-mounted-1']).toBe('case-c');

    // Verify Case A fails RH
    const layoutA = {
      ...plan.layout,
      objects: plan.layout.objects.map((o) => ({ ...o, assignedCaseId: 'case-a' })),
    };
    const reportA = validate(null, clauses, layoutA, evidence);
    expect(reportA.overallStatus).toBe('conflicts_with_checked_conditions');

    // Verify Case B fails opening width
    const layoutB = {
      ...plan.layout,
      objects: plan.layout.objects.map((o) => ({ ...o, assignedCaseId: 'case-b' })),
    };
    const reportB = validate(null, clauses, layoutB, evidence);
    expect(reportB.overallStatus).toBe('conflicts_with_checked_conditions');
    expect(reportB.findings.some((f) => f.metric === 'clear_opening' && f.status === 'conflicts_with_checked_conditions')).toBe(true);
  });

  it('T2: Widen B to 86 cm with renewed evidence — B and C pass; existing Jira review becomes stale', () => {
    const { plan, clauses, evidence } = createSharedIntegrationFixture();

    // Simulate an existing sent review on Case C
    const planWithCaseC = {
      ...plan,
      layout: {
        ...plan.layout,
        objects: plan.layout.objects.map((o) => ({ ...o, assignedCaseId: 'case-c' })),
      },
    };
    const initialValidation = validate(null, clauses, planWithCaseC.layout, evidence, planWithCaseC.revision);
    let state: StoredProjectState = {
      plan: planWithCaseC,
      clauses,
      evidence,
      lastValidation: initialValidation,
      reviews: [],
    };
    const sentReview = {
      ...createReviewPublication(state, 'conservator.demo', 'approved', '2026-12-13T10:00:00.000Z'),
      state: 'sent' as const,
    };
    state = { ...state, reviews: [sentReview] };

    // Widen B to 86 cm (configuration + opening + RH evidence updated)
    const nextPlan = {
      ...planWithCaseC,
      revision: 2,
      parentRevision: 1,
      layout: {
        ...planWithCaseC.layout,
        cases: planWithCaseC.layout.cases.map((c) =>
          c.caseId === 'case-b' ? { ...c, configurationId: 'cfg-b-v2' } : c,
        ),
        objects: planWithCaseC.layout.objects.map((o) => ({ ...o, assignedCaseId: 'case-b' })),
      },
    };
    const nextEvidence = evidence.map((ev) => {
      if (ev.caseId === 'case-b' && ev.metric === 'clear_opening') {
        return {
          ...ev,
          version: 2,
          configurationId: 'cfg-b-v2',
          revisionId: 'open-b-r2',
          measuredClearOpeningM: { widthM: cmToMeters(86), heightM: cmToMeters(55) },
        };
      }
      if (ev.caseId === 'case-b' && ev.metric === 'relative_humidity') {
        return {
          ...ev,
          version: 2,
          configurationId: 'cfg-b-v2',
          revisionId: 'rh-env-b-r2',
        };
      }
      return ev;
    });

    const updatedState = applyPlanUpdate(state, 1, nextPlan, clauses, nextEvidence);
    expect(updatedState.lastValidation?.overallStatus).toBe('meets_checked_conditions');
    expect(updatedState.reviews[0]?.state).toBe('stale');

    const opt = optimize(nextPlan.layout, clauses, nextEvidence, []);
    const passingCases = opt.candidates.map((c) => c.assignments['obj-mounted-1']).sort();
    expect(passingCases).toEqual(['case-b', 'case-c']);
  });

  it('T3: Tighten lender upper RH limit to 51% — neither B nor C passes', () => {
    const { plan, clauses, evidence } = createSharedIntegrationFixture();
    const widenedEvidence = evidence.map((ev) =>
      ev.caseId === 'case-b' && ev.metric === 'clear_opening'
        ? { ...ev, measuredClearOpeningM: { widthM: cmToMeters(86), heightM: cmToMeters(55) } }
        : ev,
    );
    const tightenedClauses = clauses.map((c) =>
      c.metric === 'relative_humidity'
        ? {
            ...c,
            version: 2,
            bounds: { min: rhPercentToFraction(48), max: rhPercentToFraction(51) },
          }
        : c,
    );

    const opt = optimize(plan.layout, tightenedClauses, widenedEvidence, []);
    expect(opt.searchStatus).toBe('infeasible');
    expect(opt.candidates).toHaveLength(0);
  });

  it('T4: Reset to original and remove C opening measurement — C is Needs evidence, no verified candidate', () => {
    const { plan, clauses, evidence } = createSharedIntegrationFixture();
    const evidenceWithoutCOpening = evidence.filter(
      (ev) => !(ev.caseId === 'case-c' && ev.metric === 'clear_opening'),
    );

    const layoutC = {
      ...plan.layout,
      objects: plan.layout.objects.map((o) => ({ ...o, assignedCaseId: 'case-c' })),
    };
    const reportC = validate(null, clauses, layoutC, evidenceWithoutCOpening);
    expect(reportC.overallStatus).toBe('needs_evidence_indeterminate');

    const opt = optimize(plan.layout, clauses, evidenceWithoutCOpening, []);
    expect(opt.searchStatus).toBe('infeasible');
    expect(opt.candidates).toHaveLength(0);
  });
});

describe('Physics & Intelligence package smoke tests', () => {
  it('compiles layout and runs pure SI simulation', () => {
    const { plan } = createSharedIntegrationFixture();
    const model = compile(plan.layout);
    expect(model.zones).toHaveLength(1);
    expect(model.cases).toHaveLength(3);

    const sim = simulate(
      model,
      {
        scenarioId: 'smoke-synthetic',
        provenance: 'representative_synthetic',
        weather: [],
        modelVersion: model.modelVersion,
        timestepSeconds: 3600,
        seed: 42,
        unsupportedConditions: [],
      },
      { mode: 'interactive_preview', steps: 12 },
    );

    expect(sim.cases['case-c']?.rhFraction).toHaveLength(12);
    expect(sim.validityFlags.indeterminate).toBe(false);
  });

  it('proposes clauses as unverified and generates template explanations without AI', () => {
    const { plan, clauses, evidence } = createSharedIntegrationFixture();
    const proposed = proposeClausesFromText({
      sourceDocumentId: 'DOC-1',
      sourceRevision: 'r1',
      objectId: 'obj-mounted-1',
      effectiveDates: plan.interval,
      rawText: 'Maintain 48-55% RH at all times.',
    });
    expect(proposed).toHaveLength(1);
    expect(proposed[0]?.state).toBe('proposed');

    const report = validate(null, clauses, plan.layout, evidence);
    const lines = explainValidationReport(report);
    expect(lines[0]).toContain('Overall status:');
  });
});
