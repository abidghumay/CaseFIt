import {
  localAccess,
  currentBoard,
  starter,
  parchmentStarter,
  saveRevision,
  prepareReview,
  type Board,
  type Job,
  type Draft,
  type Workspace,
  type Review,
  type Result,
} from '@casefit/studio';
import CheckWorker from './checks.worker.ts?worker';

export const hosted = import.meta.env.MODE === 'forge';
const now = () => new Date().toISOString();
const forecast = !hosted && globalThis.location?.hash === '#forecast';
const manuscript = forecast || (!hosted && globalThis.location?.hash === '#parchment');
const storage = forecast ? 'casefit.forecast.v1' : manuscript ? 'casefit.parchment.v1' : 'casefit.studio.v1';
const snapshot = (rev: number) => storage + ':' + rev;
let worker: { id: string; stop(): void } | undefined;
const workerLock = (id: string) => storage + ':worker:' + id;
const maxRunMs = 300_000;

async function abandoned(job: Job) {
  const age = Date.now() - Date.parse(job.started);
  if (!Number.isFinite(age) || age >= maxRunMs) return true;
  if (worker?.id === job.id || !navigator.locks) return false;
  // A live worker in another tab owns this lock. A reload or closed tab releases it.
  return navigator.locks.request(workerLock(job.id), { ifAvailable: true }, (lock) => !!lock);
}
function read(): Board | undefined {
  const raw = localStorage.getItem(storage);
  return raw ? currentBoard(JSON.parse(raw)) : undefined;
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
export function repair(issue: string, recovery: NonNullable<Workspace['recovery']>) {
  return invoke<Workspace>({
    action: 'repair',
    issue,
    expected: recovery.revision,
    positions: recovery.positions,
  });
}
export async function checkProgress(issue: string, expected: number) {
  if (hosted) {
    const progress = await invoke<{ revision: number; status?: Job['status'] }>({ action: 'status', issue });
    if (progress.revision === expected && (progress.status === 'running' || progress.status === 'queued'))
      return progress.status;
  }
  // Always refresh permissions and source versions before showing results.
  return request('open', issue);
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
  const local = async () => {
    let b = read();
    if (!b) {
      b = saveRevision(undefined, manuscript ? parchmentStarter(localAccess) : starter(localAccess), 0, localAccess, now());
      write(b, true);
    }
    if (action !== 'open' && expected !== b.draft.plan.revision)
      throw Error('Revision changed in another tab. Reload to continue.');
    if (action === 'open' && b.job?.status === 'running' && (await abandoned(b.job))) {
      if (worker?.id === b.job.id) worker.stop();
      b.job.status = 'failed';
      b.job.message = 'The local check was interrupted. Run checks again.';
      write(b);
    }
    if (action === 'save') {
      b = saveRevision(b, draft, expected, localAccess, now());
      write(b, true);
    }
    if (action === 'run') {
      worker?.stop();
      const running = new CheckWorker();
      const id = crypto.randomUUID();
      let release: (() => void) | undefined;
      if (navigator.locks) {
        const lifetime = new Promise<void>((resolve) => {
          release = resolve;
        });
        void navigator.locks.request(workerLock(id), () => lifetime);
      }
      const stop = () => {
        clearTimeout(timeout);
        running.terminate();
        release?.();
        if (worker?.id === id) worker = undefined;
      };
      worker = { id, stop };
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
      const finish = async (result?: Result) => {
        try {
          if (navigator.locks) await navigator.locks.request(storage, () => complete(result));
          else complete(result);
        } finally {
          stop();
        }
      };
      const timeout = setTimeout(() => void finish(), maxRunMs);
      running.onmessage = (e) => finish(e.data);
      running.onerror = () => finish();
      running.onmessageerror = () => finish();
      try {
        running.postMessage(b.draft);
        b.job = { id, status: 'running', started: now() };
        write(b);
      } catch (e) {
        stop();
        throw e;
      }
    }
    if (action === 'cancel' && b.job) {
      if (worker?.id === b.job.id) worker.stop();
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
