import { useEffect, useMemo, useState } from 'react';
import { gallery, simulate, checkAirflow, type SimulationResult, type PhysicsModel } from '@casefit/physics';
import { CaseExperiment } from './CaseExperiment.js';
import './twin.css';

type Field = NonNullable<ReturnType<typeof checkAirflow>['field']>;
type Metric = 'Temperature' | 'Humidity' | 'Airflow';
const colors = [
  '#253b64',
  '#1e586f',
  '#12777e',
  '#348e84',
  '#79ac8a',
  '#bbca93',
  '#f1d792',
  '#f6b775',
  '#e38058',
];
function tone(u: number) {
  return colors[Math.max(0, Math.min(8, Math.floor(u * 9)))];
}
const clock = (i: number) =>
  String(Math.floor(i / 4)).padStart(2, '0') + ':' + String((i % 4) * 15).padStart(2, '0');

function Velocity({ field: f }: { field: Field }) {
  const paths = colors.map(() => '');
  const vectors: string[] = [];
  for (let i = 0; i < f.uMs.length; i++) {
    if (f.solid[i]) continue;
    const x = i % f.nx,
      y = f.ny - 1 - Math.floor(i / f.nx);
    const u = f.uMs[i]!,
      v = -f.vMs[i]!,
      speed = Math.hypot(u, v);
    const color = Math.min(8, Math.floor(9 * Math.sqrt(speed / 0.11)));
    paths[color] += 'M' + x + ' ' + y + 'h1v1h-1z';
    if (x % 5 === 2 && y % 5 === 2 && speed > 0.002) {
      const k = (1 + 2 * Math.sqrt(speed / 0.11)) / speed,
        dx = u * k,
        dy = v * k;
      const start = x + 0.5 - dx / 2,
        top = y + 0.5 - dy / 2;
      vectors.push(
        'M' +
          start +
          ' ' +
          top +
          'l' +
          dx +
          ' ' +
          dy +
          'm' +
          (-dx * 0.35 + dy * 0.27) +
          ' ' +
          (-dy * 0.35 - dx * 0.27) +
          'L' +
          (start + dx) +
          ' ' +
          (top + dy) +
          'l' +
          (-dx * 0.35 - dy * 0.27) +
          ' ' +
          (-dy * 0.35 + dx * 0.27),
      );
    }
  }
  return (
    <g transform={'scale(' + 600 / f.nx + ')'}>
      {paths.map((d, i) => (
        <path key={i} fill={colors[i]} d={d} shapeRendering="crispEdges" />
      ))}
      <path d={vectors.join(' ')} fill="none" stroke="white" opacity=".86" strokeWidth=".18" />
    </g>
  );
}

function Room({
  metric,
  model: m,
  result: r,
  field,
  step,
  open,
}: {
  metric: Metric;
  model: PhysicsModel;
  result: SimulationResult;
  field: Field | null;
  step: number;
  open: boolean;
}) {
  const temp = metric === 'Temperature';
  const detail = metric === 'Airflow' && field;
  const p = m.cases[0]!.pose!;
  return (
    <>
      <svg
        className="cf-map"
        viewBox="-16 -28 632 450"
        role="img"
        aria-label={'Gallery 1 ' + metric + ' map'}
      >
        <rect width="600" height="400" fill="#152736" />
        {detail ? (
          <Velocity field={detail} />
        ) : (
          m.cells.map((c) => {
            const a = r.cells[c.id]!;
            const value = temp ? a.tempK[step]! - 273.15 : 100 * a.rhFraction[step]!;
            const u = temp ? (value - 19) / 7 : (value - 40) / 30;
            const x = Math.min(...c.polygon.map((p) => p[0])) * 50,
              y = 400 - Math.max(...c.polygon.map((p) => p[1])) * 50;
            return (
              <g key={c.id}>
                <polygon
                  points={c.polygon.map(([x, y]) => [x * 50, 400 - y * 50].join(',')).join(' ')}
                  fill={tone(u)}
                  stroke="#fff"
                  strokeOpacity=".28"
                />
                <text
                  x={x + 50}
                  y={y + 45}
                  fontSize="20"
                  fontWeight="600"
                  textAnchor="middle"
                  fill={u > 0.4 ? '#152736' : 'white'}
                >
                  {value.toFixed(1)}
                </text>
              </g>
            );
          })
        )}
        <rect
          x={p.xM * 50 - 35}
          y={400 - p.yM * 50 - 25}
          width="70"
          height="50"
          rx="4"
          fill="#142336"
          stroke="#fff"
          strokeWidth="2"
        />
        <text
          x={p.xM * 50}
          y={405 - p.yM * 50}
          textAnchor="middle"
          fill="white"
          fontSize="14"
          fontWeight="600"
        >
          CASE
        </text>
        <path d="M0 150v100 M600 150v100" stroke="#95eaff" strokeWidth="7" />
        <path d="M400 0h100" stroke={open ? '#95eaff' : '#192938'} strokeWidth="7" />
        <text x="439" y="-12" fontSize="14" textAnchor="middle">
          North window · {open ? 'open' : 'closed'}
        </text>
        <text x="0" y="418" fontSize="14">
          West supply →
        </text>
        <text x="600" y="418" fontSize="14" textAnchor="end">
          East outlet →
        </text>
      </svg>
      <div className="cf-key">
        <span>{detail ? '0 m/s' : temp ? '≤19 °C' : '≤40% RH'}</span>
        <div>
          {colors.map((c) => (
            <i key={c} style={{ background: c }} />
          ))}
        </div>
        <span>{detail ? '0.11 m/s' : temp ? '≥26 °C' : '≥70% RH'}</span>
      </div>
      {detail && <small>Speed · square-root colour scale · arrows show direction</small>}
    </>
  );
}

