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
import { indexEvidence, overlap, peakLoad, type EvidenceIndex } from './coverage.js';
import { sampledDayRange, type SimulationResult } from '@casefit/physics';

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

type OpeningOrientations = Map<
  string,
  Array<{ from: number; to: number; normal: boolean; rotated: boolean }>
>;

function checkOpeningAccess(
  clause: ClauseVersion,
  obj: ExhibitionObject,
  displayCase: DisplayCase,
  openingEvidence: CaseEvidence | undefined,
  orientations: OpeningOrientations,
): { status: CheckStatus; reasons: string[]; evidenceVersions: string[] } {
  if (!openingEvidence || !openingEvidence.measuredClearOpeningM) {
    return {
      status: 'needs_evidence_indeterminate',
      reasons: [`Missing clear opening measurement for ${displayCase.label}`],
      evidenceVersions: [],
    };
  }

  const uncertainty = openingEvidence.uncertainty ?? 0;
  const measured = {
    widthM: openingEvidence.measuredClearOpeningM.widthM - uncertainty,
    heightM: openingEvidence.measuredClearOpeningM.heightM - uncertainty,
  };
  const required = {
    widthM: Math.max(
      obj.requiredClearOpeningM.widthM,
      clause.requiredClearOpeningM?.widthM ?? 0,
      clause.bounds.min,
    ),
    heightM: Math.max(obj.requiredClearOpeningM.heightM, clause.requiredClearOpeningM?.heightM ?? 0),
  };

  if (obj.allowedOrientation === 'straight_in_fixed') {
    const fitsWidth = measured.widthM >= required.widthM && measured.widthM <= clause.bounds.max;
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

  const fitsNormal =
    measured.widthM >= required.widthM &&
    measured.widthM <= clause.bounds.max &&
    measured.heightM >= required.heightM;
  const fitsRotated =
    measured.widthM >= required.heightM &&
    measured.heightM >= required.widthM &&
    measured.heightM <= clause.bounds.max;
  const period = overlap(obj.displayInterval, clause.effectiveDates)!;
  const previous = orientations.get(obj.objectId) ?? [];
  const compatible = previous.every(
    (p) =>
      p.to <= period.from || period.to <= p.from || (fitsNormal && p.normal) || (fitsRotated && p.rotated),
  );
  previous.push({ ...period, normal: fitsNormal, rotated: fitsRotated });
  orientations.set(obj.objectId, previous);
  if (compatible && (fitsNormal || fitsRotated)) {
    return {
      status: 'meets_checked_conditions',
      reasons: [`${displayCase.label} clear opening meets rotatable requirement`],
      evidenceVersions: [openingEvidence.revisionId],
    };
  }
  return {
    status: 'conflicts_with_checked_conditions',
    reasons: [
      `${displayCase.label} has no permitted opening orientation satisfying simultaneous requirements`,
    ],
    evidenceVersions: [openingEvidence.revisionId],
  };
}

// Compare all sample pairs up to 24 hours apart, inclusive. Restrict
// the window to the object's active clause, including any partial day.
export function dailySwing(times: ArrayLike<number>, values: ArrayLike<number>, from: number, to: number) {
  if (times.length !== values.length || !Number.isFinite(from) || !Number.isFinite(to)) return;
  const dt = times[1]!;
  if (!(dt > 0 && dt <= 3600) || from < 0 || to > times[times.length - 1]!) return;
  let start = 0,
    end = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i]!;
    if (!Number.isFinite(t) || Math.abs(t - i * dt) > 1e-6) return;
    if (t < from) start++;
    if (t <= to) end++;
    if (t >= from && t <= to && !Number.isFinite(values[i])) return;
  }
  if (end - start < 2) return;
  return sampledDayRange(values, dt, start, end);
}

function describeRange(metric: ClauseMetric, range: NumericRange) {
  const [scale, offset, unit] = (
    {
      relative_humidity: [100, 0, '% RH'],
      temperature: [1, -273.15, ' °C'],
      temperature_change_24h: [1, 0, ' °C in 24 h'],
      rh_change_24h: [100, 0, ' percentage points in 24 h'],
      illuminance_lux: [1, 0, ' lux'],
      lux_hours: [1, 0, ' lux-hours'],
      uv_per_lumen: [1, 0, ' µW/lm'],
      clear_opening: [100, 0, ' cm'],
    } as const
  )[metric];
  const value = (v: number) => Number((v * scale + offset).toFixed(6));
  return (
    (range.min === range.max ? String(value(range.min)) : value(range.min) + '–' + value(range.max)) + unit
  );
}

