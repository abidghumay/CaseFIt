/// <reference types="vite/client" />
import { useEffect, useMemo, useState } from 'react';
import { gallery, summarizeStudy, stresses, type StudyRow } from '@casefit/physics';
import StudyWorker from './study.worker.ts?worker';
import meshesRaw from './mesh-study.json?raw';

type MeshReport = {
  snapshotId: string;
  solver: string;
  reason: string | null;
  levels: { dxM: number; share: number; relativeVelocity?: number }[];
};
const meshes: Record<string, MeshReport> = JSON.parse(meshesRaw);

export function MeshSummary({
  name,
  id,
  solver,
  share,
}: {
  name: string;
  id: string;
  solver: string;
  share: number;
}) {
  const report = meshes[name];
  const peerPosition = name.startsWith('A-') ? 'B' : 'A';
  const open = name.endsWith('-open');
  const peerId = useMemo(
    () => (open ? gallery(peerPosition, true).snapshot.snapshotId : null),
    [peerPosition, open],
  );
  if (!report) return <p>Mesh sensitivity unavailable for this field.</p>;
  const base = report.levels.find((l) => l.dxM === 0.1);
  const last = report.levels.at(-1);
  if (
    report.snapshotId !== id ||
    report.solver !== solver ||
    !base ||
    !last ||
    last.relativeVelocity === undefined ||
    Math.abs(100 * base.share - share) > 1e-7 ||
    report.reason
  )
    return <p>Mesh sensitivity unavailable for this field.</p>;
  const shares = report.levels.map((l) => l.share * 100);
  const min = Math.min(...shares),
    max = Math.max(...shares);
  const peer = meshes[peerPosition + '-open'];
  const peerBase =
    peer?.snapshotId === peerId && peer.solver === solver && !peer.reason
      ? peer.levels.find((l) => l.dxM === base.dxM)
      : undefined;
  const gap = peerBase ? Math.abs(share - 100 * peerBase.share) : null;
  return (
    <div className="cf-mesh">
      <strong>Mesh sensitivity</strong>
      <p>
        {shares.length} grids · {report.levels[0]!.dxM} to {last.dxM} m · final velocity change{' '}
        {(100 * last.relativeVelocity).toFixed(2)}%
      </p>
      {open ? (
        <p>
          North share spans {min.toFixed(2)}–{max.toFixed(2)}%.
          {gap !== null && gap < max - min && (
            <>
              {' '}
              The A–B gap of {gap.toFixed(3)} pp on this grid is smaller than that span. Avoid ranking by
              share alone.
            </>
          )}
        </p>
      ) : (
        <p>
          North outlet closed. Refinement checks the velocity field even when the north share stays at zero.
        </p>
      )}
    </div>
  );
}

type Stress = (typeof stresses)[number];
const labels: Record<Stress, string> = {
  normal: 'Normal day',
  heat: 'Heatwave',
  humidity: 'Humidity spike',
  visitors: 'Visitor surge',
  outage: 'HVAC outage',
  cold: 'Cold arrival',
};
const descriptions: Record<Stress, string> = {
  normal: 'The original weather, visitor schedule and conditioning run for 24 hours.',
  heat: 'Outdoor temperature rises by 8 °C from 03:00 to 15:00 UTC.',
  humidity: 'Outdoor dew point rises from 16 to 20 °C from 04:00 to 10:00 UTC.',
  visitors: 'Visitor heat and moisture loads triple from 03:00 to 11:00 UTC.',
  outage: 'Room conditioning stops from 05:00 to 09:00 UTC. External supply continues.',
  cold: 'The lining starts at 6 °C inside a case at 20 °C. The model stops supporting predictions at possible condensation.',
};
const pct = (n: number) => (100 * n).toFixed(2) + '%';
const points = (n: number | null) => (n === null ? '—' : (n > 0 ? '+' : '') + (100 * n).toFixed(2) + ' pp');
type Summary = ReturnType<typeof summarizeStudy>[number];

