import { z } from 'zod';
import {
  assess,
  currentBoard,
  InputError,
  prepareReview,
  requireInput,
  reviewText,
  saveRevision,
  type Access,
  type Board,
  type Draft,
  type Workspace,
  type Job,
  type Review,
} from '@casefit/studio';

export interface Repository {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  commit(key: string, snapshot: string, board: Board, prior?: Board): Promise<void>;
  lock<T>(key: string, work: () => Promise<T>): Promise<T>;
}
export type EventBody = { key: string; revision: number; id: string };
export interface Host {
  repository: Repository;
  enqueue(body: EventBody): Promise<void>;
  pageVersion(id: string): Promise<string>;
  comment(text: string): Promise<string>;
  findComment(marker: string): Promise<string | undefined>;
  id(): string;
  now(): string;
}
export const command = z.object({
  action: z.enum(['open', 'save', 'revision', 'run', 'cancel', 'review', 'source', 'status', 'repair']),
  positions: z.array(z.number().int().nonnegative()).min(1).max(100).optional(),
  issue: z
    .string()
    .regex(/^(?:[A-Za-z][A-Za-z0-9_]*-)?[0-9]+$/)
    .max(60),
  expected: z.number().int().min(0).default(0),
  draft: z.unknown().optional(),
  decision: z.enum(['changes_requested', 'rejected', 'approved']).optional(),
  page: z.string().regex(/^\d+$/).optional(),
});
export type Command = z.infer<typeof command>;
const snapshot = (key: string, rev: number) => key + ':r' + rev;
function current(b: Board | undefined, event: EventBody): b is Board & { job: Job } {
  return (
    b?.draft.plan.revision === event.revision &&
    b.job?.id === event.id &&
    ['running', 'queued'].includes(b.job.status)
  );
}
function size(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
function bounded(board: Board) {
  requireInput(
    size(board) < 215000,
    'This result exceeds the workspace storage limit. Reduce the plan or number of scenarios.',
  );
  return board;
}
export async function consume(event: EventBody, repo: Repository) {
  const { key, revision } = event;
  const accepted = await repo.lock(key, async () => {
    const b = await repo.get<Board>(key);
    if (!current(b, event)) return false;
    b.job.status = 'running';
    await repo.put(key, b);
    return true;
  });
  if (!accepted) return;
  const immutable = await repo.get<Board>(snapshot(key, revision));
  if (!immutable) throw Error('Snapshot missing');
  let result: Job['result'];
  try {
    result = assess(immutable.draft);
    // Never silently discard a verified candidate. Oversized runs fail closed.
  } catch {
    /* Fail closed. No source data in event logs. */
  }
  await repo.lock(key, async () => {
    const b = await repo.get<Board>(key);
    if (!current(b, event)) return;
    if (result && size({ ...b, job: { ...b.job, result } }) < 215000) {
      b.job.status = 'done';
      b.job.result = result;
    } else {
      b.job.status = 'failed';
      b.job.message = 'Assessment failed or too large. Check settings and reduce the plan.';
    }
    await repo.put(key, b);
  });
}

export class UnavailablePage extends InputError {}
type Clause = Draft['clauses'][number];
const linked = (c: Clause) => c.source.sourceDocumentId.startsWith('confluence:');
const archived = (c: Clause) => linked(c) && (c.state === 'rejected' || c.state === 'superseded');
// Inactive links require no Confluence requests. Do not send their contents to
// a user whose access was never checked. Preserve them in the stored revision.
function visible(draft: Draft): Draft {
  return { ...draft, clauses: draft.clauses.filter((c) => !archived(c)) };
}

export async function dispatch(
  user: Access,
  cmd: Command,
  host: Host,
): Promise<
  Workspace | { version: string } | { draft: Draft } | { revision: number; status?: Job['status'] }
> {
  const repo = host.repository;
  const key = 'casefit:' + user.project + ':' + user.id;
  const load = async () => {
    const board = await repo.get<Board>(key);
    return board && currentBoard(board);
  };
  // One access/version check per page per invocation. Never share across users or requests.
  const versions = new Map<string, string | null>();
  async function inspect(draft: Draft) {
    const refs = draft.clauses.filter((c) => linked(c) && !archived(c));
    const page = (c: Clause) => c.source.sourceDocumentId.slice(11);
    const ids = [...new Set(refs.map(page))];
    requireInput(ids.length <= 8, 'Link up to eight Confluence pages per plan.');
    await Promise.all(
      ids
        .filter((id) => !versions.has(id))
        .map(async (id) => {
          try {
            versions.set(id, await host.pageVersion(id));
          } catch (e) {
            if (!(e instanceof UnavailablePage)) throw e;
            versions.set(id, null);
          }
        }),
    );
    return {
      missing: refs.filter((c) => versions.get(page(c)) === null),
      changed: refs.filter((c) => versions.get(page(c)) !== c.source.sourceRevision).map((c) => c.clauseId),
    };
  }
  const unavailable = 'A linked page is unavailable. Restore access or ask a verifier to repair the plan.';
  const present = (board?: Board, changedSources: string[] = []): Workspace => {
    if (board) board = { ...board, draft: visible(board.draft) };
    if (board && changedSources.length) {
      board = { ...board, job: undefined, reviews: board.reviews.map((r) => ({ ...r, state: 'stale' })) };
    }
    return { access: user, board, changedSources };
  };
  if (cmd.action === 'status') {
    const b = await load();
    return { revision: b?.draft.plan.revision ?? 0, status: b?.job?.status };
  }
  if (cmd.action === 'open') {
    const b = await load();
    if (!b) return present();
    const { missing, changed } = await inspect(b.draft);
    if (missing.length) {
      requireInput(user.verify && user.edit, unavailable);
      return {
        access: user,
        changedSources: [],
        recovery: {
          revision: b.draft.plan.revision,
          positions: missing.map((c) => b.draft.clauses.indexOf(c)),
        },
      };
    }
    return present(b, changed);
  }
  if (cmd.action === 'source') {
    requireInput(cmd.page && user.edit, 'An editor and a page ID are required.');
    return { version: await host.pageVersion(cmd.page) };
  }
  if (cmd.action === 'revision') {
    requireInput(user.edit, 'Edit permission required for revision history.');
    const prior = await repo.get<Board>(snapshot(key, cmd.expected));
    requireInput(prior, 'Revision not found.');
    requireInput(!(await inspect(prior.draft)).missing.length, unavailable);
    return { draft: visible(prior.draft) };
  }
  let changedSources: string[] = [];
  const updated = await repo.lock(key, async () => {
    const b = await load();
    if (cmd.action === 'save' || cmd.action === 'repair') {
      requireInput(user.edit, 'Jira edit permission required.');
      const missing = b ? (await inspect(b.draft)).missing : [];
      let input = cmd.draft;
      if (cmd.action === 'repair') {
        requireInput(b && user.verify, 'Verifier permission required.');
        requireInput(
          missing.length &&
            missing.length === cmd.positions?.length &&
            missing.every((c, i) => b.draft.clauses.indexOf(c) === cmd.positions![i]),
          'Page access changed. Reopen the plan.',
        );
        // Only the verifier's explicit confirmation can retire blocked links.
        // The frozen previous revision still requires the original page permissions.
        input = {
          ...b.draft,
          clauses: b.draft.clauses.map((c) => (missing.includes(c) ? { ...c, state: 'rejected' } : c)),
        };
      } else {
        requireInput(!missing.length, unavailable);
      }
      // Previously archived clauses stay in their protected snapshot. They
      // must not prevent removing an object or restoring an earlier revision.
      const previous = b && cmd.action === 'save' ? { ...b, draft: visible(b.draft) } : b;
      const next = saveRevision(previous, input, cmd.expected, user, host.now());
      const checked = await inspect(next.draft);
      requireInput(!checked.missing.length, unavailable);
      changedSources = checked.changed;
      requireInput(
        cmd.action === 'repair' || !changedSources.length,
        'Refresh the changed source versions before saving.',
      );
      await repo.commit(key, snapshot(key, next.draft.plan.revision), bounded(next), b);
      return next;
    }
    requireInput(b && b.draft.plan.revision === cmd.expected, 'Revision changed. Reload to continue.');
    requireInput(
      !(await inspect(b.draft)).changed.length,
      'Source changed. Refresh and verify the affected requirements.',
    );
    if (cmd.action === 'cancel') {
      requireInput(
        user.edit && b.job && ['queued', 'running'].includes(b.job.status),
        'No running job to cancel.',
      );
      b.job.status = 'cancelled';
    } else if (cmd.action === 'run') {
      requireInput(user.edit, 'Edit permission required.');
      if (b.job?.status === 'done') return b;
      if (
        b.job &&
        ['queued', 'running'].includes(b.job.status) &&
        Date.parse(host.now()) - Date.parse(b.job.started) < 300000
      )
        return b;
      b.job = { id: host.id(), status: 'queued', started: host.now() };
      await repo.put(key, b);
      try {
        await host.enqueue({ key, revision: cmd.expected, id: b.job.id });
      } catch {
        b.job.status = 'failed';
        b.job.message = 'Queue unavailable. Try again.';
      }
    } else {
      requireInput(cmd.decision && user.review, 'Review permission required.');
      const requested = prepareReview(b, user, cmd.decision, host.now(), host.id());
      let review = b.reviews.find((r) => r.revision === cmd.expected);
      requireInput(review?.state !== 'stale', 'Save a new revision before replacing an outdated decision.');
      if (review) {
        requireInput(
          review.decision === cmd.decision && review.reviewer === user.actor,
          'This revision already has a decision. Save a new revision first.',
        );
        if (review.state === 'sent') return b;
        const found = await host.findComment(review.idempotencyMarker);
        if (found) {
          review.commentId = found;
          review.state = 'sent';
        } else
          requireInput(
            review.state === 'failed',
            'Delivery is uncertain. Retry reconciliation after Jira has indexed the comment.',
          );
      } else {
        review = requested;
        b.reviews.unshift(review);
      }
      if (review.state !== 'sent') {
        review.state = 'pending';
        await repo.put(key, bounded(b));
        try {
          review.commentId = await host.comment(reviewText(review, b.draft.synthetic));
          review.state = 'sent';
        } catch (error) {
          // Only an explicit rejection is safe to repeat. Lost responses remain pending.
          if (error instanceof InputError) review.state = 'failed';
        }
      }
    }
    await repo.put(key, bounded(b));
    return b;
  });
  return present(updated, changedSources);
}
