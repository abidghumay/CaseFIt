import { access, readFile } from 'node:fs/promises';
import { validate } from '@forge/manifest';
import assert from 'node:assert/strict';

const result = await validate();
if (!result.success) throw Error(JSON.stringify(result.errors));
const { handler, runChecks } = await import('./src/backend.js');
assert.equal(typeof handler, 'function');
assert.equal(typeof runChecks, 'function');
const denied = await handler({
  call: { functionKey: 'workspace', payload: { action: 'open', issue: 'X-1' } },
  context: {},
});
assert.ok(denied.error, 'Expected a missing Jira context to be denied');
const html = await readFile('static/index.html', 'utf8');
for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  assert.ok(m[1].startsWith('./'), 'Custom UI assets must be relative');
  await access('static/' + m[1]);
}
console.log('Local Forge manifest, resolver exports, context guard and static entry files passed.');
if ((await readFile('manifest.yml', 'utf8')).includes('00000000-0000-4000-8000-000000000000')) {
  console.warn('Unregistered app ID. Register or link the app before deployment.');
}
