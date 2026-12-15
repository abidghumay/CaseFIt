import type { Candidate, RoomLayout, ValidationReport } from '@casefit/contracts';

/**
 * Template-based explanation generator that works without AI credits (Blueprint p. 6, 10).
 * Always cites clause ID, affected object, metric, status, and missing/unknown evidence.
 */
export function explainValidationReport(report: ValidationReport): string[] {
  const lines: string[] = [
    `Overall status: ${report.overallStatus} (validator v${report.validatorVersion}, rev ${report.revision})`,
  ];
  for (const finding of report.findings) {
    const caseTag = finding.caseId ? ` in ${finding.caseId}` : '';
    const evTag =
      finding.evidenceVersions.length > 0
        ? ` [evidence: ${finding.evidenceVersions.join(', ')}]`
        : ' [no evidence]';
    lines.push(
      `[${finding.status}] ${finding.clauseId} v${finding.clauseVersion} (${finding.objectId}${caseTag}, ${finding.metric}): ${finding.reasons.join('; ')}${evTag}`,
    );
  }
  if (report.unknowns.length > 0) {
    lines.push(`Unknowns / missing evidence: ${Array.from(new Set(report.unknowns)).join('; ')}`);
  }
  return lines;
}

/**
 * Generate a human-readable diff of object reassignments between the base layout and a candidate.
 */
export function explainCandidateDiff(baseLayout: RoomLayout, candidate: Candidate): string[] {
  const caseLabels = new Map(baseLayout.cases.map((c) => [c.caseId, c.label]));
  const diffs: string[] = [];

  for (const obj of baseLayout.objects) {
    const nextCaseId = candidate.assignments[obj.objectId];
    if (obj.assignedCaseId !== nextCaseId) {
      const fromLabel = obj.assignedCaseId ? (caseLabels.get(obj.assignedCaseId) ?? obj.assignedCaseId) : 'unassigned';
      const toLabel = nextCaseId ? (caseLabels.get(nextCaseId) ?? nextCaseId) : 'unassigned';
      diffs.push(`Move "${obj.label}": ${fromLabel} -> ${toLabel}`);
    }
  }

  if (diffs.length === 0) {
    diffs.push('No object reassignments required from base layout.');
  }
  return diffs;
}
