import {
  VALIDATOR_VERSION,
  computeCanonicalHash,
  type CaseEvidence,
  type CheckStatus,
  type ClauseCheckFinding,
  type ClauseVersion,
  type DisplayCase,
  type ExhibitionObject,
  type PlanRevision,
  type RoomLayout,
  type ValidationReport,
} from '@casefit/contracts';
import type { SimulationResult } from '@casefit/physics';

function intervalCovers(outerStart: string, outerEnd: string, innerStart: string, innerEnd: string): boolean {
  return Date.parse(outerStart) <= Date.parse(innerStart) && Date.parse(outerEnd) >= Date.parse(innerEnd);
}

function checkOpeningAccess(
  obj: ExhibitionObject,
  displayCase: DisplayCase,
  openingEvidence: CaseEvidence | undefined,
): { status: CheckStatus; reasons: string[]; evidenceVersions: string[] } {
  if (!openingEvidence || !openingEvidence.measuredClearOpeningM) {
    return {
      status: 'needs_evidence_indeterminate',
      reasons: [`Missing clear opening measurement for ${displayCase.label}`],
      evidenceVersions: [],
    };
  }

  if (openingEvidence.configurationId !== displayCase.configurationId) {
    return {
      status: 'needs_evidence_indeterminate',
      reasons: [`Stale opening evidence for ${displayCase.label} (configuration mismatch)`],
      evidenceVersions: [openingEvidence.revisionId],
    };
  }

  const measured = openingEvidence.measuredClearOpeningM;
  const required = obj.requiredClearOpeningM;

  if (obj.allowedOrientation === 'straight_in_fixed') {
    const fitsWidth = measured.widthM >= required.widthM;
    const fitsHeight = measured.heightM >= required.heightM;
    if (fitsWidth && fitsHeight) {
      return {
        status: 'meets_checked_conditions',
        reasons: [
          `${displayCase.label} clear opening (${(measured.widthM * 100).toFixed(0)}x${(measured.heightM * 100).toFixed(0)} cm) meets straight-in requirement`,
        ],
        evidenceVersions: [openingEvidence.revisionId],
      };
    }
    const fails: string[] = [];
    if (!fitsWidth) fails.push('opening width');
    if (!fitsHeight) fails.push('opening height');
    return {
      status: 'conflicts_with_checked_conditions',
      reasons: [`${displayCase.label} fails ${fails.join(' and ')} for straight-in installation`],
      evidenceVersions: [openingEvidence.revisionId],
    };
  }

  // Rotatable 90 deg or any: check either orientation
  const fitsNormal = measured.widthM >= required.widthM && measured.heightM >= required.heightM;
  const fitsRotated = measured.widthM >= required.heightM && measured.heightM >= required.widthM;
  if (fitsNormal || fitsRotated) {
    return {
      status: 'meets_checked_conditions',
      reasons: [`${displayCase.label} clear opening meets rotatable requirement`],
      evidenceVersions: [openingEvidence.revisionId],
    };
  }
  return {
    status: 'conflicts_with_checked_conditions',
    reasons: [`${displayCase.label} clear opening too small in all permitted orientations`],
    evidenceVersions: [openingEvidence.revisionId],
  };
}

function checkEnvelopeClause(
  clause: ClauseVersion,
  obj: ExhibitionObject,
  displayCase: DisplayCase,
  caseEvidence: CaseEvidence | undefined,
): { status: CheckStatus; reasons: string[]; evidenceVersions: string[] } {
  if (!caseEvidence || !caseEvidence.range) {
    return {
      status: 'needs_evidence_indeterminate',
      reasons: [`Missing ${clause.metric} evidence for ${displayCase.label}`],
      evidenceVersions: [],
    };
  }

  if (caseEvidence.configurationId !== displayCase.configurationId) {
    return {
      status: 'needs_evidence_indeterminate',
      reasons: [`Stale ${clause.metric} evidence for ${displayCase.label} (configuration mismatch)`],
      evidenceVersions: [caseEvidence.revisionId],
    };
  }

  if (
    caseEvidence.applicableObjectIds &&
    !caseEvidence.applicableObjectIds.includes(obj.objectId)
  ) {
    return {
      status: 'needs_evidence_indeterminate',
      reasons: [`Evidence ${caseEvidence.revisionId} does not cover loading of ${obj.label}`],
      evidenceVersions: [caseEvidence.revisionId],
    };
  }

  if (
    !intervalCovers(
      caseEvidence.timeCoverage.start,
      caseEvidence.timeCoverage.end,
      obj.displayInterval.start,
      obj.displayInterval.end,
    )
  ) {
    return {
      status: 'needs_evidence_indeterminate',
      reasons: [`Incomplete time coverage for ${displayCase.label} (${clause.metric})`],
      evidenceVersions: [caseEvidence.revisionId],
    };
  }

  // Entire accepted operating envelope must fit within the verified clause bounds
  const fitsMin = caseEvidence.range.min >= clause.bounds.min;
  const fitsMax = caseEvidence.range.max <= clause.bounds.max;
  if (fitsMin && fitsMax) {
    return {
      status: 'meets_checked_conditions',
      reasons: [
        `${displayCase.label} ${clause.metric} envelope fits verified bounds`,
      ],
      evidenceVersions: [caseEvidence.revisionId],
    };
  }

  return {
    status: 'conflicts_with_checked_conditions',
    reasons: [
      `${displayCase.label} ${clause.metric} envelope (${caseEvidence.range.min}..${caseEvidence.range.max}) exceeds verified clause bounds (${clause.bounds.min}..${clause.bounds.max})`,
    ],
    evidenceVersions: [caseEvidence.revisionId],
  };
}

