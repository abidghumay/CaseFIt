import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Check,
  ClipboardCheck,
  Eye,
  Layers,
  Landmark,
  Scale,
  ScanLine,
  TriangleAlert,
  Undo2,
  X,
  BookOpen,
  LoaderCircle,
} from 'lucide-react';
import { HumidityTimeline } from './HumidityTimeline.js';
import { manuscriptCanvas } from '../manuscript.js';
import { hosted } from '../client.js';
import type { Draft, Result, Workspace } from '@casefit/studio';
import {
  compare,
  conflict,
  nextStep,
  recommendation,
  schedule,
  statusOf,
  type Destination,
  type Comparison,
} from './brief.js';
import './desk.css';

const Diorama = lazy(() => import('./Diorama.js'));
type Props = {
  draft: Draft;
  workspace: Workspace;
  dirty: boolean;
  result?: Result;
  error?: string;
  explore: () => void;
  studio: (to: Destination, selected?: string) => void;
  apply: (objectId: string, caseId: string) => void;
};
function count(n: number, label: string) {
  return n + ' ' + label + (n === 1 ? '' : 's');
}

function CaseComparison({
  draft,
  objectId,
  current,
  suggested,
  close,
  show,
}: {
  draft: Draft;
  objectId: string;
  current?: string;
  suggested?: string;
  close: () => void;
  show: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const { objects, cases } = draft.plan.layout;
  const item = objects.find((o) => o.objectId === objectId)!;
  const [rows] = useState(() =>
    cases.map((c) => ({ ...compare(draft, objectId, c.caseId), label: c.label })),
  );
  const reference = rows[0]!;
  const measure = (n?: number) => (n === undefined ? 'Unknown' : n + ' cm');
  const opening = (r: Comparison) =>
    r.width !== undefined && r.height !== undefined ? r.width + ' × ' + r.height + ' cm' : 'Unknown';
  return (
    <dialog
      className="cd-compare"
      aria-labelledby="cd-compare-title"
      ref={dialog}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section>
        <button className="cd-close" aria-label="Close comparison" onClick={close}>
          <X />
        </button>
        <div className="cd-kicker">Case comparison</div>
        <h2 id="cd-compare-title">{item.label}</h2>
        <p>
          Required opening &nbsp;{' '}
          {reference.required !== undefined
            ? measure(reference.required) + ' wide × ' + measure(reference.requiredHeight) + ' high'
            : 'See requirements'}
        </p>
        <p>Relative humidity &nbsp; {reference.humidityLimit ?? 'Unverified'}</p>
        <div className="cd-list">
          {rows.map((row) => (
            <div className={'cd-row ' + (row.caseId === current ? 'current' : '')} key={row.caseId}>
              <strong>
                {row.label}
                <small>
                  {row.caseId === item.assignedCaseId
                    ? 'Assigned'
                    : row.caseId === suggested
                      ? 'Suggested'
                      : objects.some((o) => o.assignedCaseId === row.caseId)
                        ? 'Occupied'
                        : 'Unassigned'}
                </small>
              </strong>
              <div>
                <small>Clear opening</small>
                <span data-conflict={row.opening === conflict}>
                  {opening(row)}
                  {row.opening === conflict ? ' · Conflict' : ''}
                </span>
              </div>
              <div>
                <small>Relative humidity</small>
                <span data-conflict={row.humidityStatus === conflict}>
                  {row.humidity ?? 'Unknown'}
                  {row.humidityStatus === conflict ? ' · Conflict' : ''}
                </span>
              </div>
              <button className="cd-link" onClick={() => show(row.caseId)} aria-label={'View ' + row.label}>
                View <ArrowRight />
              </button>
            </div>
          ))}
        </div>
        <p className="cd-note">
          Comparison uses available case evidence.{' '}
          {rows.some((r) => r.allowance > 0) ? 'Opening sizes include the uncertainty allowance. ' : ''}Check
          the full plan before review.
        </p>
      </section>
    </dialog>
  );
}

export default function CuratorDesk({
  draft,
  workspace,
  dirty,
  result,
  error,
  explore,
  studio,
  apply,
}: Props) {
  const { plan } = draft,
    { layout } = plan;
  const { access, changedSources } = workspace;
  const { checks, reviewLabel, running } = statusOf(workspace, dirty);
  const { dates, days } = schedule(draft);
  const { finding, object, from, target } = recommendation(draft, result);
  const { objects, cases } = layout;
  const [timeline, setTimeline] = useState(false);
  const leaf = useRef<HTMLDialogElement>(null);
  const [inspected, inspect] = useState<string>();
  const [comparing, setComparing] = useState(false);
  const active = cases.find((c) => c.caseId === inspected);
  const other = active && active.caseId !== from?.caseId ? active : undefined;
  const occupants = objects.filter((o) => o.assignedCaseId === other?.caseId);
  const canTrial = !!(
    other &&
    from &&
    object &&
    !!result &&
    !object.pinned &&
    !changedSources.length &&
    !occupants.length &&
    objects.filter((o) => o.assignedCaseId === from.caseId).length === 1
  );
  const proposed = !!(canTrial && target && other === target);
  const canApply = proposed && access.edit && !running;
  const choice =
    other && object && !changedSources.length && days > 0
      ? compare(draft, object.objectId, other.caseId)
      : undefined;
  const canCompare = object && cases.length > 0 && !changedSources.length && days > 0;
  const next = nextStep(draft, workspace, dirty, result, error);
  const alert = !!(changedSources.length || error || result?.validation.overallStatus === conflict);
  const humidityMove = proposed && finding?.metric === 'relative_humidity' && choice?.humidity;
  const previewTitle = !canTrial
    ? other?.label
    : humidityMove
      ? other!.label + ' meets the humidity limit'
    : proposed && choice?.delta !== undefined && choice.delta > 0
      ? other!.label + ' has ' + choice.delta + ' cm to spare'
      : proposed
        ? 'Try ' + other!.label
        : choice?.reason
          ? 'Check ' + other!.label
          : other?.label;
  const previewText = proposed
    ? (humidityMove ? 'Recorded range: ' + choice.humidity + ' RH. ' : choice?.width !== undefined ? 'The opening is ' + choice.width + ' cm wide. ' : '') +
      (canApply ? 'Apply the move to your draft, then run full checks.' : 'The saved plan remains unchanged.')
    : !canTrial
      ? (occupants.length
          ? 'Contains ' + occupants.map((o) => o.label).join(', ') + '. '
          : 'This case is empty. ') + 'Open the designer to inspect its contents and placement.'
      : choice?.humidityStatus === conflict && choice.humidity && choice.humidityLimit
        ? 'Relative humidity is ' + choice.humidity + '. The required range is ' + choice.humidityLimit + '.'
        : (choice?.reason ?? 'This is a visual trial. Check all requirements and conditions in the studio.');
  const focus = active ?? from ?? cases.find((c) => c.caseId === finding?.caseId);
  const sample =
    draft.synthetic && objects.length === 1 && (object?.objectId === 'obj-mounted-1' || object?.objectId === 'obj-parchment') && cases.length === 3;
  const showCase = (id: string) => {
    inspect(id === from?.caseId ? undefined : id);
    setComparing(false);
  };
  const primary = () => {
    if (other) {
      if (canApply && object) apply(object.objectId, other.caseId);
      else if (canTrial) inspect(undefined);
      else studio('Designer', other.caseId);
    } else if (target && !changedSources.length) showCase(target.caseId);
    else studio(next.to);
  };
  const action = other
    ? canApply
      ? 'Apply to draft'
      : canTrial
        ? 'Back to ' + from!.label
        : 'Open designer'
    : target
      ? 'Preview ' + target.label
      : next.action;
  return (
    <main className="cd" aria-label="Curator’s Desk">
      <header className="cd-header">
        <div className="cd-brand">
          <Landmark />
          CaseFit<span>Curator’s Desk</span>
        </div>
        <nav>
          {!hosted && (
            <button className="cd-explore" onClick={() => {
              window.open(['#forecast', '#parchment'].includes(location.hash) ? './' : './#forecast', '_blank', 'noopener');
            }}>
              {['#forecast', '#parchment'].includes(location.hash) ? 'East Gallery' : 'Royal Manuscript'}
            </button>
          )}
          <button className="cd-explore" onClick={explore}>
            <BookOpen />
            Explore Collections
          </button>
          <button className="cd-studio" onClick={() => studio('Designer')}>
            Studio <ArrowUpRight />
          </button>
        </nav>
      </header>
      <div className="cd-body">
        <section className="cd-intro">
          <div className="cd-meta">
            <span className="cd-kicker">
              {access.key} &nbsp; / &nbsp; {plan.revision ? 'Revision ' + plan.revision : 'New plan'}
            </span>
            {draft.synthetic && <span className="cd-sample">Sample exhibition</span>}
          </div>
          <h1>{layout.venueName || 'Untitled exhibition'}</h1>
          <div className="cd-dates">
            <CalendarDays />
            {dates}
            {days > 0 && (
              <>
                <i />
                {count(days, 'day')}
              </>
            )}
          </div>
          {draft.synthetic && object?.objectId === 'obj-parchment' && (
            <>
              <button className="cd-leaf-link" onClick={() => {
                const dialog = leaf.current!;
                if (!dialog.querySelector('canvas')) dialog.append(manuscriptCanvas());
                dialog.showModal();
              }}>
                <Eye size={16} /> Inspect parchment
              </button>
              <button className="cd-leaf-link" onClick={() => setTimeline(true)}>
                <ScanLine size={16} /> Simulate 72 hours
              </button>
              {timeline && <HumidityTimeline draft={draft} close={() => setTimeline(false)} />}
              <dialog className="cd-leaf" ref={leaf} aria-label="Illuminated parchment">
                <button onClick={() => leaf.current?.close()} aria-label="Close parchment"><X /></button>
                <strong>{object.label}</strong>
                <p>{object.collectionsRecordId} · {from?.label} · Synthetic exhibition</p>
              </dialog>
            </>
          )}
          {(!access.edit || (dirty && plan.revision > 0)) && (
            <p className="cd-note">{!access.edit ? 'Read only' : 'Unsaved changes'}</p>
          )}
        </section>
        <section className="cd-visual" aria-label="Exhibition preview">
          <Suspense
            fallback={
              <div className="cd-wait">
                <LoaderCircle />
                Building gallery…
              </div>
            }
          >
            <Diorama
              draft={draft}
              objectId={object?.objectId}
              caseId={focus?.caseId}
              preview={canTrial}
              warning={other ? !!choice?.reason : alert}
              select={(id) => {
                if (canCompare && id === from?.caseId && !other) setComparing(true);
                else showCase(id);
              }}
            />
          </Suspense>
        </section>
        <section className="cd-decision">
          <div className="cd-bar" aria-hidden>
            <span />
          </div>
          <div aria-live="polite">
            <div
              className={
                'cd-kicker cd-flag ' +
                (other ? (proposed ? 'proposed' : choice?.reason ? 'warning' : '') : alert ? 'warning' : '')
              }
            >
              {other ? (
                <Eye />
              ) : alert ? (
                <TriangleAlert />
              ) : result?.validation.overallStatus === 'meets_checked_conditions' ? (
                <Check />
              ) : (
                <ScanLine />
              )}
              {other ? (canTrial ? 'Preview only' : 'Case details') : next.heading}
            </div>
            <h2 key={other?.caseId ?? next.title}>{other ? previewTitle : next.title}</h2>
            <p>{other ? previewText : next.text}</p>
          </div>
          <div className="cd-buttons">
            <button className="cd-primary" onClick={primary}>
              {action}
              <ArrowRight />
            </button>
            {other && (canApply || !canTrial) ? (
              <button className="cd-link" onClick={() => inspect(undefined)}>
                <Undo2 />
                Back
              </button>
            ) : (
              canCompare && (
                <button className="cd-link" onClick={() => setComparing(true)}>
                  <Scale />
                  Compare cases
                </button>
              )
            )}
          </div>
          {sample && !other && from && target && (
            <small className="cd-prompt">Select a case in the gallery to try another placement.</small>
          )}
        </section>
      </div>
      <footer className="cd-footer">
        <button onClick={() => studio('Designer')}>
          <Layers />
          <span>
            <small>Inventory</small>
            {count(objects.length, 'object')} · {count(cases.length, 'case')}
          </span>
          <ChevronRight />
        </button>
        <button onClick={() => studio('Checks')}>
          <ScanLine />
          <span>
            <small>Full checks</small>
            {checks}
          </span>
          <ChevronRight />
        </button>
        <button onClick={() => studio('Review')}>
          <ClipboardCheck />
          <span>
            <small>Review</small>
            {reviewLabel}
          </span>
          <ChevronRight />
        </button>
      </footer>
      {comparing && canCompare && (
        <CaseComparison
          draft={draft}
          objectId={object.objectId}
          current={focus?.caseId}
          suggested={target?.caseId}
          show={showCase}
          close={() => setComparing(false)}
        />
      )}
    </main>
  );
}
