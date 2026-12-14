// Bundle the locally built UI and synthetic CFD fields for a file:// walkthrough.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const dir = new URL('../app/ui/dist/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), 'utf8');
const inline = (value) => value.replace(/<\/script/gi, '<\\/script');
const names = ['A-open', 'B-open', 'A-closed', 'B-closed'];
const worker = readdirSync(new URL('assets/', dir)).filter((name) => /^study\.worker-[\w-]+\.js$/.test(name));
if (worker.length !== 1) throw Error('Expected one built study worker');
const workerSource = inline(JSON.stringify(read('assets/' + worker[0])));
const fields = names.map((name) => {
  const raw = JSON.parse(read('airflow/' + name + '.json'));
  return (
    '<script type="application/json" id="field-' + name + '">' + inline(JSON.stringify(raw)) + '</script>'
  );
});
const html = read('index.html')
  .replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/, (_, css) => '<style>' + read(css) + '</style>')
  .replace(
    /<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/,
    (_, src) =>
      fields.join('\n') +
      '<script type="application/json" id="study-worker">' +
      workerSource +
      '</script>' +
      '<script type="module">if(!location.hash)location.hash="physics";\n' +
      inline(read(src)) +
      '</script>',
  );
if (html.includes('src="./assets/') || !html.includes('field-B-closed') || !html.includes('<style>'))
  throw Error('Unexpected Vite output');
const path = process.argv[2] ? resolve(process.argv[2]) : new URL('../../CaseFit-Twin.html', import.meta.url);
writeFileSync(path, html, 'utf8');
console.log('Created', path.toString());
