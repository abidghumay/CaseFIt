import {
  VALIDATOR_VERSION,
  type Candidate,
  type CaseEvidence,
  type ClauseVersion,
  type OptimizationResult,
  type RoomLayout,
  type RunScenario,
} from '@casefit/contracts';
import { compile, simulate } from '@casefit/physics';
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
): number {
  let minMargin = Number.POSITIVE_INFINITY;
  for (const clause of clauses) {
    if (clause.state !== 'verified' || clause.metric === 'clear_opening') continue;
    const obj = layout.objects.find((o) => o.objectId === clause.objectId);
    if (!obj?.assignedCaseId) continue;
    const ev = evidence.find((e) => e.caseId === obj.assignedCaseId && e.metric === clause.metric);
    if (!ev?.range) continue;
    const margin = Math.min(ev.range.min - clause.bounds.min, clause.bounds.max - ev.range.max);
    if (margin < minMargin) minMargin = margin;
  }
  return Number.isFinite(minMargin) ? Math.max(0, minMargin) : 0;
}

function weightedScore(c: Candidate, weights: CuratorWeights): number {
  return (
    weights.installationCost * c.objectiveScores.installationCost +
    weights.operatingEnergy * c.objectiveScores.operatingEnergyJ +
    weights.layoutDeviation * c.objectiveScores.layoutDeviation -
    weights.conservationMargin * c.objectiveScores.conservationMargin
  );
}

function dominates(a: Candidate, b: Candidate): boolean {
  const betterOrEqual =
    a.objectiveScores.installationCost <= b.objectiveScores.installationCost &&
    a.objectiveScores.operatingEnergyJ <= b.objectiveScores.operatingEnergyJ &&
    a.objectiveScores.layoutDeviation <= b.objectiveScores.layoutDeviation &&
    a.objectiveScores.conservationMargin >= b.objectiveScores.conservationMargin;
  const strictlyBetter =
    a.objectiveScores.installationCost < b.objectiveScores.installationCost ||
    a.objectiveScores.operatingEnergyJ < b.objectiveScores.operatingEnergyJ ||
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
  baseLayout: RoomLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: RunScenario[],
  budget: SearchBudget = DEFAULT_BUDGET,
): OptimizationResult & { paretoCandidates: Candidate[] } {
  const startMs = Date.now();
  const weights = budget.weights ?? DEFAULT_WEIGHTS;
  const objects = baseLayout.objects;
  const cases = baseLayout.cases;
  const activeVerifiedClauses = clauses.filter((c) => c.state === 'verified');

  let exploredStates = 0;
  let prunedStates = 0;
  let truncated = false;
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
      const report = validate(null, clauses, candidateLayout, evidence);
      if (report.overallStatus === 'meets_checked_conditions') {
        // Independent finalist verification with physics & named stress scenarios
        let simPassed = true;
        for (const scenario of scenarios) {
          const model = compile(candidateLayout);
          const mode =
            scenario.provenance === 'stress_test' ? 'stress_test' : 'full_assessment';
          const sim = simulate(model, scenario, { mode });
          const simReport = validate(sim, clauses, candidateLayout, evidence);
          if (simReport.overallStatus !== 'meets_checked_conditions') {
            simPassed = false;
            const failReasons = simReport.findings
              .filter((f) => f.status !== 'meets_checked_conditions')
              .flatMap((f) => f.reasons.map((r) => `[${scenario.scenarioId}] ${r}`));
            rejectedReasons.push(...failReasons);
            break;
          }
        }

        if (simPassed) {
          const movesFromBase = objects.reduce(
            (acc, o) =>
              acc + (o.assignedCaseId && o.assignedCaseId !== currentAssignment[o.objectId] ? 1 : 0),
            0,
          );
          const margin = computeConservationMargin(candidateLayout, clauses, evidence);
          candidates.push({
            candidateId: `cand-${candidates.length + 1}`,
            assignments: { ...currentAssignment },
            validation: report,
            objectiveScores: {
              installationCost: movesFromBase * 100,
              operatingEnergyJ: 0,
              layoutDeviation: movesFromBase,
              conservationMargin: margin,
            },
            movesFromBase,
            reasons: report.findings.flatMap((f) => f.reasons),
          });
        }
      } else {
        rejectedReasons.push(
          ...report.findings
            .filter((f) => f.status !== 'meets_checked_conditions')
            .flatMap((f) => f.reasons),
        );
      }
      return;
    }

    const obj = objects[objIdx]!;
    const allowedCases =
      obj.pinned && obj.assignedCaseId
        ? cases.filter((c) => c.caseId === obj.assignedCaseId)
        : cases;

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

  const searchStatus = truncated
    ? 'truncated'
    : topCandidates.length > 0
      ? 'exact_complete'
      : 'infeasible';

  return {
    searchStatus,
    provedOptimalMoves: !truncated && topCandidates.length > 0,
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
