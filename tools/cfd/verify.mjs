// Use the producer's exact JSON number formatting and hashing rules. Read once
// from stdin so the caller solves the same bytes that were checked.
import { readFileSync } from 'node:fs';
import { computeCanonicalHash } from '@casefit/contracts';
import { z } from 'zod';

const positive = z.number().finite().positive();
const id = z.string().min(1);
const port = z.object({ centreM: positive, widthM: positive }).strict();
const obstacle = z
  .object({
    caseId: id,
    xM: positive,
    yM: positive,
    widthM: positive,
    depthM: positive,
    baseM: z.number().finite().nonnegative(),
    heightM: positive,
    rotationDeg: z.number().finite(),
  })
  .strict();
const snapshot = z
  .object({
    schema: z.literal('casefit.airflow.v1'),
    snapshotId: id,
    timeS: z.literal(0),
    revision: z.number().int().nonnegative().safe(),
    planeM: positive,
    candidateId: id,
    geometryInput: id,
    scenarioId: id,
    scenarioHash: id,
    widthM: positive,
    heightM: positive,
    speedMs: positive,
    effectiveViscosityM2S: positive,
    west: port,
    east: port,
    north: port.nullable(),
    obstacles: z.array(obstacle).max(512),
  })
  .strict();

const batch = z
  .array(snapshot)
  .max(4)
  .safeParse(JSON.parse(readFileSync(0, 'utf8')));
if (!batch.success) throw Error('Invalid CFD snapshot structure');
for (const { snapshotId, ...body } of batch.data) {
  if (computeCanonicalHash(body) !== snapshotId) throw Error('CFD snapshot ID mismatch');
  if (body.obstacles.some((b) => !(b.baseM < body.planeM && body.planeM < b.baseM + b.heightM)))
    throw Error('Obstacle does not intersect CFD plane');
}
process.stdout.write(JSON.stringify(batch.data));
