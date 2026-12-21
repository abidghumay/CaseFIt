import { useEffect, useState } from 'react';
import { ArrowRight, Landmark } from 'lucide-react';
import type { Workspace, Draft } from '@casefit/studio';
import type { Screen } from './Studio.js';
import { context, hosted, request, repair } from './client.js';
import { Brand, message, Text, ErrorLine } from './fields.js';
import { Twin } from './Twin.js';
import '@fontsource-variable/dm-sans/index.css';
import './studio.css';
import './gallery-theme.css';

export function App() {
  const [editor, setEditor] = useState<typeof import('./Studio.js')>();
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
      // Fetch the editor alongside the workspace, after the user has selected an issue.
      const [module, w] = await Promise.all([
        import('./Studio.js'),
        recovery ? repair(id, recovery) : request('open', id),
      ]);
      setEditor(module);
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
  if (workspace && seed && editor)
    return (
      <editor.Studio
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
    <main className={loading ? 'studio welcome' : 'studio welcome ready'}>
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
        ) : workspace && editor ? (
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
                    start(editor.starter(workspace.access, false));
                  }}
                >
                  New exhibition <ArrowRight />
                </button>
                <button onClick={() => {
                  setEntry('desk');
                  start(editor.parchmentStarter(workspace.access));
                }}>
                  The Royal Manuscript · Synthetic demo
                </button>
                <button onClick={() => start(editor.starter(workspace.access))}>
                  Load synthetic gallery
                </button>
                {!panel && (
                  <button
                    onClick={() => {
                      setEntry('collections');
                      start(editor.starter(workspace.access));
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
