import { z } from 'zod';

const finiteNumber = z.number().finite();

export const TimeIntervalSchema = z
  .object({
    start: z.string().datetime(),
    end: z.string().datetime(),
  })
  .refine((val) => Date.parse(val.start) < Date.parse(val.end), {
    message: 'TimeInterval start must be strictly before end',
  });

export const NumericRangeSchema = z
  .object({
    min: finiteNumber,
    max: finiteNumber,
  })
  .refine((val) => val.min <= val.max, {
    message: 'NumericRange min must be <= max',
  });

export const Dimensions2DSchema = z.object({
  widthM: finiteNumber.positive(),
  heightM: finiteNumber.positive(),
});

export const Dimensions3DSchema = Dimensions2DSchema.extend({
  depthM: finiteNumber.positive(),
});

export const ExhibitionObjectSchema = z.object({
  objectId: z.string().min(1),
  collectionsRecordId: z.string().min(1),
  label: z.string().min(1),
  mountedDimensionsM: Dimensions3DSchema,
  requiredClearOpeningM: Dimensions2DSchema,
  allowedOrientation: z.enum(['straight_in_fixed', 'rotatable_90', 'any']),
  weightKg: finiteNumber.nonnegative(),
  displayInterval: TimeIntervalSchema,
  assignedCaseId: z.string().min(1).optional(),
  pinned: z.boolean().optional(),
});

export const DisplayCaseSchema = z.object({
  caseId: z.string().min(1),
  label: z.string().min(1),
  zoneId: z.string().min(1),
  interiorDimensionsM: Dimensions3DSchema,
  volumeM3: finiteNumber.positive(),
  uaWK: finiteNumber.nonnegative(),
  leakageAch: finiteNumber.nonnegative(),
  thermalMassJK: finiteNumber.positive(),
  maxLoadKg: finiteNumber.positive(),
  sorbentBufferFactor: finiteNumber.nonnegative().optional(),
  configurationId: z.string().min(1),
  evidenceIds: z.array(z.string().min(1)),
});

export const Point2DSchema = z.object({
  xM: finiteNumber,
  yM: finiteNumber,
});

export const ZoneGeometrySchema = z.object({
  zoneId: z.string().min(1),
  label: z.string().min(1),
  polygonM: z.array(Point2DSchema).min(3),
  ceilingHeightM: finiteNumber.positive(),
  baselineTempK: finiteNumber.positive(),
  baselineHumidityRatio: finiteNumber.nonnegative(),
});

export const RoomLayoutSchema = z
  .object({
    layoutId: z.string().min(1),
    venueName: z.string().min(1),
    zones: z.array(ZoneGeometrySchema).min(1),
    cases: z.array(DisplayCaseSchema),
    objects: z.array(ExhibitionObjectSchema),
  })
  .superRefine((layout, ctx) => {
    const zoneIds = new Set<string>();
    for (const zItem of layout.zones) {
      if (zoneIds.has(zItem.zoneId)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate zoneId: ${zItem.zoneId}` });
      }
      zoneIds.add(zItem.zoneId);
    }

    const caseIds = new Set<string>();
    for (const cItem of layout.cases) {
      if (caseIds.has(cItem.caseId)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate caseId: ${cItem.caseId}` });
      }
      caseIds.add(cItem.caseId);
      if (!zoneIds.has(cItem.zoneId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Case ${cItem.caseId} references missing zoneId ${cItem.zoneId}`,
        });
      }
    }

    const objectIds = new Set<string>();
    for (const oItem of layout.objects) {
      if (objectIds.has(oItem.objectId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate objectId: ${oItem.objectId}`,
        });
      }
      objectIds.add(oItem.objectId);
      if (oItem.assignedCaseId && !caseIds.has(oItem.assignedCaseId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Object ${oItem.objectId} references missing assignedCaseId ${oItem.assignedCaseId}`,
        });
      }
    }
  });

export const ClauseVersionSchema = z.object({
  clauseId: z.string().min(1),
  version: z.number().int().positive(),
  objectId: z.string().min(1),
  metric: z.enum([
    'relative_humidity',
    'temperature',
    'illuminance_lux',
    'lux_hours',
    'temperature_change_24h',
    'rh_change_24h',
    'uv_per_lumen',
    'clear_opening',
  ]),
  bounds: NumericRangeSchema,
  requiredClearOpeningM: Dimensions2DSchema.optional(),
  units: z.string().min(1),
  effectiveDates: TimeIntervalSchema,
  source: z.object({
    sourceDocumentId: z.string().min(1),
    sourceRevision: z.string().min(1),
    page: z.number().int().positive().optional(),
    locator: z.string().optional(),
  }),
  verifier: z.string().optional(),
  state: z.enum(['proposed', 'verified', 'rejected', 'superseded']),
  exceptions: z.string().optional(),
});

export const CaseEvidenceSchema = z.object({
  evidenceId: z.string().min(1),
  caseId: z.string().min(1),
  version: z.number().int().positive(),
  metric: z.enum([
    'relative_humidity',
    'temperature',
    'illuminance_lux',
    'lux_hours',
    'temperature_change_24h',
    'rh_change_24h',
    'uv_per_lumen',
    'clear_opening',
  ]),
  kind: z.enum([
    'observation',
    'accepted_envelope',
    'setpoint_capability',
    'opening_measurement',
  ]),
  range: NumericRangeSchema.optional(),
  measuredClearOpeningM: Dimensions2DSchema.optional(),
  units: z.string().min(1),
  timeCoverage: TimeIntervalSchema,
  uncertainty: finiteNumber.nonnegative().optional(),
  configurationId: z.string().min(1),
  applicableObjectIds: z.array(z.string().min(1)).optional(),
  revisionId: z.string().min(1),
});
