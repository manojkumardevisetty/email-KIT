import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
const out = process.argv[2] || '../public/vendor';
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ['entry.mjs'], bundle: true, format: 'iife', target: 'es2020', minify: true, outfile: `${out}/effects.js`, legalComments: 'none',
  plugins: [{ name: 'livekit-global', setup(b) {
    b.onResolve({ filter: /^livekit-client$/ }, () => ({ path: 'livekit-client', namespace: 'lk' }));
    b.onLoad({ filter: /.*/, namespace: 'lk' }, () => ({ contents: 'module.exports = window.LivekitClient', loader: 'js' }));
  } }],
});
cpSync('node_modules/@mediapipe/tasks-vision/wasm', `${out}/mediapipe`, { recursive: true });
console.log('effects built into', out);
