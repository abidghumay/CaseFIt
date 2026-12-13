import { useMemo, useState } from 'react';
import { createSharedIntegrationFixture } from '@casefit/contracts';
import { compile, humidityRatioFromTRH, simulate } from '@casefit/physics';

// A controlled experiment, independent of the spatial gallery above.
export function CaseExperiment() {
  const [leak, setLeak] = useState(0.3);
  const [ambient, setAmbient] = useState(65);
  const experiment = useMemo(() => {
    const { layout } = createSharedIntegrationFixture().plan;
    const first = layout.cases[0]!;
    const T = 293.15;
    const model = compile({
      ...layout,
      objects: [],
      cases: [{ ...first, leakageAch: leak / 24 }],
      zones: layout.zones.map((z) => ({
        ...z,
        baselineTempK: T,
        baselineHumidityRatio: humidityRatioFromTRH(T, ambient / 100),
      })),
      environment: { rooms: [{ zoneId: first.zoneId, prescribed: true }] },
    });
    const result = simulate(
      model,
      {
        scenarioId: 'constant-room',
        provenance: 'representative_synthetic',
        weather: [],
        modelVersion: model.modelVersion,
        timestepSeconds: 60,
        seed: 0,
        unsupportedConditions: [],
        initialCases: [{ caseId: first.caseId, tempK: T, humidityRatio: humidityRatioFromTRH(T, 0.5) }],
      },
      { mode: 'stress_test', steps: 96 * 60 + 1 },
    );
    const rh = result.cases[first.caseId]!.rhFraction;
    const minute = rh.findIndex((value) => value > 0.55);
    return { rh, minute };
  }, [ambient, leak]);
  const { rh, minute } = experiment;
  const y = (r: number) => 150 - (r - 0.5) * 440;
  const x = (m: number) => 44 + (m / 5760) * 548;
  return (
    <section className="cf-panel cf-experiment">
      <div className="cf-row">
        <h3>What a one-day preview can miss</h3>
        <small>Separate experiment · 20 °C throughout</small>
      </div>
      <div className="cf-controls">
        <label>
          Room humidity · {ambient}% RH
          <input
            aria-label="Room humidity"
            type="range"
            value={ambient}
            min="50"
            max="80"
            onChange={(e) => setAmbient(+e.target.value)}
          />
        </label>
        <label>
          Air exchanges per day · {leak.toFixed(2)}
          <input
            aria-label="Air exchanges per day"
            type="range"
            value={leak}
            min="0"
            max="1.5"
            step=".05"
            onChange={(e) => setLeak(+e.target.value)}
          />
        </label>
      </div>
      <svg role="img" aria-label="Simulated case relative humidity over four days" viewBox="0 0 610 180">
        <rect x="44" y="8" width="137" height="142" fill="#e8f5f3" />
        <text x="52" y="24" fontSize="12" fill="#145952">
          24 h preview
        </text>
        {[0.5, 0.55, 0.6, 0.7, 0.8].map((v) => (
          <g key={v}>
            <path
              d={'M44 ' + y(v) + 'H592'}
              stroke={v === 0.55 ? '#b65130' : '#ccd8d8'}
              strokeDasharray={v === 0.55 ? '5 3' : '2 2'}
            />
            <text x="2" y={y(v) + 4} fill={v === 0.55 ? '#994426' : '#435660'} fontSize="12">
              {Math.round(v * 100)}%
            </text>
          </g>
        ))}
        {[0, 24, 48, 72, 96].map((h) => (
          <text key={h} x={x(h * 60)} y="169" textAnchor="middle" fontSize="12" fill="#435660">
            {h} h
          </text>
        ))}
        <polyline
          fill="none"
          stroke="#11756b"
          strokeWidth="2.6"
          points={Array.from({ length: 385 }, (_, i) => x(i * 15) + ',' + y(rh[i * 15]!)).join(' ')}
        />
        {minute >= 0 && <circle cx={x(minute)} cy={y(rh[minute]!)} r="5" stroke="white" fill="#b65130" />}
      </svg>
      <div className="cf-row">
        <span>
          24 h · <b>{(rh[1440]! * 100).toFixed(2)}%</b>
        </span>
        <span>
          96 h · <b>{(rh[5760]! * 100).toFixed(2)}%</b>
        </span>
        <strong>
          {minute < 0
            ? 'No crossing in 96 h'
            : 'First sample above 55% at ' + Math.floor(minute / 60) + ' h ' + (minute % 60) + ' min'}
        </strong>
      </div>
      <p>
        Unbuffered case starting at 50% RH in a fixed room. The dashed line is an illustrative threshold. This
        synthetic run is independent of the gallery controls.
      </p>
    </section>
  );
}