function Trace({
  values,
  step,
  unit,
  label,
}: {
  values: number[];
  step: number;
  unit: string;
  label: string;
}) {
  const lo = Math.min(...values),
    hi = Math.max(...values);
  const y = (v: number) => 70 - ((v - lo) / Math.max(0.01, hi - lo)) * 55;
  const x = (i: number) => (i * 300) / (values.length - 1);
  return (
    <div className="cf-trace">
      <div className="cf-row">
        <strong>{label}</strong>
        <b>
          {values[step]!.toFixed(2)} {unit}
        </b>
      </div>
      <svg viewBox="0 0 300 80" aria-label={label + ' over 24 hours'} role="img">
        <path d="M0 15H300M0 42H300M0 70H300" stroke="#dbe6e7" strokeDasharray="3 3" />
        <polyline
          points={values.map((v, i) => x(i) + ',' + y(v)).join(' ')}
          fill="none"
          stroke="#11756b"
          strokeWidth="2.2"
        />
        <path d={'M' + x(step) + ' 3v73'} stroke="#50626a" />
        <circle cx={x(step)} cy={y(values[step]!)} r="4" fill="#133b44" stroke="white" />
      </svg>
      <small>
        24 h range · {lo.toFixed(2)} – {hi.toFixed(2)} {unit}
      </small>
    </div>
  );
}

