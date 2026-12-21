import type {
  SplitwiseExpense,
  SplitwiseFriend,
  SplitwiseGroup,
  SplitwiseUser,
} from '../shared/types.js';

const BASE_URL = 'https://secure.splitwise.com/api/v3.0';

export interface CreateExpenseUserShare {
  userId: number;
  paidShare: number;
  owedShare: number;
}

export interface CreateExpensePayload {
  cost: number;
  description: string;
  currencyCode?: string;
  groupId?: number;
  date?: string;
  details?: string;
  splitEqually?: boolean;
  users?: CreateExpenseUserShare[];
}

export interface CreateGroupPayload {
  name: string;
  groupType?: 'home' | 'trip' | 'couple' | 'other';
  simplifyByDefault?: boolean;
  users?: Array<{ userId?: number; firstName?: string; lastName?: string; email?: string }>;
}

export class SplitwiseClient {
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(apiKey: string, fetchImpl: typeof fetch = fetch) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('Splitwise API Key no configurada.');
    }
    this.apiKey = apiKey.trim();
    this.fetchImpl = fetchImpl;
  }

  private async request<T>(
    method: 'GET' | 'POST',
    endpoint: string,
    body?: Record<string, unknown>,
    query?: Record<string, string | number | boolean | undefined>,
  ): Promise<T> {
    const url = new URL(`${BASE_URL}${endpoint}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/json',
    };

    const init: RequestInit = { method, headers };
    if (method === 'POST' && body) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    const response = await this.fetchImpl(url.toString(), init);
    const text = await response.text();

    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new Error(`Splitwise devolvió una respuesta inválida (HTTP ${response.status}).`);
      }
    }

    if (response.status === 401) {
      throw new Error('API Key de Splitwise inválida o expirada (HTTP 401).');
    }

    if (!response.ok) {
      const errMsg = parsed.error || parsed.errors || text || `HTTP ${response.status}`;
      throw new Error(`Error de Splitwise (HTTP ${response.status}): ${JSON.stringify(errMsg)}`);
    }

    if (parsed.errors && typeof parsed.errors === 'object' && Object.keys(parsed.errors as object).length > 0) {
      throw new Error(`Splitwise rechazó la operación: ${JSON.stringify(parsed.errors)}`);
    }

    return parsed as T;
  }

  async getCurrentUser(): Promise<SplitwiseUser> {
    const res = await this.request<{ user: SplitwiseUser }>('GET', '/get_current_user');
    return res.user;
  }

  async getGroups(): Promise<SplitwiseGroup[]> {
    const res = await this.request<{ groups: SplitwiseGroup[] }>('GET', '/get_groups');
    return res.groups ?? [];
  }

  async getGroup(id: number): Promise<SplitwiseGroup> {
    const res = await this.request<{ group: SplitwiseGroup }>('GET', `/get_group/${id}`);
    return res.group;
  }

  async createGroup(payload: CreateGroupPayload): Promise<SplitwiseGroup> {
    const body: Record<string, unknown> = {
      name: payload.name,
      group_type: payload.groupType ?? 'trip',
      simplify_by_default: payload.simplifyByDefault ?? true,
    };
    if (payload.users) {
      payload.users.forEach((u, idx) => {
        if (u.userId !== undefined) body[`users__${idx}__user_id`] = u.userId;
        if (u.firstName) body[`users__${idx}__first_name`] = u.firstName;
        if (u.lastName) body[`users__${idx}__last_name`] = u.lastName;
        if (u.email) body[`users__${idx}__email`] = u.email;
      });
    }
    const res = await this.request<{ group: SplitwiseGroup }>('POST', '/create_group', body);
    return res.group;
  }

  async getFriends(): Promise<SplitwiseFriend[]> {
    const res = await this.request<{ friends: SplitwiseFriend[] }>('GET', '/get_friends');
    return res.friends ?? [];
  }

  async getExpenses(params?: {
    groupId?: number;
    limit?: number;
    offset?: number;
    datedAfter?: string;
    datedBefore?: string;
  }): Promise<SplitwiseExpense[]> {
    const res = await this.request<{ expenses: SplitwiseExpense[] }>('GET', '/get_expenses', undefined, {
      group_id: params?.groupId,
      limit: params?.limit ?? 30,
      offset: params?.offset,
      dated_after: params?.datedAfter,
      dated_before: params?.datedBefore,
    });
    return (res.expenses ?? []).filter((e) => !e.deleted_at);
  }

  async createExpense(payload: CreateExpensePayload): Promise<SplitwiseExpense> {
    const body: Record<string, unknown> = {
      cost: payload.cost.toFixed(2),
      description: payload.description,
      currency_code: (payload.currencyCode ?? 'ARS').toUpperCase(),
    };
    if (payload.groupId !== undefined) body.group_id = payload.groupId;
    if (payload.date) body.date = payload.date;
    if (payload.details) body.details = payload.details;

    if (payload.users && payload.users.length > 0) {
      payload.users.forEach((u, idx) => {
        body[`users__${idx}__user_id`] = u.userId;
        body[`users__${idx}__paid_share`] = u.paidShare.toFixed(2);
        body[`users__${idx}__owed_share`] = u.owedShare.toFixed(2);
      });
    } else if (payload.splitEqually) {
      body.split_equally = true;
    }

    const res = await this.request<{ expenses: SplitwiseExpense[] }>('POST', '/create_expense', body);
    if (!res.expenses || res.expenses.length === 0) {
      throw new Error('Splitwise no devolvió el gasto creado.');
    }
    return res.expenses[0];
  }

  async deleteExpense(id: number): Promise<boolean> {
    const res = await this.request<{ success: boolean }>('POST', `/delete_expense/${id}`);
    return Boolean(res.success);
  }
}
