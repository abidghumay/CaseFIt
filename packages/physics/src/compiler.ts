import {
  CaseFitError,
  PHYSICS_ENGINE_VERSION,
  RoomLayoutSchema,
  achToPerSecond,
  computeCanonicalHash,
  type DisplayCase,
  type Point2D,
  type RoomLayout,
  type ZoneGeometry,
} from '@casefit/contracts';

export interface CompiledZone {
  zoneId: string;
  floorAreaM2: number;
  volumeM3: number;
  baselineTempK: number;
  baselineHumidityRatio: number;
}

export interface CompiledCase {
  caseId: string;
  zoneId: string;
  volumeM3: number;
  uaWK: number;
  leakagePerSecond: number;
  thermalMassJK: number;
  sorbentBufferFactor: number;
}

export interface PhysicsModel {
  modelVersion: string;
  inputHash: string;
  zones: CompiledZone[];
  cases: CompiledCase[];
}

function polygonAreaM2(polygon: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const p1 = polygon[i]!;
    const p2 = polygon[(i + 1) % polygon.length]!;
    area += p1.xM * p2.yM - p2.xM * p1.yM;
  }
  return Math.abs(area) * 0.5;
}

function compileZone(zone: ZoneGeometry): CompiledZone {
  const floorAreaM2 = polygonAreaM2(zone.polygonM);
  if (!Number.isFinite(floorAreaM2) || floorAreaM2 <= 0) {
    throw new CaseFitError('INVALID_INPUT', `Zone ${zone.zoneId} has non-positive floor area`);
  }
  return {
    zoneId: zone.zoneId,
    floorAreaM2,
    volumeM3: floorAreaM2 * zone.ceilingHeightM,
    baselineTempK: zone.baselineTempK,
    baselineHumidityRatio: zone.baselineHumidityRatio,
  };
}

function compileCase(c: DisplayCase): CompiledCase {
  return {
    caseId: c.caseId,
    zoneId: c.zoneId,
    volumeM3: c.volumeM3,
    uaWK: c.uaWK,
    leakagePerSecond: achToPerSecond(c.leakageAch),
    thermalMassJK: c.thermalMassJK,
    sorbentBufferFactor: c.sorbentBufferFactor ?? 0,
  };
}

/**
 * Compile a RoomLayout into a normalized SI PhysicsModel.
 * Pure function: no Jira or lender-clause dependencies.
 */
export function compile(layout: RoomLayout): PhysicsModel {
  const parsed = RoomLayoutSchema.safeParse(layout);
  if (!parsed.success) {
    throw new CaseFitError('INVALID_INPUT', 'Invalid room layout for physics compilation', {
      issues: parsed.error.issues,
    });
  }

  return {
    modelVersion: PHYSICS_ENGINE_VERSION,
    inputHash: computeCanonicalHash(parsed.data),
    zones: parsed.data.zones.map(compileZone),
    cases: parsed.data.cases.map(compileCase),
  };
}