/**
 * Deterministic validator: checks verified clauses against layout, evidence, and simulation.
 * Never returns a pass when evidence is missing, unverified, stale, or indeterminate.
 */
export function validate(
  simulation: SimulationResult | null,
  clauses: ClauseVersion[],
  layout: RoomLayout,
  evidence: CaseEvidence[],
  revision = 1,
): ValidationReport {
  const caseById = new Map(layout.cases.map((c) => [c.caseId, c]));
  const objectById = new Map(layout.objects.map((o) => [o.objectId, o]));
  const findings: ClauseCheckFinding[] = [];
  const unknowns: string[] = [];

  if (simulation?.validityFlags.indeterminate) {
    unknowns.push(...simulation.validityFlags.reasons);
  }

  for (const clause of clauses) {
    const obj = objectById.get(clause.objectId);
    if (!obj) {
      findings.push({
        clauseId: clause.clauseId,
        clauseVersion: clause.version,
        objectId: clause.objectId,
        metric: clause.metric,
        status: 'needs_evidence_indeterminate',
        reasons: [`Referenced object ${clause.objectId} is missing from layout`],
        evidenceVersions: [],
      });
      unknowns.push(`Missing object ${clause.objectId}`);
      continue;
    }

    if (clause.state !== 'verified') {
      findings.push({
        clauseId: clause.clauseId,
        clauseVersion: clause.version,
        objectId: clause.objectId,
        caseId: obj.assignedCaseId,
        metric: clause.metric,
        status: 'needs_evidence_indeterminate',
        reasons: [`Clause ${clause.clauseId} is ${clause.state}, requires human verification`],
        evidenceVersions: [],
      });
      unknowns.push(`Unverified clause ${clause.clauseId}`);
      continue;
    }

    if (!obj.assignedCaseId) {
      findings.push({
        clauseId: clause.clauseId,
        clauseVersion: clause.version,
        objectId: clause.objectId,
        metric: clause.metric,
        status: 'needs_evidence_indeterminate',
        reasons: [`Object ${obj.label} is not assigned to any display case`],
        evidenceVersions: [],
      });
      unknowns.push(`Unassigned object ${obj.objectId}`);
      continue;
    }

    const displayCase = caseById.get(obj.assignedCaseId);
    if (!displayCase) {
      findings.push({
        clauseId: clause.clauseId,
        clauseVersion: clause.version,
        objectId: clause.objectId,
        caseId: obj.assignedCaseId,
        metric: clause.metric,
        status: 'needs_evidence_indeterminate',
        reasons: [`Assigned case ${obj.assignedCaseId} not found in layout`],
        evidenceVersions: [],
      });
      unknowns.push(`Missing case ${obj.assignedCaseId}`);
      continue;
    }

    const matchingEvidence = evidence.find(
      (ev) => ev.caseId === displayCase.caseId && ev.metric === clause.metric,
    );

    const outcome =
      clause.metric === 'clear_opening'
        ? checkOpeningAccess(obj, displayCase, matchingEvidence)
        : checkEnvelopeClause(clause, obj, displayCase, matchingEvidence);

    if (outcome.status === 'needs_evidence_indeterminate') {
      unknowns.push(...outcome.reasons);
    }

    findings.push({
      clauseId: clause.clauseId,
      clauseVersion: clause.version,
      objectId: clause.objectId,
      caseId: displayCase.caseId,
      metric: clause.metric,
      status: outcome.status,
      reasons: outcome.reasons,
      evidenceVersions: outcome.evidenceVersions,
    });
  }

  let overallStatus: CheckStatus = 'meets_checked_conditions';
  if (findings.some((f) => f.status === 'conflicts_with_checked_conditions')) {
    overallStatus = 'conflicts_with_checked_conditions';
  } else if (
    findings.length === 0 ||
    findings.some((f) => f.status === 'needs_evidence_indeterminate') ||
    unknowns.length > 0
  ) {
    overallStatus = 'needs_evidence_indeterminate';
  }

  const validationHash = computeCanonicalHash({
    validatorVersion: VALIDATOR_VERSION,
    simulationHash: simulation?.inputHash ?? null,
    clauses: clauses.map((c) => ({ id: c.clauseId, v: c.version, bounds: c.bounds, state: c.state })),
    evidence: evidence.map((e) => ({ id: e.evidenceId, v: e.version, rev: e.revisionId, range: e.range, open: e.measuredClearOpeningM })),
    assignments: layout.objects.map((o) => ({ id: o.objectId, caseId: o.assignedCaseId })),
  });

  return {
    overallStatus,
    revision,
    validationHash,
    validatorVersion: VALIDATOR_VERSION,
    findings,
    unknowns,
  };
}

export function computeCheckFingerprint(
  plan: PlanRevision,
  validation: ValidationReport,
): string {
  return computeCanonicalHash({
    planId: plan.planId,
    revision: plan.revision,
    validationHash: validation.validationHash,
  });
}
