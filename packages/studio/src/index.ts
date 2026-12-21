import { z } from 'zod';
import {
  TimeIntervalSchema,
  RoomLayoutSchema,
  ClauseVersionSchema,
  CaseEvidenceSchema,
  SCHEMA_VERSION,
  VALIDATOR_VERSION,
  canonicalStringify,
  canonicalUnits,
  createSharedIntegrationFixture,
  type PlanRevision,
  type ClauseVersion,
  type CaseEvidence,
  type ReviewPublication,
  type ValidationReport,
  type OptimizationResult,
} from '@casefit/contracts';
import {
  EnvironmentSchema,
  humidityRatioFromTRH,
  ScenarioSchema,
  compile,
  ENGINE_VERSION,
  type Environment,
  type Scenario,
} from '@casefit/physics';
import {
  assessAndOptimize,
  computeCheckFingerprint,
  exploreAdjustments,
  type Trial,
} from '@casefit/optimizer';

import { libraryProposals } from './britishLibrary.js';
export * from './britishLibrary.js';

export type Plan = PlanRevision & { layout: PlanRevision['layout'] & { environment: Environment } };
export type Draft = {
  plan: Plan;
  clauses: ClauseVersion[];
  evidence: CaseEvidence[];
  scenarios: Scenario[];
  synthetic: boolean;
};
export type Rights = { edit: boolean; verify: boolean; review: boolean };
export type Access = Rights & { project: string; id: string; key: string; actor: string };
export type Result = {
  trials: Trial[];
  validation: ValidationReport;
  optimization: OptimizationResult & { paretoCandidates: OptimizationResult['candidates'] };
};
export type Job = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  message?: string;
  result?: Result;
  started: string;
};
export type Review = ReviewPublication & { revision: number; commentId?: string };
export type Summary = { revision: number; author: string; saved: string; name: string };
export type Board = { draft: Draft; reviews: Review[]; job?: Job; history: Summary[] };
export type Workspace = {
  access: Access;
  board?: Board;
  changedSources: string[];
  recovery?: { revision: number; positions: number[] };
};

// A stored assessment can outlive a validator deployment. Keep the audit trail
// but require fresh checks before displaying or publishing a current decision.
export function currentBoard(b: Board): Board {
  if (b.job?.status !== 'done' || b.job.result?.validation.validatorVersion === VALIDATOR_VERSION) return b;
  return { ...b, job: undefined, reviews: b.reviews.map((r) => ({ ...r, state: 'stale' })) };
}

export const localAccess: Access = {
  project: 'EXH',
  id: '101',
  key: 'EXH-101',
  actor: 'Local reviewer',
  edit: true,
  verify: true,
  review: true,
};
export function starter(access: Access, synthetic = true): Draft {
  const { plan, evidence, clauses } = createSharedIntegrationFixture();
  const layout = plan.layout;
  layout.venueName = synthetic ? 'East Gallery' : 'New exhibition';
  layout.objects[0]!.label = 'Mounted textile';
  layout.objects[0]!.assignedCaseId = 'case-b';
  const environment = EnvironmentSchema.parse({
    placements: layout.cases.map(({ caseId }, i) => ({
      caseId,
      xM: [2.4, 6, 9.6][i],
      yM: [5, 3, 5][i],
      widthM: 1.85,
      depthM: 1.25,
      heightM: 1.36,
      baseM: 0.72,
    })),
    rooms: [{ zoneId: 'zone-1', prescribed: true }],
    assumptions: [
      'Constant room conditions unless changed. Case dimensions and properties are assumed until documented.',
    ],
  });
  if (!synthetic) {
    layout.objects = [];
    layout.cases = [];
    environment.placements = [];
  }
  return {
    plan: {
      ...plan,
      projectId: access.project,
      linkedIssueId: access.key,
      planId: 'issue-' + access.id,
      author: access.actor,
      revision: 0,
      layout: { ...layout, environment },
    },
    clauses: synthetic ? clauses : [],
    evidence: synthetic ? evidence : [],
    synthetic,
    scenarios: [
      ScenarioSchema.parse({
        scenarioId: 'Baseline',
        provenance: 'representative_synthetic',
        startUtc: plan.interval.start,
        weather: [],
        modelVersion: ENGINE_VERSION,
        timestepSeconds: 900,
        seed: 0,
        unsupportedConditions: [],
      }),
    ],
  };
}

