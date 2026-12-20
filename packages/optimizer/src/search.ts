import {
  VALIDATOR_VERSION,
  CaseFitError,
  type ExhibitionObject,
  type Candidate,
  type CaseEvidence,
  type ClauseVersion,
  type OptimizationResult,
  type RoomLayout,
  type ValidationReport,
} from '@casefit/contracts';
import {
  createDisplayRunner,
  prepareVenue,
  type PhysicalLayout,
  type PhysicalScenario,
} from '@casefit/physics';
import { assessIndexed } from './assessment.js';
import { indexEvidence, overlap, peakLoad, type EvidenceIndex } from './coverage.js';
import { checkIndexed, validateIndexed } from './validator.js';

export interface SearchBudget {
  maxStates: number;
  maxTimeMs: number;
  maxCandidates: number;
}

const DEFAULT_BUDGET: SearchBudget = {
  maxStates: 5000,
  maxTimeMs: 2000,
  maxCandidates: 10,
};

function computeConservationMargin(
  objects: Map<string, ExhibitionObject>,
  clauses: ClauseVersion[],
  resolve: EvidenceIndex,
  report: ValidationReport,
): number {
  let minMargin = Number.POSITIVE_INFINITY;
  for (const clause of clauses) {
    if (clause.state !== 'verified' || clause.metric === 'clear_opening') continue;
    const obj = objects.get(clause.objectId);
    if (!obj?.assignedCaseId) continue;
    const ev = resolve(obj.assignedCaseId, obj, clause);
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
  // Compare each distinct score vector once. Equal-score assignments are all alternatives.
  const groups = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const key = JSON.stringify(candidate.objectiveScores);
    const group = groups.get(key);
    if (group) group.push(candidate);
    else groups.set(key, [candidate]);
  }
  const vectors = [...groups.values()].map((group) => group[0]!);
  const retained = new Set(
    vectors
      .filter((a) => !vectors.some((b) => dominates(b, a)))
      .map((a) => JSON.stringify(a.objectiveScores)),
  );
  return candidates.filter((c) => retained.has(JSON.stringify(c.objectiveScores)));
}

function assignmentJob(
  base: PhysicalLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: PhysicalScenario[],
  revision: number,
) {
  const index = indexEvidence(base.cases, evidence);
  const { run, stats } = createDisplayRunner();
  let configure: ReturnType<typeof prepareVenue> | undefined;
  function assess(layout: PhysicalLayout, deadline = Infinity) {
    return assessIndexed(
      layout,
      clauses,
      evidence,
      scenarios,
      revision,
      deadline,
      index,
      (l) => (configure ??= prepareVenue(base.zones, base.environment?.cellSizeM))(l),
      run,
    );
  }
  return { index, assess, stats };
}

/** Share one bounded job across the current plan and its alternative assignments. */
export function assessAndOptimize(
  layout: PhysicalLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: PhysicalScenario[],
  budget: SearchBudget = DEFAULT_BUDGET,
  revision = 1,
) {
  const job = assignmentJob(layout, clauses, evidence, scenarios, revision);
  const validation = job.assess(layout);
  return { validation, optimization: search(layout, clauses, evidence, scenarios, budget, revision, job) };
}

export function optimize(
  baseLayout: PhysicalLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: PhysicalScenario[],
  budget: SearchBudget = DEFAULT_BUDGET,
  revision = 1,
): OptimizationResult & { paretoCandidates: Candidate[] } {
  return search(
    baseLayout,
    clauses,
    evidence,
    scenarios,
    budget,
    revision,
    assignmentJob(baseLayout, clauses, evidence, scenarios, revision),
  );
}

