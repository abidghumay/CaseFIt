import { expect, it, vi, beforeEach } from 'vitest';
import { starter, localAccess } from '@casefit/studio';
import { handler, runChecks } from '../app/forge/src/index.js';

const { jira, storage, events, page, release } = vi.hoisted(() => ({
  page: vi.fn(),
  release: vi.fn(),
  jira: vi.fn(),
  storage: new Map<string, unknown>(),
  events: vi.fn(),
}));
vi.mock('@forge/api', () => ({
  asUser: () => ({ requestJira: jira, requestConfluence: page }),
  route: (texts: TemplateStringsArray, ...values: string[]) => String.raw(texts, ...values),
}));
vi.mock('@forge/events', () => ({
  Queue: class {
    push = events;
  },
}));
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => structuredClone(storage.get(k)),
    set: async (k: string, value: unknown, options?: { keyPolicy: string }) => {
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && storage.has(k)) throw Error('busy');
      storage.set(k, structuredClone(value));
    },
    delete: release,
    transact: () => ({
      set(k: string, v: unknown) {
        storage.set(k, structuredClone(v));
        return this;
      },
      execute: async () => {},
    }),
  },
}));
const context = {
  moduleKey: 'casefit-issue-panel',
  extension: { project: { id: '23' }, issue: { id: '135' } },
};
const request = (action: string, body: Record<string, unknown> = {}, ctx: object = context) =>
  handler(
    {
      call: { functionKey: 'workspace', payload: { issue: 'OTHER-5', action, expected: 1, ...body } },
      context: ctx,
    },
    { principal: { accountId: 'editor-1' } },
  ) as Promise<any>;
const response = (data: unknown) => ({ ok: true, json: async () => data });
beforeEach(() => {
  vi.stubEnv('CASEFIT_REVIEWERS', 'editor-1');
  vi.stubEnv('CASEFIT_VERIFIERS', 'editor-1');
  jira.mockReset();
  events.mockReset();
  storage.clear();
  page.mockReset();
  release.mockReset().mockImplementation(async (k: string) => storage.delete(k));
  jira.mockImplementation(async (path: string, options?: { method: string }) => {
    if (path.startsWith('/rest/api/3/mypermissions?issueId=135&'))
      return response({
        permissions: {
          BROWSE_PROJECTS: { havePermission: true },
          EDIT_ISSUES: { havePermission: true },
          ADD_COMMENTS: { havePermission: true },
        },
      });
    if (path === '/rest/api/3/issue/135?fields=project')
      return response({ key: 'ART-135', id: '135', fields: { project: { id: '23' } } });
    if (path === '/rest/api/3/issue/135/comment' && options?.method === 'POST')
      return response({ id: '900' });
    throw Error('unexpected API call');
  });
});
it('acknowledges the committed revision even when lease cleanup fails', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    release.mockRejectedValueOnce(new Error('unavailable'));
    const saved = await request('save', { draft: starter(localAccess), expected: 0 });
    expect(saved.data.board.draft.plan.revision).toBe(1);
    expect((await request('open')).data.board.draft.plan.revision).toBe(1);
    expect(warn).toHaveBeenCalledOnce();
  } finally {
    warn.mockRestore();
  }
});
it('offers repair only for missing or forbidden pages, never a transient Confluence failure', async () => {
  const draft = starter(localAccess);
  draft.clauses[0]!.source = { sourceDocumentId: 'confluence:123', sourceRevision: '1' };
  page.mockResolvedValueOnce(response({ version: { number: 1 } }));
  expect((await request('save', { draft, expected: 0 })).data.board.draft.plan.revision).toBe(1);
  page.mockResolvedValueOnce({ ok: false, status: 503 });
  expect((await request('open')).error).toMatch(/unavailable/);
  for (const status of [403, 404]) {
    page.mockResolvedValueOnce({ ok: false, status });
    const result = await request('open');
    expect(result.data.recovery).toEqual({ revision: 1, positions: [0] });
    expect(result.data.board).toBeUndefined();
  }
});
it('uses the resolver principal, validates the project, and pins panel actions to the contextual issue', async () => {
  const opened = await request('open');
  expect(opened.data.access).toMatchObject({
    actor: 'editor-1',
    id: '135',
    project: '23',
    edit: true,
    verify: true,
    review: true,
  });
  expect(jira.mock.calls[0]![0]).toBe('/rest/api/3/issue/135?fields=project');
  const denied = await request(
    'open',
    { issue: '135' },
    { moduleKey: 'casefit-project-page', extension: { project: { id: '24' } } },
  );
  expect(denied.error).toMatch(/this project/);
  const noContext = await request('open', {}, {});
  expect(noContext.error).toBeTruthy();
  vi.stubEnv('CASEFIT_REVIEWERS', 'someone-else');
  expect((await request('open')).data.access.review).toBe(false);
});
it('exercises the Forge resolver, queue consumer and ADF handoff without calling a create-issue API', async () => {
  const draft = starter(localAccess);
  expect((await request('save', { expected: 0, draft })).data.board.draft.plan.linkedIssueId).toBe('ART-135');
  const pending = await request('run');
  expect(pending.data.board.job.status).toBe('queued');
  const event = events.mock.calls[0]![0];
  expect(Object.keys(event.body).sort()).toEqual(['id', 'key', 'revision']);
  await runChecks(event);
  const ready = await request('open');
  expect(ready.data.board.job.result.validation.overallStatus).toBe('conflicts_with_checked_conditions');
  const sent = await request('review', { decision: 'changes_requested' });
  expect(sent.data.board.reviews[0]).toMatchObject({
    reviewer: 'editor-1',
    issueId: 'ART-135',
    state: 'sent',
    commentId: '900',
  });
  const posts = jira.mock.calls.filter(([, options]) => options?.method === 'POST');
  expect(posts.length).toBe(1);
  expect(posts[0]![0]).toBe('/rest/api/3/issue/135/comment');
  expect(JSON.parse(posts[0]![1].body).body.type).toBe('doc');
  expect(posts[0]![1].body).not.toMatch(/LOAN|COL-|textile|envelope|environment/i);
});
