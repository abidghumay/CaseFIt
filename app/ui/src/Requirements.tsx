import { useState } from 'react';
import { Plus, Check, FileSearch, RefreshCw, Trash2 } from 'lucide-react';
import { canonicalUnits, type ClauseMetric, type ClauseVersion, type CaseEvidence } from '@casefit/contracts';
import { proposeClausesFromText } from '@casefit/intelligence';
import type { Workspace } from '@casefit/studio';
import { Num, Text, Dates, uid, units, names, internal, display, ErrorLine, type Props } from './fields.js';
import { hosted, source } from './client.js';

const options = Object.entries(names).map(([k, v]) => (
  <option key={k} value={k}>
    {v}
  </option>
));
function Range({
  metric: m,
  min,
  max,
  update,
}: {
  metric: ClauseMetric;
  min: number;
  max: number;
  update: (lo: number, hi: number) => void;
}) {
  const opening = m === 'clear_opening';
  return (
    <div className="pair">
      <Num
        label={opening ? 'Width' : 'Minimum'}
        value={display(m, min)}
        unit={units[m]}
        set={(n) => update(internal(m, n), max)}
      />
      <Num
        label={opening ? 'Height' : 'Maximum'}
        value={display(m, max)}
        unit={units[m]}
        set={(n) => update(min, internal(m, n))}
      />
    </div>
  );
}
export function Requirements({ draft, change, workspace }: { workspace: Workspace } & Props) {
  const { access, changedSources } = workspace;
  const { objects, cases } = draft.plan.layout;
  const [object, setObject] = useState(objects[0]?.objectId ?? '');
  const [caseId, setCase] = useState(cases[1]?.caseId ?? cases[0]?.caseId ?? '');
  const [doc, setDoc] = useState('');
  const [rev, setRev] = useState('');
  const [raw, setRaw] = useState('');
  const [metric, setMetric] = useState<ClauseMetric>('relative_humidity');
  const [kind, setKind] = useState<ClauseMetric>('clear_opening');
  const [error, fail] = useState('');
  const c = cases.find((v) => v.caseId === caseId);
  const selected = objects.find((v) => v.objectId === object);
  const mutate = (i: number, fn: (c: ClauseVersion) => void) =>
    change((d) => {
      const a = d.clauses[i]!;
      fn(a);
      a.state = 'proposed';
      delete a.verifier;
    });
  function add(parse: boolean) {
    if (!selected || !doc.trim() || !rev.trim()) {
      fail('Choose an object and enter a source ID and revision.');
      return;
    }
    const common = { sourceDocumentId: doc.trim(), sourceRevision: rev.trim() };
    const a = { objectId: object, effectiveDates: selected.displayInterval };
    try {
      const clauses: ClauseVersion[] = parse
        ? proposeClausesFromText({ ...common, ...a, rawText: raw, classification: 'restricted' })
        : [
            {
              ...a,
              metric,
              source: common,
              version: 1,
              clauseId: uid('clause'),
              state: 'proposed',
              units: canonicalUnits[metric],
              bounds: {
                min: 0,
                max:
                  metric === 'clear_opening'
                    ? Number.MAX_SAFE_INTEGER
                    : metric === 'relative_humidity'
                      ? 1
                      : 100,
              },
            },
          ];
      const fresh = clauses.filter((v) => !draft.clauses.some((k) => k.clauseId === v.clauseId));
      if (!fresh.length) {
        fail('No new requirements found. Try a range such as 48–55% RH, or add one manually.');
        return;
      }
      fail('');
      setRaw('');
      change((d) => {
        d.clauses.push(
          ...fresh.map((v) => ({
            ...v,
            exceptions: undefined,
            source: { ...v.source, locator: parse ? 'Manual excerpt' : 'Manual entry' },
          })),
        );
      });
    } catch {
      fail('Check the excerpt or enter the limits manually.');
    }
  }
  return (
    <div className="columns">
      <section className="sheet">
        <h2>Lender requirements</h2>
        <p>Check each limit against its source. Editing a verified limit returns it to proposed.</p>
        <label>
          Object
          <select value={object} onChange={(e) => setObject(e.target.value)}>
            {objects.map((o) => (
              <option key={o.objectId} value={o.objectId}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {!selected && <p>Add an object in the inventory first.</p>}
        {draft.clauses.map((a, i) => {
          if (a.objectId !== object) return null;
          const m = a.metric;
          const canEdit = access.verify || a.state === 'proposed';
          const height = a.requiredClearOpeningM?.heightM ?? selected?.requiredClearOpeningM.heightM ?? 0;
          return (
            <article key={a.clauseId}>
              <div className="split">
                <h3>{names[m]}</h3>
                <span className={'badge ' + (a.state === 'verified' ? 'pass' : 'warn')}>
                  {a.state} · v{a.version}
                </span>
              </div>
              <small>
                {a.source.sourceDocumentId} · {a.source.sourceRevision}{' '}
                {a.source.page ? '· p. ' + a.source.page : ''} · {a.source.locator}
              </small>
              {changedSources.includes(a.clauseId) && (
                <ErrorLine message="Source has changed. Refresh its version and verify again." />
              )}
              <fieldset disabled={!canEdit}>
                <Range
                  metric={m}
                  min={a.bounds.min}
                  max={m === 'clear_opening' ? height : a.bounds.max}
                  update={(min, max) =>
                    mutate(i, (v) => {
                      if (m === 'clear_opening') v.requiredClearOpeningM = { widthM: min, heightM: max };
                      v.bounds = { min, max: m === 'clear_opening' ? v.bounds.max : max };
                    })
                  }
                />
                <details>
                  <summary>Source & effective dates</summary>
                  <Text
                    label="Source ID"
                    value={a.source.sourceDocumentId}
                    set={(v) =>
                      mutate(i, (k) => {
                        k.source.sourceDocumentId = v;
                      })
                    }
                  />
                  {a.source.sourceDocumentId.startsWith('confluence:') && hosted ? (
                    <button
                      onClick={async () => {
                        try {
                          const v = await source(access.key, a.source.sourceDocumentId.slice(11));
                          mutate(i, (k) => {
                            k.source.sourceRevision = v;
                          });
                          fail('');
                        } catch (e) {
                          fail(String(e));
                        }
                      }}
                    >
                      <RefreshCw />
                      Refresh version
                    </button>
                  ) : (
                    <Text
                      label="Source revision"
                      value={a.source.sourceRevision}
                      set={(v) =>
                        mutate(i, (k) => {
                          k.source.sourceRevision = v;
                        })
                      }
                    />
                  )}
                  <Text
                    label="Locator"
                    value={a.source.locator ?? ''}
                    set={(v) =>
                      mutate(i, (k) => {
                        k.source.locator = v;
                      })
                    }
                  />
                  <Dates
                    value={a.effectiveDates}
                    set={(v) =>
                      mutate(i, (k) => {
                        k.effectiveDates = v;
                      })
                    }
                  />
                  <small>{a.verifier ? 'Verified by ' + a.verifier : 'Awaiting verification'}</small>
                </details>
              </fieldset>
              {access.verify && a.state !== 'rejected' && (
                <div className="row">
                  {a.state === 'proposed' && (
                    <button
                      className="primary"
                      onClick={() =>
                        change((d) => {
                          d.clauses[i]!.state = 'verified';
                          d.clauses[i]!.verifier = access.actor;
                        })
                      }
                    >
                      <Check />
                      Verify
                    </button>
                  )}
                  <button
                    onClick={() =>
                      change((d) => {
                        d.clauses[i]!.state = 'rejected';
                      })
                    }
                  >
                    Reject
                  </button>
                </div>
              )}
            </article>
          );
        })}
        {error && <ErrorLine message={error} />}
        {access.edit && selected && (
          <details>
            <summary>Add requirements</summary>
            <div className="pair">
              <Text label="Source ID" value={doc} set={setDoc} />
              <Text label="Source revision" value={rev} set={setRev} />
            </div>
            {hosted && (
              <button
                onClick={async () => {
                  try {
                    const page = doc.replace(/^confluence:/, '');
                    setRev(await source(access.key, page));
                    setDoc('confluence:' + page);
                    fail('');
                  } catch (e) {
                    fail(String(e));
                  }
                }}
              >
                Link Confluence page by ID
              </button>
            )}
            <label>
              Manual entry
              <select value={metric} onChange={(e) => setMetric(e.target.value as ClauseMetric)}>
                {options}
              </select>
            </label>
            <button onClick={() => add(false)}>
              <Plus />
              Add limit
            </button>
            <label>
              Or paste a permitted excerpt
              <textarea
                placeholder="48–55% RH, 18–22 °C"
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
                maxLength={12000}
              />
            </label>
            <small>
              Parsed in this browser. Check exceptions and dates manually. Only structured values and source
              references are saved.
            </small>
            <button onClick={() => add(true)}>
              <FileSearch />
              Extract proposals
            </button>
          </details>
        )}
      </section>
      <section className="sheet">
        <h2>Case evidence</h2>
        <p>Predictions cannot replace measured openings or accepted operating envelopes.</p>
        <label>
          Display case
          <select value={caseId} onChange={(e) => setCase(e.target.value)}>
            {cases.map((c) => (
              <option key={c.caseId} value={c.caseId}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {c && <small>Configuration · {c.configurationId}</small>}
        {draft.evidence.map((a, i) => {
          if (a.caseId !== caseId) return null;
          const edit = (fn: (a: CaseEvidence) => void) => change((d) => fn(d.evidence[i]!));
          return (
            <article key={a.evidenceId}>
              <div className="split">
                <h3>{names[a.metric]}</h3>
                <small>v{a.version}</small>
              </div>
              <fieldset disabled={!access.verify}>
                <Range
                  metric={a.metric}
                  min={a.measuredClearOpeningM?.widthM ?? a.range?.min ?? 0}
                  max={a.measuredClearOpeningM?.heightM ?? a.range?.max ?? 0}
                  update={(min, max) =>
                    edit((v) => {
                      if (a.metric === 'clear_opening')
                        v.measuredClearOpeningM = { widthM: min, heightM: max };
                      else v.range = { min, max };
                    })
                  }
                />
                <Text
                  label="Evidence revision"
                  value={a.revisionId}
                  set={(v) =>
                    edit((k) => {
                      k.revisionId = v;
                    })
                  }
                />
                {a.configurationId !== c?.configurationId && (
                  <ErrorLine message="Configuration changed. Renew this evidence." />
                )}
                <details>
                  <summary>{a.kind.replaceAll('_', ' ')} · coverage</summary>
                  <Num
                    label="Measurement uncertainty (±)"
                    unit={units[a.metric]}
                    value={
                      (a.uncertainty ?? 0) *
                      (a.metric === 'relative_humidity' || a.metric === 'clear_opening' ? 100 : 1)
                    }
                    set={(v) =>
                      edit((k) => {
                        k.uncertainty =
                          v / (a.metric === 'relative_humidity' || a.metric === 'clear_opening' ? 100 : 1);
                      })
                    }
                  />
                  <Text
                    label="Applicable configuration"
                    value={a.configurationId}
                    set={(v) =>
                      edit((k) => {
                        k.configurationId = v;
                      })
                    }
                  />
                  {a.metric !== 'clear_opening' && (
                    <select
                      value={a.kind}
                      onChange={(e) =>
                        edit((k) => {
                          k.kind = e.target.value as CaseEvidence['kind'];
                        })
                      }
                    >
                      <option value="accepted_envelope">Accepted envelope</option>
                      <option value="observation">Observation</option>
                      <option value="setpoint_capability">Setpoint capability</option>
                    </select>
                  )}
                  <Dates
                    value={a.timeCoverage}
                    set={(v) =>
                      edit((k) => {
                        k.timeCoverage = v;
                      })
                    }
                  />
                  <label>
                    Applicable objects
                    <select
                      value={a.applicableObjectIds?.[0] ?? ''}
                      onChange={(e) =>
                        edit((k) => {
                          k.applicableObjectIds = e.target.value ? [e.target.value] : undefined;
                        })
                      }
                    >
                      <option value="">All objects</option>
                      {objects.map((o) => (
                        <option key={o.objectId} value={o.objectId}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="danger"
                    onClick={() =>
                      change((d) => {
                        d.evidence.splice(i, 1);
                      })
                    }
                  >
                    <Trash2 />
                    Remove evidence
                  </button>
                </details>
              </fieldset>
            </article>
          );
        })}
        {!c ? (
          <p>Add a case in the inventory first.</p>
        ) : access.verify ? (
          <div className="row">
            <select
              aria-label="Evidence metric"
              value={kind}
              onChange={(e) => setKind(e.target.value as ClauseMetric)}
            >
              {options}
            </select>
            <button
              onClick={() =>
                change((d) => {
                  d.evidence.push({
                    caseId,
                    metric: kind,
                    kind: kind === 'clear_opening' ? 'opening_measurement' : 'accepted_envelope',
                    units: canonicalUnits[kind],
                    evidenceId: uid('evidence'),
                    version: 1,
                    configurationId: c.configurationId,
                    timeCoverage: d.plan.interval,
                    revisionId: '',
                  });
                })
              }
            >
              <Plus />
              Add evidence
            </button>
          </div>
        ) : (
          <small>Evidence changes require verifier access.</small>
        )}
      </section>
    </div>
  );
}
