import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');

// Ensure index.html output from vite is also copied/renamed to app.html
const indexHtmlPath = path.join(distDir, 'index.html');
const appHtmlPath = path.join(distDir, 'app.html');
if (fs.existsSync(indexHtmlPath)) {
  fs.renameSync(indexHtmlPath, appHtmlPath);
}

await esbuild.build({
  entryPoints: [path.join(root, 'src/server/index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: path.join(distDir, 'server.cjs'),
  sourcemap: false,
  minify: false,
});

console.log('Built dist/server.cjs successfully.');
