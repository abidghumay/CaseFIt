import { mkdirSync, writeFileSync } from 'node:fs';
import { gallery } from '@casefit/physics';
const dir = new URL('./runs/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const position of ['A', 'B'])
  for (const open of [true, false]) {
    const { snapshot } = gallery(position, open);
    const name = position + (open ? '-open' : '-closed');
    writeFileSync(new URL(name + '.json', dir), JSON.stringify(snapshot, null, 2));
    console.log(name, snapshot.snapshotId);
  }
