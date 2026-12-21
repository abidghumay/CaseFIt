import { useState } from 'react';
import type { Adjustment } from '@casefit/optimizer';
import { ArrowRight, Check, Play, Send, Download, History } from 'lucide-react';
import {
  librarySource,
  reviewText,
  decisions,
  type Draft,
  type Result,
  type Workspace,
  type Review,
} from '@casefit/studio';
import { hosted, previous } from './client.js';
import { canonicalStringify } from '@casefit/contracts';
import { Status, names, round, download } from './fields.js';

export function Checks({
  draft,
  result,
  apply,
  adjust,
  assessed,
  run,
  canRun,
}: {
  draft: Draft;
  result?: Result;
  apply: (a: Record<string, string>) => void;
  adjust: (a: Adjustment) => void;
  assessed: boolean;
  run: () => void;
  canRun: boolean;
}) {
  const { objects, cases } = draft.plan.layout;
  const label = (id?: string) => cases.find((c) => c.caseId === id)?.label ?? 'Unassigned';
  const v = result?.validation,
    opt = result?.optimization;
  return (
    <div className="columns">
      <section className="sheet">
        <div className="split">
          <h2>Current layout</h2>
          <Status status={v?.overallStatus} />
        </div>
        <p>
          {assessed
            ? (hosted ? 'Forge assessment' : 'Local assessment') + ' · Revision ' + draft.plan.revision
            : 'Draft preview · Save and run checks before review.'}
        </p>
        {draft.clauses.some((c) => c.source.sourceDocumentId === librarySource && c.state === 'verified') && (
          <p>
            UV uses case evidence only. Check security, monitoring and display approvals separately in
            Requirements.
          </p>
        )}
        {v?.findings.map((f, i) => (
          <article key={i}>
            <div className="split">
              <h3>{names[f.metric]}</h3>
              <Status status={f.status} />
            </div>
            <small>
              {objects.find((o) => o.objectId === f.objectId)?.label} · {label(f.caseId)}
            </small>
            {f.reasons.map((r, i) => (
              <p key={i}>{r.replaceAll('_', ' ')}</p>
            ))}
            <small>
              Clause v{f.clauseVersion} · {f.evidenceVersions.join(', ') || 'No applicable evidence'}
            </small>
          </article>
        ))}
        {v?.unknowns.map((s, i) => (
          <p className="error" key={i}>
            {s}
          </p>
        ))}
        {v?.scenarios.map((s) => (
          <article key={s.scenarioId}>
            <div className="split">
              <h3>{s.scenarioId}</h3>
              <strong>{round(s.completedS / 86400)} days</strong>
            </div>
            <small>
              {s.provenance.replaceAll('_', ' ')} ·{' '}
              {s.electricalJ === null ? 'Energy unavailable' : round(s.electricalJ / 3600000) + ' kWh'}
            </small>
            {Object.entries(s.ranges).map(([k, r]) => (
              <div key={k} className="split reading">
                <strong>{label(k)}</strong>
                <span>
                  {round(r.rh.min * 100)}–{round(r.rh.max * 100)}% RH
                </span>
                <span>
                  {round(r.temperatureK.min - 273.15)}–{round(r.temperatureK.max - 273.15)} °C
                </span>
              </div>
            ))}
            <small>
              Model {s.modelVersion} · {s.inputHash}
            </small>
          </article>
        ))}
        {v && (
          <small>
            Validator {v.validatorVersion} · {v.validationHash}
          </small>
        )}
        {!assessed && canRun && (
          <button className="primary" onClick={run}>
            <Play />
            Save & run checks
          </button>
        )}
      </section>
      <section className="sheet">
        <h2>Alternatives</h2>
        <p>
          Search compares object assignments while keeping pinned objects and the room configuration fixed.
        </p>
        {!opt ? (
          <p>Waiting for results…</p>
        ) : (
          <>
            {result?.trials?.map(({ change: a, validation }, i) => {
              const convert = (n: number) =>
                a.field === 'rhSetpoint'
                  ? round(n * 100) + '%'
                  : a.field === 'setpointK'
                    ? round(n - 273.15) + ' °C'
                    : a.field === 'rotationDeg'
                      ? round(n) + '°'
                      : round(n) + ' m';
              return (
                <article key={i}>
                  <h3>
                    {a.kind === 'case' ? label(a.id) : a.id} · {a.field}
                  </h3>
                  <p>
                    {convert(a.from)} → {convert(a.to)} · {validation.scenarios.length} scenarios checked
                  </p>
                  <Status status={validation.overallStatus} />
                  {canRun && <button onClick={() => adjust(a)}>Apply adjustment to draft</button>}
                </article>
              );
            })}
            {result?.trials?.length ? (
              <small>
                Bounded search tested individual placement or setpoint changes on the current assignment.
                Recheck the saved choice.
              </small>
            ) : null}
            {opt.candidates.length === 0 && !result?.trials?.length && (
              <article>
                <h3>No verified alternative found</h3>
                <p>
                  {opt.verification === 'incomplete'
                    ? 'Some checks could not be completed. Review the evidence and simulation coverage.'
                    : 'Review conflicts, assignments and case measurements.'}
                </p>
              </article>
            )}
            {opt.candidates.map((a, i) => {
              const moved = objects.filter((o) => a.assignments[o.objectId] !== o.assignedCaseId);
              return (
                <article key={a.candidateId} className="candidate">
                  <div className="split">
                    <h3>
                      {moved.length ? 'Option ' + (i + 1) : 'Current assignment'}
                      {opt.paretoCandidates.some((v) => v.candidateId === a.candidateId)
                        ? ' · Pareto frontier'
                        : ''}
                    </h3>
                    <Status status={a.validation.overallStatus} />
                  </div>
                  {moved.map((o) => (
                    <div key={o.objectId}>
                      <p>{o.label}</p>
                      <div className="row">
                        <strong>{label(o.assignedCaseId)}</strong>
                        <ArrowRight size={16} />
                        <strong>{label(a.assignments[o.objectId])}</strong>
                      </div>
                    </div>
                  ))}
                  <p>
                    {a.movesFromBase} moves ·{' '}
                    {a.objectiveScores.operatingEnergyJ === null
                      ? 'Energy unavailable'
                      : round(a.objectiveScores.operatingEnergyJ / 3600000) + ' kWh'}{' '}
                    · Margin {round(a.objectiveScores.conservationMargin, 4)}
                  </p>
                  <details>
                    <summary>Why this assignment</summary>
                    {a.validation.findings.map((f, j) => (
                      <p key={j}>{f.reasons.join(' ')}</p>
                    ))}
                  </details>
                  {moved.length > 0 && canRun && (
                    <button className="primary" onClick={() => apply(a.assignments)}>
                      <Check />
                      Apply to draft
                    </button>
                  )}
                </article>
              );
            })}
            <h4>Assignment search</h4>
            <p>
              {opt.searchStatus.replaceAll('_', ' ')} · verification {opt.verification} ·{' '}
              {opt.diagnostics.exploredStates} states · {opt.diagnostics.simulations} simulations ·{' '}
              {round(opt.diagnostics.elapsedMs)} ms
            </p>
            {opt.diagnostics.rejectedReasons.length > 0 && (
              <details>
                <summary>Rejected assignments</summary>
                {opt.diagnostics.rejectedReasons.slice(0, 20).map((r, i) => (
                  <p key={i}>{r}</p>
                ))}
              </details>
            )}
          </>
        )}
      </section>
    </div>
  );
}

