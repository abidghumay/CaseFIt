import {
  rhPercentToFraction,
  type ClauseVersion,
  type TimeInterval,
  type ValidationReport,
} from '@casefit/contracts';

export interface ExtractionRequest {
  sourceDocumentId: string;
  sourceRevision: string;
  objectId: string;
  effectiveDates: TimeInterval;
  rawText: string;
}

/**
 * Deterministic fallback/stub clause extractor that works without AI credits.
 * Member 2 will add the structured LLM/Rovo extraction adapter here.
 * All proposed clauses have state: 'proposed' — human verification is mandatory.
 */
export function proposeClausesFromText(req: ExtractionRequest): ClauseVersion[] {
  const proposed: ClauseVersion[] = [];
  const rhMatch = req.rawText.match(/(\d{2})\s*[–-]\s*(\d{2})\s*%\s*RH/i);
  if (rhMatch) {
    const minPct = Number(rhMatch[1]);
    const maxPct = Number(rhMatch[2]);
    proposed.push({
      clauseId: `proposed-rh-${req.objectId}`,
      version: 1,
      objectId: req.objectId,
      metric: 'relative_humidity',
      bounds: {
        min: rhPercentToFraction(minPct),
        max: rhPercentToFraction(maxPct),
      },
      units: 'fraction',
      effectiveDates: req.effectiveDates,
      source: {
        sourceDocumentId: req.sourceDocumentId,
        sourceRevision: req.sourceRevision,
        locator: 'Extracted RH range',
      },
      state: 'proposed',
    });
  }
  return proposed;
}

/**
 * Template-based explanation generator that works without AI credits.
 */
export function explainValidationReport(report: ValidationReport): string[] {
  const lines: string[] = [`Overall status: ${report.overallStatus}`];
  for (const finding of report.findings) {
    lines.push(
      `[${finding.status}] ${finding.clauseId} (${finding.metric}) -> ${finding.reasons.join('; ')}`,
    );
  }
  if (report.unknowns.length > 0) {
    lines.push(`Unknowns / missing evidence: ${report.unknowns.join('; ')}`);
  }
  return lines;
}
