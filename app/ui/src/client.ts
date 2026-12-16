import {
  localAccess,
  starter,
  saveRevision,
  prepareReview,
  type Board,
  type Draft,
  type Workspace,
  type Review,
  type Result,
} from '@casefit/studio';
import CheckWorker from './checks.worker.ts?worker';

export const hosted = import.meta.env.MODE === 'forge';
const now = () => new Date().toISOString();
const storage = 'casefit.studio.v1';
const snapshot = (rev: number) => storage + ':' + rev;
let worker: Worker | undefined;
function read(): Board | undefined {
  const raw = localStorage.getItem(storage);
  return raw ? JSON.parse(raw) : undefined;
}
function write(b: Board, revision = false) {
  if (revision) localStorage.setItem(snapshot(b.draft.plan.revision), JSON.stringify(b.draft));
  localStorage.setItem(storage, JSON.stringify(b));
}
async function invoke<T>(payload: Record<string, unknown>) {
  const { makeInvoke } = await import('@forge/bridge');
  const call = makeInvoke<{ workspace: (request: Record<string, unknown>) => { data: T; error?: string } }>();
  const response = await call('workspace', payload);
  if (response.error) throw new Error(response.error);
  return response.data;
}
export async function context() {
  if (!hosted) return { issue: localAccess.key, panel: false };
  const { view } = await import('@forge/bridge');
  const ctx = await view.getContext();
  return { issue: String(ctx.extension.issue?.key ?? ''), panel: ctx.moduleKey === 'casefit-issue-panel' };
}
export async function viewIssue(key: string) {
  const { router } = await import('@forge/bridge');
  await router.open('/browse/' + encodeURIComponent(key));
}
export async function source(issue: string, page: string) {
  return (await invoke<{ version: string }>({ action: 'source', issue, page })).version;
}
export async function previous(issue: string, expected: number): Promise<Draft> {
  if (hosted) return (await invoke<{ draft: Draft }>({ action: 'revision', issue, expected })).draft;
  const raw = localStorage.getItem(snapshot(expected));
  if (!raw) throw Error('Revision unavailable.');
  return JSON.parse(raw);
}
type Action = 'open' | 'save' | 'run' | 'cancel' | 'review';
export async function request(
  action: Action,
  issue: string,
  expected = 0,
  draft?: Draft,
  decision?: Review['decision'],
): Promise<Workspace> {
  if (hosted) return invoke({ action, issue, expected, draft, decision });
  const local = () => {
    let b = read();
    if (!b) {
      b = saveRevision(undefined, starter(localAccess), 0, localAccess, now());
      write(b, true);
    }
    if (action !== 'open' && expected !== b.draft.plan.revision)
      throw Error('Revision changed in another tab. Reload to continue.');
    if (action === 'save') {
      b = saveRevision(b, draft, expected, localAccess, now());
      write(b, true);
    }
    if (action === 'run') {
      worker?.terminate();
      const running = new CheckWorker();
      worker = running;
      const id = crypto.randomUUID();
      b.job = { id, status: 'running', started: now() };
      write(b);
      const complete = (result?: Result) => {
        const current = read();
        if (current?.job?.id !== id || current.job.status !== 'running') return;
        current.job = {
          ...current.job,
          status: result ? 'done' : 'failed',
          result,
          message: result ? undefined : 'Check the simulation inputs and retry.',
        };
        write(current);
      };
      const finish = (result?: Result) => {
        running.terminate();
        if (navigator.locks) void navigator.locks.request(storage, () => complete(result));
        else complete(result);
      };
      running.onmessage = (e) => finish(e.data);
      running.onerror = () => finish();
      running.postMessage(b.draft);
    }
    if (action === 'cancel' && b.job) {
      worker?.terminate();
      b.job.status = 'cancelled';
      write(b);
    }
    if (action === 'review' && decision) {
      if (b.reviews.some((r) => r.revision === expected))
        throw Error('This revision already has a decision.');
      b.reviews.unshift({
        ...prepareReview(b, localAccess, decision, now(), crypto.randomUUID()),
        state: 'sent',
      });
      write(b);
    }
    return { board: b, access: localAccess, changedSources: [] };
  };
  return navigator.locks ? navigator.locks.request(storage, local) : local();
}
