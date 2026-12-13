import {
  VALIDATOR_VERSION,
  type Candidate,
  type CaseEvidence,
  type ClauseVersion,
  type OptimizationResult,
  type RoomLayout,
  type RunScenario,
} from '@casefit/contracts';
import { validate } from './validator.js';

export interface SearchBudget {
  maxStates: number;
  maxTimeMs: number;
  maxCandidates: number;
}

const DEFAULT_BUDGET: SearchBudget = {
  maxStates: 2000,
  maxTimeMs: 1000,
  maxCandidates: 10,
};

/**
 * Exact assignment search (depth-first backtracking) for small layouts.
 * Preserves user pins, checks static/evidence constraints per assignment,
 * and distinguishes proved infeasibility from truncated search.
 */
export function optimize(
  baseLayout: RoomLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  _scenarios: RunScenario[],
  budget: SearchBudget = DEFAULT_BUDGET,
): OptimizationResult {
  const startMs = Date.now();
  const objects = baseLayout.objects;
  const cases = baseLayout.cases;

  let exploredStates = 0;
  let prunedStates = 0;
  let truncated = false;
  const candidates: Candidate[] = [];
  const rejectedReasons: string[] = [];

  const currentAssignment: Record<string, string> = {};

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
        const movesFromBase = objects.reduce(
          (acc, o) => acc + (o.assignedCaseId && o.assignedCaseId !== currentAssignment[o.objectId] ? 1 : 0),
          0,
        );
        candidates.push({
          candidateId: `cand-${candidates.length + 1}`,
          assignments: { ...currentAssignment },
          validation: report,
          objectiveScores: {
            installationCost: movesFromBase * 100,
            operatingEnergyJ: 0,
            layoutDeviation: movesFromBase,
            conservationMargin: 1,
          },
          movesFromBase,
          reasons: report.findings.flatMap((f) => f.reasons),
        });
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
      // Cheap static weight & interior fit check before recursing
      const fitsWeight = obj.weightKg <= c.maxLoadKg;
      const fitsInterior =
        obj.mountedDimensionsM.widthM <= c.interiorDimensionsM.widthM &&
        obj.mountedDimensionsM.heightM <= c.interiorDimensionsM.heightM &&
        obj.mountedDimensionsM.depthM <= c.interiorDimensionsM.depthM;

      if (!fitsWeight || !fitsInterior) {
        prunedStates++;
        rejectedReasons.push(`${obj.label} exceeds interior/weight capacity of ${c.label}`);
        continue;
      }

      currentAssignment[obj.objectId] = c.caseId;
      dfs(objIdx + 1);
      if (truncated) return;
    }
  }

  dfs(0);

  candidates.sort((a, b) => a.movesFromBase - b.movesFromBase);
  const topCandidates = candidates.slice(0, budget.maxCandidates);

  const searchStatus = truncated
    ? 'truncated'
    : topCandidates.length > 0
      ? 'exact_complete'
      : 'infeasible';

  return {
    searchStatus,
    provedOptimalMoves: !truncated && topCandidates.length > 0,
    candidates: topCandidates,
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
