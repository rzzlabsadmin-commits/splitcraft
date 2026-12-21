import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'splitwise-mcp-smoke-'));
const serverPath = path.resolve('dist', 'server.cjs');

const proc = spawn(process.execPath, [serverPath, '--data-dir', tempDir], {
  stdio: ['pipe', 'pipe', 'pipe'],
});

let buffer = '';
const pending = new Map();
let nextId = 1;

proc.stdout.on('data', (chunk) => {
  buffer += chunk.toString('utf-8');
  let nl;
  while ((nl = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  }
});

proc.stderr.on('data', (d) => {
  process.stderr.write(`[server stderr] ${d}`);
});

function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

try {
  const init = await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'smoke-test', version: '1.0.0' },
  });
  console.log('initialize OK:', init.serverInfo.name);

  const toolsRes = await rpc('tools/list');
  const openTool = toolsRes.tools.find((t) => t.name === 'open_splitwise_app');
  const appStateTool = toolsRes.tools.find((t) => t.name === 'app_get_state');
  if (!openTool?._meta?.ui?.resourceUri) {
    throw new Error('open_splitwise_app missing _meta.ui.resourceUri');
  }
  if (!openTool?._meta?.['com.google.antigravity/ui']?.entrypoints?.length) {
    throw new Error('open_splitwise_app missing entrypoints');
  }
  if (!appStateTool?._meta?.ui?.visibility?.includes('app')) {
    throw new Error('app_get_state missing app visibility');
  }
  console.log(`tools/list OK: ${toolsRes.tools.length} tools, _meta verified.`);

  const resList = await rpc('resources/list');
  const uiRes = resList.resources.find((r) => r.uri === 'ui://splitwise/app.html');
  if (!uiRes || uiRes.mimeType !== 'text/html;profile=mcp-app') {
    throw new Error('ui://splitwise/app.html resource missing or wrong MIME');
  }

  const readRes = await rpc('resources/read', { uri: 'ui://splitwise/app.html' });
  const html = readRes.contents?.[0]?.text ?? '';
  if (!html.includes('<div id="root">') || html.length > 1024 * 1024) {
    throw new Error(`Invalid app.html (length=${html.length})`);
  }
  console.log(`resources/read OK: app.html size=${(html.length / 1024).toFixed(1)} KiB`);

  const draftRes = await rpc('tools/call', {
    name: 'create_expense_draft',
    arguments: {
      id: 'smoke-1',
      title: 'Smoke Test Trip',
      defaultCurrency: 'ARS',
      participants: [
        { id: 'p1', name: 'Alice', active: true },
        { id: 'p2', name: 'Bob', active: true },
      ],
      expenses: [
        {
          id: 'e1',
          description: 'Dinner',
          amount: 20000,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'p1',
          splitMode: 'equal_all',
          participantIds: [],
        },
      ],
    },
  });
  if (draftRes.isError) throw new Error('create_expense_draft failed');
  console.log('create_expense_draft OK:', draftRes.content[0].text.split('\n')[0]);
} finally {
  proc.kill();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