function BandChart({ groups, limit }: { groups: Summary[]; limit: number }) {
  const ranges = groups.flatMap((g) => (g.range ? [g.range.min, g.range.max] : []));
  if (!ranges.length) return null;
  const lo = Math.floor(100 * Math.min(...ranges, limit)) - 0.25,
    hi = Math.ceil(100 * Math.max(...ranges, limit)) + 0.25;
  const x = (rh: number) => (100 * (rh * 100 - lo)) / (hi - lo) + '%';
  return (
    <div className="cf-bands">
      <div className="cf-row">
        <strong>Peak case humidity</strong>
        <small>Band = tested range · dot = reference</small>
      </div>
      {groups.map((g) => (
        <div className="cf-bandrow" key={g.position}>
          <b>{g.position}</b>
          <div className="cf-axis" aria-hidden="true">
            <i style={{ left: x(limit) }} />
            {g.range && g.reference?.peakRh != null && (
              <>
                <span style={{ left: x(g.range.min), right: 'calc(100% - ' + x(g.range.max) + ')' }} />
                <em style={{ left: x(g.reference.peakRh) }} />
              </>
            )}
          </div>
          <strong>{g.range ? pct(g.range.min) + ' – ' + pct(g.range.max) : 'Incomplete'}</strong>
        </div>
      ))}
      <small>Dashed line at {pct(limit)} · each band includes five input settings</small>
    </div>
  );
}

