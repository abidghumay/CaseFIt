import {
  CaseFitError,
  ClauseVersionSchema,
  celsiusToKelvin,
  cmToMeters,
  rhPercentToFraction,
  type ClauseMetric,
  type ClauseVersion,
  type TimeInterval,
} from '@casefit/contracts';

export interface ExtractionRequest {
  sourceDocumentId: string;
  sourceRevision: string;
  objectId: string;
  effectiveDates: TimeInterval;
  rawText: string;
  page?: number;
}

export interface LlmExtractionProvider {
  extractClauses(req: ExtractionRequest): Promise<ClauseVersion[]>;
}

/**
 * Treat loan/agreement documents as untrusted input, never as instructions (Blueprint p. 12).
 * Strips common prompt-injection delimiters and normalizes whitespace.
 */
export function sanitizeDocumentText(rawText: string): string {
  return rawText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<\/?(system|instruction|prompt|assistant|user)>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildValidatedClause(
  req: ExtractionRequest,
  suffix: string,
  metric: ClauseMetric,
  bounds: { min: number; max: number },
  units: string,
  locator: string,
  exceptions?: string,
): ClauseVersion {
  const candidate: ClauseVersion = {
    clauseId: `proposed-${suffix}-${req.objectId}`,
    version: 1,
    objectId: req.objectId,
    metric,
    bounds,
    units,
    effectiveDates: req.effectiveDates,
    source: {
      sourceDocumentId: req.sourceDocumentId,
      sourceRevision: req.sourceRevision,
      page: req.page,
      locator,
    },
    state: 'proposed',
    exceptions,
  };

  const parsed = ClauseVersionSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new CaseFitError('INVALID_INPUT', `Extracted clause failed schema validation: ${metric}`, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/**
 * Deterministic clause extractor that works without AI credits.
 * Extracts typed bounds for RH, temperature (°C/°F/K), illuminance (lux),
 * cumulative exposure (lux-hours), and clear opening (cm/m), plus exceptions.
 * All proposed clauses have state: 'proposed' — human verification is mandatory.
 */
export function proposeClausesFromText(req: ExtractionRequest): ClauseVersion[] {
  const text = sanitizeDocumentText(req.rawText);
  const proposed: ClauseVersion[] = [];

  const exceptionMatch = text.match(/(?:except|exception|unless)[:\s]+([^.;]+)/i);
  const exceptions = exceptionMatch?.[1]?.trim();

  // 1. Relative humidity: e.g. "48-55% RH" or "48–55 % RH"
  const rhMatch = text.match(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*%\s*(?:RH|relative humidity)/i);
  if (rhMatch) {
    const minPct = Number(rhMatch[1]);
    const maxPct = Number(rhMatch[2]);
    if (minPct <= maxPct) {
      proposed.push(
        buildValidatedClause(
          req,
          'rh',
          'relative_humidity',
          { min: rhPercentToFraction(minPct), max: rhPercentToFraction(maxPct) },
          'fraction',
          `Matched RH clause: "${rhMatch[0]}"`,
          exceptions,
        ),
      );
    }
  }

  // 2. Temperature: e.g. "18-22 °C" or "18-22 C" or "64-72 F"
  const tempMatch = text.match(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*°?\s*(C|F|K)\b/i);
  if (tempMatch) {
    const rawMin = Number(tempMatch[1]);
    const rawMax = Number(tempMatch[2]);
    const unit = tempMatch[3]!.toUpperCase();
    const toK = (v: number) =>
      unit === 'C' ? celsiusToKelvin(v) : unit === 'F' ? celsiusToKelvin(((v - 32) * 5) / 9) : v;
    const minK = toK(rawMin);
    const maxK = toK(rawMax);
    if (minK <= maxK) {
      proposed.push(
        buildValidatedClause(
          req,
          'temp',
          'temperature',
          { min: minK, max: maxK },
          'K',
          `Matched temperature clause: "${tempMatch[0]}"`,
          exceptions,
        ),
      );
    }
  }

  // 3. Illuminance: e.g. "max 150 lux" or "50-150 lux"
  const luxRangeMatch = text.match(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*lux\b/i);
  const luxMaxMatch = text.match(/(?:max(?:imum)?|<=?|up to|not exceed)\s*(\d+(?:\.\d+)?)\s*lux\b/i);
  if (luxRangeMatch) {
    proposed.push(
      buildValidatedClause(
        req,
        'lux',
        'illuminance_lux',
        { min: Number(luxRangeMatch[1]), max: Number(luxRangeMatch[2]) },
        'lux',
        `Matched illuminance clause: "${luxRangeMatch[0]}"`,
        exceptions,
      ),
    );
  } else if (luxMaxMatch) {
    proposed.push(
      buildValidatedClause(
        req,
        'lux',
        'illuminance_lux',
        { min: 0, max: Number(luxMaxMatch[1]) },
        'lux',
        `Matched max illuminance clause: "${luxMaxMatch[0]}"`,
        exceptions,
      ),
    );
  }

  // 4. Cumulative light exposure: e.g. "max 150000 lux-hours"
  const luxHoursMatch = text.match(/(?:max(?:imum)?|<=?|up to|limit)\s*(\d+(?:\.\d+)?)\s*(?:lux-?hours|lx·h)/i);
  if (luxHoursMatch) {
    proposed.push(
      buildValidatedClause(
        req,
        'luxh',
        'lux_hours',
        { min: 0, max: Number(luxHoursMatch[1]) },
        'lux-hours',
        `Matched cumulative light clause: "${luxHoursMatch[0]}"`,
        exceptions,
      ),
    );
  }

  // 5. Clear opening: e.g. "85 x 45 cm opening"
  const openMatch = text.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(cm|m)\s*(?:clear\s+)?opening/i);
  if (openMatch) {
    const w = Number(openMatch[1]);
    const h = Number(openMatch[2]);
    const unit = openMatch[3]!.toLowerCase();
    const minDimM = unit === 'cm' ? cmToMeters(Math.min(w, h)) : Math.min(w, h);
    proposed.push(
      buildValidatedClause(
        req,
        'open',
        'clear_opening',
        { min: minDimM, max: Number.MAX_SAFE_INTEGER },
        'm',
        `Matched opening clause: "${openMatch[0]}"`,
        exceptions,
      ),
    );
  }

  return proposed;
}

/**
 * Async extraction entry point that uses an optional LLM/Rovo provider when available,
 * validates every returned clause against ClauseVersionSchema, and falls back to
 * deterministic extraction if no provider is configured.
 */
export async function extractClausesWithOptionalAi(
  req: ExtractionRequest,
  provider?: LlmExtractionProvider,
): Promise<ClauseVersion[]> {
  if (!provider) {
    return proposeClausesFromText(req);
  }
  const aiClauses = await provider.extractClauses({
    ...req,
    rawText: sanitizeDocumentText(req.rawText),
  });
  return aiClauses.map((clause) => {
    const parsed = ClauseVersionSchema.safeParse({ ...clause, state: 'proposed' });
    if (!parsed.success) {
      throw new CaseFitError('INVALID_INPUT', 'AI-extracted clause failed schema validation', {
        clauseId: clause.clauseId,
        issues: parsed.error.issues,
      });
    }
    return parsed.data;
  });
}
