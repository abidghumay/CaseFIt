import {
  CaseFitError,
  computeCanonicalHash,
  type CaseEvidence,
  type ClauseVersion,
  type ValidationReport,
} from '@casefit/contracts';
import { compile, simulateDisplay, type PhysicalLayout, type PhysicalScenario } from '@casefit/physics';
import { validateIndexed } from './validator.js';
import { indexEvidence, overlap, type EvidenceIndex } from './coverage.js';

/** The same full-period checks apply to the current assignment and every finalist. */
export function assessLayout(
  layout: PhysicalLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: PhysicalScenario[],
  revision = 1,
  deadlineMs = Infinity,
): ValidationReport {
  return assessIndexed(
    layout,
    clauses,
    evidence,
    scenarios,
    revision,
    deadlineMs,
    indexEvidence(layout.cases, evidence),
    compile,
    simulateDisplay,
  );
}

// Share one integrated window across limits on the same object and dates.
// The physics engine already integrates whole-display doses for every receiver.
function lightWindows(layout: PhysicalLayout, clauses: ClauseVersion[]) {
  if (!layout.environment?.objectLight?.length) return;
  const objects = new Map(layout.objects.map((o) => [o.objectId, o]));
  const windows = new Map<string, { objectId: string; from: number; to: number }>();
  for (const c of clauses) {
    if (c.state !== 'verified' || (c.metric !== 'illuminance_lux' && c.metric !== 'lux_hours')) continue;
    const obj = objects.get(c.objectId);
    if (!obj) continue;
    const span = overlap(obj.displayInterval, c.effectiveDates);
    if (!span) continue;
    if (
      c.metric === 'lux_hours' &&
      span.from === Date.parse(obj.displayInterval.start) &&
      span.to === Date.parse(obj.displayInterval.end)
    )
      continue;
    windows.set(JSON.stringify([obj.objectId, span.from, span.to]), { objectId: obj.objectId, ...span });
  }
  return windows.size ? [...windows.values()] : undefined;
}

export function assessIndexed(
  layout: PhysicalLayout,
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: PhysicalScenario[],
  revision: number,
  deadlineMs: number,
  index: EvidenceIndex,
  configure: typeof compile,
  run: typeof simulateDisplay,
): ValidationReport {
  const reports: ValidationReport[] = [];
  const failures: string[] = [];
  if (!scenarios.length) failures.push('No assessment scenario provided');
  let model: ReturnType<typeof compile> | undefined;
  const windows = lightWindows(layout, clauses);
  for (const scenario of scenarios) {
    if (Date.now() >= deadlineMs) {
      failures.push('Search deadline exceeded');
      break;
    }
    try {
      model ??= configure(layout);
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) {
        failures.push('Search deadline exceeded');
        break;
      }
      const result = run(model, scenario, Math.min(30000, remaining), windows);
      reports.push(validateIndexed(result, clauses, layout, evidence, revision, index));
    } catch (error) {
      if (!(error instanceof CaseFitError)) throw error;
      failures.push(`[${scenario.scenarioId}] ${error.message}`);
    }
  }

  if (reports.length === 1 && !failures.length) return reports[0]!;
  const base = reports[0] ?? validateIndexed(null, clauses, layout, evidence, revision, index);
  const checks = reports.flatMap((r) => r.scenarios);
  const unknowns = [
    ...failures,
    ...checks.flatMap((c) => c.unknowns.map((reason) => `[${c.scenarioId}] ${reason}`)),
    ...(!checks.length ? base.unknowns : []),
  ];
  const conflict = 'conflicts_with_checked_conditions';
  const pass = 'meets_checked_conditions';
  return {
    ...base,
    scope: 'simulation',
    scenarios: checks,
    findings: checks.length
      ? checks.flatMap((c) =>
          c.findings.map((f) => ({
            ...f,
            reasons: f.reasons.map((reason) => `[${c.scenarioId}] ${reason}`),
          })),
        )
      : base.findings,
    unknowns,
    overallStatus:
      base.overallStatus === conflict || checks.some((c) => c.status === conflict)
        ? conflict
        : unknowns.length || checks.some((c) => c.status !== pass)
          ? 'needs_evidence_indeterminate'
          : pass,
    validationHash: computeCanonicalHash({
      base: base.validationHash,
      scenarios,
      hashes: reports.map((r) => r.validationHash),
      failures,
    }),
  };
}
