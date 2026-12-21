import { useEffect, useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import type { Point2D } from '@casefit/contracts';
import { type Props, round } from './fields.js';
import { planCanvas, area } from './PlanView.js';
import { readDxf, extent, cadUnits, importedLayout, scaledRooms, type Drawing } from './drawing.js';
import { detectRooms } from './detectRooms.js';
import example from './east-gallery.dxf?raw';
import './drawing.css';

type Preview = Drawing & { image?: string; width?: number; height?: number };
const message = (e: unknown) => (e instanceof Error ? e.message : 'Cannot read this plan.');
export function DrawingImport({
  draft,
  change,
  done,
  close,
}: Props & { done: (id: string) => void; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [drawing, show] = useState<Preview>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [selected, choose] = useState<number[]>([]);
  const [height, setHeight] = useState(String(draft.plan.layout.zones[0]!.ceilingHeightM));
  const [scale, setScale] = useState(0);
  const [marks, mark] = useState<Point2D[]>([]);
  const [distance, setDistance] = useState('');
  const [arrange, move] = useState(false);
  const [clear, reset] = useState(false);
  useEffect(() => {
    modal.current?.showModal();
  }, []);
  const env = draft.plan.layout.environment;
  const devices =
    env.lights.length + env.sources.length + env.vents.length + env.equipment.length + env.openings.length;
  async function read(file?: File) {
    wait(true);
    fail('');
    show(undefined);
    mark([]);
    setDistance('');
    reset(false);
    move(false);
    try {
      let d: Preview;
      if (!file || /\.dxf$/i.test(file.name)) {
        if (file && file.size > 8_000_000) throw Error('Choose an ASCII DXF below 8 MB.');
        d = readDxf(file ? await file.text() : example);
      } else {
        const canvas = await planCanvas(file);
        const { width, height } = canvas;
        d = {
          ...detectRooms(canvas.getContext('2d')!.getImageData(0, 0, width, height)),
          image: canvas.toDataURL(),
          width,
          height,
        };
      }
      show(d);
      setScale(d.factor ?? 0);
      choose(d.outlines.length <= 12 ? d.outlines.map((_, i) => i) : []);
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  const box = drawing?.image
    ? { x: 0, y: 0, w: drawing.width!, h: drawing.height! }
    : drawing && extent(drawing.outlines.flatMap((r) => r.points));
  const pad = box ? Math.max(box.w, box.h) * 0.035 : 0;
  const [a, b] = marks;
  const factor = drawing?.image
    ? a && b
      ? Number(distance) / Math.hypot(a.xM - b.xM, a.yM - b.yM)
      : 0
    : scale;
  const ready =
    Number.isFinite(factor) &&
    factor > 0 &&
    selected.length > 0 &&
    selected.length <= 12 &&
    Number(height) > 0;
  const toggle = (i: number) => {
    choose(selected.includes(i) ? selected.filter((n) => n !== i) : [...selected, i].sort((x, y) => x - y));
    fail('');
  };
  function apply() {
    try {
      const rooms = scaledRooms(drawing!, selected, factor);
      const layout = importedLayout(draft, rooms, Number(height), clear, arrange);
      const env = layout.environment;
      env.assumptions = env.assumptions.filter((note) => !note.startsWith('Floor plan import · '));
      env.assumptions.push(
        'Floor plan import · ' +
          (drawing!.image
            ? 'Estimated image boundaries at ' +
              Number(factor.toPrecision(6)) +
              ' m/pixel. Verify against site measurements.'
            : 'DXF straight boundaries at ' + factor + ' m/unit. Check against the built room.'),
      );
      if (
        new TextEncoder().encode(JSON.stringify({ ...draft, plan: { ...draft.plan, layout } })).length >=
        160000
      )
        throw Error('Plan exceeds 160 KB. Select fewer rooms or simplify the boundary layer.');
      change((d) => {
        d.plan.layout = layout;
      });
      done(layout.zones[0]!.zoneId);
    } catch (e) {
      const reason = message(e);
      fail(
        reason +
          (/Case crosses|Case footprints|Unknown room/.test(reason) && !arrange
            ? '. Try repositioning the cases or clear incompatible devices.'
            : ''),
      );
    }
  }
  return (
    <dialog className="drawing-import" ref={modal} onCancel={close} aria-label="Import floor plan">
      <div className="split">
        <h2>Import floor plan</h2>
        <button onClick={close} aria-label="Close import">
          <X />
        </button>
      </div>
      <p>
        Use a scaled DXF for precise walls, or detect enclosed rooms on page one of a PDF, PNG or JPEG. The
        file stays on this device.
      </p>
      <div className="row">
        <label className="drawing-file">
          <Upload /> Choose drawing
          <input
            aria-label="Choose drawing"
            type="file"
            disabled={busy}
            accept=".dxf,.pdf,.png,.jpg,.jpeg"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void read(f);
            }}
          />
        </label>
        <button disabled={busy} onClick={() => void read()}>
          Try East Gallery DXF
        </button>
      </div>
      {busy && <p role="status">Reading room boundaries…</p>}
      {drawing && box && (
        <>
          <p>{drawing.notice}</p>
          <div className="drawing-grid">
            <div>
              <svg
                className="drawing-map"
                aria-label="Detected floor plan"
                viewBox={[box.x - pad, -box.y - box.h - pad, box.w + pad * 2, box.h + pad * 2].join(' ')}
                onClick={(e) => {
                  if (!drawing.image) return;
                  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
                    e.currentTarget.getScreenCTM()!.inverse(),
                  );
                  if (p.x < 0 || p.x > box.w || -p.y < 0 || -p.y > box.h) return;
                  mark([...(marks.length === 2 ? [] : marks), { xM: p.x, yM: -p.y }]);
                  fail('');
                }}
              >
                {drawing.image && (
                  <image href={drawing.image} x="0" y={-box.h} width={box.w} height={box.h} />
                )}
                {drawing.outlines.map((r, i) => {
                  const bb = extent(r.points);
                  return (
                    <g
                      key={i}
                      onClick={() => {
                        if (!drawing.image) toggle(i);
                      }}
                    >
                      <polygon
                        points={r.points.map((p) => p.xM + ',' + -p.yM).join(' ')}
                        fill={selected.includes(i) ? '#118677' : '#a0a8a5'}
                        fillOpacity=".21"
                        stroke={selected.includes(i) ? '#076651' : '#8c938b'}
                        strokeWidth={pad * 0.11}
                      />
                      <text
                        textAnchor="middle"
                        fontSize={pad * 1.85}
                        fontWeight="650"
                        x={bb.x + bb.w / 2}
                        y={-bb.y - bb.h / 2}
                        fill="#12302a"
                      >
                        {i + 1}
                      </text>
                    </g>
                  );
                })}
                {a && b && (
                  <line x1={a.xM} y1={-a.yM} x2={b.xM} y2={-b.yM} stroke="#d44e16" strokeWidth={pad * 0.1} />
                )}
                {marks.map((p, i) => (
                  <circle key={i} cx={p.xM} cy={-p.yM} r={pad * 0.23} fill="#d44e16" />
                ))}
              </svg>
              {drawing.image && (
                <p>
                  Mark both ends of one known length on the drawing, then enter its length in metres. Click
                  again to restart.
                </p>
              )}
            </div>
            <div>
              <div className="pair">
                {drawing.image ? (
                  <label>
                    Known length (m)
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={distance}
                      onChange={(e) => setDistance(e.target.value)}
                    />
                  </label>
                ) : (
                  <label>
                    DXF units
                    <select value={scale} onChange={(e) => setScale(Number(e.target.value))}>
                      <option value="0">Select units</option>
                      {cadUnits.map(([code, name, k]) => (
                        <option key={code} value={k}>
                          {name}
                          {drawing.factor === k ? ' · file' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Ceiling (m)
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={height}
                    onChange={(e) => setHeight(e.target.value)}
                  />
                </label>
              </div>
              <strong>
                {selected.length} of {drawing.outlines.length} selected · up to 12
              </strong>
              <div className="drawing-list">
                {drawing.outlines.map((r, i) => {
                  const bb = extent(r.points);
                  return (
                    <label key={i}>
                      <input type="checkbox" checked={selected.includes(i)} onChange={() => toggle(i)} />
                      <span>
                        {i + 1}. {r.label}
                        {factor > 0 && Number.isFinite(factor) && (
                          <small>
                            {round(bb.w * factor, 3)} × {round(bb.h * factor, 3)} m ·{' '}
                            {area(
                              r.points.map((p) => ({
                                xM: (p.xM - bb.x) * factor,
                                yM: (p.yM - bb.y) * factor,
                              })),
                            )}{' '}
                            m²
                          </small>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
          <p>
            This replaces the draft rooms and sets the lower-left corner of the plan to (0, 0). Existing
            settings follow room order. Review ceiling heights and equipment after import. Verify evidence
            again if cases change rooms.
          </p>
          {env.placements.length > 0 && (
            <label className="drawing-check">
              <input type="checkbox" checked={arrange} onChange={(e) => move(e.target.checked)} />
              Reposition cases to fit the new rooms
            </label>
          )}
          {devices > 0 && (
            <label className="drawing-check">
              <input type="checkbox" checked={clear} onChange={(e) => reset(e.target.checked)} />
              Clear existing equipment and openings ({devices})
            </label>
          )}
        </>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="row">
        <button className="primary" disabled={!drawing || busy || !ready} onClick={apply}>
          Apply floor plan
        </button>
        <button onClick={close}>Cancel</button>
      </div>
    </dialog>
  );
}
