import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { relativeHumidityFromTW } from '@casefit/physics';
import type { Draft } from '@casefit/studio';
import { usePreview } from '../usePreview.js';

const end = 72 * 4;
function elapsed(i: number) {
  return Math.floor(i / 4) + 'h ' + String((i % 4) * 15).padStart(2, '0') + 'm';
}

export function HumidityTimeline({ draft, close }: { draft: Draft; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, seek] = useState(0);
  const [playing, play] = useState(false);
  const { layout } = draft.plan;
  const scenario = draft.scenarios[0]!;
  const preview = usePreview({ kind: 'chart', layout, scenario, hours: 72 });
  const data = preview?.value;
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    if (!playing) return;
    if (step === end) { play(false); return; }
    const timer = window.setTimeout(() => seek(step + 1), 32);
    return () => window.clearTimeout(timer);
  }, [playing, step]);

  const limits = draft.clauses.filter(c => c.objectId === 'obj-parchment' &&
    c.metric === 'relative_humidity' && c.state === 'verified');
  const limit = limits.length === 1 ? limits[0] : undefined;
  const rows = ['case-b', 'case-c'].map((id, i) => {
    const index = layout.cases.findIndex(c => c.caseId === id);
    return { label: layout.cases[index]?.label, rh: data?.series[index]?.rh ?? [],
      color: i ? '#88dfca' : '#ffbc72' };
  });
  const zoneIds = new Set(layout.cases.filter(c=>c.caseId==='case-b'||c.caseId==='case-c').map(c=>c.zoneId));
  const rooms = layout.zones.filter(z=>zoneIds.has(z.zoneId));
  function chart() {
    if (preview?.error) return <p>{preview.error}</p>;
    if (!data) return <p>Simulating case conditions…</p>;
    if (!limit || data.status !== 'completed' || data.indeterminate ||
        rows.some(r => r.rh.length !== end + 1 || !r.rh.every(Number.isFinite)))
      return <p>Comparison unavailable. Check the simulation, both cases and verified humidity limits.</p>;
    const low = limit.bounds.min * 100, high = limit.bounds.max * 100;
    const all = rows.flatMap(r => r.rh);
    const floor = Math.floor(Math.min(high, ...all)) - 1;
    const top = Math.ceil(Math.max(high, ...all)) + 1;
    const x = (i: number) => 56 + 640 * i / end;
    const y = (v: number) => 194 - (v - floor) * 172 / (top - floor);
    const outside = (v: number) => v > high + 1e-8 || v < low - 1e-8;
    const first = rows[0]!.rh.findIndex(outside);
    const roomRH = rooms.map(zone => (rooms.length>1 ? zone.label+' ' : '') + (relativeHumidityFromTW(
      zone.baselineTempK, zone.baselineHumidityRatio, scenario.pressurePa)*100).toFixed(1)+'%').join(' · ');
    return <>
      <p>Loan range {+low.toFixed(2)}–{+high.toFixed(2)}% RH · {scenario.scenarioId} · Initial room RH {roomRH}</p>
      <div className="rh-readings">
        {rows.map(({ label, rh, color }, i) => (
          <div key={i} style={{ color }}>
            {label} <b>{rh[step]!.toFixed(2)}%</b>
            {outside(rh[step]!) ? 'Outside range' : 'Within range'}
          </div>
        ))}
        <div>Elapsed <b>{elapsed(step)}</b>{step === 0 ? 'Starting values' : 'Simulated'}</div>
      </div>
      <svg viewBox="0 0 736 230" role="img" aria-label="Relative humidity over the first 72 hours">
        {[0, 24, 48, 72].map(h => <g key={h}>
          <path d={`M${x(h * 4)} 22v172`} stroke="#ffffff24" />
          <text x={x(h * 4)} y="219" textAnchor="middle">{h ? h + ' h' : 'Start'}</text>
        </g>)}
        {[floor, high, top, ...(low > floor && low < top ? [low] : [])].map((v,i) => <g key={i}>
          <path d={`M56 ${y(v)}h640`} stroke={i%2 ? '#fa9683' : '#ffffff36'} strokeDasharray={i%2 ? '6 5' : ''}/>
          <text x="48" y={y(v)+5} textAnchor="end">{+v.toFixed(2)}%</text>
        </g>)}
        <path d={`M${x(step)} 22v172`} stroke="#ffffff70"/>
        {rows.map(({ rh, color }, i) => <g key={i}>
          <polyline points={rh.slice(0, step+1).map((v,j) => x(j)+','+y(v)).join(' ')}
            fill="none" stroke={color} strokeWidth="4"/>
          <circle cx={x(step)} cy={y(rh[step]!)} r="6" fill={color}/>
        </g>)}
      </svg>
      <div className="rh-controls">
        <button onClick={() => { if (step === end) seek(0); play(!playing); }}>
          {playing ? 'Pause' : step === end ? 'Replay' : 'Play'}
        </button>
        <input type="range" aria-label="Elapsed time" aria-valuetext={elapsed(step)} min={0} max={end}
          value={step} onChange={e => { play(false); seek(Number(e.target.value)); }}/>
        <button onClick={() => { play(false); seek(end); }}>72 h</button>
      </div>
      <p>{first >= 0 && step >= first
        ? rows[0]!.label + ' first outside the loan range at ' + elapsed(first) + ' (15-minute samples).'
        : 'A single reading only describes one moment.'}</p>
      <small>Synthetic simulation · No live sensor · Case leakage and moisture buffering affect the curves. Run full checks for the entire loan.</small>
    </>;
  }
  return <dialog className="cd-leaf rh-timeline" ref={dialog} onCancel={close} aria-label="72-hour humidity simulation">
    <button onClick={close} aria-label="Close simulation"><X /></button>
    <strong>72-hour humidity simulation</strong>
    {chart()}
  </dialog>;
}
