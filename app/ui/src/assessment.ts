import type { Workspace } from '@casefit/studio';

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
