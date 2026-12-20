import { afterEach, expect, it, vi } from 'vitest';
import { assess, localAccess, starter, saveRevision, type Workspace, type Board } from '@casefit/studio';
import { draftChanged, needsPreview, pollChecks } from '../app/ui/src/assessment.js';
import { request } from '../app/ui/src/client.js';

vi.mock('../app/ui/src/checks.worker.ts?worker', () => ({
  default: class {
    postMessage() {}
    terminate() {}
  },
}));

function sample(): Board {
  return saveRevision(undefined, starter(localAccess), 0, localAccess, 'now');
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('recognizes the saved draft across reordered Forge responses without losing real edits', () => {
  const { draft } = sample();
  const stored = JSON.parse(
    JSON.stringify(draft, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v,
    ),
  );
  expect(draftChanged(undefined, draft)).toBe(true);
  expect(draftChanged(draft, draft)).toBe(false);
  expect(draftChanged(stored, draft)).toBe(false);
  const edited = structuredClone(draft);
  edited.plan.layout.venueName += ' edited while running';
  expect(draftChanged(stored, edited)).toBe(true);
  edited.plan.layout.venueName = draft.plan.layout.venueName;
  expect(draftChanged(stored, edited)).toBe(false);
  edited.plan.layout.cases.reverse();
  expect(draftChanged(stored, edited)).toBe(true);
  stored.plan.revision++;
  expect(draftChanged(stored, draft)).toBe(true);
});
it('detects added and removed optional inputs and ignores undefined bridge fields', () => {
  const { draft } = sample();
  const edited = structuredClone(draft);
  delete edited.plan.layout.environment;
  expect(draftChanged(draft, edited)).toBe(true);
  expect(draftChanged(edited, draft)).toBe(true);
  const omitted = structuredClone(edited);
  edited.plan.layout.environment = undefined;
  expect(draftChanged(omitted, edited)).toBe(false);
  expect(draftChanged(edited, omitted)).toBe(false);
});
it('suppresses assessment workers on unused screens and reuses a current saved result', () => {
  const board = sample();
  const w: Workspace = { access: localAccess, board, changedSources: [] };
  expect(needsPreview('desk', 'Designer', false, w)).toBe(true);
  expect(needsPreview('collections', 'Designer', true, w)).toBe(false);
  for (const tab of ['Review', 'Requirements', 'Environment'])
    expect(needsPreview('studio', tab, true, w)).toBe(false);
  board.job = { status: 'running', id: '1', started: 'now' };
  expect(needsPreview('studio', 'Checks', false, w)).toBe(false);
  board.job.status = 'done';
  board.job.result = assess(board.draft);
  expect(needsPreview('desk', 'Checks', false, w)).toBe(false);
  expect(needsPreview('studio', 'Designer', false, w)).toBe(false);
  expect(needsPreview('studio', 'Checks', true, w)).toBe(true);
  w.changedSources.push('stale');
  expect(needsPreview('studio', 'Designer', true, w)).toBe(false);
});
it('retries a failed poll with backoff, clears the warning and stops after completion', async () => {
  vi.useFakeTimers();
  const complete = { access: localAccess, board: sample(), changedSources: [] };
  const update = vi.fn(),
    notice = vi.fn();
  const read = vi
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce('running')
    .mockResolvedValueOnce(complete);
  pollChecks(true, 1, read, update, notice);
  await vi.advanceTimersByTimeAsync(1500);
  expect(notice).toHaveBeenCalledWith(expect.stringMatching(/Retrying/));
  await vi.advanceTimersByTimeAsync(7499);
  expect(read).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(update).toHaveBeenCalledWith('running');
  expect(notice).toHaveBeenLastCalledWith('');
  await vi.advanceTimersByTimeAsync(60000);
  expect(read).toHaveBeenCalledTimes(4);
  expect(update).toHaveBeenLastCalledWith(complete);
});
it('never applies superseded revisions or retries after unmount', async () => {
  vi.useFakeTimers();
  const update = vi.fn(),
    notice = vi.fn();
  const read = vi.fn().mockResolvedValueOnce({ board: sample() }).mockRejectedValue(Error('offline'));
  pollChecks(false, 2, read, update, notice);
  await vi.advanceTimersByTimeAsync(5000);
  expect(notice).toHaveBeenCalledWith(expect.stringMatching(/newer revision/));
  const stop = pollChecks(false, 1, read, update, notice);
  await vi.advanceTimersByTimeAsync(350);
  stop();
  await vi.advanceTimersByTimeAsync(60000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(update).not.toHaveBeenCalled();
});
function interrupted() {
  const b = sample();
  b.job = { status: 'running', id: 'orphan', started: new Date().toISOString() };
  const data = new Map([['casefit.studio.v1', JSON.stringify(b)]]);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
  });
  return () => JSON.parse(data.get('casefit.studio.v1')!) as Board;
}
it('recovers an abandoned worker on reopen without disrupting a live worker in another tab', async () => {
  const stored = interrupted();
  let occupied = true;
  vi.stubGlobal('navigator', {
    locks: { request: (_: string, options: any, cb: any) => (cb ? cb(occupied ? null : {}) : options()) },
  });
  expect((await request('open', 'EXH-101')).board?.job?.status).toBe('running');
  occupied = false;
  expect((await request('open', 'EXH-101')).board?.job?.status).toBe('failed');
  expect(stored().job?.message).toMatch(/interrupted/);
});
it('bounds orphaned jobs without Web Locks and lets the user rerun and cancel', async () => {
  vi.useFakeTimers();
  const stored = interrupted();
  vi.stubGlobal('navigator', {});
  await vi.advanceTimersByTimeAsync(300001);
  expect((await request('open', 'EXH-101')).board?.job?.status).toBe('failed');
  await request('run', 'EXH-101', 1);
  expect(stored().job?.status).toBe('running');
  await request('cancel', 'EXH-101', 1);
  expect(stored().job?.status).toBe('cancelled');
  expect(vi.getTimerCount()).toBe(0);
});
