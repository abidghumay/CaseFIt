import { useState } from 'react';
import {
  EnvironmentSchema,
  ScenarioSchema,
  humidityRatioFromTRH,
  relativeHumidityFromTW,
  type Environment,
  type Scenario,
} from '@casefit/physics';
import { Plus, Trash2 } from 'lucide-react';
import { Num, Text, round, uid, ErrorLine, type Props } from './fields.js';
import { usePreview } from './usePreview.js';
import { bounds } from './PlanView.js';
import { Twin } from './Twin.js';

function Chart({ draft, index }: { draft: Props['draft']; index: number }) {
  const [metric, set] = useState<'rh' | 'temp' | 'lux'>('rh');
  const preview = usePreview({ kind: 'chart', layout: draft.plan.layout, scenario: draft.scenarios[index]! });
  const { layout } = draft.plan;
  const [caseIndex, choose] = useState(0);
  const ci = Math.min(caseIndex, Math.max(0, layout.cases.length - 1));
  const selectedCase = layout.cases[ci];
  const [sample, time] = useState(48);
  const data = preview?.value;
  const cells = data?.cells ?? [];
  const completed = data?.status === 'completed' && !data.indeterminate;
  function roomRange(id: string, metric: 'temp' | 'rh') {
    const readings = cells.filter((c) => c.zoneId === id).map((c) => c[metric][sample]!);
    if (!readings.length || !readings.every(Number.isFinite)) return 'Unavailable';
    const min = round(Math.min(...readings)),
      max = round(Math.max(...readings));
    return (min === max ? String(min) : min + '–' + max) + (metric === 'temp' ? ' °C' : '% RH');
  }
  const roomMetric = metric === 'temp' ? 'temp' : 'rh';
  const roomValues = cells.map((c) => c[roomMetric][sample] ?? NaN);
  const low = Math.min(...roomValues),
    high = Math.max(...roomValues);
  const b = bounds(draft.plan.layout.zones.flatMap((z) => z.polygonM));
  const item = data?.series[ci];
  const values = item?.[metric] ?? [];
  const min = Math.min(...values),
    max = Math.max(...values);
  const unit = metric === 'rh' ? '%' : metric === 'temp' ? '°C' : ' lx';
  const path = values
    .map((v, i) =>
      [(i * 500) / (values.length - 1), max === min ? 80 : 150 - (140 * (v - min)) / (max - min)].join(','),
    )
    .join(' ');
  return (
    <>
      <h2>24-hour preview</h2>
      <p>Predicted case conditions for the first day. The saved checks cover the display period.</p>
      <div className="pair">
        <select aria-label="Chart case" value={ci} onChange={(e) => choose(Number(e.target.value))}>
          {draft.plan.layout.cases.map((c, i) => (
            <option key={c.caseId} value={i}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Chart metric"
          value={metric}
          onChange={(e) => set(e.target.value as typeof metric)}
        >
          <option value="rh">Humidity</option>
          <option value="temp">Temperature</option>
          <option value="lux">Case-top light</option>
        </select>
      </div>
      {completed && layout.zones.length > 1 && (
        <section aria-label="Room comparison">
          <div className="split">
            <strong>Room air</strong>
            <span>{round(sample / 4)} h · simulated</span>
          </div>
          <div className="loan-limits room-readings">
            {layout.zones.map((z) => (
              <div key={z.zoneId}>
                <span>{z.label}</span>
                <strong>
                  {roomRange(z.zoneId, 'temp')} · {roomRange(z.zoneId, 'rh')}
                </strong>
              </div>
            ))}
          </div>
          <input
            type="range"
            aria-label="Compare rooms at hour"
            aria-valuetext={round(sample / 4) + ' hours'}
            min={0}
            max={96}
            value={sample}
            onChange={(e) => time(e.target.valueAsNumber)}
          />
        </section>
      )}
      {completed &&
        metric === 'lux' &&
        selectedCase &&
        layout.objects
          .filter((o) => o.assignedCaseId === selectedCase.caseId)
          .map((o) => {
            const fraction = layout.environment.objectLight?.find(
              (d) => d.objectId === o.objectId,
            )?.transmission;
            const limits = draft.clauses.filter(
              (c) => c.state === 'verified' && c.objectId === o.objectId && c.metric === 'illuminance_lux',
            );
            return (
              <div key={o.objectId} className="object-reading">
                <span>{o.label} · projected peak over 24 h</span>
                <strong>
                  {fraction !== undefined && Number.isFinite(max)
                    ? round(max * fraction) + ' lux'
                    : 'Light at object unavailable'}
                </strong>
                {fraction !== undefined && <span>{round(fraction * 100)}% transmission</span>}
                {limits.length === 1 && <span>Verified ceiling · {round(limits[0]!.bounds.max)} lux</span>}
              </div>
            );
          })}
      {values.length > 1 ? (
        <div className="chart">
          <h2>
            {round(min)}
            {unit} – {round(max)}
            {unit}
          </h2>
          <svg viewBox="0 0 500 160" role="img" aria-label="First day of simulated readings">
            {[10, 45, 80, 115, 150].map((y) => (
              <path key={y} d={'M0 ' + y + 'h500'} stroke="#dfebe5" strokeDasharray="4 4" />
            ))}
            <polyline points={path} fill="none" stroke="#087261" strokeWidth="3" />
          </svg>
          <div className="split">
            <small>0 h</small>
            <small>12 h</small>
            <small>24 h</small>
          </div>
        </div>
      ) : (
        <p>{preview?.error ?? (data ? 'No data available for this metric.' : 'Simulating…')}</p>
      )}
      {data && (
        <>
          <small>
            {data.status} · {data.version} · {data.hash}
          </small>
          {data.reasons.map((v) => (
            <p key={v}>{v}</p>
          ))}

          {metric === 'lux' && item?.dose != null && <p>Case-top exposure · {round(item.dose)} lx·h</p>}
          {metric === 'rh' && item?.swing != null && (
            <p>24-hour change · {round(item.swing * 100)} percentage points</p>
          )}
          {metric !== 'lux' && Number.isFinite(low) && (
            <>
              <h3>Room air · {round(sample / 4)} hours</h3>
              <svg
                role="img"
                aria-label="Room air distribution"
                style={{ width: '100%', maxHeight: 280 }}
                viewBox={[b.left - 0.2, -b.top - 0.2, b.w + 0.4, b.h + 0.4].join(' ')}
              >
                {cells.map((cell, i) => {
                  const v = roomValues[i]!;
                  const hue = high === low ? 167 : 204 - (170 * (v - low)) / (high - low);
                  return (
                    <polygon
                      key={i}
                      points={cell.points}
                      fill={'hsl(' + hue + ' 45% 73%)'}
                      stroke="white"
                      strokeWidth=".02"
                    >
                      <title>
                        {round(v)}
                        {unit}
                      </title>
                    </polygon>
                  );
                })}
                {draft.plan.layout.environment.placements.map((p) => (
                  <g key={p.caseId} transform={'translate(' + p.xM + ' ' + -p.yM + ')'}>
                    <rect
                      x={-p.widthM / 2}
                      y={-p.depthM / 2}
                      width={p.widthM}
                      height={p.depthM}
                      transform={'rotate(' + -p.rotationDeg + ')'}
                      fill="#ffffffbd"
                      stroke="#125448"
                      strokeWidth=".04"
                    />
                    <text fontSize={Math.max(b.w, b.h) / 43} textAnchor="middle" dy=".08">
                      {draft.plan.layout.cases.find((c) => c.caseId === p.caseId)?.label}
                    </text>
                  </g>
                ))}
              </svg>
              <div className="split">
                <small>
                  Low {round(low)}
                  {unit}
                </small>
                <small>{cells.length} air cells</small>
                <small>
                  High {round(high)}
                  {unit}
                </small>
              </div>
              {layout.zones.length === 1 && (
                <input
                  type="range"
                  aria-label="Preview time"
                  min={0}
                  max={96}
                  value={sample}
                  onChange={(e) => time(e.target.valueAsNumber)}
                />
              )}
            </>
          )}
          <details>
            <summary>Assumptions & limits</summary>
            {data.assumptions.map((v) => (
              <p key={v}>{v}</p>
            ))}
            <p>
              Room air uses a multizone model. Coverage and calibration depend on your inputs. Floor plans do
              not determine airflow or material properties.
            </p>
          </details>
        </>
      )}
    </>
  );
}
const types = {
  equipment: 'HVAC',
  openings: 'Window / door',
  lights: 'Light',
  sources: 'Visitors / heat',
  vents: 'Vent',
};
type Kind = keyof typeof types;
const defaults = {
  equipment: {
    setpointK: 293.15,
    rhSetpoint: 0.5,
    coolingW: 1000,
    heatingW: 1000,
    moistureKgS: 0.001,
    dryAirKgS: 0.3,
    maxDeltaK: 10,
    cop: 3,
    fanW: 40,
  },
  openings: {
    widthM: 1,
    heightM: 1,
    sillM: 1,
    normalDeg: 90,
    discharge: 0.6,
    openFraction: 0,
    leakageAreaM2: 0,
    visibleTransmittance: 0.5,
    solarGainFraction: 0.5,
  },
  lights: { heightM: 3, powerW: 12, intensityCd: 120, aimX: 0, aimY: 0, aimZ: -1 },
  sources: { sensibleW: 80, moistureKgS: 0.00002 },
  vents: { direction: 'extract', widthM: 0.4, heightM: 0.3, baseM: 2, kgDryPerS: 0.04 },
};
function Advanced({
  env,
  scenario,
  save,
}: {
  env: Environment;
  scenario: Scenario;
  save: (env: Environment, s: Scenario) => void;
}) {
  const [text, set] = useState('');
  const [error, fail] = useState('');
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) set(JSON.stringify({ environment: env, scenario }, null, 2));
      }}
    >
      <summary>Advanced inputs & schedules</summary>
      <p>
        Edit SI values for site coordinates, solar data, equipment schedules, initial conditions, linings and
        light transmission. Schedule boundaries use seconds from run start.
      </p>
      <textarea
        rows={16}
        aria-label="Physical inputs JSON"
        value={text}
        onChange={(e) => set(e.target.value)}
      />
      <button
        onClick={() => {
          try {
            const v = JSON.parse(text);
            save(EnvironmentSchema.parse(v.environment), ScenarioSchema.parse(v.scenario));
            fail('');
          } catch (e) {
            fail(String(e).slice(0, 300));
          }
        }}
      >
        Apply physical inputs
      </button>
      {error && <ErrorLine message={error} />}
    </details>
  );
}
export function EnvironmentView({ draft, change }: Props) {
  const [scenarioIndex, choose] = useState(0),
    [roomIndex, selectRoom] = useState(0);
  const room = Math.min(roomIndex, draft.plan.layout.zones.length - 1);
  const index = Math.min(scenarioIndex, draft.scenarios.length - 1);
  const [kind, setKind] = useState<Kind>('equipment');
  const [error, fail] = useState('');
  const { layout } = draft.plan,
    env = layout.environment;
  const r = layout.zones[room]!,
    s = draft.scenarios[index]!;
  const spec = env.rooms.find((v) => v.zoneId === r.zoneId);
  const update = (fn: (env: Environment) => void) => change((d) => fn(d.plan.layout.environment));
  const changeRoom = (patch: Partial<Environment['rooms'][number]>) =>
    update((e) => {
      e.rooms = e.rooms.filter((v) => v.zoneId !== r.zoneId);
      e.rooms.push({
        zoneId: r.zoneId,
        exteriorUA_WK: 0,
        extraHeatCapacityJK: 0,
        prescribed: false,
        ...spec,
        ...patch,
      });
    });
  const edit = (fn: (s: Scenario) => void) => change((d) => fn(d.scenarios[index]!));
  async function weather(file: File) {
    try {
      if (file.size > 150000) throw Error('Choose a file smaller than 150 KB.');
      const text = (await file.text()).trim();
      const [header, ...rows] = text.split(/\r?\n/);
      const raw = text.startsWith('[')
        ? JSON.parse(text)
        : rows.map((line) => {
            const parts = line.split(',');
            return Object.fromEntries(
              header!.split(',').map((k, i) => [k.trim(), i ? Number(parts[i]) : parts[i]?.trim()]),
            );
          });
      const { weather } = ScenarioSchema.parse({ ...s, weather: raw });
      edit((a) => {
        a.weather = weather;
      });
      fail('');
    } catch {
      fail('Check the size, UTC timestamps, Kelvin temperatures and column names.');
    }
  }
  return (
    <>
      <div className="columns">
        <section className="sheet">
          <div className="split">
            <h2>Scenario</h2>
            <button
              disabled={draft.scenarios.length >= 4}
              onClick={() => {
                change((d) => {
                  d.scenarios.push({
                    ...structuredClone(s),
                    scenarioId: uid('Stress'),
                    provenance: 'stress_test',
                  });
                });
                choose(draft.scenarios.length);
              }}
            >
              <Plus />
              Stress test
            </button>
          </div>
          <div className="row">
            <select aria-label="Scenario" value={index} onChange={(e) => choose(Number(e.target.value))}>
              {draft.scenarios.map((a, i) => (
                <option key={i} value={i}>
                  {a.scenarioId}
                </option>
              ))}
            </select>
            {index > 0 && (
              <button
                title="Remove scenario"
                onClick={() => {
                  change((d) => {
                    d.scenarios.splice(index, 1);
                  });
                  choose(0);
                }}
              >
                <Trash2 />
              </button>
            )}
          </div>
          <div className="pair">
            <Text
              label="Name"
              value={s.scenarioId}
              set={(v) =>
                edit((a) => {
                  a.scenarioId = v;
                })
              }
            />
            <label>
              Provenance
              <select
                value={s.provenance}
                onChange={(e) =>
                  edit((a) => {
                    a.provenance = e.target.value as Scenario['provenance'];
                  })
                }
              >
                <option value="representative_synthetic">Synthetic</option>
                <option value="measured_logger">Measured logger</option>
                <option value="stress_test">Stress test</option>
              </select>
            </label>
            <Num
              label="Sample interval"
              value={s.timestepSeconds}
              unit="s"
              set={(v) =>
                edit((a) => {
                  a.timestepSeconds = v;
                })
              }
            />
            <Num
              label="Pressure"
              value={s.pressurePa}
              unit="Pa"
              set={(v) =>
                edit((a) => {
                  a.pressurePa = v;
                })
              }
            />
          </div>
          <details>
            <summary>Weather · {s.weather.length} samples</summary>
            <small>CSV header or JSON fields in SI units</small>
            <code>timestamp,outdoorTempK,dewPointK,dniWm2,dhiWm2,windSpeedMs,windFromDeg</code>
            <input
              aria-label="Weather data"
              type="file"
              accept=".csv,.json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void weather(f);
              }}
            />
            {error && <ErrorLine message={error} />}
            <button
              onClick={() =>
                edit((a) => {
                  a.weather = [];
                })
              }
            >
              Clear samples
            </button>
          </details>
          <h3>Room conditions</h3>
          <select aria-label="Edit room" value={room} onChange={(e) => selectRoom(Number(e.target.value))}>
            {layout.zones.map((a, i) => (
              <option key={i} value={i}>
                {a.label}
              </option>
            ))}
          </select>
          <div className="pair">
            <Num
              label="Initial temperature"
              value={r.baselineTempK - 273.15}
              unit="°C"
              set={(v) =>
                change((d) => {
                  d.plan.layout.zones[room]!.baselineTempK = v + 273.15;
                })
              }
            />
            <Num
              label="Initial humidity"
              value={relativeHumidityFromTW(r.baselineTempK, r.baselineHumidityRatio, s.pressurePa) * 100}
              unit="%"
              set={(v) =>
                change((d) => {
                  d.plan.layout.zones[room]!.baselineHumidityRatio = humidityRatioFromTRH(
                    r.baselineTempK,
                    v / 100,
                    s.pressurePa,
                  );
                })
              }
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={spec?.prescribed ?? false}
              onChange={(e) => changeRoom({ prescribed: e.target.checked })}
            />
            Hold room conditions constant
          </label>
          {!spec?.prescribed && (
            <div className="pair">
              <Num
                label="Exterior conductance"
                value={spec?.exteriorUA_WK ?? 0}
                unit="W/K"
                set={(v) => changeRoom({ exteriorUA_WK: v })}
              />
              <Num
                label="Added heat capacity"
                value={spec?.extraHeatCapacityJK ?? 0}
                unit="J/K"
                set={(v) => changeRoom({ extraHeatCapacityJK: v })}
              />
            </div>
          )}
          <label>
            Spatial resolution
            <select
              value={env.cellSizeM ?? ''}
              onChange={(e) =>
                update((v) => {
                  v.cellSizeM = Number(e.target.value) || undefined;
                })
              }
            >
              <option value="">One cell per room</option>
              {[4, 2, 1].map((v) => (
                <option key={v} value={v}>
                  {v} m grid
                </option>
              ))}
            </select>
          </label>
          <h3>Equipment & openings</h3>
          <small>New devices use assumed ratings. Edit values in SI units before checking.</small>
          <div className="row">
            <select value={kind} aria-label="Device type" onChange={(e) => setKind(e.target.value as Kind)}>
              {Object.entries(types).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
            <button
              onClick={() =>
                update((e) => {
                  const b = bounds(r.polygonM);
                  const data = {
                    zoneId: r.zoneId,
                    id: uid(kind),
                    xM: b.left + b.w / 2,
                    yM: kind === 'openings' ? b.top : b.bottom + b.h / 2,
                    ...defaults[kind],
                  };
                  (e[kind] as unknown[]).push(data);
                })
              }
            >
              <Plus />
              Add
            </button>
          </div>
          {(Object.keys(types) as Kind[]).flatMap((k) =>
            env[k].map((a, i) =>
              a.zoneId !== r.zoneId ? null : (
                <details key={a.id}>
                  <summary>
                    {types[k]} · {a.id}
                  </summary>
                  <div className="pair">
                    {Object.entries(a).map(([key, value]) =>
                      typeof value === 'number' ? (
                        <Num
                          key={key}
                          label={key}
                          value={value}
                          set={(v) =>
                            update((e) => {
                              Object.assign(e[k][i]!, { [key]: v });
                            })
                          }
                        />
                      ) : null,
                    )}
                  </div>
                  {k === 'openings' && (
                    <label>
                      Connect to
                      <select
                        value={env.openings[i]!.toZoneId ?? ''}
                        onChange={(ev) =>
                          update((e) => {
                            e.openings[i]!.toZoneId = ev.target.value || undefined;
                          })
                        }
                      >
                        <option value="">Outside</option>
                        {layout.zones
                          .filter((z) => z.zoneId !== r.zoneId)
                          .map((z) => (
                            <option key={z.zoneId} value={z.zoneId}>
                              {z.label}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <button
                    onClick={() =>
                      update((e) => {
                        e[k].splice(i, 1);
                      })
                    }
                  >
                    Remove
                  </button>
                </details>
              ),
            ),
          )}
          <Advanced
            env={env}
            scenario={s}
            save={(v, a) =>
              change((d) => {
                d.plan.layout.environment = v;
                d.scenarios[index] = a;
              })
            }
          />
        </section>
        <section className="sheet">
          <Chart draft={draft} index={index} />
        </section>
      </div>
      <details className="sheet lab">
        <summary>Environmental twin · separate synthetic gallery</summary>
        <Lab />
      </details>
    </>
  );
}
function Lab() {
  const [open, set] = useState(false);
  return open ? <Twin /> : <button onClick={() => set(true)}>Open physics lab</button>;
}
