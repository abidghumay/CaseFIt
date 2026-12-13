import {
  computeCanonicalHash,
  type NumericRange,
  type RunScenario,
} from '@casefit/contracts';
import type { PhysicsModel } from './compiler.js';
import { relativeHumidityFromTW } from './psychrometrics.js';

export interface SimulationOptions {
  mode: 'interactive_preview' | 'full_assessment' | 'stress_test';
  steps?: number;
}

export interface CaseTimeSeries {
  caseId: string;
  tempK: Float64Array;
  humidityRatio: Float64Array;
  rhFraction: Float64Array;
  rhRange: NumericRange;
  tempRangeK: NumericRange;
  supersaturationDetected: boolean;
}

export interface SimulationResult {
  inputHash: string;
  modelVersion: string;
  scenarioId: string;
  provenance: RunScenario['provenance'];
  mode: SimulationOptions['mode'];
  units: {
    temperature: 'K';
    humidityRatio: 'kg/kg';
    relativeHumidity: 'fraction';
    time: 's';
  };
  timestampsS: Float64Array;
  cases: Record<string, CaseTimeSeries>;
  validityFlags: {
    indeterminate: boolean;
    reasons: string[];
  };
}

/**
 * Simulate coupled zone/case thermal & moisture response.
 * Skeleton uses exact exponential update for isolated linear case moisture response:
 *   dw/dt = (ACH / [3600 * (1 + B)]) * (w_room - w_case)
 * Member 1 will expand this with full multizone RK2, HVAC enthalpy capacity, solar & lux-hours.
 */
export function simulate(
  model: PhysicsModel,
  scenario: RunScenario,
  options: SimulationOptions,
): SimulationResult {
  const steps = Math.max(2, options.steps ?? 24);
  const dt = scenario.timestepSeconds;
  const timestampsS = new Float64Array(steps);
  for (let i = 0; i < steps; i++) {
    timestampsS[i] = i * dt;
  }

  const zoneMap = new Map(model.zones.map((z) => [z.zoneId, z]));
  const cases: Record<string, CaseTimeSeries> = {};
  const validityReasons = [...scenario.unsupportedConditions];
  let indeterminate = scenario.unsupportedConditions.length > 0;

  for (const c of model.cases) {
    const zone = zoneMap.get(c.zoneId);
    if (!zone) {
      indeterminate = true;
      validityReasons.push(`Missing zone ${c.zoneId} for case ${c.caseId}`);
      continue;
    }

    const tempK = new Float64Array(steps);
    const humidityRatio = new Float64Array(steps);
    const rhFraction = new Float64Array(steps);

    let w = zone.baselineHumidityRatio;
    const t = zone.baselineTempK;
    const tauMoistureInv = c.leakagePerSecond / (1 + c.sorbentBufferFactor);

    let minRh = Number.POSITIVE_INFINITY;
    let maxRh = Number.NEGATIVE_INFINITY;
    let minT = Number.POSITIVE_INFINITY;
    let maxT = Number.NEGATIVE_INFINITY;
    let supersaturationDetected = false;

    for (let i = 0; i < steps; i++) {
      if (i > 0 && tauMoistureInv > 0) {
        const decay = Math.exp(-tauMoistureInv * dt);
        w = zone.baselineHumidityRatio + (w - zone.baselineHumidityRatio) * decay;
      }
      const rh = relativeHumidityFromTW(t, w);
      if (rh > 1.0) {
        supersaturationDetected = true;
        indeterminate = true;
        validityReasons.push(`Supersaturation risk in case ${c.caseId} at step ${i}`);
      }

      tempK[i] = t;
      humidityRatio[i] = w;
      rhFraction[i] = rh;

      if (rh < minRh) minRh = rh;
      if (rh > maxRh) maxRh = rh;
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }

    cases[c.caseId] = {
      caseId: c.caseId,
      tempK,
      humidityRatio,
      rhFraction,
      rhRange: { min: minRh, max: maxRh },
      tempRangeK: { min: minT, max: maxT },
      supersaturationDetected,
    };
  }

  return {
    inputHash: computeCanonicalHash({ modelHash: model.inputHash, scenario, options }),
    modelVersion: model.modelVersion,
    scenarioId: scenario.scenarioId,
    provenance: scenario.provenance,
    mode: options.mode,
    units: {
      temperature: 'K',
      humidityRatio: 'kg/kg',
      relativeHumidity: 'fraction',
      time: 's',
    },
    timestampsS,
    cases,
    validityFlags: {
      indeterminate,
      reasons: validityReasons,
    },
  };
}
