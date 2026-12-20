import { useEffect, useMemo, useState, useRef, lazy, Suspense } from 'react';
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
  ArrowRight,
  Upload,
  Download,
  ChevronDown,
  History,
} from 'lucide-react';
import { starter, parseDraft, type Workspace, type Draft, type Review } from '@casefit/studio';
import { context, hosted, request, previous, viewIssue, repair, checkProgress } from './client.js';
import { applyAdjustment } from '@casefit/optimizer';
import { Twin } from './Twin.js';
import { Designer } from './Designer.js';
import { Requirements } from './Requirements.js';
import { EnvironmentView } from './Environment.js';
import { Checks, Reviews } from './Results.js';
import { usePreview } from './usePreview.js';
import { needsPreview, pollChecks } from './assessment.js';
import { Dates, Text, ErrorLine, download, type Change } from './fields.js';
import '@fontsource-variable/dm-sans/index.css';
import './studio.css';
import './gallery-theme.css';
const CuratorDesk = lazy(() => import('./desk/CuratorDesk.js'));
type Screen = 'desk' | 'collections' | 'studio';
const Museum = lazy(() => import('./museum/Museum.js').then(({ Museum }) => ({ default: Museum })));

const tabs = {
  Designer: LayoutDashboard,
  Requirements: FileText,
  Environment: CloudSun,
  Checks: ScanLine,
  Review: ClipboardCheck,
};
type Tab = keyof typeof tabs;
const message = (e: unknown) => (e instanceof Error ? e.message : 'Could not complete the request.');
function Brand() {
  return (
    <div className="brand">
      <Landmark aria-hidden />
      CaseFit
    </div>
  );
}
export function App() {
  const [workspace, set] = useState<Workspace>();
  const [issue, key] = useState('');
  const [panel, setPanel] = useState(false);
  const [loading, busy] = useState(true);
  const [error, fail] = useState('');
  const [seed, start] = useState<Draft>();
  const [entry, setEntry] = useState<Screen>(
    !hosted && location.hash === '#studio'
      ? 'studio'
      : !hosted && location.hash === '#collections'
        ? 'collections'
        : 'desk',
  );
  const offline = location.hash === '#physics' && !hosted;
  async function open(id: string, recovery?: Workspace['recovery']) {
    busy(true);
    fail('');
    try {
      const w = recovery ? await repair(id, recovery) : await request('open', id);
      set(w);
      start(w.board?.draft);
      key(w.access.key);
    } catch (e) {
      fail(message(e));
    } finally {
      busy(false);
    }
  }
  useEffect(() => {
    if (offline) return;
    let active = true;
    context()
      .then((c) => {
        if (!active) return;
        setPanel(c.panel);
        if (c.issue) {
          key(c.issue);
          void open(c.issue);
        } else busy(false);
      })
      .catch((e) => {
        fail(message(e));
        busy(false);
      });
    return () => {
      active = false;
    };
  }, []);
  if (offline)
    return (
      <main className="standalone">
        <Twin />
      </main>
    );
  if (workspace && seed)
    return (
      <Studio
        initial={workspace}
        seed={seed}
        entry={panel ? 'studio' : entry}
        panel={panel}
        exit={() => {
          setEntry('desk');
          set(undefined);
          start(undefined);
        }}
      />
    );
  return (
    <main className="studio welcome">
      <section className="sheet">
        <Brand />
        {loading ? (
          <p>Opening workspace…</p>
        ) : workspace?.recovery ? (
          <>
            <h1>Linked pages unavailable</h1>
            <p>
              Missing or restricted pages affect {workspace.recovery.positions.length}{' '}
              {workspace.recovery.positions.length === 1 ? 'requirement' : 'requirements'}. Restore access and
              retry to keep them. As a verifier, you can also retire these requirements in a new revision.
              Earlier revisions remain access-controlled.
            </p>
            <button onClick={() => void open(issue)}>Retry access</button>
            <button
              onClick={() => {
                if (
                  confirm(
                    'Retire the inaccessible requirements and invalidate prior checks? Review and replace the requirements before running new checks.',
                  )
                )
                  void open(issue, workspace.recovery);
              }}
            >
              Retire unavailable requirements
            </button>
          </>
        ) : workspace ? (
          <>
            <h1>{workspace.access.key}</h1>
            {workspace.access.edit ? (
              <>
                <p>
                  Start a plan for this Jira issue. A synthetic exercise stays separate from real exhibition
                  plans.
                </p>
                <button
                  className="primary"
                  onClick={() => {
                    setEntry('studio');
                    start(starter(workspace.access, false));
                  }}
                >
                  New exhibition <ArrowRight />
                </button>
                <button onClick={() => start(starter(workspace.access))}>Load synthetic gallery</button>
                {!panel && (
                  <button
                    onClick={() => {
                      setEntry('collections');
                      start(starter(workspace.access));
                    }}
                  >
                    <Landmark /> Explore Collections
                  </button>
                )}
              </>
            ) : (
              <p>No plan saved yet. An issue editor can create one.</p>
            )}
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void open(issue);
            }}
          >
            <h1>Open an exhibition</h1>
            <p>Enter an existing installation issue in this project.</p>
            <Text label="Jira issue key" value={issue} set={key} />
            <button className="primary" disabled={!issue.trim()}>
              Open plan <ArrowRight />
            </button>
          </form>
        )}
        {error && <ErrorLine message={error} />}
      </section>
    </main>
  );
}

function Studio({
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
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const settings = useRef<HTMLDialogElement>(null);
  const rev = board?.draft.plan.revision ?? 0;
  const dirty = useMemo(
    () => board?.draft !== draft && JSON.stringify(board?.draft) !== JSON.stringify(draft),
    [board?.draft, draft],
  );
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
            <Designer {...{ draft, change, go, initialCase }} report={result?.validation} />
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
                  const d = starter(access);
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
