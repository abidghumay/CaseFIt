export type ErrorCode =
  | 'INVALID_INPUT'
  | 'DUPLICATE_ID'
  | 'INVALID_RANGE'
  | 'INVALID_DATE_INTERVAL'
  | 'MISSING_REFERENCE'
  | 'NONFINITE_VALUE'
  | 'IMPOSSIBLE_PLACEMENT'
  | 'UNSUPPORTED_PHYSICS_STATE'
  | 'STALE_REVISION'
  | 'UNAUTHORIZED';

export class CaseFitError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'CaseFitError';
    this.code = code;
    this.details = details;
  }
}

export interface TimeInterval {
  /** ISO-8601 UTC timestamp */
  start: string;
  /** ISO-8601 UTC timestamp */
  end: string;
}

export interface NumericRange {
  min: number;
  max: number;
}

export type InsertionOrientation = 'straight_in_fixed' | 'rotatable_90' | 'any';

export interface Dimensions2D {
  /** Width in meters (SI) */
  widthM: number;
  /** Height in meters (SI) */
  heightM: number;
}

export interface Dimensions3D extends Dimensions2D {
  /** Depth in meters (SI) */
  depthM: number;
}

export interface ExhibitionObject {
  objectId: string;
  collectionsRecordId: string;
  label: string;
  /** Mounted dimensions in meters (SI) */
  mountedDimensionsM: Dimensions3D;
  /** Required clear opening in meters (SI) for installation access */
  requiredClearOpeningM: Dimensions2D;
  allowedOrientation: InsertionOrientation;
  weightKg: number;
  displayInterval: TimeInterval;
  assignedCaseId?: string;
  pinned?: boolean;
}

export interface DisplayCase {
  caseId: string;
  label: string;
  zoneId: string;
  /** Interior usable dimensions in meters (SI) */
  interiorDimensionsM: Dimensions3D;
  /** Interior air volume in m^3 */
  volumeM3: number;
  /** Overall heat transfer coefficient * area (W/K) */
  uaWK: number;
  /** Air changes per hour (h^-1); normalized to s^-1 in physics */
  leakageAch: number;
  /** Thermal mass (J/K) */
  thermalMassJK: number;
  maxLoadKg: number;
  /** Sorbent buffer factor B (dimensionless) if calibrated */
  sorbentBufferFactor?: number;
  configurationId: string;
  evidenceIds: string[];
}

export interface Point2D {
  xM: number;
  yM: number;
}

export interface ZoneGeometry {
  zoneId: string;
  label: string;
  polygonM: Point2D[];
  ceilingHeightM: number;
  /** Target or baseline temperature in Kelvin (SI) */
  baselineTempK: number;
  /** Target or baseline humidity ratio (kg water / kg dry air) */
  baselineHumidityRatio: number;
}

export interface RoomLayout {
  layoutId: string;
  venueName: string;
  zones: ZoneGeometry[];
  cases: DisplayCase[];
  objects: ExhibitionObject[];
}

export interface PlanRevision {
  projectId: string;
  planId: string;
  revision: number;
  parentRevision?: number;
  author: string;
  layout: RoomLayout;
  interval: TimeInterval;
  /** Existing Jira installation task key/ID — never create a duplicate */
  linkedIssueId: string;
  schemaVersion: string;
}

export type ClauseMetric =
  | 'relative_humidity'
  | 'temperature'
  | 'illuminance_lux'
  | 'lux_hours'
  | 'temperature_change_24h'
  | 'rh_change_24h'
  | 'uv_per_lumen'
  | 'clear_opening';

export type ClauseState = 'proposed' | 'verified' | 'rejected' | 'superseded';

export interface ClauseSourceLocator {
  sourceDocumentId: string;
  sourceRevision: string;
  page?: number;
  locator?: string;
}

export interface ClauseVersion {
  clauseId: string;
  version: number;
  objectId: string;
  metric: ClauseMetric;
  /** Bounds in SI or canonical fraction (e.g. RH as 0..1 fraction, T in K, opening in m) */
  bounds: NumericRange;
  /** Both dimensions in the mounted orientation. Legacy scalar bounds apply to width. */
  requiredClearOpeningM?: Dimensions2D;
  /** Original/canonical unit tag for auditability */
  units: string;
  effectiveDates: TimeInterval;
  source: ClauseSourceLocator;
  verifier?: string;
  state: ClauseState;
  exceptions?: string;
}

