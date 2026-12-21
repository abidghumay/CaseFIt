import { useRef, useState, type PointerEvent } from 'react';
import { inside } from './drawing.js';
import type { Point2D } from '@casefit/contracts';
import { FileImage, Minus, Plus, Scan, PencilRuler, Undo2, X } from 'lucide-react';
import { Num, round, uid, type Props } from './fields.js';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
type ImageRef = { url: string; w: number; h: number };
export async function planCanvas(file: File) {
  if (file.size > 15000000) throw Error('Choose a file below 15 MB.');
  const canvas = document.createElement('canvas');
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const pdf = await import('pdfjs-dist');
    pdf.GlobalWorkerOptions.workerSrc = workerUrl;
    const task = pdf.getDocument({ data: await file.arrayBuffer(), useWasm: false });
    const document = await task.promise;
    try {
      const page = await document.getPage(1);
      const base = page.getViewport({ scale: 1 });
      if (!(base.width > 0 && base.height > 0)) throw Error('Invalid page dimensions.');
      const viewport = page.getViewport({ scale: 2000 / Math.max(base.width, base.height) });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
    } finally {
      await task.destroy();
    }
  } else {
    const img = await createImageBitmap(file),
      k = Math.min(1, 2000 / Math.max(img.width, img.height));
    canvas.width = img.width * k;
    canvas.height = img.height * k;
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close();
  }
  return canvas;
}
async function imageFile(file: File): Promise<ImageRef> {
  const canvas = await planCanvas(file);
  return { url: canvas.toDataURL(), w: 12, h: (12 * canvas.height) / canvas.width };
}
export function bounds(points: Point2D[]) {
  const x = points.map((p) => p.xM),
    y = points.map((p) => p.yM);
  const left = Math.min(...x),
    right = Math.max(...x),
    bottom = Math.min(...y),
    top = Math.max(...y);
  return { left, right, bottom, top, w: right - left, h: top - bottom };
}
export function area(points: Point2D[]) {
  return round(
    Math.abs(
      points.reduce((sum, a, i) => {
        const b = points[(i + 1) % points.length]!;
        return sum + a.xM * b.yM - a.yM * b.xM;
      }, 0) / 2,
    ),
  );
}
type Drag = { caseId: string; offsetX: number; offsetY: number; point?: Point2D };
const pairs = (points: Point2D[]) => points.map((p) => p.xM + ',' + -p.yM).join(' ');
export function PlanView({
  draft,
  change,
  selected,
  select,
  startImport,
}: { startImport?: () => void; selected: string; select: (id: string) => void } & Props) {
  const { zones, cases, environment: env } = draft.plan.layout;
  const svg = useRef<SVGSVGElement>(null);
  const [reference, setRef] = useState<ImageRef>();
  const [points, setPoints] = useState<Point2D[]>([]);
  const [mode, modeTo] = useState<'select' | 'draw' | 'scale'>('select');
  const [distance, setDistance] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<Drag>();
  const [error, fail] = useState('');
  const b = bounds([
    ...zones.flatMap((r) => r.polygonM),
    ...(reference
      ? [
          { xM: 0, yM: 0 },
          { xM: reference.w, yM: reference.h },
        ]
      : []),
  ]);
  const unit = Math.max(b.w, b.h, 2) / 12;
  const w = (b.w + unit * 4) / zoom,
    h = (b.h + unit * 4) / zoom;
  const view = [(b.left + b.right - w) / 2, (-b.bottom - b.top - h) / 2, w, h].join(' ');
  const position = (e: PointerEvent) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { xM: round(p.x), yM: round(-p.y) };
  };
  function reset() {
    modeTo('select');
    setPoints([]);
    fail('');
  }
  function drawRoom(replace: boolean) {
    const id = uid('room');
    const index = Math.max(
      0,
      zones.findIndex((z) => z.zoneId === selected),
    );
    change((d) => {
      const { zones } = d.plan.layout;
      if (replace) zones[index]!.polygonM = points;
      else zones.push({ ...zones[0]!, polygonM: points, zoneId: id, label: 'Room ' + (zones.length + 1) });
    });
    select(replace ? zones[index]!.zoneId : id);
    reset();
  }
  return (
    <>
      <svg
        className="plan viewport"
        viewBox={view}
        ref={svg}
        onPointerDown={(e) => {
          if (mode !== 'select')
            setPoints(mode === 'scale' && points.length === 2 ? [position(e)] : [...points, position(e)]);
        }}
        onPointerMove={(e) => {
          if (drag) {
            const p = position(e);
            setDrag({ ...drag, point: { xM: round(p.xM - drag.offsetX), yM: round(p.yM - drag.offsetY) } });
          }
        }}
        onPointerUp={() => {
          if (drag?.point)
            change((d) => {
              const layout = d.plan.layout;
              const pose = layout.environment.placements.find((p) => p.caseId === drag.caseId)!;
              Object.assign(pose, drag.point);
              const zone = layout.zones.find((z) => inside(pose, z.polygonM));
              if (zone) layout.cases.find((c) => c.caseId === drag.caseId)!.zoneId = zone.zoneId;
            });
          setDrag(undefined);
        }}
        onPointerCancel={() => setDrag(undefined)}
      >
        <defs>
          <pattern id="metres" width="1" height="1" patternUnits="userSpaceOnUse">
            <path d="M1 0H0V1" fill="none" stroke="#c4d4d0" strokeWidth=".024" />
          </pattern>
        </defs>
        {reference && (
          <image
            href={reference.url}
            x={0}
            y={-reference.h}
            width={reference.w}
            height={reference.h}
            opacity=".65"
          />
        )}
        {zones.map((r) => {
          const bb = bounds(r.polygonM);
          return (
            <g
              key={r.zoneId}
              onPointerDown={() => {
                if (mode === 'select') select(r.zoneId);
              }}
            >
              <polygon
                points={pairs(r.polygonM)}
                stroke={selected === r.zoneId ? '#097967' : '#34504e'}
                strokeWidth={0.095 * unit}
                fill={reference ? 'transparent' : '#fafbf8'}
              />
              <polygon points={pairs(r.polygonM)} fill="url(#metres)" />
              <text x={(bb.left + bb.right) / 2} y={-bb.top - 0.35 * unit} fontSize={0.3 * unit}>
                {r.label} · {area(r.polygonM)} m²
              </text>
            </g>
          );
        })}
        {env.openings.map((o) => (
          <rect
            key={o.id}
            x={o.xM - o.widthM / 2}
            y={-o.yM - 0.1}
            width={o.widthM}
            height=".2"
            fill="#55afbf"
            transform={'rotate(' + (90 - o.normalDeg) + ' ' + o.xM + ' ' + -o.yM + ')'}
          />
        ))}
        {[...env.equipment, ...env.lights, ...env.vents, ...env.sources].map((d) => (
          <circle key={d.id} cx={d.xM} cy={-d.yM} r=".15" fill="#ce823a">
            <title>{d.id}</title>
          </circle>
        ))}
        {env.placements.map((p) => {
          const { xM, yM } = drag?.point && drag.caseId === p.caseId ? drag.point : p;
          const active = selected === p.caseId;
          return (
            <g
              className="move"
              key={p.caseId}
              transform={'translate(' + xM + ' ' + -yM + ')'}
              onPointerDown={(e) => {
                if (mode !== 'select') return;
                const here = position(e);
                svg.current!.setPointerCapture(e.pointerId);
                setDrag({ caseId: p.caseId, offsetX: here.xM - xM, offsetY: here.yM - yM });
                select(p.caseId);
              }}
            >
              <rect
                transform={'rotate(' + -p.rotationDeg + ')'}
                x={-p.widthM / 2}
                y={-p.depthM / 2}
                rx=".05"
                width={p.widthM}
                height={p.depthM}
                stroke="#166957"
                strokeWidth=".05"
                fill={active ? '#106e5c' : '#d5e9e0'}
              />
              <text fontSize={0.3 * unit} dy=".1" fill={active ? 'white' : '#164e44'}>
                {cases.find((c) => c.caseId === p.caseId)?.label}
              </text>
            </g>
          );
        })}
        <polyline points={pairs(points)} stroke="#d57136" strokeWidth={0.05 * unit} fill="none" />
        {points.map((p, i) => (
          <circle key={i} cx={p.xM} cy={-p.yM} r={0.1 * unit} fill="#c45828" />
        ))}
      </svg>
      <div className="tools floating">
        {mode === 'select' ? (
          <>
            {startImport && <button onClick={startImport}>Import floor plan</button>}
            <label className="tool" title="Trace a PNG, JPEG or the first page of a PDF">
              <FileImage />
              Trace
              <input
                type="file"
                hidden
                accept="image/png,image/jpeg,application/pdf"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    setRef(await imageFile(file));
                    reset();
                    modeTo('scale');
                  } catch {
                    fail('Cannot load reference. Use a PNG, JPG or PDF below 15 MB.');
                  }
                }}
              />
            </label>
            {reference && (
              <button title="Remove reference" onClick={() => setRef(undefined)}>
                <X />
              </button>
            )}
            <button onClick={() => modeTo('draw')}>
              <PencilRuler />
              Draw room
            </button>
            <button title="Zoom out" onClick={() => setZoom(Math.max(0.1, zoom - 0.2))}>
              <Minus />
            </button>
            <button title="Fit plan" onClick={() => setZoom(1)}>
              <Scan />
            </button>
            <button title="Zoom in" onClick={() => setZoom(Math.min(4, zoom + 0.2))}>
              <Plus />
            </button>
          </>
        ) : (
          <>
            {mode === 'scale' ? (
              <>
                <Num label="Known length" unit="m" value={distance} set={setDistance} />
                <button
                  disabled={points.length !== 2 || distance <= 0}
                  onClick={() => {
                    const [a, b] = points;
                    const k = distance / Math.hypot(a!.xM - b!.xM, a!.yM - b!.yM);
                    if (!Number.isFinite(k)) return;
                    setRef({ ...reference!, w: k * reference!.w, h: k * reference!.h });
                    setPoints([]);
                    modeTo('draw');
                  }}
                >
                  Calibrate
                </button>
              </>
            ) : (
              <>
                <button disabled={points.length < 3} onClick={() => drawRoom(true)}>
                  Replace room
                </button>
                <button disabled={points.length < 3} onClick={() => drawRoom(false)}>
                  Add room
                </button>
              </>
            )}
            <button onClick={() => setPoints(points.slice(0, -1))} title="Undo point">
              <Undo2 />
            </button>
            <button title="Cancel drawing" onClick={reset}>
              <X />
            </button>
          </>
        )}
      </div>
      {(mode !== 'select' || error) && (
        <div className="guide">
          {error ||
            (mode === 'scale'
              ? 'Mark both ends of a known length. The reference stays in this tab.'
              : 'Click each corner in order, then add or replace the selected room.')}
        </div>
      )}
    </>
  );
}
