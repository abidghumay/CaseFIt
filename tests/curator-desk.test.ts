import { expect, it } from 'vitest';
import { assess, localAccess, saveRevision, starter, type Workspace } from '@casefit/studio';
import { compare, nextStep, recommendation, schedule, statusOf } from '../app/ui/src/desk/brief.js';

const workspace: Workspace = { access: localAccess, changedSources: [] };
it('uses the current exhibition, evidence and a validated move without editing the plan', () => {
  const d = starter(localAccess);
  const before = structuredClone(d);
  const result = assess(d);
  expect(schedule(d).days).toBe(90);
  expect(compare(d, 'obj-mounted-1', 'case-a')).toMatchObject({
    width: undefined,
    humidity: '40–42%',
    humidityLimit: '48–55%',
  });
  expect(compare(d, 'obj-mounted-1', 'case-b')).toMatchObject({
    width: 75,
    required: 85,
    height: 55,
    requiredHeight: 45,
    delta: -10,
  });
  expect(compare(d, 'obj-mounted-1', 'case-c')).toMatchObject({ width: 90, delta: 5 });
  expect(nextStep(d, workspace, true, result).title).toBe('Case B is 10 cm too narrow');
  expect(recommendation(d, result).target?.caseId).toBe('case-c');
  expect(d).toEqual(before);
  d.plan.layout.objects[0]!.pinned = true;
  expect(recommendation(d, result).target).toBeUndefined();
});
it('uses edited measurements and excludes records from old configurations', () => {
  const d = starter(localAccess);
  const ev = d.evidence.find((e) => e.caseId === 'case-b' && e.metric === 'clear_opening')!;
  ev.measuredClearOpeningM!.widthM = 0.82;
  ev.uncertainty = 0.01;
  expect(compare(d, 'obj-mounted-1', 'case-b').delta).toBe(-4);
  d.plan.layout.cases[1]!.configurationId = 'updated';
  expect(compare(d, 'obj-mounted-1', 'case-b').width).toBeUndefined();
});
it('does not carry an old conflict or suggested assignment into a changed draft', () => {
  const d = starter(localAccess);
  d.plan.layout.objects[0]!.assignedCaseId = 'case-c';
  const result = assess(d);
  expect(recommendation(d, result).target).toBeUndefined();
  expect(nextStep(d, workspace, true, result).to).toBe('Checks');
  expect(nextStep(d, { ...workspace, changedSources: ['page'] }, false, result).to).toBe('Requirements');
  expect(nextStep(starter(localAccess, false), workspace, true).to).toBe('Designer');
});
it('separates a live preview from completed checks, dirty plans and changed sources', () => {
  const board = saveRevision(undefined, starter(localAccess), 0, localAccess, 'now');
  const w = { ...workspace, board };
  expect(statusOf(w, false).checks).toBe('Not run');
  board.job = { status: 'done', result: assess(board.draft), id: 'job', started: 'now' };
  expect(statusOf(w, false).checks).toBe('Completed');
  expect(statusOf(w, true).checks).toBe('Draft changed');
  expect(statusOf({ ...w, changedSources: ['page'] }, false).checks).toBe('Source changed');
});
it('keeps the desk usable while an edited exhibition interval is reversed', () => {
  const d = starter(localAccess);
  d.plan.interval = { ...d.plan.interval, end: d.plan.interval.start };
  expect(schedule(d).days).toBe(0);
  expect(nextStep(d, workspace, true).heading).toBe('Schedule conflict');
});
it('distinguishes pending, published and stale review decisions', () => {
  const board = saveRevision(undefined, starter(localAccess), 0, localAccess, 'now');
  const w = { ...workspace, board };
  board.draft.plan.layout.objects[0]!.assignedCaseId = 'case-c';
  const result = assess(board.draft);
  board.job = { status: 'done', result, id: 'job', started: 'now' };
  board.reviews.push({
    revision: 1,
    state: 'pending',
    reviewId: 'review',
    reviewer: 'demo',
    timestamp: 'now',
    checkFingerprint: 'f',
    decision: 'changes_requested',
    issueId: '101',
    idempotencyMarker: 'm',
  });
  expect(nextStep(board.draft, w, false, result).title).toBe('Pending publication');
  board.reviews[0]!.state = 'sent';
  expect(nextStep(board.draft, w, false, result).title).toBe('Review recorded');
  expect(statusOf(w, true).reviewLabel).toBe('Out of date');
});
