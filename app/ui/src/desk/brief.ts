import type { Draft, Result, Workspace } from '@casefit/studio';
import { validate } from '@casefit/optimizer';

export type Destination = 'Designer' | 'Requirements' | 'Environment' | 'Checks' | 'Review';
export const conflict = 'conflicts_with_checked_conditions';
const pass = 'meets_checked_conditions';
const cm = (n: number) => Number((n * 100).toFixed(3));
export function schedule(draft: Draft) {
  const { start, end } = draft.plan.interval;
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const a = new Date(start),
    b = new Date(end);
  if (!(a < b)) return { dates: 'Check exhibition dates', days: 0 };
  return { dates: fmt.formatRange(a, b), days: Math.ceil((b.getTime() - a.getTime()) / 86400000) };
}

export function statusOf(workspace: Workspace, dirty: boolean) {
  const { board, changedSources } = workspace;
  const job = board?.job,
    review = board?.reviews[0];
  const changed = changedSources.length > 0;
  const running = job?.status === 'running' || job?.status === 'queued';
  const current =
    review &&
    !dirty &&
    !changed &&
    review.revision === board?.draft.plan.revision &&
    review.state !== 'stale';
  const reviewLabel = !review
    ? 'Not submitted'
    : !current
      ? 'Out of date'
      : review.state === 'pending'
        ? 'Pending publication'
        : review.state === 'failed'
          ? 'Publication failed'
          : { approved: 'Approved', changes_requested: 'Changes requested', rejected: 'Rejected' }[
              review.decision
            ];
  const checks = changed
    ? 'Source changed'
    : dirty
      ? board
        ? 'Draft changed'
        : 'Not run'
      : !job
        ? 'Not run'
        : {
            queued: 'Queued',
            running: 'In progress',
            done: 'Completed',
            failed: 'Failed',
            cancelled: 'Cancelled',
          }[job.status];
  return { reviewLabel, checks, running, current, published: current && review?.state === 'sent' };
}

// Only use records actually cited by the validator for this case and object.
// Raw measurements elsewhere in the project may be stale or unrelated.
export function compare(draft: Draft, objectId: string, caseId: string) {
  const { layout, revision } = draft.plan;
  const obj = layout.objects.find((o) => o.objectId === objectId)!;
  const trial = {
    ...layout,
    objects: layout.objects.map((o) => (o === obj ? { ...o, assignedCaseId: caseId } : o)),
  };
  const report = validate(null, draft.clauses, trial, draft.evidence, revision);
  const findings = report.findings.filter((f) => f.caseId === caseId && f.objectId === objectId);
  function metric(name: 'clear_opening' | 'relative_humidity') {
    const matches = findings.filter((f) => f.metric === name);
    if (matches.length !== 1) return;
    const f = matches[0]!;
    const clause = draft.clauses.find(
      (c) => c.clauseId === f.clauseId && c.version === f.clauseVersion && c.state === 'verified',
    );
    if (!clause) return;
    const records = draft.evidence.filter(
      (e) => e.caseId === caseId && e.metric === name && f.evidenceVersions.includes(e.revisionId),
    );
    const record = records.length === 1 ? records[0] : undefined;
    return { clause, record, status: f.status };
  }
  const opening = metric('clear_opening'),
    rh = metric('relative_humidity');
  const dims = opening?.record?.measuredClearOpeningM;
  const allowance = opening?.record?.uncertainty ?? 0;
  const fixed = obj.allowedOrientation === 'straight_in_fixed';
  const required =
    opening && fixed
      ? cm(
          Math.max(
            obj.requiredClearOpeningM.widthM,
            opening.clause.bounds.min,
            opening.clause.requiredClearOpeningM?.widthM ?? 0,
          ),
        )
      : undefined;
  const width = dims ? cm(dims.widthM - allowance) : undefined;
  const height = dims ? cm(dims.heightM - allowance) : undefined;
  const requiredHeight =
    opening && fixed
      ? cm(Math.max(obj.requiredClearOpeningM.heightM, opening.clause.requiredClearOpeningM?.heightM ?? 0))
      : undefined;
  const delta =
    width !== undefined && required !== undefined ? Number((width - required).toFixed(3)) : undefined;
  const band = (r?: { min: number; max: number }) => (r ? cm(r.min) + '–' + cm(r.max) + '%' : undefined);
  return {
    caseId,
    width,
    required,
    height,
    requiredHeight,
    delta,
    allowance,
    opening: opening?.status,
    humidity: band(rh?.record?.range),
    humidityLimit: band(rh?.clause.bounds),
    humidityStatus: rh?.status,
    reason:
      findings.find((f) => f.status === conflict)?.reasons[0] ??
      findings.find((f) => f.status !== pass)?.reasons[0],
  };
}
export type Comparison = ReturnType<typeof compare>;

