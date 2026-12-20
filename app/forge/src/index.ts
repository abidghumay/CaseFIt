import { makeResolver } from '@forge/resolver';
import { asUser, route } from '@forge/api';
import { Queue, type AsyncEvent } from '@forge/events';
import { kvs } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { InputError, requireInput, type Access } from '@casefit/studio';
import {
  command,
  consume,
  dispatch,
  UnavailablePage,
  type EventBody,
  type Host,
  type Repository,
} from './workflow.js';

const jobs = new Queue<EventBody>({ key: 'casefit-checks' });
const plain = <T>(data: T): T => JSON.parse(JSON.stringify(data));
const repository: Repository = {
  get: <T>(key: string) => kvs.get<T>(key),
  put: (key, value) => kvs.set(key, plain(value)),
  async commit(key, snapshot, b, prior) {
    const tx = kvs.transact().set(snapshot, plain(b)).set(key, plain(b));
    if (prior) {
      const n = prior.draft.plan.revision;
      tx.set(
        key + ':audit:' + n,
        plain({ revision: n, job: prior.job, reviews: prior.reviews.filter((r) => r.revision === n) }),
      );
    }
    await tx.execute();
  },
  async lock(key, work) {
    const lease = key + ':writing';
    // Longer than the resolver invocation. The consumer never holds this during simulation.
    try {
      await kvs.set(lease, randomUUID(), {
        keyPolicy: 'FAIL_IF_EXISTS',
        ttl: { value: 90, unit: 'SECONDS' },
      });
    } catch {
      throw new InputError('Another write is in progress or storage is unavailable. Refresh and retry.');
    }
    try {
      return await work();
    } finally {
      // The lease expires independently. Cleanup cannot undo a committed save
      // and must not turn its acknowledgement into a request to retry.
      try {
        await kvs.delete(lease);
      } catch {
        console.warn('CaseFit write lease cleanup failed. Waiting for expiration.');
      }
    }
  },
};
type Context = {
  accountId?: string;
  moduleKey?: string;
  extension?: { issue?: { id: string }; project?: { id: string } };
};
export async function authorize(context: Context, requested: string): Promise<Access> {
  const actor = context.accountId;
  const project = context.extension?.project?.id;
  const panel = context.moduleKey === 'casefit-issue-panel';
  const issue = panel ? context.extension?.issue?.id : requested;
  requireInput(
    actor && project && issue && (panel || context.moduleKey === 'casefit-project-page'),
    'Open CaseFit in Jira.',
  );
  const jira = asUser();
  const response = await jira.requestJira(route`/rest/api/3/issue/${issue}?fields=project`);
  requireInput(response.ok, 'Check that the issue exists and you can browse it.');
  const data = await response.json();
  requireInput(String(data.fields.project.id) === String(project), 'Select an issue in this project.');
  const id = String(data.id);
  const perm = await jira.requestJira(
    route`/rest/api/3/mypermissions?issueId=${id}&permissions=BROWSE_PROJECTS,EDIT_ISSUES,ADD_COMMENTS,ADMINISTER_PROJECTS`,
  );
  requireInput(perm.ok, 'Could not check Jira permissions.');
  const { permissions } = await perm.json();
  const can = (p: string) => permissions[p]?.havePermission === true;
  requireInput(can('BROWSE_PROJECTS'), 'Browse permission required.');
  const allowed = (list: string | undefined) =>
    list ? list.split(',').some((value) => value.trim() === actor) : can('ADMINISTER_PROJECTS');
  return {
    actor,
    project: String(project),
    id,
    key: data.key,
    edit: can('EDIT_ISSUES'),
    verify: can('EDIT_ISSUES') && allowed(process.env.CASEFIT_VERIFIERS),
    review: can('ADD_COMMENTS') && allowed(process.env.CASEFIT_REVIEWERS),
  };
}

function host(user: Access): Host {
  const jira = asUser();
  return {
    repository,
    id: randomUUID,
    now: () => new Date().toISOString(),
    async enqueue(body) {
      await jobs.push({ body, concurrency: { key: 'issue-' + user.id, limit: 1 } });
    },
    async pageVersion(id) {
      const page = await asUser().requestConfluence(route`/wiki/api/v2/pages/${id}`);
      if (page.status === 403 || page.status === 404)
        throw new UnavailablePage('The linked page is missing or access is restricted.');
      requireInput(page.ok, 'This linked page is unavailable. Check Confluence access and the page ID.');
      return String((await page.json()).version.number);
    },
    async comment(text) {
      const response = await jira.requestJira(route`/rest/api/3/issue/${user.id}/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          body: {
            type: 'doc',
            version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          },
        }),
      });
      if (response.status >= 400 && response.status < 500)
        throw new InputError('Jira rejected this publication.');
      if (!response.ok) throw Error('Delivery unconfirmed');
      return String((await response.json()).id);
    },
    async findComment(marker) {
      let start = 0;
      for (let i = 0; i < 10; i++) {
        const res = await jira.requestJira(
          route`/rest/api/3/issue/${user.id}/comment?startAt=${start}&maxResults=100&orderBy=-created`,
        );
        requireInput(res.ok, 'Could not reconcile the existing Jira review.');
        const { comments, total } = await res.json();
        for (const c of comments)
          if (c.author?.accountId === user.actor && JSON.stringify(c.body).includes('[' + marker + ']'))
            return String(c.id);
        start += comments.length;
        if (start >= total) return;
      }
      throw new InputError('Could not search the complete comment history.');
    },
  };
}

export const handler = makeResolver<{ workspace: (payload: unknown) => unknown }>({
  workspace: async ({ payload, context }) => {
    try {
      const parsed = command.safeParse(payload);
      requireInput(parsed.success, 'Check the issue key and request.');
      const user = await authorize(context, parsed.data.issue);
      return { data: plain(await dispatch(user, parsed.data, host(user))) };
    } catch (e) {
      return {
        error:
          e instanceof InputError
            ? e.message
            : 'CaseFit could not complete this request. Check access and retry.',
      };
    }
  },
});
export const runChecks = async (event: AsyncEvent<EventBody>) => consume(event.body, repository);
