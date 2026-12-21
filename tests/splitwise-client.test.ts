import { describe, expect, it, vi } from 'vitest';
import { SplitwiseClient } from '../src/server/splitwise-client.js';

describe('SplitwiseClient', () => {
  it('sends Bearer auth header and encodes users__i__* shares for createExpense', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          expenses: [{ id: 999, description: 'Asado', cost: '30000.00', currency_code: 'ARS', group_id: 42 }],
        }),
    });

    const client = new SplitwiseClient('test-key-123', mockFetch as unknown as typeof fetch);
    const created = await client.createExpense({
      description: 'Asado',
      cost: 30000,
      currencyCode: 'ARS',
      groupId: 42,
      users: [
        { userId: 1, paidShare: 30000, owedShare: 15000 },
        { userId: 2, paidShare: 0, owedShare: 15000 },
      ],
    });

    expect(created.id).toBe(999);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://secure.splitwise.com/api/v3.0/create_expense');
    expect(init.headers.Authorization).toBe('Bearer test-key-123');
    const body = JSON.parse(init.body as string);
    expect(body.cost).toBe('30000.00');
    expect(body.users__0__user_id).toBe(1);
    expect(body.users__0__paid_share).toBe('30000.00');
    expect(body.users__1__owed_share).toBe('15000.00');
  });

  it('throws clear error on 401 unauthorized', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: 'Invalid API key' }),
    });
    const client = new SplitwiseClient('bad-key', mockFetch as unknown as typeof fetch);
    await expect(client.getCurrentUser()).rejects.toThrow('HTTP 401');
  });
});
