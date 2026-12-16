import {
  CaseFitError,
  type CaseEvidence,
  type ClauseVersion,
  type PlanRevision,
  type ReviewDecision,
  type RunScenario,
  type ReviewPublication,
  type ValidationReport,
} from '@casefit/contracts';
import { assessLayout, computeCheckFingerprint, optimize, validate } from '@casefit/optimizer';

export interface StoredProjectState {
  plan: PlanRevision;
  clauses: ClauseVersion[];
  evidence: CaseEvidence[];
  scenarios?: RunScenario[];
  lastValidation?: ValidationReport;
  reviews: ReviewPublication[];
}

/**
 * Pure compatibility API for the shared integration fixtures. The deployed
 * workflow uses @casefit/studio and workflow.ts to separate writes from queued assessment.
 *
 * Non-negotiable rules enforced here:
 * 1. Never create a duplicate Jira installation task; publish only to plan.linkedIssueId.
 * 2. Every relevant input change marks existing sent/pending reviews as 'stale'.
 * 3. Never move objects or sign off automatically.
 */
export function applyPlanUpdate(
  state: StoredProjectState,
  expectedRevision: number,
  nextPlan: PlanRevision,
  nextClauses: ClauseVersion[],
  nextEvidence: CaseEvidence[],
  scenarios = state.scenarios,
): StoredProjectState {
  if (state.plan.revision !== expectedRevision) {
    throw new CaseFitError(
      'STALE_REVISION',
      `Concurrent edit rejected: expected revision ${expectedRevision}, found ${state.plan.revision}`,
    );
  }

  const nextValidation = scenarios
    ? assessLayout(nextPlan.layout, nextClauses, nextEvidence, scenarios, nextPlan.revision)
    : validate(null, nextClauses, nextPlan.layout, nextEvidence, nextPlan.revision);
  const nextFingerprint = computeCheckFingerprint(nextPlan, nextValidation);

  const updatedReviews: ReviewPublication[] = state.reviews.map((rev) =>
    rev.checkFingerprint !== nextFingerprint && (rev.state === 'sent' || rev.state === 'pending')
      ? { ...rev, state: 'stale' }
      : rev,
  );

  return {
    plan: nextPlan,
    scenarios,
    clauses: nextClauses,
    evidence: nextEvidence,
    lastValidation: nextValidation,
    reviews: updatedReviews,
  };
}

export function createReviewPublication(
  state: StoredProjectState,
  reviewer: string,
  decision: ReviewDecision,
  timestampIso: string,
): ReviewPublication {
  const { plan, clauses, evidence, scenarios } = state;
  const validation = scenarios
    ? assessLayout(plan.layout, clauses, evidence, scenarios, plan.revision)
    : validate(null, clauses, plan.layout, evidence, plan.revision);
  const checkFingerprint = computeCheckFingerprint(state.plan, validation);

  return {
    reviewId: `rev-${state.plan.planId}-r${state.plan.revision}-${checkFingerprint}`,
    reviewer,
    timestamp: timestampIso,
    checkFingerprint,
    decision,
    issueId: state.plan.linkedIssueId,
    state: 'pending',
    idempotencyMarker: `${state.plan.linkedIssueId}:${checkFingerprint}:${decision}`,
  };
}

export function runCandidateSearch(state: StoredProjectState) {
  const { plan, clauses, evidence, scenarios } = state;
  if (!scenarios?.length)
    throw new CaseFitError('INVALID_INPUT', 'Candidate verification requires a scenario');
  return optimize(plan.layout, clauses, evidence, scenarios, undefined, plan.revision);
}
