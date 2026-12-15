import {
  VALIDATOR_VERSION,
  type Candidate,
  type CaseEvidence,
  type ClauseVersion,
  type OptimizationResult,
  type RoomLayout,
  type ValidationReport,
} from '@casefit/contracts';
import type { PhysicalLayout, PhysicalScenario } from '@casefit/physics';
import { assessLayout } from './assessment.js';
import { intersectSimultaneousLimits, validate } from './validator.js';

export interface CuratorWeights {
  installationCost: number;
  operatingEnergy: number;
  layoutDeviation: number;
  conservationMargin: number;
}

export interface SearchBudget {
  maxStates: number;
  maxTimeMs: number;
  maxCandidates: number;
  weights?: CuratorWeights;
}

const DEFAULT_WEIGHTS: CuratorWeights = {
  installationCost: 1.0,
  operatingEnergy: 0.2,
  layoutDeviation: 1.0,
  conservationMargin: 0.5,
};

const DEFAULT_BUDGET: SearchBudget = {
  maxStates: 5000,
  maxTimeMs: 2000,
  maxCandidates: 10,
  weights: DEFAULT_WEIGHTS,
};

function computeConservationMargin(
  layout: RoomLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  report: ValidationReport,
): number {
  let minMargin = Number.POSITIVE_INFINITY;
  for (const clause of clauses) {
    if (clause.state !== 'verified' || clause.metric === 'clear_opening') continue;
    const obj = layout.objects.find((o) => o.objectId === clause.objectId);
    if (!obj?.assignedCaseId) continue;
    const ev = evidence.find((e) => e.caseId === obj.assignedCaseId && e.metric === clause.metric);
    if (!ev?.range) continue;
    const margin = Math.min(ev.range.min - clause.bounds.min, clause.bounds.max - ev.range.max);
    minMargin = Math.min(minMargin, margin);
    for (const check of report.scenarios) {
      const ranges = check.ranges[obj.assignedCaseId]!;
      const range =
        clause.metric === 'relative_humidity'
          ? ranges.rh
          : clause.metric === 'temperature'
            ? ranges.temperatureK
            : null;
      if (range)
        minMargin = Math.min(minMargin, range.min - clause.bounds.min, clause.bounds.max - range.max);
    }
  }
  return Number.isFinite(minMargin) ? Math.max(0, minMargin) : 0;
}

function worstEnergy(report: ValidationReport): number | null {
  const runs = report.scenarios;
  if (!runs.length || runs.some((r) => r.electricalJ === null)) return null;
  return Math.max(...runs.map((r) => r.electricalJ!));
}

function weightedScore(c: Candidate, weights: CuratorWeights): number {
  return (
    weights.installationCost * c.objectiveScores.installationCost +
    (c.objectiveScores.operatingEnergyJ === null
      ? 0
      : weights.operatingEnergy * c.objectiveScores.operatingEnergyJ) +
    weights.layoutDeviation * c.objectiveScores.layoutDeviation -
    weights.conservationMargin * c.objectiveScores.conservationMargin
  );
}

function dominates(a: Candidate, b: Candidate): boolean {
  const energyA = a.objectiveScores.operatingEnergyJ;
  const energyB = b.objectiveScores.operatingEnergyJ;
  const comparable = energyA !== null && energyB !== null;
  const betterOrEqual =
    a.objectiveScores.installationCost <= b.objectiveScores.installationCost &&
    (!comparable || energyA <= energyB) &&
    a.objectiveScores.layoutDeviation <= b.objectiveScores.layoutDeviation &&
    a.objectiveScores.conservationMargin >= b.objectiveScores.conservationMargin;
  const strictlyBetter =
    a.objectiveScores.installationCost < b.objectiveScores.installationCost ||
    (comparable && energyA < energyB) ||
    a.objectiveScores.layoutDeviation < b.objectiveScores.layoutDeviation ||
    a.objectiveScores.conservationMargin > b.objectiveScores.conservationMargin;
  return betterOrEqual && strictlyBetter;
}

/**
 * Retain non-dominated Pareto alternatives across installation cost, operating energy,
 * layout deviation, and conservation margin (Blueprint p. 8).
 */
export function retainParetoAlternatives(candidates: Candidate[]): Candidate[] {
  return candidates.filter((cand, idx) =>
    candidates.every((other, otherIdx) => idx === otherIdx || !dominates(other, cand)),
  );
}

/**
 * Exact assignment search (branch-and-bound) for small layouts,
 * with cross-lender pruning, curator weights, Pareto retention,
 * and independent physics finalist verification (Blueprint p. 5, 8).
 */
