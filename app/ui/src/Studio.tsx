import { useEffect, useLayoutEffect, useMemo, useState, useRef, lazy, Suspense } from 'react';
import { addCollection, museumIndex } from './museum/exhibition.js';
import {
  Landmark,
  LayoutDashboard,
  CloudSun,
  ClipboardCheck,
  FileText,
  ScanLine,
  Play,
  Save,
  SlidersHorizontal,
  Undo2,
  Redo2,
  ExternalLink,
  RefreshCw,
  X,
  Upload,
  Download,
  ChevronDown,
  History,
} from 'lucide-react';
import { starter, parchmentStarter, parseDraft, type Workspace, type Draft, type Review } from '@casefit/studio';
import { hosted, request, previous, viewIssue, checkProgress } from './client.js';
import { applyAdjustment } from '@casefit/optimizer';
import { Designer } from './Designer.js';
import { Requirements } from './Requirements.js';
import { EnvironmentView } from './Environment.js';
import { Checks, Reviews } from './Results.js';
import { usePreview } from './usePreview.js';
import { draftChanged, needsPreview, pollChecks } from './assessment.js';
import { Brand, message, Dates, Text, ErrorLine, download, type Change } from './fields.js';
const CuratorDesk = lazy(() => import('./desk/CuratorDesk.js'));
export type Screen = 'desk' | 'collections' | 'studio';
const Museum = lazy(() => import('./museum/Museum.js').then(({ Museum }) => ({ default: Museum })));

const tabs = {
  Designer: LayoutDashboard,
  Requirements: FileText,
  Environment: CloudSun,
  Checks: ScanLine,
  Review: ClipboardCheck,
};
type Tab = keyof typeof tabs;
export { starter, parchmentStarter };