export type EvidenceKind =
  | 'observation'
  | 'accepted_envelope'
  | 'setpoint_capability'
  | 'opening_measurement';

export interface CaseEvidence {
  evidenceId: string;
  caseId: string;
  version: number;
  metric: ClauseMetric;
  kind: EvidenceKind;
  /** Measured or accepted envelope in canonical units (RH 0..1, opening in m, etc.) */
  range?: NumericRange;
  /** Measured clear opening in meters (SI) when kind === 'opening_measurement' */
  measuredClearOpeningM?: Dimensions2D;
  units: string;
  timeCoverage: TimeInterval;
  uncertainty?: number;
  configurationId: string;
  /** Loading/object IDs for which this evidence was established */
  applicableObjectIds?: string[];
  revisionId: string;
}

export interface WeatherSample {
  timestamp: string;
  outdoorTempK: number;
  dewPointK: number;
  dniWm2: number;
  dhiWm2: number;
  windSpeedMs: number;
}

export interface RunScenario {
  startUtc?: string;
  pressurePa?: number;
  initialCases?: Array<{ caseId: string; tempK: number; humidityRatio: number }>;
  scenarioId: string;
  provenance: 'measured_logger' | 'representative_synthetic' | 'stress_test';
  weather: WeatherSample[];
  modelVersion: string;
  timestepSeconds: number;
  seed: number;
  unsupportedConditions: string[];
}

export type CheckStatus =
  | 'meets_checked_conditions'
  | 'conflicts_with_checked_conditions'
  | 'needs_evidence_indeterminate';

export interface ClauseCheckFinding {
  clauseId: string;
  clauseVersion: number;
  objectId: string;
  caseId?: string;
  metric: ClauseMetric;
  status: CheckStatus;
  reasons: string[];
  evidenceVersions: string[];
}

export interface ScenarioCheck {
  scenarioId: string;
  provenance: RunScenario['provenance'];
  inputHash: string;
  modelVersion: string;
  startUtc: string | null;
  completedS: number;
  electricalJ: number | null;
  ranges: Record<string, { rh: NumericRange; temperatureK: NumericRange }>;
  status: CheckStatus;
  findings: ClauseCheckFinding[];
  unknowns: string[];
}

export interface ValidationReport {
  scope: 'evidence_only' | 'simulation';
  scenarios: ScenarioCheck[];
  overallStatus: CheckStatus;
  revision: number;
  validationHash: string;
  validatorVersion: string;
  findings: ClauseCheckFinding[];
  /** Explicit list of missing/stale/unsupported items */
  unknowns: string[];
}

export type SearchStatus = 'exact_complete' | 'bounded_complete' | 'truncated' | 'infeasible';

export interface Candidate {
  candidateId: string;
  assignments: Record<string, string>; // objectId -> caseId
  validation: ValidationReport;
  objectiveScores: {
    installationCost: number;
    /** Worst modeled scenario. Null when total electricity is unavailable. */
    operatingEnergyJ: number | null;
    layoutDeviation: number;
    conservationMargin: number;
  };
  movesFromBase: number;
  reasons: string[];
}

export interface OptimizationResult {
  /** Search status describes the assignment search. Verification may still be incomplete. */
  verification: 'evidence_only' | 'complete' | 'incomplete';
  searchStatus: SearchStatus;
  provedOptimalMoves: boolean;
  candidates: Candidate[];
  diagnostics: {
    /** Attempted assignments including pruned branches. */
    exploredStates: number;
    simulations: number;
    simulationReuses: number;
    prunedStates: number;
    budgetMs: number;
    elapsedMs: number;
    engineVersion: string;
    rejectedReasons: string[];
  };
}

export type ReviewDecision = 'approved' | 'changes_requested' | 'rejected';
export type PublicationState = 'pending' | 'sent' | 'failed' | 'stale';

export interface ReviewPublication {
  reviewId: string;
  reviewer: string;
  timestamp: string;
  checkFingerprint: string;
  decision: ReviewDecision;
  issueId: string;
  state: PublicationState;
  idempotencyMarker: string;
}
