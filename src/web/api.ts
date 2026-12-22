import type {
  CurrencySummary,
  DraftExpense,
  DraftPayment,
  ExpenseLineItem,
  Participant,
  SplitMode,
} from '../shared/types.js';

export interface FxRatesResponse {
  source: 'live' | 'fallback';
  updatedAt: string;
  usdToArs: { oficial: number; blue: number; mep: number };
  eurToUsd: number;
}

export interface ReceiptScanResponse {
  description?: string;
  date?: string;
  currencyCode?: string;
  total?: number;
  items?: Array<{ name: string; amount: number }>;
}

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

export const CLIENT_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      'X-Client-Id': CLIENT_ID,
      ...(init?.headers ?? {}),
    },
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
      paidByShares?: Record<string, number>;
      participantIds?: string[];
      exactShares?: Record<string, number>;
      percentages?: Record<string, number>;
      shares?: Record<string, number>;
      adjustments?: Record<string, number>;
      items?: ExpenseLineItem[];
      date: string;
      notes?: string;
      sourceQuote?: string;
    },
  ) => jsonFetch(`/api/groups/${groupId}/expenses`, { method: 'POST', body: JSON.stringify(body) }),
  updateExpense: (
    expenseId: string,
    body: {
      description: string;
      category?: string;
      amount: number;
      currencyCode: string;
      splitMode: SplitMode;
      paidByParticipantId: string;
      paidByShares?: Record<string, number>;
      participantIds?: string[];
      exactShares?: Record<string, number>;
      percentages?: Record<string, number>;
      shares?: Record<string, number>;
      adjustments?: Record<string, number>;
      items?: ExpenseLineItem[];
      date: string;
      notes?: string;
    },
  ) => jsonFetch(`/api/expenses/${expenseId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteExpense: (id: string) => jsonFetch(`/api/expenses/${id}`, { method: 'DELETE' }),
  getRates: () => jsonFetch<FxRatesResponse>('/api/rates'),
  scanReceipt: (imageBase64: string, mimeType: string) =>
    jsonFetch<ReceiptScanResponse>('/api/receipts/scan', {
      method: 'POST',
      body: JSON.stringify({ imageBase64, mimeType }),
    }),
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

export function exportGroupToCsv(detail: GroupDetail): void {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const pMap = new Map(detail.participants.map((p) => [p.id, p.name]));
  const rows: string[] = [
    ['Fecha', 'Descripción', 'Categoría', 'Pagó', 'Moneda', 'Monto', 'Modo', 'Notas'].map(esc).join(','),
  ];

  for (const exp of detail.expenses) {
    const payer =
      exp.paidByShares && Object.keys(exp.paidByShares).length > 0
        ? Object.entries(exp.paidByShares)
            .filter(([, v]) => v > 0)
            .map(([id, v]) => `${pMap.get(id) ?? id}: ${v}`)
            .join(' + ')
        : pMap.get(exp.paidByParticipantId) ?? exp.paidByParticipantId;
    rows.push(
      [exp.date, exp.description, exp.category ?? '', payer, exp.currencyCode, exp.amount.toFixed(2), exp.splitMode, exp.notes ?? '']
        .map(esc)
        .join(','),
    );
  }

  rows.push('');
  rows.push(['Moneda', 'Participante', 'Pagó', 'Le corresponde', 'Balance neto'].map(esc).join(','));
  for (const s of detail.summaries) {
    for (const b of s.balances) {
      rows.push([s.currencyCode, b.name, b.paid.toFixed(2), b.owed.toFixed(2), b.net.toFixed(2)].map(esc).join(','));
    }
  }

  const blob = new Blob(['\ufeff' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${detail.group.name.replace(/[^a-zA-Z0-9_-]+/g, '_')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