export function Studio({
  initial,
  seed,
  entry,
  panel,
  exit,
}: {
  initial: Workspace;
  seed: Draft;
  entry: Screen;
  panel: boolean;
  exit: () => void;
}) {
  const [workspace, set] = useState(initial);
  const { access, board, changedSources } = workspace;
  const [draft, edit] = useState(seed);
  const [screen, visit] = useState(entry);
  const [initialCase, setInitialCase] = useState<string>();
  const [chosen, choose] = useState<number[]>(() =>
    seed.synthetic ? seed.plan.layout.objects.flatMap((o) => museumIndex(o.objectId) ?? []) : [],
  );
  const switchScreen = (to: Screen) => {
    if (!hosted)
      history.replaceState(null, '', location.pathname + location.search + (to === 'desk' ? '' : '#' + to));
    visit(to);
  };
  const [past, back] = useState<Draft[]>([]),
    [future, forward] = useState<Draft[]>([]);
  const [tab, go] = useState<Tab>(panel ? 'Checks' : 'Designer');
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [screen, tab]);
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const settings = useRef<HTMLDialogElement>(null);
  const rev = board?.draft.plan.revision ?? 0;
  const dirty = useMemo(() => draftChanged(board?.draft, draft), [board?.draft, draft]);
  const job = board?.job;
  const running = job?.status === 'queued' || job?.status === 'running';
  const { plan } = draft;
  const preview = usePreview(
    needsPreview(screen, tab, dirty, workspace) ? { kind: 'assessment', ...draft } : null,
  );
  const saved = !dirty && !changedSources.length ? job?.result : undefined;
  const result = changedSources.length ? undefined : (saved ?? preview?.value);
  const issue = access.key;
  const replace = (d: Draft) => {
    fail('');
    back([...past.slice(-19), draft]);
    forward([]);
    edit(d);
  };
  const change: Change = (fn) => {
    if (!access.edit) {
      fail('This plan is read only.');
      return;
    }
    const next = structuredClone(draft);
    fn(next);
    replace(next);
  };
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const [pollError, reportPollError] = useState('');
  useEffect(() => {
    reportPollError('');
    if (!running || busy) return;
    return pollChecks(
      hosted,
      rev,
      () => checkProgress(issue, rev),
      (next) => {
        if (typeof next !== 'string') set(next);
        else
          set((w) => {
            const b = w.board;
            if (!b?.job || b.job.status === next) return w;
            return { ...w, board: { ...b, job: { ...b.job, status: next } } };
          });
      },
      reportPollError,
    );
  }, [running, busy, rev, issue]);
  function load(w: Workspace) {
    set(w);
    edit(w.board?.draft ?? seed);
    back([]);
    forward([]);
  }
  async function perform(
    action: 'save' | 'run' | 'cancel' | 'review' | 'reload',
    decision?: Review['decision'],
  ) {
    wait(true);
    fail('');
    try {
      if (action === 'reload') {
        const w = await request('open', issue);
        if (w.recovery) throw Error('Linked pages unavailable. Reopen CaseFit to repair the plan.');
        load(w);
        return;
      }
      let n = rev;
      if ((action === 'save' || action === 'run') && dirty) {
        const w = await request('save', issue, rev, draft);
        load(w);
        n = w.board!.draft.plan.revision;
      }
      if (action !== 'save') {
        const w = await request(action, issue, n, undefined, decision);
        set(w);
        if (action === 'run') go('Checks');
      }
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  const discard = () => !dirty || confirm('Discard your unsaved changes?');
  const warn =
    error ||
    pollError ||
    job?.message ||
    (changedSources.length
      ? 'Confluence source changed. Refresh and verify the affected requirements.'
      : undefined);
  const undo = () => {
    if (past.length) {
      edit(past.at(-1)!);
      back(past.slice(0, -1));
      forward([draft, ...future]);
      fail('');
    }
  };
  const redo = () => {
    if (future.length) {
      edit(future[0]!);
      forward(future.slice(1));
      back([...past, draft]);
      fail('');
    }
  };
  if (screen === 'desk')
    return (
      <Suspense fallback={<div className="museum-load">Opening the curator’s desk…</div>}>
        <CuratorDesk
          {...{ draft, workspace, dirty, result }}
          error={error || pollError || preview?.error}
          explore={() => switchScreen('collections')}
          studio={(to, selected) => {
            setInitialCase(selected);
            go(to);
            switchScreen('studio');
          }}
          apply={(id, to) => {
            setInitialCase(to);
            change((d) => {
              d.plan.layout.objects.find((o) => o.objectId === id)!.assignedCaseId = to;
            });
            go('Designer');
            switchScreen('studio');
          }}
        />
      </Suspense>
    );
  if (screen === 'collections')
    return (
      <Suspense fallback={<div className="museum-load">Entering the Torchlit Hall…</div>}>
        <Museum
          desk={() => switchScreen('desk')}
          chosen={chosen}
          choose={choose}
          canEdit={draft.synthetic && access.edit}
          open={(ids) => {
            if (ids.length) {
              if (!access.edit || !draft.synthetic) throw Error('Requires an editable synthetic exhibition.');
              const next = structuredClone(draft);
              addCollection(next, ids);
              if (next.plan.layout.objects.length !== draft.plan.layout.objects.length) replace(next);
              go('Designer');
            }
            setInitialCase(undefined);
            switchScreen('studio');
          }}
        />
      </Suspense>
    );
  return (
    <main className="studio">
      <header className="top">
        <Brand />
        <nav>
          {(Object.keys(tabs) as Tab[]).map((t) => {
            const Icon = tabs[t];
            return (
              <button key={t} className={tab === t ? 'current' : ''} onClick={() => go(t)}>
                <Icon />
                {t}
                {t === 'Checks' &&
                  result?.validation.overallStatus === 'conflicts_with_checked_conditions' && <i />}
              </button>
            );
          })}
        </nav>
        <div className="host">
          {!panel && (
            <button className="visit-hall" disabled={busy} onClick={() => switchScreen('desk')}>
              <Landmark />
              Curator’s Desk
            </button>
          )}
          {hosted ? (
            <button onClick={() => void viewIssue(issue)}>
              {issue}
              <ExternalLink />
            </button>
          ) : (
            <span className="badge">
              <i />
              Local demo
            </span>
          )}
        </div>
      </header>
      <div className="workspace">
        <div className="bar">
          <div>
            <div className="row meta">
              {draft.synthetic && <span>Synthetic exhibition</span>}
              <span>{issue}</span>
              <span>{rev ? 'Revision ' + rev : 'New plan'}</span>
              {dirty && <span className="unsaved">Unsaved</span>}
              {!access.edit && <span>Read only</span>}
            </div>
            <button className="title" onClick={() => settings.current?.showModal()}>
              {plan.layout.venueName || 'Untitled exhibition'}
              <ChevronDown />
            </button>
          </div>
          <div className="actions">
            <div className="row mini">
              <button disabled={!past.length} title="Undo" onClick={undo}>
                <Undo2 />
              </button>
              <button disabled={!future.length} title="Redo" onClick={redo}>
                <Redo2 />
              </button>
              <button title="Plan settings" onClick={() => settings.current?.showModal()}>
                <SlidersHorizontal />
              </button>
              <button
                title="Reload saved revision"
                onClick={() => {
                  if (discard()) void perform('reload');
                }}
              >
                <RefreshCw />
              </button>
            </div>
            {access.edit && (
              <>
                <button disabled={!dirty || busy} onClick={() => void perform('save')}>
                  <Save />
                  Save revision
                </button>
                {running ? (
                  <button disabled={busy} onClick={() => void perform('cancel')}>
                    Cancel checks
                  </button>
                ) : (
                  <button className="primary" disabled={busy} onClick={() => void perform('run')}>
                    <Play />
                    {dirty ? 'Save & run checks' : 'Run checks'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        {warn && <ErrorLine message={warn} />}
        {board?.reviews[0] && (board.reviews[0].state === 'stale' || dirty) && (
          <div className="notice">
            Decision on revision {board.reviews[0].revision}{' '}
            {board.reviews[0].state === 'stale'
              ? 'is stale. Review the current revision.'
              : 'will become stale when this draft is saved.'}
            {tab !== 'Review' && <button onClick={() => go('Review')}>Review history</button>}
          </div>
        )}
        {!saved && preview?.error && (
          <ErrorLine message="Preview unavailable. Check placement, room boundaries and input values, or save for detailed validation." />
        )}
        {(busy || running) && (
          <div role="status" className="notice">
            {busy ? 'Updating workspace…' : 'Checking revision ' + rev + ' · ' + job?.status}
          </div>
        )}
        <fieldset className="body" disabled={busy}>
          {tab === 'Designer' && (
            <Designer canEdit={access.edit} {...{ draft, change, go, initialCase }} report={result?.validation} />
          )}
          {tab === 'Requirements' && <Requirements {...{ draft, change, workspace }} />}
          {tab === 'Environment' && <EnvironmentView {...{ draft, change }} />}
          {tab === 'Checks' && (
            <Checks
              draft={draft}
              result={result}
              assessed={!!saved}
              canRun={access.edit && !running}
              run={() => void perform('run')}
              adjust={(a) => {
                change((d) => applyAdjustment(d.plan.layout.environment, a));
                go('Designer');
              }}
              apply={(a) => {
                change((d) => {
                  for (const o of d.plan.layout.objects) o.assignedCaseId = a[o.objectId];
                });
                go('Designer');
              }}
            />
          )}
          {tab === 'Review' && (
            <Reviews
              key={rev}
              {...{ workspace, draft, dirty }}
              publish={(d) => void perform('review', d)}
              restore={async (n) => {
                if (!discard()) return;
                try {
                  const prior = await previous(issue, n);
                  replace({ ...prior, plan: { ...prior.plan, revision: rev } });
                  go('Designer');
                } catch (e) {
                  fail(message(e));
                }
              }}
            />
          )}
        </fieldset>
        <footer>
          <span>
            {plan.interval.start.slice(0, 10)} — {plan.interval.end.slice(0, 10)} · UTC
          </span>
          <span>Planning only · Human review required</span>
        </footer>
      </div>
      <dialog ref={settings}>
        <div className="split">
          <h2>Plan settings</h2>
          <button title="Close" onClick={() => settings.current?.close()}>
            <X />
          </button>
        </div>
        <fieldset disabled={!access.edit}>
          <Text
            label="Exhibition name"
            value={plan.layout.venueName}
            set={(v) =>
              change((d) => {
                d.plan.layout.venueName = v;
              })
            }
          />
          <Dates
            value={plan.interval}
            set={(v) =>
              change((d) => {
                for (const a of d.plan.layout.objects)
                  if (
                    a.displayInterval.start === plan.interval.start &&
                    a.displayInterval.end === plan.interval.end
                  )
                    a.displayInterval = v;
                for (const s of d.scenarios) if (s.startUtc === plan.interval.start) s.startUtc = v.start;
                d.plan.interval = v;
              })
            }
          />
          <small>
            Object dates that match the exhibition follow these dates. Check evidence and lender coverage
            separately.
          </small>
          <button onClick={() => download('casefit-draft.json', draft)}>
            <Download />
            Export draft
          </button>
          <label className="tool">
            <Upload />
            Import plan JSON
            <input
              hidden
              type="file"
              accept=".json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  if (f.size > 400000) throw Error('Choose a smaller plan.');
                  const raw = JSON.parse(await f.text());
                  const next = parseDraft(raw.draft ?? raw, access);
                  if (next.synthetic !== draft.synthetic)
                    throw Error('Import a plan with the same synthetic or real designation.');
                  next.plan.revision = rev;
                  for (const a of next.clauses) {
                    a.state = 'proposed';
                    delete a.verifier;
                  }
                  replace(next);
                  go('Designer');
                } catch (e) {
                  fail(message(e));
                } finally {
                  settings.current?.close();
                }
              }}
            />
          </label>
          {draft.synthetic && (
            <button
              onClick={() => {
                if (discard()) {
                  const d = draft.plan.layout.objects.some(o => o.objectId === 'obj-parchment')
                    ? parchmentStarter(access)
                    : starter(access);
                  d.plan.revision = rev;
                  replace(d);
                  go('Designer');
                  settings.current?.close();
                }
              }}
            >
              <History />
              Reset synthetic draft
            </button>
          )}
        </fieldset>
        {hosted && !panel && (
          <button
            onClick={() => {
              if (discard()) exit();
            }}
          >
            Open another issue
          </button>
        )}
        <button className="primary" onClick={() => settings.current?.close()}>
          Done
        </button>
      </dialog>
    </main>
  );
}