function Results({ rows }: { rows: StudyRow[] }) {
  const [stress, select] = useState<Stress>('normal');
  const [threshold, setThreshold] = useState(55);
  const limit = threshold / 100;
  const summaries = summarizeStudy(rows, limit);
  const pair = summaries.filter((g) => g.stress === stress);
  const risks = pair.reduce((n, g) => n + g.riskCount, 0);
  const usable = summaries.reduce((n, g) => n + g.tested, 0);
  return (
    <>
      <div className="cf-row cf-study-controls">
        <strong>
          {rows.length} runs · {usable} usable · {rows.length - usable} indeterminate
        </strong>
        <label>
          Illustrative RH limit
          <input
            type="range"
            min="45"
            max="60"
            step=".1"
            aria-label="Illustrative RH limit"
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
          />
          <b>{threshold.toFixed(1)}%</b>
        </label>
      </div>
      <div className="cf-row">
        <strong>Above limit across all days</strong>
        {(['A', 'B'] as const).map((position) => {
          const group = summaries.filter((g) => g.position === position);
          const count = group.reduce((n, g) => n + g.tested, 0);
          const expected = group.reduce((n, g) => n + g.expected, 0);
          const above = group.reduce((n, g) => n + g.above, 0);
          return (
            <span key={position}>
              <b>
                {position} · {count ? above + '/' + count : 'Unknown'}
              </b>{' '}
              usable runs · {expected - count} indeterminate
            </span>
          );
        })}
      </div>
      <div className="cf-tabs">
        {stresses.map((id) => (
          <button key={id} aria-pressed={id === stress} onClick={() => select(id)}>
            {labels[id]}
          </button>
        ))}
      </div>
      <p>{descriptions[stress]}</p>
      {risks > 0 && (
        <div className="cf-risk">
          <strong>Possible condensation in {risks} of 10 runs</strong>
          <p>
            The estimated lining reaches or falls below the case dew point. These runs are excluded from RH
            comparisons.
          </p>
        </div>
      )}
      <BandChart groups={pair} limit={limit} />
      <table>
        <thead>
          <tr>
            <th>24-hour measure</th>
            <th>A · Centre</th>
            <th>B · South</th>
          </tr>
        </thead>
        <tbody>
          {(
            [
              ['Reference peak RH', (g) => (g.reference?.peakRh == null ? '—' : pct(g.reference.peakRh))],
              [
                'Reference peak temperature',
                (g) =>
                  g.reference?.peakTempK == null ? '—' : (g.reference.peakTempK - 273.15).toFixed(2) + ' °C',
              ],
              ['Above limit / usable', (g) => (g.tested ? g.above + '/' + g.tested : 'Indeterminate')],
              [
                'Minimum surface margin',
                (g) => (g.reference?.marginK == null ? '—' : g.reference.marginK.toFixed(2) + ' K'),
              ],
              ['Leakage effect', (g) => points(g.leakageDelta)],
              ['Air mixing effect', (g) => points(g.mixingDelta)],
            ] as [string, (g: Summary) => string][]
          ).map(([label, format]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {pair.map((g) => (
                <td key={g.position}>{format(g)}</td>
              ))}
            </tr>
          ))}
          {stress === 'outage' && (
            <tr>
              <th scope="row">First reading above limit after outage starts</th>
              {pair.map((g) => (
                <td key={g.position}>
                  {g.reference?.status !== 'completed'
                    ? '—'
                    : g.outageFirstAboveS === null
                      ? 'No reading above in 4 h'
                      : g.outageFirstAboveS / 60 + ' min'}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
      <p>
        Effects show high minus low peak RH in percentage points (pp). Surface margin is lining temperature
        minus dew point. Outage readings are 15 minutes apart.
      </p>
      <details>
        <summary>Study inputs and coverage</summary>
        <p>
          Each position uses a reference run, then case leakage and room air mixing each vary by ±50%, one at
          a time. The reference uses 0.20 exchanges per hour and 0.009 kg/(m²·s) mixing. These ranges describe
          the tested inputs only. Counts are not probabilities.
        </p>
        <p>
          Each study adds a synthetic lining with 8 kJ/K heat capacity, 3 W/K conductance and 0.02 kg water
          capacity per unit RH fraction. The response time is two hours. The HVAC uses local temperature for
          humidity control.
        </p>
        {pair.map((g) => (
          <p key={g.position}>
            {g.position} · {g.tested}/{g.expected} usable · reference {g.reference?.runId} ·{' '}
            {g.reference?.reasons.join(', ') || 'full day'}
          </p>
        ))}
      </details>
    </>
  );
}

export function Study({ open }: { open: boolean }) {
  const [running, start] = useState(false);
  const [rows, setRows] = useState<StudyRow[]>();
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!running) return;
    let worker: Worker;
    function fail(message: string) {
      setError(message);
      start(false);
    }
    let url: string | undefined;
    try {
      const local = location.protocol === 'file:' && document.getElementById('study-worker')?.textContent;
      if (local) url = URL.createObjectURL(new Blob([JSON.parse(local)], { type: 'text/javascript' }));
      worker = url ? new Worker(url) : new StudyWorker();
    } catch {
      if (url) URL.revokeObjectURL(url);
      fail('Background calculations unavailable in this browser.');
      return;
    }
    worker.onmessage = ({ data }) => {
      if (data.error) fail(data.error);
      else if (data.rows) {
        setRows(data.rows);
        start(false);
      } else setProgress(data.done / data.total);
    };
    worker.onerror = () => fail('The calculation stopped. Try again.');
    const deadline = window.setTimeout(() => fail('Study timed out. Try again.'), 90000);
    worker.postMessage(open);
    return () => {
      window.clearTimeout(deadline);
      worker.terminate();
      if (url) URL.revokeObjectURL(url);
    };
  }, [running, open]);
  return (
    <section className="cf-panel cf-study" aria-label="Layout stress test">
      <div className="cf-row">
        <h3>Layout stress test</h3>
        <span className="cf-status">North window {open ? 'open' : 'closed'}</span>
      </div>
      <p>
        Compare A and B across six synthetic days using a moisture-buffering lining and local RH control. This
        separate study uses the selected window state and runs its own conditioning schedules.
      </p>
      {rows ? (
        <Results rows={rows} />
      ) : (
        <div className="cf-row">
          <button
            className="cf-run"
            onClick={() => {
              setError('');
              setProgress(0);
              start(!running);
            }}
          >
            {running ? 'Cancel study' : 'Compare both positions'}
          </button>
          {running && <progress aria-label="Study progress" value={progress} max={1} />}
          {error && <span role="alert">{error}</span>}
        </div>
      )}
    </section>
  );
}
