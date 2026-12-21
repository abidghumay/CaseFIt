import {
  canonicalUnits,
  type ClauseMetric,
  type ClauseVersion,
  type ExhibitionObject,
} from '@casefit/contracts';

export const librarySource = 'British Library · General conditions';
export const libraryUrl = 'https://www.bl.uk/about/governance/borrow-for-exhibitions';
const limits: [ClauseMetric, number, number][] = [
  ['relative_humidity', 0.45, 0.55],
  ['temperature', 291.15, 294.15],
  ['temperature_change_24h', 0, 2],
  ['rh_change_24h', 0, 0.05],
  ['illuminance_lux', 0, 50],
  ['uv_per_lumen', 0, 0],
];

// Real plans always receive proposals. Keep object-specific contract limits alongside them.
export function libraryProposals(
  object: ExhibitionObject,
  existing: ClauseVersion[],
  id: () => string,
): ClauseVersion[] {
  return limits
    .filter(
      ([metric]) =>
        !existing.some(
          (c) =>
            c.objectId === object.objectId &&
            c.source.sourceDocumentId === librarySource &&
            c.metric === metric &&
            c.state !== 'rejected' &&
            c.state !== 'superseded',
        ),
    )
    .map(([metric, min, max]) => ({
      clauseId: id(),
      version: 1,
      objectId: object.objectId,
      state: 'proposed',
      effectiveDates: { ...object.displayInterval },
      metric,
      bounds: { min, max },
      units: canonicalUnits[metric],
      source: {
        sourceDocumentId: librarySource,
        sourceRevision: 'General display limits v1',
        locator: '§6.5 Environment and display',
      },
    }));
}