export function Twin() {
  const [position, setPosition] = useState<'A' | 'B'>('A');
  const [open, setOpen] = useState(true);
  const [outage, setOutage] = useState(false);
  const [step, setStep] = useState(24);
  const [metric, setMetric] = useState<Metric>('Temperature');
  const { model, snapshot, r } = useMemo(() => {
    const data = gallery(position, open, outage);
    return { ...data, r: simulate(data.model, data.scenario, { mode: 'interactive_preview', steps: 97 }) };
  }, [position, open, outage]);
  const [raw, setRaw] = useState<unknown>();
  useEffect(() => {
    const controller = new AbortController();
    setRaw(undefined);
    const name = position + (open ? '-open' : '-closed');
    const embedded = document.getElementById('field-' + name);
    if (!outage && embedded) {
      try {
        setRaw(JSON.parse(embedded.textContent ?? ''));
      } catch {
        setRaw(null);
      }
    } else if (!outage)
      fetch('./airflow/' + name + '.json', { signal: controller.signal })
        .then((resp) => (resp.ok ? resp.json() : null))
        .then((value) => {
          if (!controller.signal.aborted) setRaw(value);
        })
        .catch(() => {
          if (!controller.signal.aborted) setRaw(null);
        });
    return () => controller.abort();
  }, [position, open, outage]);
  const { field, reason } = useMemo(
    () => checkAirflow(snapshot, outage ? null : raw),
    [snapshot, outage, raw],
  );
  const outlet = r.diagnostics.initialOpeningFlows.find((x) => x.id === 'north');
  const roomShare = outlet ? (100 * (outlet.outKgS - outlet.inKgS)) / 0.192 : 0;
  const cfdShare = field
    ? (100 * field.diagnostics.northKgPerSM) /
      (field.diagnostics.northKgPerSM + field.diagnostics.eastKgPerSM)
    : 0;
  const a = r.cases['case-a']!;
  const active = metric === 'Airflow' && !field ? 'Temperature' : metric;
  const detailed = active === 'Airflow';
  if (r.coverage.samples !== 97)
    return <p role="alert">Incomplete run · {r.validityFlags.reasons.join(', ')}</p>;
  return (
    <section className="cf-twin">
      <div className="cf-row">
        <h2>Environmental twin</h2>
        <span className="cf-status">Synthetic gallery · 12 × 8 m</span>
      </div>
      <div className="cf-controls">
        <label>
          Case position
          <select value={position} onChange={(e) => setPosition(e.target.value as 'A' | 'B')}>
            <option value="A">A · Centre</option>
            <option value="B">B · South</option>
          </select>
        </label>
        <label>
          North window
          <select value={open ? 'open' : 'closed'} onChange={(e) => setOpen(e.target.value === 'open')}>
            <option value="open">Open</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        <label>
          Room conditioning
          <select value={outage ? 'off' : 'on'} onChange={(e) => setOutage(e.target.value === 'off')}>
            <option value="on">Normal</option>
            <option value="off">Outage · 05–09 UTC</option>
          </select>
        </label>
      </div>
      {r.validityFlags.indeterminate && <p role="alert">{r.validityFlags.reasons.join(', ')}</p>}
      <div className="cf-columns">
        <div className="cf-panel">
          <div className="cf-tabs">
            {(['Temperature', 'Humidity', 'Airflow'] as const).map((m) => (
              <button
                key={m}
                disabled={m === 'Airflow' && !field}
                aria-pressed={active === m}
                onClick={() => setMetric(m)}
              >
                {m}
              </button>
            ))}
          </div>
          <Room metric={active} model={model} result={r} field={field} step={step} open={open} />
          {detailed && field ? (
            <p>
              Saved 2D CFD · 00:00 UTC · 1 m above floor · {field.nx} × {field.ny} cells · flux imbalance{' '}
              {(100 * field.diagnostics.relativeFluxError).toFixed(3)}%
            </p>
          ) : (
            <div className="cf-clock">
              <div className="cf-row">
                <strong>Room and case</strong>
                <b>{clock(step)} UTC</b>
              </div>
              <input
                aria-label="Time of day"
                type="range"
                min={0}
                max={96}
                value={step}
                onChange={(e) => setStep(+e.target.value)}
              />
              <div className="cf-row">
                <small>00:00</small>
                <small>12:00</small>
                <small>24:00</small>
              </div>
            </div>
          )}
        </div>
        <aside className="cf-panel">
          <h3>Inside the case</h3>
          <small>Multizone model · {clock(detailed ? 0 : step)} UTC</small>
          <Trace
            label="Temperature"
            unit="°C"
            values={Array.from(a.tempK, (x) => x - 273.15)}
            step={detailed ? 0 : step}
          />
          <Trace
            label="Humidity"
            unit="% RH"
            values={Array.from(a.rhFraction, (x) => 100 * x)}
            step={detailed ? 0 : step}
          />
          <div className="cf-row">
            <strong>Case-top light</strong>
            <b>{a.luxHours?.toFixed(0)} lx·h</b>
          </div>
          <small>Estimated exposure over 24 hours</small>
          {detailed && field && (
            <div className="cf-trace">
              <div className="cf-row">
                <strong>North outlet share</strong>
                <b>{cfdShare.toFixed(1)}% CFD</b>
              </div>
              <small>Multizone estimate {roomShare.toFixed(1)}% · at 00:00 UTC</small>
            </div>
          )}
        </aside>
      </div>
      <p role="status">
        {field
          ? 'CFD snapshot matched · ' + snapshot.snapshotId
          : outage
            ? 'Multizone only · no CFD snapshot for this outage.'
            : raw === undefined
              ? 'Checking for a saved airflow field…'
              : 'Multizone only · ' + reason}
      </p>
      <details>
        <summary>Assumptions and limits</summary>
        <ul>
          {r.assumptions.map((item) => (
            <li key={item}>{item}</li>
          ))}
          <li>
            Airflow shows a separate isothermal simulation with assumed effective viscosity 0.02 m²/s. The
            time series uses the multizone solver.
          </li>
          <li>
            No calibration or conservation approval. Solver {r.modelVersion} · run {r.inputHash}
          </li>
        </ul>
      </details>
      <CaseExperiment />
    </section>
  );
}
