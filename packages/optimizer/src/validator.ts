import {
  VALIDATOR_VERSION,
  computeCanonicalHash,
  type CaseEvidence,
  type CheckStatus,
  type ClauseCheckFinding,
  type ClauseMetric,
  type ClauseVersion,
  type DisplayCase,
  type ExhibitionObject,
  type NumericRange,
  type PlanRevision,
  type RoomLayout,
  type TimeInterval,
  type ValidationReport,
} from '@casefit/contracts';
import type { SimulationResult } from '@casefit/physics';

export interface TimeSlice {
  startMs: number;
  endMs: number;
}

/**
 * Partition the time axis at all display, clause, and evidence boundaries (Blueprint p. 8).
 */
export function partitionTimeAxis(intervals: TimeInterval[]): TimeSlice[] {
  const points = new Set<number>();
  for (const iv of intervals) {
    const s = Date.parse(iv.start);
    const e = Date.parse(iv.end);
    if (Number.isFinite(s) && Number.isFinite(e) && s < e) {
      points.add(s);
      points.add(e);
    }
  }
  const sorted = Array.from(points).sort((a, b) => a - b);
  const slices: TimeSlice[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    slices.push({ startMs: sorted[i]!, endMs: sorted[i + 1]! });
  }
  return slices;
}

function intervalsOverlap(aStartMs: number, aEndMs: number, bStartMs: number, bEndMs: number): boolean {
  return aStartMs < bEndMs && bStartMs < aEndMs;
}

function intervalCovers(outerStart: string, outerEnd: string, innerStart: string, innerEnd: string): boolean {
  return Date.parse(outerStart) <= Date.parse(innerStart) && Date.parse(outerEnd) >= Date.parse(innerEnd);
}

/**
 * Intersect simultaneous uniform environmental bounds (e.g. RH or Temperature)
 * for multiple clauses active at the same time in the same uniformly mixed case.
 */
export function intersectSimultaneousLimits(boundsList: NumericRange[]): {
  feasible: boolean;
  intersection: NumericRange | null;
} {
  if (boundsList.length === 0) {
    return { feasible: true, intersection: null };
  }
  let min = Number.NEGATIVE_INFINITY;
  let max = Number.POSITIVE_INFINITY;
  for (const b of boundsList) {
    if (b.min > min) min = b.min;
    if (b.max < max) max = b.max;
  }
  if (min > max) {
    return { feasible: false, intersection: null };
  }
  return { feasible: true, intersection: { min, max } };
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
  simulation: SimulationResult | null,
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

  // Entire accepted operating envelope must fit within verified clause bounds
  const fitsEvidenceMin = caseEvidence.range.min >= clause.bounds.min;
  const fitsEvidenceMax = caseEvidence.range.max <= clause.bounds.max;
  if (!fitsEvidenceMin || !fitsEvidenceMax) {
    return {
      status: 'conflicts_with_checked_conditions',
      reasons: [
        `${displayCase.label} ${clause.metric} envelope (${caseEvidence.range.min}..${caseEvidence.range.max}) exceeds verified clause bounds (${clause.bounds.min}..${clause.bounds.max})`,
      ],
      evidenceVersions: [caseEvidence.revisionId],
    };
  }

  // If simulation results are provided, also check simulated envelope for RH / Temperature
  const simCase = simulation?.cases[displayCase.caseId];
  if (simCase) {
    if (simCase.supersaturationDetected) {
      return {
        status: 'needs_evidence_indeterminate',
        reasons: [`Simulation flagged supersaturation risk in ${displayCase.label}`],
        evidenceVersions: [caseEvidence.revisionId],
      };
    }
    const simRange =
      clause.metric === 'relative_humidity'
        ? simCase.rhRange
        : clause.metric === 'temperature'
          ? simCase.tempRangeK
          : null;
    if (simRange && (simRange.min < clause.bounds.min || simRange.max > clause.bounds.max)) {
      return {
        status: 'conflicts_with_checked_conditions',
        reasons: [
          `Simulated ${clause.metric} in ${displayCase.label} (${simRange.min.toFixed(3)}..${simRange.max.toFixed(3)}) exceeds clause bounds (${clause.bounds.min}..${clause.bounds.max})`,
        ],
        evidenceVersions: [caseEvidence.revisionId],
      };
    }
  }

  return {
    status: 'meets_checked_conditions',
    reasons: [`${displayCase.label} ${clause.metric} envelope fits verified bounds`],
    evidenceVersions: [caseEvidence.revisionId],
  };
}

