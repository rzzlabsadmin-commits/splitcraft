import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GroupEventHub } from '../src/api/events.js';
import type { SplitCraftRepository } from '../src/api/repository.js';
import { createApp } from '../src/api/server.js';

describe('SplitCraft Express API', () => {
  let server: http.Server;
  let baseUrl: string;
  const hub = new GroupEventHub();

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
    groupExists: vi.fn().mockImplementation(async (id: string) => id === 'g-1'),
    getGroupIdByShareToken: vi.fn().mockImplementation(async (tok: string) => (tok === 'tok-abc123' ? 'g-1' : null)),
    getEntityGroupId: vi.fn().mockResolvedValue('g-1'),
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
    createExpense: vi.fn().mockResolvedValue({
      id: 'e-new',
      description: 'Hielo',
      amount: 5000,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'p1',
      splitMode: 'equal_all',
      participantIds: [],
    }),
    updateExpense: vi.fn().mockResolvedValue({
      id: 'e-1',
      description: 'Asado editado',
      amount: 250000,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'p1',
      splitMode: 'equal_all',
      participantIds: [],
    }),
    deleteExpense: vi.fn().mockResolvedValue(true),
    createPayment: vi.fn().mockResolvedValue(null),
    deletePayment: vi.fn().mockResolvedValue(true),
  };

  beforeAll(async () => {
    const app = createApp(mockRepo, hub);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    hub.closeAll();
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

  it('PATCH /api/expenses/:id updates an existing expense', async () => {
    const res = await fetch(`${baseUrl}/api/expenses/e-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Asado editado',
        amount: 250000,
        currencyCode: 'ARS',
        splitMode: 'equal_all',
        paidByParticipantId: 'p1',
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.expense.description).toBe('Asado editado');
  });

  it('GET /api/rates returns ARS/USD and EUR/USD rates', async () => {
    const res = await fetch(`${baseUrl}/api/rates`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.usdToArs.mep).toBeGreaterThan(0);
    expect(body.eurToUsd).toBeGreaterThan(0);
  });

  it('POST /api/receipts/scan returns 503 with clear message when GEMINI_API_KEY is unset', async () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const res = await fetch(`${baseUrl}/api/receipts/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: 'YWJjZGVmZ2hpamts', mimeType: 'image/jpeg' }),
      });
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toContain('GEMINI_API_KEY');
    } finally {
      if (prev) process.env.GEMINI_API_KEY = prev;
    }
  });

  it('GET /api/share/:shareToken/events streams connected and group_changed events on mutations', async () => {
    const controller = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/share/tok-abc123/events`, {
      signal: controller.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const readUntil = async (needle: string): Promise<string> => {
      while (!buffer.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
      return buffer;
    };

    try {
      await readUntil('event: connected');
      expect(buffer).toContain('"groupId":"g-1"');

      const createRes = await fetch(`${baseUrl}/api/groups/g-1/expenses`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Id': 'tab-test-1',
        },
        body: JSON.stringify({
          description: 'Hielo',
          amount: 5000,
          currencyCode: 'ARS',
          splitMode: 'equal_all',
          paidByParticipantId: 'p1',
        }),
      });
      expect(createRes.status).toBe(201);

      await readUntil('"type":"expense_created"');
      expect(buffer).toContain('event: group_changed');
      expect(buffer).toContain('"actorClientId":"tab-test-1"');

      const delRes = await fetch(`${baseUrl}/api/expenses/e-1`, {
        method: 'DELETE',
        headers: { 'X-Client-Id': 'tab-test-2' },
      });
      expect(delRes.status).toBe(200);

      await readUntil('"type":"expense_deleted"');
      expect(buffer).toContain('"actorClientId":"tab-test-2"');
    } finally {
      controller.abort();
      await reader.cancel().catch(() => {});
    }
  });

  it('GET /api/share/:shareToken/events returns 404 for invalid token', async () => {
    const res = await fetch(`${baseUrl}/api/share/invalid-token/events`);
    expect(res.status).toBe(404);
  });
});
