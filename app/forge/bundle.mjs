import { build } from 'esbuild';
import { build as vite } from 'vite';
import { fileURLToPath } from 'node:url';
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'src/backend.js',
  platform: 'node',
  target: 'node24',
  format: 'esm',
  bundle: true,
  external: ['@forge/*'],
});
await vite({
  root: fileURLToPath(new URL('../ui/', import.meta.url)),
  mode: 'forge',
  build: { outDir: fileURLToPath(new URL('./static/', import.meta.url)), emptyOutDir: true },
});
await import('./validate.mjs');