export function recommendation(draft: Draft, result?: Result) {
  const { layout } = draft.plan;
  const finding = result?.validation.findings.find((f) => f.status === conflict);
  const object = layout.objects.find((o) => o.objectId === finding?.objectId) ?? layout.objects[0];
  const from = layout.cases.find((c) => c.caseId === object?.assignedCaseId);
  const sourceFree = layout.objects.filter((o) => o.assignedCaseId === from?.caseId).length === 1;
  // Multi-object alternatives require inspecting the full move list in Checks.
  const candidate =
    object && from && !object.pinned && sourceFree && result?.validation.overallStatus === conflict
      ? result.optimization.candidates.find(
          (a) =>
            a.validation.overallStatus === pass &&
            a.validation.scope === 'simulation' &&
            a.assignments[object.objectId] !== from.caseId &&
            layout.objects.every((o) => o === object || o.assignedCaseId === a.assignments[o.objectId]) &&
            !layout.objects.some((o) => o.assignedCaseId === a.assignments[object.objectId]),
        )
      : undefined;
  const target = layout.cases.find((c) => object && candidate?.assignments[object.objectId] === c.caseId);
  return { finding, object, from, target };
}

type Action = { heading: string; title: string; text: string; action: string; to: Destination };
export function nextStep(
  draft: Draft,
  workspace: Workspace,
  dirty: boolean,
  result?: Result,
  error?: string,
): Action {
  const { checks, running, current, published, reviewLabel } = statusOf(workspace, dirty);
  const { objects, cases } = draft.plan.layout;
  const v = result?.validation;
  const { finding, object, from } = recommendation(draft, result);
  if (workspace.changedSources.length)
    return {
      heading: 'Source changed',
      title: 'Check the lender’s latest terms',
      text: 'A linked page has changed. Refresh the affected requirements before using the previous results.',
      action: 'Review sources',
      to: 'Requirements',
    };
  if (!(Date.parse(draft.plan.interval.start) < Date.parse(draft.plan.interval.end)))
    return {
      heading: 'Schedule conflict',
      title: 'Check exhibition dates',
      text: 'Set the end date after the start date in the plan settings.',
      action: 'Open designer',
      to: 'Designer',
    };
  if (!objects.length || !cases.length)
    return {
      heading: 'Exhibition planning',
      title: objects.length ? 'Place a display case' : 'Choose your first object',
      text: 'Set up the gallery, add objects and assign display cases to begin checking the plan.',
      action: 'Open designer',
      to: 'Designer',
    };
  if (running && !dirty)
    return {
      heading: 'Assessment',
      title: 'Full checks in progress',
      text: 'The saved revision is being checked. You can follow the results in the studio.',
      action: 'Track checks',
      to: 'Checks',
    };
  if (!v)
    return {
      heading: 'Live assessment',
      title: error ? 'Preview unavailable' : 'Checking your layout…',
      text: error || 'Comparing object requirements with case measurements and gallery conditions.',
      action: 'View checks',
      to: 'Checks',
    };
  if (v.overallStatus === conflict) {
    if (object && from && finding?.metric === 'relative_humidity') {
      const row = compare(draft, object.objectId, from.caseId);
      if (row.humidityStatus === conflict && row.humidity && row.humidityLimit)
        return {
          heading: 'Humidity conflict',
          title: from.label + ' exceeds the loan limits',
          text: object.label + ' requires ' + row.humidityLimit + ' relative humidity. The case record shows ' + row.humidity + '.',
          action: 'Inspect conflict',
          to: 'Checks',
        };
    }
    const test =
      object && from && finding?.metric === 'clear_opening'
        ? compare(draft, object.objectId, from.caseId)
        : undefined;
    if (test?.delta !== undefined && test.delta < 0 && from && object && test.opening === conflict)
      return {
        heading: 'Placement conflict',
        title: from.label + ' is ' + -test.delta + ' cm too narrow',
        text:
          (object.label === 'Mounted textile' ? 'The mounted textile' : object.label) +
          ' needs an opening ' +
          test.required +
          ' cm wide. ' +
          from.label +
          ' offers ' +
          test.width +
          ' cm' +
          (test.allowance ? ' after uncertainty' : '') +
          '.',
        action: 'Inspect conflict',
        to: 'Checks',
      };
    return {
      heading: 'Action needed',
      title: object && finding ? object.label + ' needs attention' : 'Review the layout',
      text: finding?.reasons[0] ?? v.unknowns[0] ?? 'A checked condition conflicts with the current plan.',
      action: 'Inspect conflict',
      to: 'Checks',
    };
  }
  if (v.overallStatus !== pass)
    return {
      heading: 'Evidence needed',
      title: 'Some conditions are unresolved',
      text: v.unknowns[0] || 'Review missing measurements and requirements before making a decision.',
      action: 'Review requirements',
      to: 'Requirements',
    };
  if (!dirty && workspace.board?.job?.status === 'done' && workspace.board.job.result)
    return {
      heading: 'Human review',
      title: published ? 'Review recorded' : current ? reviewLabel : 'Ready for review',
      text:
        'The saved plan meets the checked conditions. ' +
        (draft.synthetic ? 'This is a synthetic exercise.' : 'A reviewer makes the planning decision.'),
      action: 'Open review',
      to: 'Review',
    };
  return {
    heading: 'Live preview',
    title: 'The layout meets the preview checks',
    text:
      checks === 'Failed'
        ? 'The last full assessment failed. Inspect the checks and retry.'
        : 'Run full checks on the saved revision before review.',
    action: 'Open checks',
    to: 'Checks',
  };
}
