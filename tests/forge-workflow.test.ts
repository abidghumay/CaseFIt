import { describe, it, expect, vi } from 'vitest';
import { localAccess as user, starter, saveRevision, type Board, type Workspace } from '@casefit/studio';
import {
  consume,
  dispatch,
  command,
  UnavailablePage,
  type Host,
  type Repository,
  type EventBody,
  type Command,
} from '../app/forge/src/workflow.js';

function mock() {
  const data = new Map<string, unknown>();
  const locks = new Set<string>();
  const queue: EventBody[] = [];
  const comments: string[] = [];
  const repository: Repository = {
    get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    async put(key, b) {
      data.set(key, structuredClone(b));
    },
    async commit(key, snap, b) {
      expect(data.has(snap)).toBe(false);
      data.set(snap, structuredClone(b));
      data.set(key, structuredClone(b));
    },
    async lock(key, work) {
      if (locks.has(key)) throw Error('Busy');
      locks.add(key);
      try {
        return await work();
      } finally {
        locks.delete(key);
      }
    },
  };
  const host: Host = {
    repository,
    enqueue: async (e) => {
      queue.push(e);
    },
    id: () => crypto.randomUUID(),
    now: () => new Date().toISOString(),
    pageVersion: async () => '1',
    comment: async (t) => {
      comments.push(t);
      return '105';
    },
    findComment: async (m) => (comments.some((s) => s.includes(m)) ? '105' : undefined),
  };
  const call = (action: Command['action'], args: Partial<Command> = {}, actor = user) =>
    dispatch(actor, { action, expected: 1, issue: 'EXH-101', ...args }, host) as Promise<Workspace>;
  const save = (draft = starter(user), expected = 0) => call('save', { draft, expected });
  const run = async () => {
    await call('run');
    await consume(queue[0]!, repository);
    return (await call('open')).board!;
  };
  const review = () => call('review', { decision: 'changes_requested' });
  return { call, save, run, review, host, queue, repository, comments, data };
}
describe('Forge issue workflow', () => {
  it('binds identity and issue, strips injected outcomes and rejects concurrent saves', async () => {
    const m = mock(),
      d = starter(user);
    Object.assign(d.plan, { author: 'impostor', linkedIssueId: 'X-10', revision: 989, projectId: 'other' });
    Object.assign(d, { job: { result: { validation: { overallStatus: 'meets_checked_conditions' } } } });
    const both = await Promise.allSettled([m.save(d), m.save(d)]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const b = (await m.call('open')).board!;
    expect(b.draft.plan).toMatchObject({
      revision: 1,
      projectId: user.project,
      author: user.actor,
      linkedIssueId: user.key,
    });
    expect(b.job).toBeUndefined();
    await expect(m.save()).rejects.toThrow(/newer revision/);
    expect((await m.call('open', {}, { ...user, project: 'elsewhere' })).board).toBeUndefined();
    expect((await m.call('open', {}, { ...user, id: '102' })).board).toBeUndefined();
    expect(command.safeParse({ action: 'open', issue: '../other' }).success).toBe(false);
  });
  it('enforces editor, verifier and reviewer permissions on the server', async () => {
    const m = mock(),
      d = starter(user);
    await expect(m.call('save', { expected: 0, draft: d }, { ...user, edit: false })).rejects.toThrow(
      /edit permission/,
    );
    await m.save();
    d.clauses[0]!.bounds.max = 0.51;
    await expect(m.call('save', { draft: d }, { ...user, verify: false })).rejects.toThrow(/verifiers/);
    await expect(m.call('review', { decision: 'rejected' }, { ...user, review: false })).rejects.toThrow(
      /permission/,
    );
    await expect(m.review()).rejects.toThrow(/Run checks/);
    await m.run();
    await expect(m.call('review', { decision: 'approved' })).rejects.toThrow(/real plan/);
    expect(m.comments).toHaveLength(0);
  });
  it('checks the frozen layout and keeps one redacted decision after duplicate requests', async () => {
    const m = mock();
    await m.save();
    const b = await m.run();
    expect(b.job!.result!.validation.overallStatus).toBe('conflicts_with_checked_conditions');
    expect(b.job!.result!.optimization.candidates[0]!.assignments).toEqual({ 'obj-mounted-1': 'case-c' });
    await m.review();
    await m.review();
    expect(m.comments).toHaveLength(1);
    expect(m.comments[0]).not.toMatch(/LOAN|textile|RH|registrar|env-|Case B/);
    b.draft.plan.layout.objects[0]!.assignedCaseId = 'case-c';
    const next = await m.save(b.draft, 1);
    expect(next.board?.reviews[0]?.state).toBe('stale');
    expect(next.board?.job).toBeUndefined();
    const prior = await dispatch(user, { action: 'revision', issue: user.key, expected: 1 }, m.host);
    expect('draft' in prior && prior.draft.plan.layout.objects[0]?.assignedCaseId).toBe('case-b');
    await m.call('run', { expected: 2 });
    await consume(m.queue[1]!, m.repository);
    expect((await m.call('open')).board?.job?.result?.validation.overallStatus).toBe(
      'meets_checked_conditions',
    );
  });
  it('rejects cancelled and superseded queue deliveries', async () => {
    const m = mock();
    await m.save();
    await m.call('run');
    await m.call('cancel');
    await consume(m.queue[0]!, m.repository);
    expect((await m.call('open')).board?.job?.status).toBe('cancelled');
    await m.call('run');
    await m.save(starter(user), 1);
    await consume(m.queue[1]!, m.repository);
    expect((await m.call('open')).board?.job).toBeUndefined();
  });
  it('reconciles an ambiguous delivery using the persisted marker without re-posting', async () => {
    const m = mock();
    await m.save();
    await m.run();
    m.host.comment = vi.fn(async (text) => {
      m.comments.push(text);
      throw Error('connection lost');
    });
    expect((await m.review()).board?.reviews[0]?.state).toBe('pending');
    expect((await m.review()).board?.reviews[0]).toMatchObject({ state: 'sent', commentId: '105' });
    expect(m.host.comment).toHaveBeenCalledTimes(1);
  });
  it('does not expose restricted sources or publish an outdated check', async () => {
    const m = mock(),
      d = starter(user);
    d.clauses[0]!.source = { sourceDocumentId: 'confluence:123', sourceRevision: '1' };
    await m.save(d);
    await m.run();
    await m.review();
    m.host.pageVersion = async () => '2';
    const w = await m.call('open');
    expect(w.changedSources).toEqual(['clause-rh-1']);
    expect(w.board?.job).toBeUndefined();
    expect(w.board?.reviews[0]?.state).toBe('stale');
    await expect(m.review()).rejects.toThrow(/Source changed/);
    m.host.pageVersion = async () => {
      throw Error('Forbidden');
    };
    await expect(m.call('open')).rejects.toThrow('Forbidden');
    await expect(m.call('revision')).rejects.toThrow('Forbidden');
  });
  it('rejects impossible geometry, invalid evidence and missing scenarios before committing', () => {
    const d = starter(user);
    d.plan.layout.environment.placements[0]!.xM = -100;
    expect(() => saveRevision(undefined, d, 0, user, 'now')).toThrow();
    const d2 = starter(user);
    d2.evidence[0]!.range!.max = 42;
    expect(() => saveRevision(undefined, d2, 0, user, 'now')).toThrow();
    expect(() => saveRevision(undefined, { ...starter(user), scenarios: [] }, 0, user, 'now')).toThrow();
  });
  it('returns only recovery metadata and lets a verifier retire unavailable links in a new revision', async () => {
    const m = mock(),
      d = starter(user);
    d.clauses[0]!.source = { sourceDocumentId: 'confluence:123', sourceRevision: '1', locator: 'private' };
    await m.save(d);
    await m.run();
    m.host.pageVersion = vi.fn(async () => {
      throw new UnavailablePage('restricted');
    });
    const w = await m.call('open');
    expect(w.recovery).toEqual({ revision: 1, positions: [0] });
    expect(w.board).toBeUndefined();
    await expect(m.call('open', {}, { ...user, verify: false })).rejects.toThrow(/unavailable/);
    await expect(m.call('revision')).rejects.toThrow(/unavailable/);
    await expect(m.save(d, 1)).rejects.toThrow(/unavailable/);
    await expect(m.call('repair', { positions: [0] }, { ...user, verify: false })).rejects.toThrow(
      /Verifier/,
    );
    await expect(m.call('repair', { positions: [1] })).rejects.toThrow(/access changed/);
    const repaired = await m.call('repair', { positions: [0] });
    expect(repaired.board?.draft.plan.revision).toBe(2);
    expect(repaired.board?.job).toBeUndefined();
    expect(JSON.stringify(repaired)).not.toMatch(/confluence:123|private/);
    await expect(m.call('revision')).rejects.toThrow(/unavailable/);
    vi.mocked(m.host.pageVersion).mockClear();
    const again = await m.call('open');
    await m.save(again.board!.draft, 2);
    expect(m.host.pageVersion).not.toHaveBeenCalled();
  });
  it('does not fetch or disclose inactive links', async () => {
    const m = mock(),
      d = starter(user);
    for (const [i, c] of d.clauses.entries()) {
      c.source = { sourceDocumentId: 'confluence:123', sourceRevision: '1' };
      c.state = i ? 'superseded' : 'rejected';
    }
    m.host.pageVersion = vi.fn(async () => {
      throw new Error('unexpected read');
    });
    await m.save(d);
    expect((await m.call('open')).board?.draft.clauses).toEqual([]);
    expect(m.host.pageVersion).not.toHaveBeenCalled();
  });
  it('checks each page once before committing, polls without sources and rechecks on open', async () => {
    const m = mock(),
      d = starter(user);
    for (const c of d.clauses) c.source = { sourceDocumentId: 'confluence:123', sourceRevision: '1' };
    await m.save(d);
    const read = vi.fn(async () => '1');
    m.host.pageVersion = read;
    const commit = vi.spyOn(m.repository, 'commit');
    expect((await m.save(d, 1)).board!.draft.plan.revision).toBe(2);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.invocationCallOrder[0]).toBeLessThan(commit.mock.invocationCallOrder[0]!);
    await m.call('run', { expected: 2 });
    expect(read).toHaveBeenCalledTimes(2);
    expect(await m.call('status')).toEqual({ revision: 2, status: 'queued' });
    expect(read).toHaveBeenCalledTimes(2);
    read.mockRejectedValue(new Error('temporary outage'));
    await expect(m.call('open')).rejects.toThrow(/temporary outage/);
    await expect(m.save(d, 2)).rejects.toThrow(/temporary outage/);
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