function search(
  baseLayout: PhysicalLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: PhysicalScenario[],
  budget: SearchBudget,
  revision: number,
  job: ReturnType<typeof assignmentJob>,
): OptimizationResult & { paretoCandidates: Candidate[] } {
  if (
    !Number.isSafeInteger(budget.maxStates) ||
    budget.maxStates < 1 ||
    !Number.isSafeInteger(budget.maxCandidates) ||
    budget.maxCandidates < 1 ||
    !Number.isFinite(budget.maxTimeMs) ||
    budget.maxTimeMs <= 0
  )
    throw new CaseFitError('INVALID_INPUT', 'Expected positive search limits');
  const startMs = Date.now();
  const { objects, cases } = baseLayout;
  const byId = new Map(cases.map((c) => [c.caseId, c]));
  const occupants = new Map(cases.map((c) => [c.caseId, [] as ExhibitionObject[]]));
  const limits = new Map<string, { from: number; to: number; min: number; max: number; metric: string }[]>();
  const original = new Map(objects.map((o) => [o.objectId, o]));
  for (const clause of clauses) {
    if (clause.state !== 'verified' || !['relative_humidity', 'temperature'].includes(clause.metric))
      continue;
    const obj = original.get(clause.objectId);
    const period = obj && overlap(obj.displayInterval, clause.effectiveDates);
    if (!period) continue;
    const group = limits.get(clause.objectId) ?? [];
    group.push({ ...period, ...clause.bounds, metric: clause.metric });
    limits.set(clause.objectId, group);
  }
  // Intervals on a line intersect iff every simultaneous pair intersects.
  function incompatible(obj: ExhibitionObject, group: ExhibitionObject[]) {
    const incoming = limits.get(obj.objectId);
    if (!incoming) return false;
    for (const other of group)
      for (const a of incoming)
        for (const b of limits.get(other.objectId) ?? [])
          if (a.metric === b.metric && a.from < b.to && b.from < a.to && (a.min > b.max || b.min > a.max))
            return true;
    return false;
  }

  let exploredStates = 0;
  let prunedStates = 0;
  let truncated = false;
  let incomplete = false;
  const deadline = startMs + budget.maxTimeMs;
  const candidates: Candidate[] = [];
  const rejectedReasons = new Set<string>();
  const reject = (reason: string) => {
    if (rejectedReasons.size < 100) rejectedReasons.add(reason);
  };
  const currentAssignment: Record<string, string> = Object.create(null);
  function rejected(report: Pick<ValidationReport, 'overallStatus' | 'unknowns' | 'findings'>, prefix = '') {
    if (scenarios.length && report.overallStatus === 'needs_evidence_indeterminate') incomplete = true;
    for (const reason of report.unknowns) reject(prefix + reason);
    for (const f of report.findings)
      if (f.status !== 'meets_checked_conditions') for (const reason of f.reasons) reject(prefix + reason);
  }
  function dfs(objIdx: number): void {
    if (objIdx === objects.length) {
      const candidateLayout: RoomLayout = {
        ...baseLayout,
        objects: objects.map((o) => ({
          ...o,
          assignedCaseId: currentAssignment[o.objectId],
        })),
      };
      // Screen before simulation without hashing a throwaway report. All returned
      // results, including evidence-only searches, still use the full validator.
      if (scenarios.length) {
        const preliminary = checkIndexed(null, clauses, candidateLayout, job.index);
        if (preliminary.overallStatus !== 'meets_checked_conditions') {
          if (Date.now() >= deadline) truncated = true;
          return rejected(preliminary);
        }
      }
      const report = scenarios.length
        ? job.assess(candidateLayout, deadline)
        : validateIndexed(null, clauses, candidateLayout, evidence, revision, job.index);
      if (Date.now() >= deadline) truncated = true;
      if (report.overallStatus !== 'meets_checked_conditions') {
        const prefix = report.scenarios.length === 1 ? `[${report.scenarios[0]!.scenarioId}] ` : '';
        return rejected(report, prefix);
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
          conservationMargin: computeConservationMargin(
            new Map(candidateLayout.objects.map((o) => [o.objectId, o])),
            clauses,
            job.index,
            report,
          ),
        },
        movesFromBase,
        reasons: report.findings.flatMap((f) => f.reasons),
      });
      return;
    }

    const obj = objects[objIdx]!;
    const pin = obj.pinned && obj.assignedCaseId;
    const allowedCases = pin ? (byId.has(pin) ? [byId.get(pin)!] : []) : cases;
    for (const c of allowedCases) {
      if (exploredStates >= budget.maxStates || Date.now() >= deadline) {
        truncated = true;
        return;
      }
      exploredStates++;
      const group = occupants.get(c.caseId)!;
      const { widthM, heightM, depthM } = obj.mountedDimensionsM;
      const inside = c.interiorDimensionsM;
      if (
        widthM > inside.widthM ||
        heightM > inside.heightM ||
        depthM > inside.depthM ||
        peakLoad([...group, obj]) > c.maxLoadKg
      ) {
        prunedStates++;
        reject(obj.label + ' exceeds interior/weight capacity of ' + c.label);
        continue;
      }
      if (incompatible(obj, group)) {
        prunedStates++;
        reject('Simultaneous environmental conflict in ' + c.label + ' with ' + obj.label);
        continue;
      }
      group.push(obj);
      currentAssignment[obj.objectId] = c.caseId;
      dfs(objIdx + 1);
      delete currentAssignment[obj.objectId];
      group.pop();
      if (truncated) return;
    }
  }

  dfs(0);

  // Cost and deviation are fixed multiples of moves. Keep the minimum-move guarantee.
  candidates.sort(
    (a, b) =>
      a.movesFromBase - b.movesFromBase ||
      b.objectiveScores.conservationMargin - a.objectiveScores.conservationMargin ||
      (a.objectiveScores.operatingEnergyJ ?? Infinity) - (b.objectiveScores.operatingEnergyJ ?? Infinity) ||
      JSON.stringify(a.assignments).localeCompare(JSON.stringify(b.assignments)),
  );
  const paretoCandidates = retainParetoAlternatives(candidates);
  const topCandidates = candidates.slice(0, budget.maxCandidates);
  if (Date.now() >= deadline) truncated = true;
  const searchStatus = truncated ? 'truncated' : topCandidates.length > 0 ? 'exact_complete' : 'infeasible';

  return {
    searchStatus,
    verification: !scenarios.length ? 'evidence_only' : incomplete || truncated ? 'incomplete' : 'complete',
    provedOptimalMoves: !truncated && !incomplete && topCandidates.length > 0,
    candidates: topCandidates,
    paretoCandidates,
    diagnostics: {
      ...job.stats,
      exploredStates,
      prunedStates,
      budgetMs: budget.maxTimeMs,
      elapsedMs: Date.now() - startMs,
      engineVersion: VALIDATOR_VERSION,
      rejectedReasons: [...rejectedReasons],
    },
  };
}
