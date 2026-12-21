import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pluginTarget = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'splitwise');

fs.mkdirSync(path.join(pluginTarget, 'dist'), { recursive: true });
fs.mkdirSync(path.join(pluginTarget, 'assets'), { recursive: true });

const copies = [
  [path.join(root, 'plugin', 'plugin.json'), path.join(pluginTarget, 'plugin.json')],
  [path.join(root, 'plugin', 'mcp_config.json'), path.join(pluginTarget, 'mcp_config.json')],
  [path.join(root, 'plugin', 'assets', 'logo.svg'), path.join(pluginTarget, 'assets', 'logo.svg')],
  [path.join(root, 'dist', 'server.cjs'), path.join(pluginTarget, 'dist', 'server.cjs')],
  [path.join(root, 'dist', 'app.html'), path.join(pluginTarget, 'dist', 'app.html')],
];

for (const [src, dest] of copies) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing build/plugin file: ${src}. Run npm.cmd run build first.`);
  }
  fs.copyFileSync(src, dest);
}

console.log(`Deployed Splitwise plugin to ${pluginTarget}`);
