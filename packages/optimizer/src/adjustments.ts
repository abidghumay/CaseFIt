import type { CaseEvidence, ClauseVersion, ValidationReport, RoomLayout } from '@casefit/contracts';
import type { Environment, PhysicalScenario } from '@casefit/physics';
import { assessLayout } from './assessment.js';
import { validate } from './validator.js';

export type Adjustment =
  | { kind: 'case'; id: string; field: 'xM' | 'yM' | 'rotationDeg'; from: number; to: number }
  | { kind: 'equipment'; id: string; field: 'setpointK' | 'rhSetpoint'; from: number; to: number };
export type Trial = { change: Adjustment; validation: ValidationReport };
export function applyAdjustment(env: Environment, edit: Adjustment) {
  if (edit.kind === 'case') {
    const pose = env.placements.find((p) => p.caseId === edit.id);
    if (pose && pose[edit.field] === edit.from) pose[edit.field] = edit.to;
  } else {
    const unit = env.equipment.find((u) => u.id === edit.id);
    if (unit && unit[edit.field] === edit.from) unit[edit.field] = edit.to;
  }
}

// Try one change at a time, only when the base assignment already meets static
// requirements. These are draft suggestions, never instructions to a device.
export function exploreAdjustments(
  layout: RoomLayout & { environment: Environment },
  clauses: ClauseVersion[],
  evidence: CaseEvidence[],
  scenarios: PhysicalScenario[],
  revision: number,
  budgetMs = 3000,
) {
  const deadline = Date.now() + budgetMs;
  const trials: Trial[] = [];
  const proposals: Adjustment[] = [];
  if (
    !scenarios.length ||
    validate(null, clauses, layout, evidence, revision).overallStatus !== 'meets_checked_conditions'
  )
    return trials;
  for (const pose of layout.environment.placements) {
    const group = layout.objects.filter((o) => o.assignedCaseId === pose.caseId);
    if (!group.length || group.some((o) => o.pinned)) continue;
    for (const field of ['xM', 'yM', 'rotationDeg'] as const) {
      const from = pose[field];
      for (const delta of field === 'rotationDeg' ? [90] : [0.5, -0.5])
        proposals.push({ kind: 'case', id: pose.caseId, field, from, to: from + delta });
    }
  }
  for (const unit of layout.environment.equipment)
    for (const sign of [1, -1]) {
      proposals.push({
        kind: 'equipment',
        id: unit.id,
        field: 'setpointK',
        from: unit.setpointK,
        to: unit.setpointK + 0.5 * sign,
      });
      if (unit.rhSetpoint !== undefined && unit.moistureKgS > 0)
        proposals.push({
          kind: 'equipment',
          id: unit.id,
          field: 'rhSetpoint',
          from: unit.rhSetpoint,
          to: unit.rhSetpoint + 0.01 * sign,
        });
    }
  for (const change of proposals.slice(0, 32)) {
    if (Date.now() >= deadline || trials.length >= 2) break;
    const environment = {
      ...layout.environment,
      placements: layout.environment.placements.map((p) => ({ ...p })),
      equipment: layout.environment.equipment.map((u) => ({ ...u })),
    };
    applyAdjustment(environment, change);
    const validation = assessLayout(
      { ...layout, environment },
      clauses,
      evidence,
      scenarios,
      revision,
      deadline,
    );
    if (
      validation.overallStatus === 'meets_checked_conditions' &&
      validation.scenarios.length === scenarios.length
    )
      trials.push({ change, validation });
  }
  return trials;
}
