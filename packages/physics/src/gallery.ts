import { createSharedIntegrationFixture } from '@casefit/contracts';
import { compile, ENGINE_VERSION } from './compiler.js';
import { airflowSnapshot } from './cfd.js';
import { humidityRatioFromTRH as ratio } from './psychrometrics.js';
import type { PhysicalScenario, PhysicalLayout } from './inputs.js';

// Separate synthetic engineering demo. No lender or evidence records are changed.
export function galleryInputs(position: 'A' | 'B', open: boolean, outage = false) {
  const base = createSharedIntegrationFixture().plan.layout;
  const room = base.zones[0]!;
  const zoneId = room.zoneId,
    caseId = 'case-a';
  const start = '2026-12-14T00:00:00Z';
  // Keep synthetic inputs identical across engines with different libm implementations.
  const rounded = (v: number) => Number(v.toFixed(10));
  const weather = Array.from({ length: 25 }, (_, hour) => {
    const daylight = hour > 0 && hour < 11 ? rounded(Math.sin((Math.PI * hour) / 11)) : 0;
    return {
      timestamp: new Date(Date.parse(start) + hour * 3600000).toISOString(),
      outdoorTempK: 293.15 + 7 * daylight,
      dewPointK: 289.15,
      dniWm2: 520 * daylight,
      dhiWm2: 75 * daylight,
      windSpeedMs: 0,
    };
  });
  const port = { zoneId, sillM: 0.5, heightM: 1, widthM: 2, discharge: 0.62, leakageAreaM2: 0 };
  const visiting = [{ startS: 3 * 3600, endS: 11 * 3600, fraction: 1 }];
  const layout: PhysicalLayout = {
    ...base,
    layoutId: 'airflow-demo',
    zones: [{ ...room, baselineHumidityRatio: rounded(ratio(293.15, 0.5)) }],
    cases: [base.cases[0]!],
    objects: base.objects.map((obj) => ({ ...obj, assignedCaseId: caseId })),
    environment: {
      cellSizeM: 2,
      mixingKgPerM2S: 0.009,
      assumptions: [
        'Synthetic gallery. No measured operating envelope.',
        'Local recirculation and prescribed supply. External plant power excluded.',
      ],
      rooms: [{ zoneId, exteriorUA_WK: 90, extraHeatCapacityJK: 3e6 }],
      placements: [{ caseId, xM: 6, yM: position === 'A' ? 4 : 1.5, widthM: 1.4, depthM: 1, heightM: 1.2 }],
      vents: [
        {
          zoneId,
          id: 'west',
          xM: 0,
          yM: 4,
          direction: 'supply',
          kgDryPerS: 0.192,
          baseM: 0.5,
          widthM: 2,
          heightM: 1,
          supplyTempK: 293.15,
          supplyHumidityRatio: rounded(ratio(293.15, 0.5)),
        },
      ],
      openings: [
        {
          ...port,
          id: 'east',
          xM: 12,
          yM: 4,
          normalDeg: 0,
          openFraction: 1,
          visibleTransmittance: 0,
          solarGainFraction: 0,
          diffuseFactor: 0,
        },
        {
          ...port,
          id: 'north',
          xM: 9,
          yM: 8,
          normalDeg: 90,
          openFraction: open ? 1 : 0,
          visibleTransmittance: 0.55,
          solarGainFraction: 0.4,
          diffuseFactor: 0.02,
        },
      ],
      equipment: [
        {
          zoneId,
          id: 'unit',
          xM: 7,
          yM: 5,
          setpointK: 293.15,
          rhSetpoint: 0.5,
          coolingW: 3000,
          heatingW: 1800,
          dryAirKgS: 0.55,
          maxDeltaK: 10,
          moistureKgS: 0.0007,
          fanW: 45,
          cop: 3,
          schedule: outage
            ? [
                { startS: 0, endS: 5 * 3600, fraction: 1 },
                { startS: 9 * 3600, endS: 86400, fraction: 1 },
              ]
            : undefined,
        },
      ],
      sources: [
        { zoneId, id: 'visitors', xM: 5, yM: 3, sensibleW: 640, moistureKgS: 0.00012, schedule: visiting },
      ],
      lights: [
        { zoneId, id: 'spot', xM: 6, yM: 4, heightM: 3.2, powerW: 42, intensityCd: 360, schedule: visiting },
      ],
      site: { latitude: 23.81, longitude: 90.41, northDeg: 90, beamLmW: 95, diffuseLmW: 115 },
    },
  };
  const scenario: PhysicalScenario = {
    scenarioId: 'gallery-day',
    provenance: 'representative_synthetic',
    weather,
    modelVersion: ENGINE_VERSION,
    seed: 0,
    unsupportedConditions: [],
    timestepSeconds: 900,
    startUtc: start,
    initialCases: [{ caseId, tempK: 293.15, humidityRatio: rounded(ratio(293.15, 0.48)) }],
  };
  return { layout, scenario };
}

export function gallery(position: 'A' | 'B', open: boolean, outage = false) {
  const { layout, scenario } = galleryInputs(position, open, outage);
  const model = compile(layout);
  const snapshot = airflowSnapshot(model, scenario, {
    candidateId: position,
    revision: 1,
    planeM: 1,
    effectiveViscosityM2S: 0.02,
  });
  return { model, scenario, snapshot };
}
