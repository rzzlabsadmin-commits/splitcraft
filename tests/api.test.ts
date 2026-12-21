import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SplitCraftRepository } from '../src/api/repository.js';
import { createApp } from '../src/api/server.js';

describe('SplitCraft Express API', () => {
  let server: http.Server;
  let baseUrl: string;

  const mockRepo: SplitCraftRepository = {
    healthCheck: vi.fn().mockResolvedValue(true),
    listGroups: vi.fn().mockResolvedValue([]),
    createGroup: vi.fn().mockResolvedValue({
      id: 'g-1',
      name: 'Viaje Gesell',
      description: null,
      defaultCurrency: 'ARS',
      simplifyDebts: true,
      whiteboard: '',
      shareToken: 'tok-abc123',
      createdAt: '2026-12-20T00:00:00Z',
      updatedAt: '2026-12-20T00:00:00Z',
    }),
    updateGroup: vi.fn().mockResolvedValue(null),
    deleteGroup: vi.fn().mockResolvedValue(true),
    getGroupDetailById: vi.fn().mockResolvedValue(null),
    getGroupDetailByShareToken: vi.fn().mockResolvedValue({
      group: {
        id: 'g-1',
        name: 'Viaje Gesell',
        description: null,
        defaultCurrency: 'ARS',
        simplifyDebts: true,
        whiteboard: '',
        shareToken: 'tok-abc123',
        createdAt: '2026-12-20T00:00:00Z',
        updatedAt: '2026-12-20T00:00:00Z',
      },
      participants: [],
      expenses: [],
      payments: [],
      summaries: [],
    }),
    addParticipant: vi.fn().mockResolvedValue(null),
    updateParticipant: vi.fn().mockResolvedValue(null),
    deleteParticipant: vi.fn().mockResolvedValue(true),
    createExpense: vi.fn().mockResolvedValue(null),
    deleteExpense: vi.fn().mockResolvedValue(true),
    createPayment: vi.fn().mockResolvedValue(null),
    deletePayment: vi.fn().mockResolvedValue(true),
  };

  beforeAll(async () => {
    const app = createApp(mockRepo);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/health returns 200 ok', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('ok');
  });

  it('POST /api/groups validates payload with Zod and creates group', async () => {
    const bad = await fetch(`${baseUrl}/api/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '' }),
    });
    expect(bad.status).toBe(400);

    const good = await fetch(`${baseUrl}/api/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Viaje Gesell', defaultCurrency: 'ARS' }),
    });
    expect(good.status).toBe(201);
    const body = await good.json();
    expect(body.group.shareToken).toBe('tok-abc123');
  });

  it('GET /api/share/:shareToken serves scoped group detail without login', async () => {
    const res = await fetch(`${baseUrl}/api/share/tok-abc123`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.group.name).toBe('Viaje Gesell');
  });

  it('POST /api/groups/:id/payments rejects same payer and payee', async () => {
    const res = await fetch(`${baseUrl}/api/groups/g-1/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromId: 'p1', toId: 'p1', amount: 1000 }),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/whatsapp/parse extracts participants and expense messages from base64 txt', async () => {
    const sample = '[12/20/26, 10:37:37 AM] Pedro Previley: 320mil escabio\n[12/20/26, 12:16:38 PM] Guille Lorenzo: 235 carne';
    const res = await fetch(`${baseUrl}/api/whatsapp/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'chat.txt',
        contentBase64: Buffer.from(sample, 'utf-8').toString('base64'),
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.participants).toHaveLength(2);
    expect(body.expenseMessages).toHaveLength(2);
  });
});