/**
 * Deterministic validator: checks verified clauses against layout, evidence,
 * cross-lender simultaneous limits, physical capacity, and simulation results.
 * Never returns a pass when evidence is missing, unverified, stale, or indeterminate.
 */
export function validate(
  simulation: SimulationResult | null,
  clauses: ClauseVersion[],
  layout: RoomLayout,
  evidence: CaseEvidence[],
  revision = 1,
): ValidationReport {
  const activeClauses = clauses.filter((c) => c.state !== 'superseded');
  const caseById = new Map(layout.cases.map((c) => [c.caseId, c]));
  const objectById = new Map(layout.objects.map((o) => [o.objectId, o]));
  const findings: ClauseCheckFinding[] = [];
  const unknowns: string[] = [];

  if (simulation?.validityFlags.indeterminate) {
    unknowns.push(...simulation.validityFlags.reasons);
  }

  // 1. Physical case load & interior dimension checks
  for (const displayCase of layout.cases) {
    const assignedObjects = layout.objects.filter((o) => o.assignedCaseId === displayCase.caseId);
    const totalWeightKg = assignedObjects.reduce((sum, o) => sum + o.weightKg, 0);
    if (totalWeightKg > displayCase.maxLoadKg) {
      findings.push({
        clauseId: `physical-load-${displayCase.caseId}`,
        clauseVersion: 1,
        objectId: assignedObjects.map((o) => o.objectId).join(','),
        caseId: displayCase.caseId,
        metric: 'clear_opening',
        status: 'conflicts_with_checked_conditions',
        reasons: [
          `${displayCase.label} total load (${totalWeightKg} kg) exceeds maxLoadKg (${displayCase.maxLoadKg} kg)`,
        ],
        evidenceVersions: [],
      });
    }
  }

  // 2. Per-clause checks (temporal coverage, verification state, evidence, simulation)
  for (const clause of activeClauses) {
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
        : checkEnvelopeClause(clause, obj, displayCase, matchingEvidence, simulation);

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

  // 3. Cross-lender simultaneous uniform limit intersection per (case, metric, time slice)
  const uniformMetrics: ClauseMetric[] = ['relative_humidity', 'temperature'];
  for (const displayCase of layout.cases) {
    const caseObjects = layout.objects.filter((o) => o.assignedCaseId === displayCase.caseId);
    if (caseObjects.length < 2) continue;

    for (const metric of uniformMetrics) {
      const relevantClauses = activeClauses.filter(
        (c) =>
          c.state === 'verified' &&
          c.metric === metric &&
          caseObjects.some((o) => o.objectId === c.objectId),
      );
      if (relevantClauses.length < 2) continue;

      const slices = partitionTimeAxis([
        ...caseObjects.map((o) => o.displayInterval),
        ...relevantClauses.map((c) => c.effectiveDates),
      ]);

      for (const slice of slices) {
        const activeInSlice = relevantClauses.filter((c) => {
          const obj = objectById.get(c.objectId)!;
          return (
            intervalsOverlap(
              slice.startMs,
              slice.endMs,
              Date.parse(obj.displayInterval.start),
              Date.parse(obj.displayInterval.end),
            ) &&
            intervalsOverlap(
              slice.startMs,
              slice.endMs,
              Date.parse(c.effectiveDates.start),
              Date.parse(c.effectiveDates.end),
            )
          );
        });

        if (activeInSlice.length >= 2) {
          const { feasible } = intersectSimultaneousLimits(activeInSlice.map((c) => c.bounds));
          if (!feasible) {
            findings.push({
              clauseId: `cross-lender-${displayCase.caseId}-${metric}`,
              clauseVersion: 1,
              objectId: activeInSlice.map((c) => c.objectId).join(','),
              caseId: displayCase.caseId,
              metric,
              status: 'conflicts_with_checked_conditions',
              reasons: [
                `Cross-lender ${metric} conflict in ${displayCase.label}: simultaneous verified bounds do not overlap (${activeInSlice.map((c) => `${c.objectId}: ${c.bounds.min}..${c.bounds.max}`).join(' vs ')})`,
              ],
              evidenceVersions: [],
            });
            break;
          }
        }
      }
    }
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
    clauses: activeClauses.map((c) => ({
      id: c.clauseId,
      v: c.version,
      bounds: c.bounds,
      state: c.state,
    })),
    evidence: evidence.map((e) => ({
      id: e.evidenceId,
      v: e.version,
      rev: e.revisionId,
      range: e.range,
      open: e.measuredClearOpeningM,
    })),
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