export function parchmentStarter(access: Access): Draft {
  const draft = starter(access);
  const { layout } = draft.plan;
  layout.venueName = 'The Royal Manuscript';
  const manuscript = layout.objects[0]!;
  manuscript.objectId = 'obj-parchment';
  manuscript.collectionsRecordId = 'MS-0042';
  manuscript.label = 'Illuminated parchment';
  manuscript.mountedDimensionsM = { widthM: 0.7, heightM: 0.4, depthM: 0.08 };
  manuscript.requiredClearOpeningM = { widthM: 0.7, heightM: 0.4 };
  manuscript.weightKg = 4;
  for (const clause of draft.clauses) {
    clause.objectId = manuscript.objectId;
    clause.source.sourceDocumentId = 'LOAN-MS-0042';
    if (clause.metric === 'clear_opening') clause.bounds.min = 0.7;
  }
  // The synthetic loan uses the general profile. Retain the original access
  // clause and its source, which are specific to the mounted manuscript.
  const opening = draft.clauses.find((c) => c.metric === 'clear_opening')!;
  let sequence = 0;
  const limits = libraryProposals(manuscript, [], () => 'ms-display-' + ++sequence);
  for (const limit of limits) {
    limit.state = 'verified';
    limit.verifier = 'registrar.demo';
  }
  draft.clauses = [limits[0]!, opening, ...limits.slice(1)];
  layout.environment.objectLight = [{ objectId: manuscript.objectId, transmission: 0.85 }];
  layout.environment.lights = layout.environment.placements.map((p) => ({
    zoneId: layout.zones[0]!.zoneId,
    id: 'lamp-' + p.caseId,
    xM: p.xM,
    yM: p.yM,
    heightM: 3.5,
    intensityCd: 90,
    powerW: 4,
    aimX: 0,
    aimY: 0,
    aimZ: -1,
  }));
  // Same initial meter reading, different leakage and moisture buffering.
  const T = 293.15;
  layout.zones[0]!.baselineHumidityRatio = humidityRatioFromTRH(T, 0.68);
  const scenario = draft.scenarios[0]!;
  scenario.scenarioId = 'Humid gallery';
  scenario.initialCases = layout.cases.map(({ caseId }) => ({
    caseId,
    tempK: T,
    humidityRatio: humidityRatioFromTRH(T, 0.52),
  }));
  for (const item of layout.cases) {
    if (item.caseId === 'case-b') Object.assign(item, { leakageAch: 0.035, sorbentBufferFactor: 9 });
    if (item.caseId === 'case-c') Object.assign(item, { leakageAch: 0.01, sorbentBufferFactor: 399 });
  }
  layout.environment.assumptions = [
    'Synthetic exercise with constant room conditions and idealized moisture buffering.',
    'Initial case readings are scenario inputs. No live sensor or calibrated forecast.',
    'Synthetic lamps and 85% transmission. UV comes from fictional case records only.',
    'British Library general display limits for training. Confirm object-specific terms and manual approvals separately.',
  ];
  // Fictional case evidence, independent of the simulated baseline.
  const record = draft.evidence.find((e) => e.caseId === 'case-b' && e.metric === 'relative_humidity')!;
  record.range = { min: 0.5, max: 0.68 };
  record.revisionId = 'rh-ms-b-r1';
  for (const item of layout.cases) {
    for (const [metric, min, max] of [
      ['temperature', 292.15, 293.65],
      ['temperature_change_24h', 0, 1.5],
      ['rh_change_24h', 0, 0.03],
      ['illuminance_lux', 0, 45],
      ['uv_per_lumen', 0, 0],
    ] as const) {
      const id = 'sample-' + item.caseId + '-' + metric;
      draft.evidence.push({
        evidenceId: id,
        caseId: item.caseId,
        version: 1,
        metric,
        kind: 'accepted_envelope',
        range: { min, max },
        units: canonicalUnits[metric],
        timeCoverage: { ...draft.plan.interval },
        configurationId: item.configurationId,
        revisionId: id + '-r1',
      });
      item.evidenceIds.push(id);
    }
  }
  return draft;
}