export function optimize(
  baseLayout: PhysicalLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: PhysicalScenario[],
  budget: SearchBudget = DEFAULT_BUDGET,
  revision = 1,
): OptimizationResult & { paretoCandidates: Candidate[] } {
  const startMs = Date.now();
  const weights = budget.weights ?? DEFAULT_WEIGHTS;
  const objects = baseLayout.objects;
  const cases = baseLayout.cases;
  const activeVerifiedClauses = clauses.filter((c) => c.state === 'verified');

  let exploredStates = 0;
  let prunedStates = 0;
  let truncated = false;
  let incomplete = false;
  const deadline = startMs + budget.maxTimeMs;
  const candidates: Candidate[] = [];
  const rejectedReasons: string[] = [];

  const currentAssignment: Record<string, string> = {};
  const caseLoadKg: Record<string, number> = Object.fromEntries(cases.map((c) => [c.caseId, 0]));

  function dfs(objIdx: number): void {
    if (exploredStates >= budget.maxStates || Date.now() - startMs >= budget.maxTimeMs) {
      truncated = true;
      return;
    }

    if (objIdx === objects.length) {
      exploredStates++;
      const candidateLayout: RoomLayout = {
        ...baseLayout,
        objects: objects.map((o) => ({
          ...o,
          assignedCaseId: currentAssignment[o.objectId],
        })),
      };
      // Empty scenarios are supported for explicitly evidence-only assignment searches.
      const preliminary = validate(null, clauses, candidateLayout, evidence, revision);
      const report =
        scenarios.length && preliminary.overallStatus === 'meets_checked_conditions'
          ? assessLayout(candidateLayout, clauses, evidence, scenarios, revision, deadline)
          : preliminary;
      if (Date.now() >= deadline) truncated = true;
      if (report.overallStatus !== 'meets_checked_conditions') {
        if (scenarios.length && report.overallStatus === 'needs_evidence_indeterminate') incomplete = true;
        const prefix = report.scenarios.length === 1 ? `[${report.scenarios[0]!.scenarioId}] ` : '';
        for (const reason of report.unknowns) rejectedReasons.push(prefix + reason);
        for (const f of report.findings)
          if (f.status !== 'meets_checked_conditions')
            for (const reason of f.reasons) rejectedReasons.push(prefix + reason);
        return;
      }

      const movesFromBase = objects.filter(
        (o) => o.assignedCaseId && o.assignedCaseId !== currentAssignment[o.objectId],
      ).length;
      candidates.push({
        candidateId: `cand-${candidates.length + 1}`,
        assignments: { ...currentAssignment },
        validation: report,
        objectiveScores: {
          installationCost: movesFromBase * 100,
          operatingEnergyJ: worstEnergy(report),
          layoutDeviation: movesFromBase,
          conservationMargin: computeConservationMargin(candidateLayout, clauses, evidence, report),
        },
        movesFromBase,
        reasons: report.findings.flatMap((f) => f.reasons),
      });
      return;
    }

    const obj = objects[objIdx]!;
    const allowedCases =
      obj.pinned && obj.assignedCaseId ? cases.filter((c) => c.caseId === obj.assignedCaseId) : cases;

    for (const c of allowedCases) {
      // 1. Cheap static capacity & interior fit pruning
      const nextLoad = (caseLoadKg[c.caseId] ?? 0) + obj.weightKg;
      const fitsInterior =
        obj.mountedDimensionsM.widthM <= c.interiorDimensionsM.widthM &&
        obj.mountedDimensionsM.heightM <= c.interiorDimensionsM.heightM &&
        obj.mountedDimensionsM.depthM <= c.interiorDimensionsM.depthM;

      if (nextLoad > c.maxLoadKg || !fitsInterior) {
        prunedStates++;
        rejectedReasons.push(`${obj.label} exceeds interior/weight capacity of ${c.label}`);
        continue;
      }

      // 2. Partial cross-lender RH compatibility pruning
      const assignedIdsInCase = Object.entries(currentAssignment)
        .filter(([, cid]) => cid === c.caseId)
        .map(([oid]) => oid);
      const rhBoundsInCase = activeVerifiedClauses
        .filter(
          (cl) =>
            cl.metric === 'relative_humidity' &&
            (cl.objectId === obj.objectId || assignedIdsInCase.includes(cl.objectId)),
        )
        .map((cl) => cl.bounds);
      if (rhBoundsInCase.length >= 2 && !intersectSimultaneousLimits(rhBoundsInCase).feasible) {
        prunedStates++;
        rejectedReasons.push(`Pruned cross-lender RH conflict in ${c.label} with ${obj.label}`);
        continue;
      }

      currentAssignment[obj.objectId] = c.caseId;
      caseLoadKg[c.caseId] = nextLoad;
      dfs(objIdx + 1);
      delete currentAssignment[obj.objectId];
      caseLoadKg[c.caseId] = nextLoad - obj.weightKg;
      if (truncated) return;
    }
  }

  dfs(0);

  // Stable tie-break: movesFromBase asc, weightedScore asc, deterministic assignment string
  candidates.sort((a, b) => {
    if (a.movesFromBase !== b.movesFromBase) return a.movesFromBase - b.movesFromBase;
    const diff = weightedScore(a, weights) - weightedScore(b, weights);
    if (Math.abs(diff) > 1e-9) return diff;
    return JSON.stringify(a.assignments).localeCompare(JSON.stringify(b.assignments));
  });

  const topCandidates = candidates.slice(0, budget.maxCandidates);
  const paretoCandidates = retainParetoAlternatives(topCandidates);

  const searchStatus = truncated ? 'truncated' : topCandidates.length > 0 ? 'exact_complete' : 'infeasible';

  return {
    searchStatus,
    verification: !scenarios.length ? 'evidence_only' : incomplete || truncated ? 'incomplete' : 'complete',
    provedOptimalMoves: !truncated && !incomplete && topCandidates.length > 0,
    candidates: topCandidates,
    paretoCandidates,
    diagnostics: {
      exploredStates,
      prunedStates,
      budgetMs: budget.maxTimeMs,
      elapsedMs: Date.now() - startMs,
      engineVersion: VALIDATOR_VERSION,
      rejectedReasons: Array.from(new Set(rejectedReasons)),
    },
  };
}
