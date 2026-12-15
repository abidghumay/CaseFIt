import { CaseFitError, ClauseVersionSchema, type ClauseVersion, type NumericRange } from '@casefit/contracts';

export type VerificationDecision = 'verified' | 'rejected';

/**
 * Mandatory human verification step (Blueprint p. 5, 8, 12).
 * An LLM or simulator can propose clauses, but only an authorized human verifier
 * can transition a clause to 'verified' or 'rejected'.
 */
export function verifyClause(
  clause: ClauseVersion,
  verifier: string,
  decision: VerificationDecision,
  overrideBounds?: NumericRange,
): ClauseVersion {
  if (!verifier.trim()) {
    throw new CaseFitError('UNAUTHORIZED', 'A non-empty human verifier identity is required');
  }
  if (clause.state === 'superseded') {
    throw new CaseFitError('STALE_REVISION', `Cannot verify superseded clause ${clause.clauseId}`);
  }

  const next: ClauseVersion = {
    ...clause,
    bounds: overrideBounds ?? clause.bounds,
    verifier,
    state: decision,
  };

  const parsed = ClauseVersionSchema.safeParse(next);
  if (!parsed.success) {
    throw new CaseFitError('INVALID_INPUT', 'Verified clause failed schema validation', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/** Never let a single UI decision affect multiple versions or duplicate IDs. */
export function decideProposal(
  clauses: ClauseVersion[],
  id: string,
  version: number,
  verifier: string,
  decision: VerificationDecision,
): ClauseVersion[] {
  const matches = clauses.filter((c) => c.clauseId === id && c.version === version);
  if (matches.length !== 1 || matches[0]!.state !== 'proposed')
    throw new CaseFitError('STALE_REVISION', 'Expected one current proposal');
  return clauses.map((c) => (c === matches[0] ? verifyClause(c, verifier, decision) : c));
}

/**
 * Create a new version of a clause (e.g. lender amendment) and mark the prior version superseded.
 */
export function amendClause(
  priorClause: ClauseVersion,
  nextBounds: NumericRange,
  verifier: string,
  newSourceRevision?: string,
): { superseded: ClauseVersion; amended: ClauseVersion } {
  if (!verifier.trim()) {
    throw new CaseFitError('UNAUTHORIZED', 'A human verifier is required to amend a clause');
  }
  const superseded: ClauseVersion = {
    ...priorClause,
    state: 'superseded',
  };
  const amended: ClauseVersion = {
    ...priorClause,
    version: priorClause.version + 1,
    bounds: nextBounds,
    verifier,
    state: 'verified',
    source: newSourceRevision
      ? { ...priorClause.source, sourceRevision: newSourceRevision }
      : priorClause.source,
  };

  const parsed = ClauseVersionSchema.safeParse(amended);
  if (!parsed.success) {
    throw new CaseFitError('INVALID_INPUT', 'Amended clause failed schema validation', {
      issues: parsed.error.issues,
    });
  }
  return { superseded, amended: parsed.data };
}

/**
 * When a linked source document (e.g. Confluence page or loan PDF) changes revision,
 * flag affected verified clauses as 'proposed' again so a human must re-verify them.
 */
export function flagAffectedClausesOnSourceChange(
  clauses: ClauseVersion[],
  sourceDocumentId: string,
  newSourceRevision: string,
): { updatedClauses: ClauseVersion[]; flaggedClauseIds: string[] } {
  const flaggedClauseIds: string[] = [];
  const updatedClauses = clauses.map((c) => {
    if (
      c.source.sourceDocumentId === sourceDocumentId &&
      c.source.sourceRevision !== newSourceRevision &&
      c.state === 'verified'
    ) {
      flaggedClauseIds.push(c.clauseId);
      return {
        ...c,
        version: c.version + 1,
        state: 'proposed' as const,
        verifier: undefined,
        source: {
          ...c.source,
          sourceRevision: newSourceRevision,
        },
      };
    }
    return c;
  });

  return { updatedClauses, flaggedClauseIds };
}