export class InputError extends Error {}
export function requireInput(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InputError(message);
}
const schema = z.object({
  plan: z.object({ layout: RoomLayoutSchema, interval: TimeIntervalSchema }),
  clauses: z.array(ClauseVersionSchema).max(100),
  evidence: z.array(CaseEvidenceSchema).max(150),
  scenarios: z.array(ScenarioSchema).min(1).max(4),
  synthetic: z.boolean(),
});
function unique(ids: string[]) {
  requireInput(new Set(ids).size === ids.length, 'Duplicate identifiers. Check the inventory and evidence.');
  for (const id of ids)
    requireInput(
      /^[\w .-]{1,96}$/.test(id) && !(id in Object.prototype),
      'Use short, unique identifiers with letters, numbers, spaces, dots, hyphens or underscores.',
    );
}
export function parseDraft(value: unknown, access: Access): Draft {
  requireInput(
    new TextEncoder().encode(JSON.stringify(value)).length < 160000,
    'Plan exceeds 160 KB. Reduce weather samples or inventory.',
  );
  const parsed = schema.safeParse(value);
  const env = EnvironmentSchema.safeParse((value as Draft)?.plan?.layout?.environment);
  if (!parsed.success || !env.success) {
    const issue = (parsed.error ?? env.error)!.issues[0]!;
    throw new InputError(issue.path.join('.') + ' — ' + issue.message);
  }
  const { plan, clauses, evidence, scenarios, synthetic } = parsed.data;
  const layout = { ...plan.layout, environment: env.data };
  const { cases, objects, zones, environment } = layout;
  requireInput(
    cases.length <= 32 && objects.length <= 40 && zones.length <= 12,
    'Maximum of 12 rooms, 32 cases and 40 objects per plan.',
  );
  for (const ids of [
    clauses.map((c) => c.clauseId),
    evidence.map((e) => e.evidenceId),
    scenarios.map((s) => s.scenarioId),
    cases.map((c) => c.caseId),
    objects.map((o) => o.objectId),
    zones.map((r) => r.zoneId),
  ])
    unique(ids);
  requireInput(environment.placements.length === cases.length, 'Place every display case before saving.');
  requireInput(
    zones.every((r) => r.polygonM.every((p) => Math.max(Math.abs(p.xM), Math.abs(p.yM)) <= 100000)),
    'Use a local origin within 100 km of the gallery.',
  );
  for (const o of objects) {
    requireInput(
      Date.parse(o.displayInterval.start) >= Date.parse(plan.interval.start) &&
        Date.parse(o.displayInterval.end) <= Date.parse(plan.interval.end),
      'Object dates must fall within the exhibition.',
    );
  }
  for (const c of clauses) {
    requireInput(
      objects.some((o) => o.objectId === c.objectId),
      'Missing object for requirement.',
    );
    requireInput(c.units === canonicalUnits[c.metric], 'Invalid requirement units.');
    if (c.metric === 'temperature_change_24h' || c.metric === 'rh_change_24h' || c.metric === 'uv_per_lumen')
      requireInput(c.bounds.min === 0, 'Changes and UV limits must start at zero.');
    if (c.metric === 'relative_humidity' || c.metric === 'rh_change_24h')
      requireInput(c.bounds.min >= 0 && c.bounds.max <= 1, 'Relative humidity must be 0–100%.');
    if (c.source.sourceDocumentId.startsWith('confluence:'))
      requireInput(/^confluence:\d+$/.test(c.source.sourceDocumentId), 'Invalid Confluence page ID.');
  }
  for (const e of evidence) {
    requireInput(
      cases.some((c) => c.caseId === e.caseId) && e.units === canonicalUnits[e.metric],
      'Check evidence case and units.',
    );
    requireInput(
      e.applicableObjectIds?.every((id) => objects.some((o) => o.objectId === id)) ?? true,
      'Evidence refers to a missing object.',
    );
    if (e.range && ['temperature_change_24h', 'rh_change_24h', 'uv_per_lumen'].includes(e.metric))
      requireInput(e.range.min >= 0, 'Changes and UV readings cannot be negative.');
    if ((e.metric === 'relative_humidity' || e.metric === 'rh_change_24h') && e.range)
      requireInput(e.range.min >= 0 && e.range.max <= 1, 'Relative humidity must be 0–100%.');
  }
  for (const c of cases)
    c.evidenceIds = evidence.filter((e) => e.caseId === c.caseId).map((e) => e.evidenceId);
  for (const s of scenarios) {
    requireInput(
      s.timestepSeconds >= 60 && s.timestepSeconds <= 3600,
      'Sampling interval must be 60–3600 seconds.',
    );
    if (s.provenance === 'measured_logger')
      requireInput(
        s.weather.length >= 2 &&
          Date.parse(s.weather[0]!.timestamp) <= Date.parse(plan.interval.start) &&
          Date.parse(s.weather.at(-1)!.timestamp) >= Date.parse(plan.interval.end),
        'Measured scenarios require dated weather coverage across the exhibition.',
      );
  }
  try {
    const model = compile(layout);
    for (const s of scenarios) s.modelVersion = model.modelVersion;
  } catch (error) {
    throw new InputError(error instanceof Error ? error.message : 'Check room geometry and equipment.');
  }
  return {
    plan: {
      ...plan,
      layout,
      projectId: access.project,
      planId: 'issue-' + access.id,
      linkedIssueId: access.key,
      revision: 0,
      schemaVersion: SCHEMA_VERSION,
      author: access.actor,
    },
    clauses,
    evidence,
    scenarios,
    synthetic,
  };
}
export function saveRevision(
  previous: Board | undefined,
  value: unknown,
  expected: number,
  user: Access,
  now: string,
): Board {
  requireInput(user.edit, 'Jira edit permission required.');
  const old = previous?.draft;
  requireInput(
    (old?.plan.revision ?? 0) === expected,
    'A newer revision is available. Reload before saving.',
  );
  const draft = parseDraft(value, user);
  const { plan, clauses, evidence } = draft;
  plan.revision = expected + 1;
  if (expected) plan.parentRevision = expected;
  const example = plan.layout.objects.some((o) => o.objectId === 'obj-parchment')
    ? parchmentStarter(user)
    : starter(user);
  const matches = (a: unknown, b: unknown) => canonicalStringify(a) === canonicalStringify(b);
  // A new case specification invalidates envelope and opening evidence. Position
  // changes inside one room are assessed by physics without changing the rated case.
  for (const item of plan.layout.cases) {
    const prior = old?.plan.layout.cases.find((c) => c.caseId === item.caseId);
    if (!prior) continue;
    const rated = ({ label, evidenceIds, configurationId, ...rest }: typeof item) => rest;
    if (!matches(rated(item), rated(prior)) && item.configurationId === prior.configurationId) {
      item.configurationId = item.caseId + '-r' + plan.revision;
      if (item.configurationId === prior.configurationId) item.configurationId += '-updated';
    }
    if (item.configurationId !== prior.configurationId) {
      requireInput(
        !evidence.some(
          (e) =>
            e.caseId === item.caseId &&
            e.configurationId === item.configurationId &&
            old?.evidence.some((p) => p.evidenceId === e.evidenceId && p.revisionId === e.revisionId),
        ),
        'Use a new evidence revision when renewing a case configuration.',
      );
    }
  }
  const initialExample =
    !old && draft.synthetic && matches(clauses, example.clauses) && matches(evidence, example.evidence);
  if (!user.verify && !initialExample) {
    requireInput(matches(old?.evidence ?? [], evidence), 'Only evidence verifiers may change measurements.');
    for (const prior of old?.clauses ?? [])
      if (prior.state !== 'proposed')
        requireInput(
          clauses.some((c) => matches(c, prior)),
          'Only verifiers may amend reviewed requirements.',
        );
  }
  for (const c of clauses) {
    const prior = old?.clauses.find((p) => p.clauseId === c.clauseId);
    if (matches(prior, c) || initialExample) continue;
    requireInput(
      user.verify || c.state === 'proposed',
      'Only a designated verifier can review requirements.',
    );
    c.version = (prior?.version ?? 0) + 1;
    if (c.state === 'verified') c.verifier = user.actor;
    else delete c.verifier;
  }
  for (const e of evidence) {
    const prior = old?.evidence.find((p) => p.evidenceId === e.evidenceId);
    if (!prior || prior.configurationId !== e.configurationId || prior.caseId !== e.caseId)
      requireInput(
        e.revisionId.trim() &&
          !old?.evidence.some(
            (p) =>
              (p.evidenceId === e.evidenceId || (p.caseId === e.caseId && p.metric === e.metric)) &&
              p.revisionId.trim() === e.revisionId.trim() &&
              (p.configurationId !== e.configurationId || p.caseId !== e.caseId),
          ),
        'Use a new evidence revision when changing its case or configuration.',
      );
    if (!matches(e, prior)) e.version = (prior?.version ?? 0) + 1;
  }
  if (old)
    requireInput(
      old.synthetic === draft.synthetic,
      'Start a separate issue to switch between examples and real plans.',
    );
  const reviews = (previous?.reviews ?? []).map((r) => ({ ...r, state: 'stale' as const }));
  const history = [
    { revision: plan.revision, author: user.actor, saved: now, name: plan.layout.venueName },
    ...(previous?.history ?? []),
  ].slice(0, 30);
  return { draft, reviews: reviews.slice(0, 30), history };
}
export function assess(d: Draft): Result {
  const { plan, clauses, evidence, scenarios } = d;
  const { validation, optimization } = assessAndOptimize(
    plan.layout,
    clauses,
    evidence,
    scenarios,
    { maxTimeMs: 8000, maxStates: 5000, maxCandidates: 5 },
    plan.revision,
  );
  const shown = new Set(optimization.candidates.map((c) => c.candidateId));
  optimization.paretoCandidates = optimization.paretoCandidates.filter((c) => shown.has(c.candidateId));
  const missing = plan.layout.objects.filter(
    (o) =>
      !clauses.some((c) => c.objectId === o.objectId && (c.state === 'verified' || c.state === 'proposed')),
  );
  if (missing.length || !plan.layout.objects.length) {
    validation.unknowns.push('Add a requirement for each object.');
    if (validation.overallStatus !== 'conflicts_with_checked_conditions')
      validation.overallStatus = 'needs_evidence_indeterminate';
    optimization.candidates = [];
    optimization.paretoCandidates = [];
    optimization.verification = 'incomplete';
    optimization.provedOptimalMoves = false;
  }
  const trials =
    !missing.length &&
    !optimization.candidates.length &&
    validation.overallStatus === 'conflicts_with_checked_conditions'
      ? exploreAdjustments(plan.layout, clauses, evidence, scenarios, plan.revision)
      : [];
  return { validation, optimization, trials };
}
export function prepareReview(
  board: Board,
  user: Access,
  decision: Review['decision'],
  now: string,
  marker: string,
): Review {
  requireInput(user.review, 'Review and comment permissions required.');
  const result = board.job?.result;
  const { plan } = board.draft;
  requireInput(
    board.job?.status === 'done' &&
      result?.validation.revision === plan.revision &&
      result.validation.validatorVersion === VALIDATOR_VERSION,
    'Run checks on the saved revision first.',
  );
  requireInput(
    decision !== 'approved' ||
      (!board.draft.synthetic &&
        result.validation.overallStatus === 'meets_checked_conditions' &&
        board.draft.scenarios.some((s) => s.provenance === 'measured_logger')),
    'A real plan with measured inputs and passing checks is required for a positive review.',
  );
  const checkFingerprint = computeCheckFingerprint(plan, result.validation);
  return {
    decision,
    revision: plan.revision,
    reviewer: user.actor,
    timestamp: now,
    issueId: plan.linkedIssueId,
    checkFingerprint,
    state: 'pending',
    reviewId: 'review-' + marker,
    idempotencyMarker: marker,
  };
}
export const decisions = {
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
  approved: 'Design accepted for planning',
};
export function reviewText(r: Review, synthetic: boolean) {
  return (
    'CaseFit ' +
    (synthetic ? '[synthetic exercise] ' : '') +
    '· Revision ' +
    r.revision +
    ' · ' +
    decisions[r.decision] +
    '. Check the CaseFit panel for the current revision. This record does not authorize installation or conservation approval. [' +
    r.idempotencyMarker +
    ']'
  );
}
