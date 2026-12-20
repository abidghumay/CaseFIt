import type { Draft, Workspace } from '@casefit/studio';

// Forge can reorder object keys. Compare the draft's JSON values directly so that
// editing a single field doesn't serialize and sort the whole plan on every keypress.
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  // Optional fields set to undefined are omitted when sent through the bridge.
  for (const key of Object.keys(left)) if (!sameValue(left[key], right[key])) return false;
  for (const key of Object.keys(right))
    if (right[key] !== undefined && !Object.hasOwn(left, key)) return false;
  return true;
}

export function draftChanged(saved: Draft | undefined, draft: Draft) {
  return !sameValue(saved, draft);
}

export function needsPreview(
  screen: 'desk' | 'collections' | 'studio',
  tab: string,
  dirty: boolean,
  w: Workspace,
) {
  if (screen === 'collections' || w.changedSources.length) return false;
  if (screen === 'studio' && tab !== 'Designer' && tab !== 'Checks') return false;
  const job = w.board?.job;
  return dirty || !(job?.result || job?.status === 'queued' || job?.status === 'running');
}

type Progress = 'running' | 'queued' | Workspace;
export function pollChecks(
  hosted: boolean,
  revision: number,
  read: () => Promise<Progress>,
  update: (value: Progress) => void,
  notice: (message: string) => void,
) {
  let active = true;
  let failures = 0;
  const delay = hosted ? 2500 : 500;
  const poll = async () => {
    let next: Progress;
    try {
      next = await read();
    } catch {
      if (!active) return;
      notice('Could not refresh checks. Retrying automatically…');
      timer = setTimeout(poll, Math.min(30000, delay * 2 ** Math.min(failures++, 6)));
      return;
    }
    if (!active) return;
    if (typeof next !== 'string' && next.board?.draft.plan.revision !== revision) {
      notice(
        next.recovery
          ? 'Reopen CaseFit to repair unavailable sources.'
          : 'A newer revision exists. Reload before continuing.',
      );
      return;
    }
    failures = 0;
    notice('');
    update(next);
    const status = typeof next === 'string' ? next : next.board?.job?.status;
    if (status === 'running' || status === 'queued') timer = setTimeout(poll, delay);
  };
  let timer = setTimeout(poll, hosted ? 1500 : 350);
  return () => {
    active = false;
    clearTimeout(timer);
  };
}
