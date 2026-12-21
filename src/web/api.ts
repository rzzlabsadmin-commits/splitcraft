import type {
  CurrencySummary,
  DraftExpense,
  DraftPayment,
  Participant,
  SplitMode,
} from '../shared/types.js';

export interface GroupRecord {
  id: string;
  name: string;
  description: string | null;
  defaultCurrency: string;
  simplifyDebts: boolean;
  whiteboard: string;
  shareToken: string;
  createdAt: string;
  updatedAt: string;
}

export interface GroupDetail {
  group: GroupRecord;
  participants: Array<Participant & { defaultWeight: number }>;
  expenses: DraftExpense[];
  payments: DraftPayment[];
  summaries: CurrencySummary[];
}

export interface WhatsAppParseResponse {
  sourceFile: string;
  totalMessages: number;
  dateRange: { start: string | null; end: string | null };
  participants: Array<{ name: string; messageCount: number }>;
  expenseMessages: Array<{ index: number; timestamp: string; author: string; text: string }>;
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  listGroups: () => jsonFetch<{ groups: GroupRecord[] }>('/api/groups').then((r) => r.groups),
  createGroup: (body: { name: string; description?: string; defaultCurrency?: string }) =>
    jsonFetch<{ group: GroupRecord }>('/api/groups', { method: 'POST', body: JSON.stringify(body) }).then(
      (r) => r.group,
    ),
  updateGroup: (id: string, body: Partial<GroupRecord>) =>
    jsonFetch<{ group: GroupRecord }>(`/api/groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }).then((r) => r.group),
  getGroupDetail: (id: string) => jsonFetch<GroupDetail>(`/api/groups/${id}`),
  getSharedGroup: (token: string) => jsonFetch<GroupDetail>(`/api/share/${token}`),
  addParticipant: (groupId: string, body: { name: string; defaultWeight?: number; notes?: string }) =>
    jsonFetch(`/api/groups/${groupId}/participants`, { method: 'POST', body: JSON.stringify(body) }),
  updateParticipant: (id: string, body: { active?: boolean; defaultWeight?: number; name?: string }) =>
    jsonFetch(`/api/participants/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  createExpense: (
    groupId: string,
    body: {
      description: string;
      category?: string;
      amount: number;
      currencyCode: string;
      splitMode: SplitMode;
      paidByParticipantId: string;
      participantIds?: string[];
      exactShares?: Record<string, number>;
      percentages?: Record<string, number>;
      shares?: Record<string, number>;
      adjustments?: Record<string, number>;
      date: string;
      notes?: string;
      sourceQuote?: string;
    },
  ) => jsonFetch(`/api/groups/${groupId}/expenses`, { method: 'POST', body: JSON.stringify(body) }),
  deleteExpense: (id: string) => jsonFetch(`/api/expenses/${id}`, { method: 'DELETE' }),
  createPayment: (
    groupId: string,
    body: { fromId: string; toId: string; amount: number; currencyCode: string; date: string; notes?: string },
  ) => jsonFetch(`/api/groups/${groupId}/payments`, { method: 'POST', body: JSON.stringify(body) }),
  deletePayment: (id: string) => jsonFetch(`/api/payments/${id}`, { method: 'DELETE' }),
  parseWhatsApp: (filename: string, contentBase64: string) =>
    jsonFetch<WhatsAppParseResponse>('/api/whatsapp/parse', {
      method: 'POST',
      body: JSON.stringify({ filename, contentBase64 }),
    }),
};

export function formatMoney(amount: number, currency = 'ARS'): string {
  try {
    return new Intl.NumberFormat('es-AR', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function formatWhatsAppSummary(detail: GroupDetail): string {
  const lines: string[] = [`*${detail.group.name}* — Resumen de cuentas (SplitCraft)`, ''];
  for (const sum of detail.summaries) {
    lines.push(`*Total gastado (${sum.currencyCode}):* ${formatMoney(sum.totalSpent, sum.currencyCode)}`);
    if (sum.settlements.length === 0) {
      lines.push('Todas las cuentas están saldadas.');
    } else {
      lines.push('*Quién le debe a quién:*');
      for (const s of sum.settlements) {
        lines.push(`• ${s.fromName} → ${s.toName}: *${formatMoney(s.amount, sum.currencyCode)}*`);
      }
    }
    lines.push('');
  }
  const shareUrl = `${window.location.origin}/g/${detail.group.shareToken}`;
  lines.push(`Ver detalle online: ${shareUrl}`);
  return lines.join('\n');
}