export function Reviews({
  workspace,
  draft,
  dirty,
  publish,
  restore,
}: {
  workspace: Workspace;
  draft: Draft;
  dirty: boolean;
  publish: (d: Review['decision']) => void;
  restore: (n: number) => void;
}) {
  const { access, board } = workspace;
  const [comparison, compare] = useState<{ rev: number; differences: string[] }>();
  async function compareWith(rev: number) {
    try {
      const base = await previous(access.key, rev);
      const before = base.plan.layout,
        after = draft.plan.layout;
      const changes: string[] = [];
      const diff = (a: unknown, b: unknown) => canonicalStringify(a) !== canonicalStringify(b);
      for (const obj of before.objects) {
        const current = after.objects.find((o) => o.objectId === obj.objectId);
        if (!current) {
          changes.push(obj.label + ' removed');
          continue;
        }
        const from = before.cases.find((c) => c.caseId === obj.assignedCaseId)?.label ?? 'Unassigned';
        const to = after.cases.find((c) => c.caseId === current.assignedCaseId)?.label ?? 'Unassigned';
        if (obj.assignedCaseId !== current.assignedCaseId)
          changes.push(obj.label + ' · ' + from + ' → ' + to);
        else if (diff(obj, current)) changes.push(obj.label + ' updated');
      }
      for (const obj of after.objects)
        if (!before.objects.some((o) => o.objectId === obj.objectId)) changes.push(obj.label + ' added');
      for (const [label, old, next] of [
        ['Exhibition name', before.venueName, after.venueName],
        ['Exhibition dates', base.plan.interval, draft.plan.interval],
        ['Rooms', before.zones, after.zones],
        ['Cases', before.cases, after.cases],
        ['Physical inputs and placement', before.environment, after.environment],
        ['Requirements', base.clauses, draft.clauses],
        ['Evidence', base.evidence, draft.evidence],
        ['Scenarios', base.scenarios, draft.scenarios],
      ] as const)
        if (diff(old, next)) changes.push(label + ' changed');
      compare({ rev, differences: changes.length ? changes : ['No input changes'] });
    } catch {
      compare({ rev, differences: ['Cannot access this snapshot. Check source permissions.'] });
    }
  }
  const r = board?.draft.plan.revision;
  const existing = board?.reviews.find((a) => a.revision === r);
  const [decision, set] = useState<Review['decision']>('changes_requested');
  const [confirm, ack] = useState(false);
  const v = board?.job?.result?.validation;
  const ready = access.review && !dirty && board?.job?.status === 'done' && !workspace.changedSources.length;
  const canAccept =
    !draft.synthetic &&
    v?.overallStatus === 'meets_checked_conditions' &&
    draft.scenarios.some((s) => s.provenance === 'measured_logger');
  return (
    <div className="columns">
      <section className="sheet">
        <div className="split">
          <h2>Human review</h2>
          <Status status={dirty ? undefined : v?.overallStatus} />
        </div>
        <p>
          {hosted
            ? 'Publish one decision to the existing Jira issue ' + access.key + '.'
            : 'Local practice only. No Jira comment will be sent.'}{' '}
          A decision applies only to the saved revision.
        </p>
        {!access.review ? (
          <p>Only a designated reviewer with Jira comment permission can publish.</p>
        ) : !ready ? (
          <p className="notice">Save and run checks on this revision before reviewing.</p>
        ) : existing ? (
          <article>
            <h3>
              {decisions[existing.decision]} ·{' '}
              {!hosted && existing.state === 'sent' ? 'recorded locally' : existing.state}
            </h3>
            <p>
              {existing.state === 'pending'
                ? 'Delivery is uncertain. Check Jira for the existing comment.'
                : existing.state === 'failed'
                  ? 'Jira rejected publication. Check permissions and retry.'
                  : 'Save a new revision to record another decision.'}
            </p>
            {['pending', 'failed'].includes(existing.state) && existing.reviewer === access.actor && (
              <button onClick={() => publish(existing.decision)}>Reconcile publication</button>
            )}
          </article>
        ) : (
          <>
            <label>
              Review decision
              <select
                value={decision}
                onChange={(e) => {
                  set(e.target.value as Review['decision']);
                  ack(false);
                }}
              >
                {Object.entries(decisions).map(([k, l]) => (
                  <option key={k} value={k} disabled={k === 'approved' && !canAccept}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            {!canAccept && (
              <small>Design acceptance requires a real plan with measured inputs and passing checks.</small>
            )}
            <h4>Comment preview</h4>
            <p className="notice">
              {reviewText(
                { revision: r!, decision, idempotencyMarker: 'review ID' } as Review,
                draft.synthetic,
              )}
            </p>
            <label className="check">
              <input type="checkbox" checked={confirm} onChange={(e) => ack(e.target.checked)} />I have
              reviewed the findings for revision {r}.
            </label>
            <button className="primary" disabled={!confirm} onClick={() => publish(decision)}>
              <Send />
              {hosted ? 'Publish to ' + access.key : 'Record local decision'}
            </button>
          </>
        )}
        <h4>Review history</h4>
        {!board?.reviews.length && <small>No decisions recorded.</small>}
        {board?.reviews.map((a) => (
          <article key={a.reviewId}>
            <div className="split">
              <strong>
                r{a.revision} · {decisions[a.decision]}
              </strong>
              <span className={'badge ' + (a.state === 'stale' ? 'warn' : '')}>
                {!hosted && a.state === 'sent' ? 'Local' : a.state}
              </span>
            </div>
            <small>
              {a.reviewer} · {new Date(a.timestamp).toLocaleString()} · {a.checkFingerprint}
            </small>
          </article>
        ))}
      </section>
      <section className="sheet">
        <div className="split">
          <h2>Revisions</h2>
          {board && access.edit && (
            <button onClick={() => download('casefit-r' + r + '.json', board)}>
              <Download />
              Export saved plan
            </button>
          )}
        </div>
        <p>
          Restore a snapshot as a draft. Saving it creates a new revision and marks previous decisions stale.
        </p>
        {comparison && (
          <div className="notice">
            <div>
              <strong>Revision {comparison.rev} → current draft</strong>
              {comparison.differences.map((item, i) => (
                <div key={i}>{item}</div>
              ))}
            </div>
          </div>
        )}
        {board?.history.map((h) => (
          <article className="split" key={h.revision}>
            <div>
              <strong>
                r{h.revision} · {h.name}
              </strong>
              <small>
                {h.author} · {new Date(h.saved).toLocaleString()}
              </small>
            </div>
            {access.edit && (
              <div className="row">
                <button onClick={() => void compareWith(h.revision)}>Compare</button>
                <button onClick={() => restore(h.revision)}>
                  <History />
                  Restore
                </button>
              </div>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