function checkEnvelopeClause(
  clause: ClauseVersion,
  obj: ExhibitionObject,
  displayCase: DisplayCase,
  caseEvidence: CaseEvidence | undefined,
  simulation: SimulationResult | null,
  transmission?: number,
): { status: CheckStatus; reasons: string[]; evidenceVersions: string[] } {
  if (!caseEvidence || !caseEvidence.range) {
    return {
      status: 'needs_evidence_indeterminate',
      reasons: [`Missing ${clause.metric} evidence for ${displayCase.label}`],
      evidenceVersions: [],
    };
  }

  // Entire accepted operating envelope must fit within verified clause bounds
  const uncertainty = caseEvidence.uncertainty ?? 0;
  const fitsEvidenceMin = caseEvidence.range.min - uncertainty >= clause.bounds.min;
  const fitsEvidenceMax = caseEvidence.range.max + uncertainty <= clause.bounds.max;
  if (!fitsEvidenceMin || !fitsEvidenceMax) {
    return {
      status: 'conflicts_with_checked_conditions',
      reasons: [
        `${displayCase.label} evidence covers ${describeRange(clause.metric, { min: caseEvidence.range.min - uncertainty, max: caseEvidence.range.max + uncertainty })}. The requirement is ${describeRange(clause.metric, clause.bounds)}.`,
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
    if (simulation && (clause.metric === 'rh_change_24h' || clause.metric === 'temperature_change_24h')) {
      const rh = clause.metric === 'rh_change_24h';
      const start = Date.parse(simulation.coverage.startUtc!);
      const span = overlap(obj.displayInterval, clause.effectiveDates)!;
      const swing = dailySwing(
        simulation.timestampsS,
        rh ? simCase.rhFraction : simCase.tempK,
        (span.from - start) / 1000,
        (span.to - start) / 1000,
      );
      const evidenceVersions = [caseEvidence.revisionId];
      if (swing === undefined)
        return {
          status: 'needs_evidence_indeterminate',
          reasons: ['Incomplete 24-hour change readings for ' + displayCase.label],
          evidenceVersions,
        };
      const fits = swing <= clause.bounds.max + 1e-10;
      const describe = (v: number) =>
        rh ? (100 * v).toFixed(2) + ' percentage points' : v.toFixed(2) + ' °C';
      return {
        status: fits ? 'meets_checked_conditions' : 'conflicts_with_checked_conditions',
        reasons: [
          displayCase.label +
            ' · largest sampled ' +
            (rh ? 'humidity' : 'temperature') +
            ' change within 24 h was ' +
            describe(swing) +
            ' (limit ' +
            describe(clause.bounds.max) +
            ')',
        ],
        evidenceVersions,
      };
    }
    if (simulation && (clause.metric === 'lux_hours' || clause.metric === 'illuminance_lux')) {
      const dose = simulation.objects[clause.objectId]?.luxHours;
      const readings = simCase.illuminanceLux;
      const span = overlap(obj.displayInterval, clause.effectiveDates)!;
      const period = simulation.lightWindows?.find(
        (p) => p.objectId === obj.objectId && p.from === span.from && p.to === span.to,
      );
      const full =
        span.from === Date.parse(obj.displayInterval.start) &&
        span.to === Date.parse(obj.displayInterval.end);
      const missing = () => ({
        status: 'needs_evidence_indeterminate' as const,
        reasons: ['Missing object light transmission or lighting coverage for ' + clause.objectId],
        evidenceVersions: [caseEvidence.revisionId],
      });
      if (
        dose == null ||
        transmission === undefined ||
        !readings?.length ||
        readings.length !== simulation.timestampsS.length
      )
        return missing();
      let min = full ? dose : (period?.luxHours ?? NaN),
        max = min;
      if (clause.metric === 'illuminance_lux') {
        min = period?.min ?? Infinity;
        max = period?.max ?? -Infinity;
        const start = Date.parse(simulation.coverage.startUtc!);
        for (let i = 0; i < readings.length; i++) {
          const at = start + simulation.timestampsS[i]! * 1000;
          if (at < span.from || at >= span.to) continue;
          const lux = readings[i]! * transmission;
          min = Math.min(min, lux);
          max = Math.max(max, lux);
        }
      }
      if (!Number.isFinite(min) || !Number.isFinite(max)) return missing();
      const fits = min >= clause.bounds.min && max <= clause.bounds.max;
      return {
        status: fits ? 'meets_checked_conditions' : 'conflicts_with_checked_conditions',
        reasons: [
          displayCase.label +
            ' predicted ' +
            (clause.metric === 'illuminance_lux' ? 'object illuminance of ' : 'exposure of ') +
            min.toFixed(2) +
            '–' +
            max.toFixed(2) +
            (clause.metric === 'illuminance_lux' ? ' lux' : ' lux-hours') +
            (fits ? ' within ' : ' outside ') +
            describeRange(clause.metric, clause.bounds),
        ],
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
          `Simulated ${clause.metric} in ${displayCase.label} reached ${describeRange(clause.metric, simRange)}. The requirement is ${describeRange(clause.metric, clause.bounds)}.`,
        ],
        evidenceVersions: [caseEvidence.revisionId],
      };
    }
  }

  return {
    status: 'meets_checked_conditions',
    reasons: [
      clause.metric === 'uv_per_lumen'
        ? displayCase.label + ' · UV fits the accepted evidence envelope. No UV simulation.'
        : `${displayCase.label} evidence fits the required ${describeRange(clause.metric, clause.bounds)}.`,
    ],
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
  return validateIndexed(
    simulation,
    clauses,
    layout,
    evidence,
    revision,
    indexEvidence(layout.cases, evidence),
  );
}

/** Internal to a single assessment job. The public validate API always builds its own index. */
export function checkIndexed(
  simulation: SimulationResult | null,
  clauses: ClauseVersion[],
  layout: RoomLayout,
  resolve: EvidenceIndex,
) {
  const activeClauses = clauses.filter((c) => c.state !== 'superseded' && c.state !== 'rejected');
  const caseById = new Map(layout.cases.map((c) => [c.caseId, c]));
  const objectById = new Map(layout.objects.map((o) => [o.objectId, o]));
  const findings: ClauseCheckFinding[] = [];
  const unknowns: string[] = [];

  if (simulation) {
    const { coverage, validityFlags, timestampsS } = simulation;
    if (simulation.layoutHash !== computeCanonicalHash(layout)) unknowns.push('Stale simulation layout');
    if (simulation.mode === 'interactive_preview') unknowns.push('Preview cannot verify a layout');
    if (simulation.status !== 'completed' || validityFlags.indeterminate)
      unknowns.push(`Simulation ${simulation.status}`, ...validityFlags.reasons);
    const start = Date.parse(coverage.startUtc ?? '');
    const end = start + coverage.completedS * 1000;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      coverage.completedS !== coverage.requestedS ||
      timestampsS.length < 2 ||
      timestampsS.length !== coverage.samples ||
      timestampsS[0] !== 0 ||
      timestampsS.at(-1) !== coverage.completedS ||
      layout.objects.some(
        ({ displayInterval: d }) => !(start <= Date.parse(d.start) && end >= Date.parse(d.end)),
      )
    )
      unknowns.push('Incomplete simulation coverage');
    for (const { caseId } of layout.cases) {
      const c = simulation.cases[caseId];
      if (
        !c ||
        c.caseId !== caseId ||
        c.tempK.length !== coverage.samples ||
        c.rhFraction.length !== coverage.samples ||
        [c.rhRange, c.tempRangeK].some(
          (r) => !Number.isFinite(r.min) || !Number.isFinite(r.max) || r.min > r.max,
        )
      )
        unknowns.push(`Missing or incomplete simulation for ${caseId}`);
    }
  }
  // Never evaluate stale or partial ranges against the current layout.
  const usable = unknowns.length === 0 ? simulation : null;

  const byCase = new Map<string, ExhibitionObject[]>();
  const limitsByCase = new Map<string, ClauseVersion[]>();
  const orientations: OpeningOrientations = new Map();
  for (const obj of layout.objects) {
    if (!obj.assignedCaseId || !caseById.has(obj.assignedCaseId)) {
      unknowns.push('Missing assignment for ' + obj.objectId);
      continue;
    }
    const group = byCase.get(obj.assignedCaseId) ?? [];
    group.push(obj);
    byCase.set(obj.assignedCaseId, group);
  }

  // 1. Physical case load & interior dimension checks
  for (const displayCase of layout.cases) {
    const assignedObjects = byCase.get(displayCase.caseId) ?? [];
    for (const obj of assignedObjects) {
      const mounted = obj.mountedDimensionsM;
      const inside = displayCase.interiorDimensionsM;
      if (
        mounted.widthM > inside.widthM ||
        mounted.heightM > inside.heightM ||
        mounted.depthM > inside.depthM
      ) {
        findings.push({
          clauseId: `physical-fit-${displayCase.caseId}-${obj.objectId}`,
          clauseVersion: 1,
          objectId: obj.objectId,
          caseId: displayCase.caseId,
          metric: 'clear_opening',
          status: 'conflicts_with_checked_conditions',
          reasons: [`${obj.label} exceeds interior dimensions of ${displayCase.label}`],
          evidenceVersions: [],
        });
      }
    }
    const totalWeightKg = peakLoad(assignedObjects);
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

    if (!overlap(obj.displayInterval, clause.effectiveDates)) {
      unknowns.push('Clause outside display period: ' + clause.clauseId);
      continue;
    }
    const group = limitsByCase.get(displayCase.caseId) ?? [];
    group.push(clause);
    limitsByCase.set(displayCase.caseId, group);
    const matchingEvidence = resolve(displayCase.caseId, obj, clause);
    const outcome =
      clause.metric === 'clear_opening'
        ? checkOpeningAccess(clause, obj, displayCase, matchingEvidence, orientations)
        : checkEnvelopeClause(
            clause,
            obj,
            displayCase,
            matchingEvidence,
            usable,
            (layout as import('@casefit/physics').PhysicalLayout).environment?.objectLight?.find(
              (o) => o.objectId === obj.objectId,
            )?.transmission,
          );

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
    const caseObjects = byCase.get(displayCase.caseId) ?? [];
    if (caseObjects.length < 2) continue;

    for (const metric of uniformMetrics) {
      const relevantClauses = (limitsByCase.get(displayCase.caseId) ?? []).filter((c) => c.metric === metric);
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

  return { overallStatus, findings, unknowns, activeClauses, usable };
}

export function validateIndexed(
  simulation: SimulationResult | null,
  clauses: ClauseVersion[],
  layout: RoomLayout,
  evidence: CaseEvidence[],
  revision: number,
  resolve: EvidenceIndex,
): ValidationReport {
  const { overallStatus, findings, unknowns, activeClauses, usable } = checkIndexed(
    simulation,
    clauses,
    layout,
    resolve,
  );
  const validationHash = computeCanonicalHash({
    validatorVersion: VALIDATOR_VERSION,
    simulationHash: simulation?.inputHash ?? null,
    revision,
    layout,
    clauses: activeClauses,
    evidence,
    findings,
    unknowns,
  });

  return {
    scope: simulation ? 'simulation' : 'evidence_only',
    scenarios: simulation
      ? [
          {
            scenarioId: simulation.scenarioId,
            provenance: simulation.provenance,
            modelVersion: simulation.modelVersion,
            inputHash: simulation.inputHash,
            startUtc: simulation.coverage.startUtc,
            completedS: simulation.coverage.completedS,
            electricalJ: usable?.electricalJ ?? null,
            ranges: Object.fromEntries(
              Object.entries(usable?.cases ?? {}).map(([id, c]) => [
                id,
                { rh: c.rhRange, temperatureK: c.tempRangeK },
              ]),
            ),
            status: overallStatus,
            findings,
            unknowns,
          },
        ]
      : [],
    overallStatus,
    revision,
    validationHash,
    validatorVersion: VALIDATOR_VERSION,
    findings,
    unknowns,
  };
}

export function computeCheckFingerprint(plan: PlanRevision, validation: ValidationReport): string {
  return computeCanonicalHash({
    planId: plan.planId,
    revision: plan.revision,
    validationHash: validation.validationHash,
  });
}
