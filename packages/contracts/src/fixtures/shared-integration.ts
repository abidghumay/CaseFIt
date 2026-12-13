import type { CaseEvidence, ClauseVersion, PlanRevision } from '../types.js';
import { cmToMeters, rhPercentToFraction } from '../units.js';
import { SCHEMA_VERSION } from '../version.js';

export interface SharedFixtureBundle {
  plan: PlanRevision;
  clauses: ClauseVersion[];
  evidence: CaseEvidence[];
}

const EXHIBITION_INTERVAL = {
  start: '2027-01-15T00:00:00.000Z',
  end: '2027-04-15T00:00:00.000Z',
};

/**
 * Mandatory cross-track integration fixture (Blueprint p. 18, synthetic inputs only).
 *
 * Mounted object: 85 x 45 cm straight-in opening; RH 48-55%.
 * Case A: 40-42% RH (opening not needed to establish RH failure).
 * Case B: 75 x 55 cm opening, 50-53% RH.
 * Case C: 90 x 60 cm opening, 50-53% RH.
 */
export function createSharedIntegrationFixture(): SharedFixtureBundle {
  const plan: PlanRevision = {
    projectId: 'EXH-2027',
    planId: 'plan-shared-p18',
    revision: 1,
    author: 'registrar.demo',
    linkedIssueId: 'EXH-101',
    schemaVersion: SCHEMA_VERSION,
    interval: EXHIBITION_INTERVAL,
    layout: {
      layoutId: 'layout-shared-p18',
      venueName: 'Gallery 1 (Synthetic Fixture)',
      zones: [
        {
          zoneId: 'zone-1',
          label: 'Main Gallery',
          polygonM: [
            { xM: 0, yM: 0 },
            { xM: 12, yM: 0 },
            { xM: 12, yM: 8 },
            { xM: 0, yM: 8 },
          ],
          ceilingHeightM: 4.0,
          baselineTempK: 293.15, // 20 C
          baselineHumidityRatio: 0.0073,
        },
      ],
      cases: [
        {
          caseId: 'case-a',
          label: 'Case A',
          zoneId: 'zone-1',
          interiorDimensionsM: { widthM: 1.2, heightM: 1.0, depthM: 0.8 },
          volumeM3: 0.96,
          uaWK: 1.5,
          leakageAch: 0.2,
          thermalMassJK: 15000,
          maxLoadKg: 80,
          configurationId: 'cfg-a-v1',
          evidenceIds: ['ev-a-rh-v1'],
        },
        {
          caseId: 'case-b',
          label: 'Case B',
          zoneId: 'zone-1',
          interiorDimensionsM: { widthM: 1.2, heightM: 1.0, depthM: 0.8 },
          volumeM3: 0.96,
          uaWK: 1.5,
          leakageAch: 0.15,
          thermalMassJK: 15000,
          maxLoadKg: 80,
          configurationId: 'cfg-b-v1',
          evidenceIds: ['ev-b-open-v1', 'ev-b-rh-v1'],
        },
        {
          caseId: 'case-c',
          label: 'Case C',
          zoneId: 'zone-1',
          interiorDimensionsM: { widthM: 1.2, heightM: 1.0, depthM: 0.8 },
          volumeM3: 0.96,
          uaWK: 1.5,
          leakageAch: 0.15,
          thermalMassJK: 15000,
          maxLoadKg: 80,
          configurationId: 'cfg-c-v1',
          evidenceIds: ['ev-c-open-v1', 'ev-c-rh-v1'],
        },
      ],
      objects: [
        {
          objectId: 'obj-mounted-1',
          collectionsRecordId: 'COL-2026-0042',
          label: 'Mounted Object (85 x 45 cm)',
          mountedDimensionsM: {
            widthM: cmToMeters(85),
            heightM: cmToMeters(45),
            depthM: cmToMeters(12),
          },
          requiredClearOpeningM: {
            widthM: cmToMeters(85),
            heightM: cmToMeters(45),
          },
          allowedOrientation: 'straight_in_fixed',
          weightKg: 14,
          displayInterval: EXHIBITION_INTERVAL,
        },
      ],
    },
  };

  const clauses: ClauseVersion[] = [
    {
      clauseId: 'clause-rh-1',
      version: 1,
      objectId: 'obj-mounted-1',
      metric: 'relative_humidity',
      bounds: {
        min: rhPercentToFraction(48),
        max: rhPercentToFraction(55),
      },
      units: 'fraction',
      effectiveDates: EXHIBITION_INTERVAL,
      source: {
        sourceDocumentId: 'LOAN-AGREEMENT-0042',
        sourceRevision: 'src-rev-1',
        page: 3,
        locator: 'Section 4.2 Environmental Limits',
      },
      verifier: 'registrar.demo',
      state: 'verified',
    },
    {
      clauseId: 'clause-open-1',
      version: 1,
      objectId: 'obj-mounted-1',
      metric: 'clear_opening',
      bounds: {
        min: cmToMeters(85),
        max: Number.MAX_SAFE_INTEGER,
      },
      units: 'm',
      effectiveDates: EXHIBITION_INTERVAL,
      source: {
        sourceDocumentId: 'LOAN-AGREEMENT-0042',
        sourceRevision: 'src-rev-1',
        page: 4,
        locator: 'Section 5.1 Installation Access',
      },
      verifier: 'conservator.demo',
      state: 'verified',
    },
  ];

  const evidence: CaseEvidence[] = [
    {
      evidenceId: 'ev-a-rh-v1',
      caseId: 'case-a',
      version: 1,
      metric: 'relative_humidity',
      kind: 'accepted_envelope',
      range: { min: rhPercentToFraction(40), max: rhPercentToFraction(42) },
      units: 'fraction',
      timeCoverage: EXHIBITION_INTERVAL,
      configurationId: 'cfg-a-v1',
      revisionId: 'rh-env-a-r1',
    },
    {
      evidenceId: 'ev-b-open-v1',
      caseId: 'case-b',
      version: 1,
      metric: 'clear_opening',
      kind: 'opening_measurement',
      measuredClearOpeningM: { widthM: cmToMeters(75), heightM: cmToMeters(55) },
      units: 'm',
      timeCoverage: EXHIBITION_INTERVAL,
      configurationId: 'cfg-b-v1',
      revisionId: 'open-b-r1',
    },
    {
      evidenceId: 'ev-b-rh-v1',
      caseId: 'case-b',
      version: 1,
      metric: 'relative_humidity',
      kind: 'accepted_envelope',
      range: { min: rhPercentToFraction(50), max: rhPercentToFraction(53) },
      units: 'fraction',
      timeCoverage: EXHIBITION_INTERVAL,
      configurationId: 'cfg-b-v1',
      revisionId: 'rh-env-b-r1',
    },
    {
      evidenceId: 'ev-c-open-v1',
      caseId: 'case-c',
      version: 1,
      metric: 'clear_opening',
      kind: 'opening_measurement',
      measuredClearOpeningM: { widthM: cmToMeters(90), heightM: cmToMeters(60) },
      units: 'm',
      timeCoverage: EXHIBITION_INTERVAL,
      configurationId: 'cfg-c-v1',
      revisionId: 'open-c-r1',
    },
    {
      evidenceId: 'ev-c-rh-v1',
      caseId: 'case-c',
      version: 1,
      metric: 'relative_humidity',
      kind: 'accepted_envelope',
      range: { min: rhPercentToFraction(50), max: rhPercentToFraction(53) },
      units: 'fraction',
      timeCoverage: EXHIBITION_INTERVAL,
      configurationId: 'cfg-c-v1',
      revisionId: 'rh-env-c-r1',
    },
  ];

  return { plan, clauses, evidence };
}
