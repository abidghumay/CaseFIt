import { lazy, Suspense, useState } from 'react';
import {
  Box,
  Boxes,
  ScrollText,
  Package,
  Plus,
  Map,
  Trash2,
  ChevronRight,
  Scan,
  RotateCw,
  Move,
  MapPin,
  Layers3,
  LockKeyhole,
  Focus,
  ArrowLeftRight,
  LampCeiling,
} from 'lucide-react';
import { humidityRatioFromTRH, relativeHumidityFromTW } from '@casefit/physics';
import { starter, localAccess } from '@casefit/studio';
import { Num, Text, Dates, uid, round, Status, type Props } from './fields.js';
import { DrawingImport } from './DrawingImport.js';
import { PlanView, bounds, area } from './PlanView.js';
import type { ValidationReport } from '@casefit/contracts';
import { museumIndex } from './museum/exhibition.js';
import { objects as specimens } from './museum/catalog.js';

function ObjectIcon({ index }: { index: number | undefined }) {
  if (index === undefined) return <Package />;
  const object = specimens[index]!;
  return (
    <span
      aria-hidden
      className="object-tile"
      style={{
        backgroundImage: 'url(./museum/' + object.place.image + '.png)',
        backgroundPosition: (index % 3) * 50 + '% bottom',
      }}
    />
  );
}
const Gallery = lazy(() => import('./Gallery.js'));
type DProps = Props & {
  initialCase?: string;
  canEdit: boolean;
  report?: ValidationReport;
  go: (s: 'Checks' | 'Requirements' | 'Environment') => void;
};
export function Designer({ draft, change, report, go, initialCase, canEdit }: DProps) {
  const { layout } = draft.plan;
  const { zones, cases, objects, environment: env } = layout;
  const [id, select] = useState(
    () =>
      cases.find((c) => c.caseId === initialCase)?.caseId ||
      (draft.synthetic && objects.find((o) => museumIndex(o.objectId) !== undefined)?.assignedCaseId) ||
      cases[1]?.caseId ||
      cases[0]?.caseId ||
      zones[0]!.zoneId,
  );
  const [drawingVersion, redraw] = useState(0);
  const [importing, openImport] = useState(false);
  const [flat, setFlat] = useState(false);
  // Decorative illumination is local to this tab. It never goes into a draft,
  // revision, assessment, or undo step, even when an exhibition is exported.
  const lightKey =
    'casefit:preview:' + draft.plan.projectId + ':' + draft.plan.planId + ':' + draft.synthetic;
  const [lights, setLights] = useState<Record<string, number>>(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(lightKey) ?? '{}');
      return Object.fromEntries(
        Object.entries(stored).filter(
          (entry): entry is [string, number] =>
            typeof entry[1] === 'number' && entry[1] >= 0 && entry[1] <= 100,
        ),
      );
    } catch {
      return {};
    }
  });
  function dim(value: number) {
    const next = { ...lights, [id]: value };
    setLights(next);
    try {
      sessionStorage.setItem(lightKey, JSON.stringify(next));
    } catch {
      // Embedded browsers can disable session storage.
    }
  }
  const [mode, show] = useState<'details' | 'inventory'>('details');
  const [failed, setFailed] = useState(false);
  const ci = cases.findIndex((c) => c.caseId === id),
    oi = objects.findIndex((o) => o.objectId === id);
  const zi = Math.max(
    0,
    zones.findIndex((r) => r.zoneId === (cases[ci]?.zoneId ?? id)),
  );
  const c = cases[ci],
    o = objects[oi],
    r = zones[zi]!,
    p = env.placements.find((p) => p.caseId === id);
  const content = objects.filter((o) => o.assignedCaseId === id);
  const findings = report?.findings.filter((f) => f.caseId === id) ?? [];
  const issue = findings.find((f) => f.status !== 'meets_checked_conditions');
  const active = c ?? o ?? r;
  const pick = (v: string) => {
    select(v);
    show('details');
  };
  const swap = (target: string) => {
    change((d) => {
      for (const item of d.plan.layout.objects) {
        if (item.assignedCaseId === id) item.assignedCaseId = target;
        else if (item.assignedCaseId === target) item.assignedCaseId = id;
      }
    });
    pick(target);
  };
  const add = (kind: 'case' | 'object') => {
    const newId = uid(kind);
    const seed = starter(localAccess).plan.layout;
    change((d) => {
      const l = d.plan.layout;
      if (kind === 'object')
        l.objects.push({
          ...seed.objects[0]!,
          objectId: newId,
          label: 'New object',
          collectionsRecordId: '',
          assignedCaseId: c?.caseId,
          displayInterval: d.plan.interval,
        });
      else {
        const b = bounds(r.polygonM);
        const loc = { xM: round(b.left + b.w / 2), yM: round(b.top - b.h * 0.2) };
        l.cases.push({
          ...seed.cases[0]!,
          caseId: newId,
          label: 'Case ' + (cases.length + 1),
          zoneId: r.zoneId,
          configurationId: uid('config'),
          evidenceIds: [],
        });
        l.environment.placements.push({ ...seed.environment.placements[0]!, caseId: newId, ...loc });
      }
    });
    pick(newId);
  };
  const move = (k: 'xM' | 'yM' | 'baseM' | 'widthM' | 'heightM' | 'depthM' | 'rotationDeg', v: number) =>
    change((d) => {
      d.plan.layout.environment.placements.find((p) => p.caseId === id)![k] = v;
    });
  const dims = [
    ['widthM', 'Width'],
    ['heightM', 'Height'],
    ['depthM', 'Depth'],
  ] as const;
  const remove = () => {
    if (!window.confirm('Remove ' + active.label + ' and its linked inputs from this draft?')) return;
    change((d) => {
      const l = d.plan.layout,
        e = l.environment;
      if (c) {
        l.cases.splice(ci, 1);
        e.placements = e.placements.filter((p) => p.caseId !== id);
        e.linings = e.linings?.filter((p) => p.caseId !== id);
        e.objectLight = e.objectLight?.filter((t) => !content.some((o) => o.objectId === t.objectId));
        for (const a of l.objects) if (a.assignedCaseId === id) delete a.assignedCaseId;
        d.evidence = d.evidence.filter((v) => v.caseId !== id);
        for (const s of d.scenarios) s.initialCases = s.initialCases.filter((v) => v.caseId !== id);
      } else if (o) {
        l.objects.splice(oi, 1);
        d.clauses = d.clauses.filter((v) => v.objectId !== id);
        e.objectLight = e.objectLight?.filter((v) => v.objectId !== id);
        for (const a of d.evidence) a.applicableObjectIds = a.applicableObjectIds?.filter((v) => v !== id);
      } else {
        const zone = l.zones[zi]!.zoneId;
        l.zones.splice(zi, 1);
        e.rooms = e.rooms.filter((x) => x.zoneId !== zone);
        e.openings = e.openings.filter((x) => x.zoneId !== zone && x.toZoneId !== zone);
        e.vents = e.vents.filter((x) => x.zoneId !== zone);
        e.equipment = e.equipment.filter((x) => x.zoneId !== zone);
        e.lights = e.lights.filter((x) => x.zoneId !== zone);
        e.sources = e.sources.filter((x) => x.zoneId !== zone);
      }
    });
    pick(zones.find((z) => z.zoneId !== id)?.zoneId ?? zones[0]!.zoneId);
  };
  const assigned = (object: (typeof objects)[number]) => (
    <label>
      Assigned case
      <select
        value={object.assignedCaseId ?? ''}
        onChange={(e) =>
          change((d) => {
            const a = d.plan.layout.objects.find((a) => a.objectId === object.objectId)!;
            a.assignedCaseId = e.target.value || undefined;
            if (!a.assignedCaseId)
              d.plan.layout.environment.objectLight = d.plan.layout.environment.objectLight?.filter(
                (t) => t.objectId !== a.objectId,
              );
          })
        }
      >
        <option value="">Unassigned</option>
        {cases.map((v) => (
          <option key={v.caseId} value={v.caseId}>
            {v.label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="editor">
      {importing && (
        <DrawingImport
          {...{ draft, change }}
          close={() => openImport(false)}
          done={(room) => {
            openImport(false);
            pick(room);
            setFlat(true);
            redraw((n) => n + 1);
          }}
        />
      )}
      <div className="drawing">
        <div className="stage">
          {canEdit && !flat && (
            <button className="import-launch" onClick={() => openImport(true)}>
              <Map /> Import floor plan
            </button>
          )}
          <div className="modes tools">
            <button className={flat ? 'on' : ''} onClick={() => setFlat(true)}>
              <Map />
              2D plan
            </button>
            <button className={!flat ? 'on' : ''} disabled={failed} onClick={() => setFlat(false)}>
              <Box />
              3D view
            </button>
          </div>
          <button className="roompick" onClick={() => pick(r.zoneId)}>
            <Scan />
            {r.label}
            <span>{area(r.polygonM)} m²</span>
          </button>
          {flat ? (
            <PlanView
              key={drawingVersion}
              {...{ draft, change, selected: id, select: pick }}
              startImport={canEdit ? () => openImport(true) : undefined}
            />
          ) : (
            <Suspense fallback={<p className="loading">Building gallery…</p>}>
              <Gallery
                layout={layout}
                synthetic={draft.synthetic}
                lights={lights}
                selected={o?.assignedCaseId ?? id}
                select={pick}
                fallback={() => {
                  setFlat(true);
                  setFailed(true);
                }}
              />
            </Suspense>
          )}
          <div className="hint">
            {failed ? '3D requires WebGL. ' : ''}
            {flat ? 'Drag cases · 1 m grid' : 'Drag to orbit · Click a case'}
          </div>
        </div>
        <div className="summary">
          <div className="row">
            <Status status={report?.overallStatus}>{!report ? 'Preview pending' : undefined}</Status>
            <div>
              <strong>
                {report?.findings
                  .find((f) => f.status === 'conflicts_with_checked_conditions')
                  ?.reasons[0]?.replaceAll('_', ' ') ??
                  report?.unknowns[0] ??
                  (report ? 'All checked conditions are met' : 'Check assignments and evidence')}
              </strong>
              <small>
                Live preview · {cases.length} {cases.length === 1 ? 'case' : 'cases'} · {objects.length}{' '}
                {objects.length === 1 ? 'object' : 'objects'} · {draft.scenarios.length}{' '}
                {draft.scenarios.length === 1 ? 'scenario' : 'scenarios'}
              </small>
            </div>
          </div>
          <button onClick={() => go('Checks')}>
            View checks <ChevronRight />
          </button>
        </div>
      </div>
      <aside>
        <div className="switch">
          <button className={mode === 'details' ? 'active' : ''} onClick={() => show('details')}>
            <Focus />
            Inspector
          </button>
          <button className={mode === 'inventory' ? 'active' : ''} onClick={() => show('inventory')}>
            <Layers3 />
            Inventory
          </button>
        </div>
        <div className="inspector" key={mode + id}>
          {mode === 'inventory' ? (
            <>
              <h4>Rooms</h4>
              {zones.map((r) => (
                <button className="item" key={r.zoneId} onClick={() => pick(r.zoneId)}>
                  <Map />
                  {r.label}
                  <small>{area(r.polygonM)} m²</small>
                </button>
              ))}
              <button
                className="add"
                onClick={() => {
                  setFlat(true);
                  pick(r.zoneId);
                }}
              >
                Edit floor plan
              </button>
              <h4>Display cases</h4>
              {cases.map((c) => (
                <button className="item" key={c.caseId} onClick={() => pick(c.caseId)}>
                  <Box />
                  {c.label}
                  <small>{objects.filter((o) => o.assignedCaseId === c.caseId).length} inside</small>
                </button>
              ))}
              <button className="add" onClick={() => add('case')}>
                <Plus />
                Add case
              </button>
              <h4>Objects</h4>
              {objects.map((o) => (
                <button className="item" key={o.objectId} onClick={() => pick(o.objectId)}>
                  <Package />
                  {o.label}
                  {o.pinned && <LockKeyhole />}
                </button>
              ))}
              <button className="add" onClick={() => add('object')}>
                <Plus />
                Add object
              </button>
              <h4>Equipment</h4>
              <button onClick={() => go('Environment')}>
                Edit equipment <ChevronRight />
              </button>
            </>
          ) : (
            <>
              <div className="split">
                <span className="eyebrow">
                  {c ? 'Display case' : o ? 'Collection object' : 'Room geometry'}
                </span>
                {findings.length > 0 && <Status status={issue?.status ?? findings[0]?.status} />}
              </div>
              <input
                aria-label="Selected item name"
                className="titleinput"
                value={active.label}
                onChange={(e) =>
                  change((d) => {
                    const l = d.plan.layout;
                    (l.cases[ci] ?? l.objects[oi] ?? l.zones[zi]!).label = e.target.value;
                  })
                }
              />
              {c && p ? (
                <div key={id}>
                  <h4>
                    <Package />
                    Contents
                  </h4>
                  {content.map((a) => (
                    <button className="item object" key={a.objectId} onClick={() => pick(a.objectId)}>
                      {draft.synthetic && a.objectId === 'obj-parchment' ? (
                        <ScrollText />
                      ) : a.objectId === 'obj-mounted-1' ? (
                        <span className="swatch" />
                      ) : (
                        <ObjectIcon index={draft.synthetic ? museumIndex(a.objectId) : undefined} />
                      )}
                      <span>
                        {a.label}
                        <small>{a.collectionsRecordId}</small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
                  {content.length > 0 && cases.length > 1 && (
                    <label>
                      <span className="row">
                        <ArrowLeftRight size={14} /> Move or swap contents
                      </span>
                      <select value="" onChange={(e) => swap(e.currentTarget.value)}>
                        <option value="" disabled>
                          Choose another case…
                        </option>
                        {cases
                          .filter((other) => other.caseId !== id)
                          .map((other) => {
                            const names = objects
                              .filter((item) => item.assignedCaseId === other.caseId)
                              .map((item) => item.label);
                            return (
                              <option key={other.caseId} value={other.caseId}>
                                {other.label} · {names.length ? 'Swap with ' + names.join(', ') : 'Move here'}
                              </option>
                            );
                          })}
                      </select>
                    </label>
                  )}
                  {content.length < objects.length && (
                    <select
                      aria-label="Assign object"
                      value=""
                      onChange={(e) =>
                        change((d) => {
                          d.plan.layout.objects.find((a) => a.objectId === e.target.value)!.assignedCaseId =
                            id;
                        })
                      }
                    >
                      <option value="" disabled>
                        Assign an object…
                      </option>
                      {objects
                        .filter((a) => a.assignedCaseId !== id)
                        .map((a) => (
                          <option key={a.objectId} value={a.objectId}>
                            {a.label}
                          </option>
                        ))}
                    </select>
                  )}
                  {!objects.length && (
                    <button onClick={() => add('object')}>
                      <Plus />
                      New object
                    </button>
                  )}
                  {!flat && (
                    <>
                      <h4>
                        <LampCeiling />
                        Spotlight preview
                      </h4>
                      <label>
                        <span className="split">
                          Brightness <output>{lights[id] ?? 75}%</output>
                        </span>
                        <input
                          type="range"
                          aria-label="Spotlight brightness"
                          min="0"
                          max="100"
                          value={lights[id] ?? 75}
                          onChange={(e) => dim(e.currentTarget.valueAsNumber)}
                        />
                      </label>
                      <small>3D view only. Set lighting for checks in Environment.</small>
                    </>
                  )}
                  <h4>
                    <Move />
                    Placement
                  </h4>
                  <div className="pair">
                    <Num label="X position" unit="m" value={p.xM} set={(x) => move('xM', x)} />
                    <Num label="Y position" unit="m" value={p.yM} set={(x) => move('yM', x)} />
                    <Num label="Base" unit="m" value={p.baseM} set={(x) => move('baseM', x)} />
                    <Num
                      label="Rotation"
                      unit="°"
                      value={p.rotationDeg}
                      set={(x) => move('rotationDeg', x)}
                    />
                  </div>
                  <div className="row">
                    <select
                      aria-label="Room"
                      value={c.zoneId}
                      onChange={(e) =>
                        change((d) => {
                          d.plan.layout.cases[ci]!.zoneId = e.target.value;
                        })
                      }
                    >
                      {zones.map((z) => (
                        <option key={z.zoneId} value={z.zoneId}>
                          {z.label}
                        </option>
                      ))}
                    </select>
                    <button
                      title="Rotate case 90°"
                      onClick={() => move('rotationDeg', (p.rotationDeg + 90) % 360)}
                    >
                      <RotateCw />
                      90°
                    </button>
                  </div>
                  <h4>
                    <Boxes />
                    Exterior size
                  </h4>
                  <div className="triple">
                    {dims.map(([k, l]) => (
                      <Num key={k} label={l} value={p[k]} unit="m" set={(x) => move(k, x)} />
                    ))}
                  </div>
                  <details>
                    <summary>Interior & performance</summary>
                    <div className="triple">
                      {dims.map(([k, l]) => (
                        <Num
                          key={k}
                          label={l}
                          value={c.interiorDimensionsM[k]}
                          unit="m"
                          set={(x) =>
                            change((d) => {
                              d.plan.layout.cases[ci]!.interiorDimensionsM[k] = x;
                            })
                          }
                        />
                      ))}
                    </div>
                    <div className="pair">
                      {(
                        [
                          ['maxLoadKg', 'Max load', 'kg'],
                          ['volumeM3', 'Air volume', 'm³'],
                          ['uaWK', 'Conductance', 'W/K'],
                          ['leakageAch', 'Leakage', 'ACH'],
                          ['thermalMassJK', 'Thermal mass', 'J/K'],
                        ] as const
                      ).map(([k, l, u]) => (
                        <Num
                          key={k}
                          label={l}
                          unit={u}
                          value={c[k]}
                          set={(v) =>
                            change((d) => {
                              d.plan.layout.cases[ci]![k] = v;
                            })
                          }
                        />
                      ))}
                    </div>
                    <Text
                      label="Configuration ID"
                      value={c.configurationId}
                      set={(v) =>
                        change((d) => {
                          d.plan.layout.cases[ci]!.configurationId = v;
                        })
                      }
                    />
                    <small>
                      Modified specifications retire prior evidence when saved. Renew evidence for the new
                      configuration.
                    </small>
                  </details>
                  <button className="wide" onClick={() => go('Requirements')}>
                    Measurements & limits
                    <ChevronRight />
                  </button>
                </div>
              ) : o ? (
                <>
                  <Text
                    label="Collections record"
                    value={o.collectionsRecordId}
                    set={(v) =>
                      change((d) => {
                        d.plan.layout.objects[oi]!.collectionsRecordId = v;
                      })
                    }
                  />
                  {assigned(o)}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!o.pinned}
                      onChange={(e) =>
                        change((d) => {
                          d.plan.layout.objects[oi]!.pinned = e.target.checked;
                        })
                      }
                    />
                    Pin assignment during search
                  </label>
                  <h4>Mounted dimensions</h4>
                  <div className="triple">
                    {dims.map(([k, l]) => (
                      <Num
                        key={k}
                        label={l}
                        unit="cm"
                        value={100 * o.mountedDimensionsM[k]}
                        set={(v) =>
                          change((d) => {
                            d.plan.layout.objects[oi]!.mountedDimensionsM[k] = v / 100;
                          })
                        }
                      />
                    ))}
                  </div>
                  <Num
                    label="Weight"
                    value={o.weightKg}
                    unit="kg"
                    set={(v) =>
                      change((d) => {
                        d.plan.layout.objects[oi]!.weightKg = v;
                      })
                    }
                  />
                  <h4>Required opening</h4>
                  <div className="pair">
                    {(['widthM', 'heightM'] as const).map((k) => (
                      <Num
                        key={k}
                        label={k === 'widthM' ? 'Width' : 'Height'}
                        unit="cm"
                        value={100 * o.requiredClearOpeningM[k]}
                        set={(v) =>
                          change((d) => {
                            d.plan.layout.objects[oi]!.requiredClearOpeningM[k] = v / 100;
                          })
                        }
                      />
                    ))}
                  </div>
                  <select
                    aria-label="Orientation"
                    value={o.allowedOrientation}
                    onChange={(e) =>
                      change((d) => {
                        d.plan.layout.objects[oi]!.allowedOrientation = e.target
                          .value as typeof o.allowedOrientation;
                      })
                    }
                  >
                    <option value="straight_in_fixed">Straight in</option>
                    <option value="rotatable_90">Rotatable 90°</option>
                    <option value="any">Any orientation</option>
                  </select>
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={!o.assignedCaseId}
                      checked={!!env.objectLight?.some((t) => t.objectId === id)}
                      onChange={(event) =>
                        change((d) => {
                          const e = d.plan.layout.environment;
                          e.objectLight = (e.objectLight ?? []).filter((v) => v.objectId !== id);
                          if (event.target.checked) e.objectLight.push({ objectId: id, transmission: 1 });
                        })
                      }
                    />
                    Specify light transmission
                  </label>
                  {env.objectLight
                    ?.filter((t) => t.objectId === id)
                    .map((t) => (
                      <Num
                        key={id}
                        label="Light reaching object"
                        value={t.transmission * 100}
                        unit="%"
                        set={(v) =>
                          change((d) => {
                            d.plan.layout.environment.objectLight!.find(
                              (k) => k.objectId === id,
                            )!.transmission = v / 100;
                          })
                        }
                      />
                    ))}
                  <h4>Display interval</h4>
                  <Dates
                    value={o.displayInterval}
                    set={(v) =>
                      change((d) => {
                        d.plan.layout.objects[oi]!.displayInterval = v;
                      })
                    }
                  />
                </>
              ) : (
                <>
                  <small>{env.assumptions.find((note) => note.startsWith('Floor plan import · '))}</small>
                  <Num
                    label="Ceiling"
                    unit="m"
                    value={r.ceilingHeightM}
                    set={(v) =>
                      change((d) => {
                        d.plan.layout.zones[zi]!.ceilingHeightM = v;
                      })
                    }
                  />
                  <div className="pair">
                    <Num
                      label="Temperature"
                      unit="°C"
                      value={r.baselineTempK - 273.15}
                      set={(v) =>
                        change((d) => {
                          d.plan.layout.zones[zi]!.baselineTempK = v + 273.15;
                        })
                      }
                    />
                    <Num
                      label="Humidity"
                      unit="%"
                      value={relativeHumidityFromTW(r.baselineTempK, r.baselineHumidityRatio) * 100}
                      set={(v) =>
                        change((d) => {
                          if (v >= 0 && v <= 100)
                            d.plan.layout.zones[zi]!.baselineHumidityRatio = humidityRatioFromTRH(
                              r.baselineTempK,
                              v / 100,
                            );
                        })
                      }
                    />
                  </div>
                  <h4>
                    <MapPin />
                    Boundary · {area(r.polygonM)} m²
                  </h4>
                  {r.polygonM.map((a, i) => (
                    <div className="pair" key={i}>
                      {(['xM', 'yM'] as const).map((k) => (
                        <Num
                          key={k}
                          label={k[0]!.toUpperCase() + (i + 1)}
                          unit="m"
                          value={a[k]}
                          set={(v) =>
                            change((d) => {
                              d.plan.layout.zones[zi]!.polygonM[i]![k] = v;
                            })
                          }
                        />
                      ))}
                    </div>
                  ))}
                  <button onClick={() => setFlat(true)}>Trace a floor plan</button>
                </>
              )}
              {(c || o || zones.length > 1) && (
                <button
                  className="danger"
                  onClick={remove}
                  disabled={!c && !o && cases.some((item) => item.zoneId === r.zoneId)}
                  title={
                    !c && !o && cases.some((item) => item.zoneId === r.zoneId)
                      ? 'Move cases to another room first'
                      : undefined
                  }
                >
                  <Trash2 />
                  Remove {c ? 'case' : o ? 'object' : 'room'}
                </button>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
