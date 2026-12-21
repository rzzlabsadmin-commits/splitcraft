import crypto from 'node:crypto';
import { calculateDraftSummary, computeExpenseSharesCents } from '../shared/calculator.js';
import type {
  CurrencySummary,
  DraftExpense,
  DraftPayment,
  ExpenseDraft,
  Participant,
  SplitMode,
} from '../shared/types.js';
import { getPool } from './db.js';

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

export interface SplitCraftRepository {
  healthCheck(): Promise<boolean>;
  listGroups(): Promise<GroupRecord[]>;
  createGroup(input: {
    name: string;
    description?: string;
    defaultCurrency?: string;
    simplifyDebts?: boolean;
  }): Promise<GroupRecord>;
  updateGroup(
    id: string,
    input: {
      name?: string;
      description?: string;
      defaultCurrency?: string;
      simplifyDebts?: boolean;
      whiteboard?: string;
    },
  ): Promise<GroupRecord | null>;
  deleteGroup(id: string): Promise<boolean>;
  getGroupDetailById(id: string): Promise<GroupDetail | null>;
  getGroupDetailByShareToken(shareToken: string): Promise<GroupDetail | null>;
  addParticipant(
    groupId: string,
    input: { name: string; active?: boolean; defaultWeight?: number; notes?: string },
  ): Promise<(Participant & { defaultWeight: number }) | null>;
  updateParticipant(
    id: string,
    input: { name?: string; active?: boolean; defaultWeight?: number; notes?: string },
  ): Promise<(Participant & { defaultWeight: number }) | null>;
  deleteParticipant(id: string): Promise<boolean>;
  createExpense(
    groupId: string,
    input: {
      description: string;
      category?: string;
      amount: number;
      currencyCode?: string;
      splitMode: SplitMode;
      paidByParticipantId: string;
      participantIds?: string[];
      exactShares?: Record<string, number>;
      percentages?: Record<string, number>;
      shares?: Record<string, number>;
      adjustments?: Record<string, number>;
      date?: string;
      notes?: string;
      sourceQuote?: string;
    },
  ): Promise<DraftExpense | null>;
  deleteExpense(id: string): Promise<boolean>;
  createPayment(
    groupId: string,
    input: {
      fromId: string;
      toId: string;
      amount: number;
      currencyCode?: string;
      date?: string;
      notes?: string;
    },
  ): Promise<DraftPayment | null>;
  deletePayment(id: string): Promise<boolean>;
}

function mapGroupRow(row: Record<string, unknown>): GroupRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    defaultCurrency: String(row.default_currency || 'ARS'),
    simplifyDebts: Boolean(row.simplify_debts),
    whiteboard: String(row.whiteboard ?? ''),
    shareToken: String(row.share_token),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

function mapParticipantRow(row: Record<string, unknown>): Participant & { defaultWeight: number } {
  return {
    id: String(row.id),
    name: String(row.name),
    active: Boolean(row.active),
    defaultWeight: Number(row.default_weight ?? 1),
    notes: row.notes ? String(row.notes) : undefined,
  };
}

function mapExpenseRow(row: Record<string, unknown>): DraftExpense {
  const cfg = (row.split_config ?? {}) as Record<string, unknown>;
  return {
    id: String(row.id),
    description: String(row.description),
    category: row.category ? String(row.category) : 'general',
    amount: Number(row.amount_cents) / 100,
    currencyCode: String(row.currency_code || 'ARS'),
    date: String(row.expense_date).slice(0, 10),
    paidByParticipantId: String(row.paid_by_id),
    splitMode: String(row.split_mode) as SplitMode,
    participantIds: Array.isArray(cfg.participantIds) ? (cfg.participantIds as string[]) : [],
    exactShares: cfg.exactShares as Record<string, number> | undefined,
    percentages: cfg.percentages as Record<string, number> | undefined,
    shares: cfg.shares as Record<string, number> | undefined,
    adjustments: cfg.adjustments as Record<string, number> | undefined,
    notes: row.notes ? String(row.notes) : undefined,
    sourceQuote: row.source_quote ? String(row.source_quote) : undefined,
  };
}

function mapPaymentRow(row: Record<string, unknown>): DraftPayment {
  return {
    id: String(row.id),
    fromId: String(row.from_id),
    toId: String(row.to_id),
    amount: Number(row.amount_cents) / 100,
    currencyCode: String(row.currency_code || 'ARS'),
    date: String(row.payment_date).slice(0, 10),
    notes: row.notes ? String(row.notes) : undefined,
  };
}

function generateShareToken(): string {
  return crypto.randomBytes(12).toString('base64url');
}

export class PostgresRepository implements SplitCraftRepository {
  async healthCheck(): Promise<boolean> {
    const res = await getPool().query('SELECT 1 AS ok');
    return res.rows[0]?.ok === 1;
  }

  async listGroups(): Promise<GroupRecord[]> {
    const res = await getPool().query('SELECT * FROM groups ORDER BY updated_at DESC');
    return res.rows.map(mapGroupRow);
  }

  async createGroup(input: {
    name: string;
    description?: string;
    defaultCurrency?: string;
    simplifyDebts?: boolean;
  }): Promise<GroupRecord> {
    const shareToken = generateShareToken();
    const res = await getPool().query(
      `INSERT INTO groups (name, description, default_currency, simplify_debts, share_token)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        input.name,
        input.description ?? null,
        (input.defaultCurrency ?? 'ARS').toUpperCase(),
        input.simplifyDebts ?? true,
        shareToken,
      ],
    );
    return mapGroupRow(res.rows[0]);
  }

  async updateGroup(
    id: string,
    input: {
      name?: string;
      description?: string;
      defaultCurrency?: string;
      simplifyDebts?: boolean;
      whiteboard?: string;
    },
  ): Promise<GroupRecord | null> {
    const res = await getPool().query(
      `UPDATE groups
       SET name = COALESCE($2, name),
           description = COALESCE($3, description),
           default_currency = COALESCE($4, default_currency),
           simplify_debts = COALESCE($5, simplify_debts),
           whiteboard = COALESCE($6, whiteboard),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        input.name ?? null,
        input.description ?? null,
        input.defaultCurrency ? input.defaultCurrency.toUpperCase() : null,
        input.simplifyDebts ?? null,
        input.whiteboard ?? null,
      ],
    );
    return res.rows[0] ? mapGroupRow(res.rows[0]) : null;
  }

  async deleteGroup(id: string): Promise<boolean> {
    const res = await getPool().query('DELETE FROM groups WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  private async hydrateGroupDetail(group: GroupRecord): Promise<GroupDetail> {
    const pool = getPool();
    const [pRes, eRes, payRes] = await Promise.all([
      pool.query('SELECT * FROM participants WHERE group_id = $1 ORDER BY created_at ASC', [group.id]),
      pool.query('SELECT * FROM expenses WHERE group_id = $1 ORDER BY expense_date DESC, created_at DESC', [group.id]),
      pool.query('SELECT * FROM payments WHERE group_id = $1 ORDER BY payment_date DESC, created_at DESC', [group.id]),
    ]);

    const participants = pRes.rows.map(mapParticipantRow);
    const expenses = eRes.rows.map(mapExpenseRow);
    const payments = payRes.rows.map(mapPaymentRow);

    const draft: ExpenseDraft = {
      id: group.id,
      title: group.name,
      defaultCurrency: group.defaultCurrency,
      participants,
      expenses,
      payments,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    };

    return {
      group,
      participants,
      expenses,
      payments,
      summaries: calculateDraftSummary(draft),
    };
  }

  async getGroupDetailById(id: string): Promise<GroupDetail | null> {
    const res = await getPool().query('SELECT * FROM groups WHERE id = $1', [id]);
    if (!res.rows[0]) return null;
    return this.hydrateGroupDetail(mapGroupRow(res.rows[0]));
  }

  async getGroupDetailByShareToken(shareToken: string): Promise<GroupDetail | null> {
    const res = await getPool().query('SELECT * FROM groups WHERE share_token = $1', [shareToken]);
    if (!res.rows[0]) return null;
    return this.hydrateGroupDetail(mapGroupRow(res.rows[0]));
  }

  async addParticipant(
    groupId: string,
    input: { name: string; active?: boolean; defaultWeight?: number; notes?: string },
  ): Promise<(Participant & { defaultWeight: number }) | null> {
    const res = await getPool().query(
      `INSERT INTO participants (group_id, name, active, default_weight, notes)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [groupId, input.name, input.active ?? true, input.defaultWeight ?? 1, input.notes ?? null],
    );
    return res.rows[0] ? mapParticipantRow(res.rows[0]) : null;
  }

  async updateParticipant(
    id: string,
    input: { name?: string; active?: boolean; defaultWeight?: number; notes?: string },
  ): Promise<(Participant & { defaultWeight: number }) | null> {
    const res = await getPool().query(
      `UPDATE participants
       SET name = COALESCE($2, name),
           active = COALESCE($3, active),
           default_weight = COALESCE($4, default_weight),
           notes = COALESCE($5, notes)
       WHERE id = $1
       RETURNING *`,
      [id, input.name ?? null, input.active ?? null, input.defaultWeight ?? null, input.notes ?? null],
    );
    return res.rows[0] ? mapParticipantRow(res.rows[0]) : null;
  }

  async deleteParticipant(id: string): Promise<boolean> {
    const res = await getPool().query('DELETE FROM participants WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async createExpense(
    groupId: string,
    input: {
      description: string;
      category?: string;
      amount: number;
      currencyCode?: string;
      splitMode: SplitMode;
      paidByParticipantId: string;
      participantIds?: string[];
      exactShares?: Record<string, number>;
      percentages?: Record<string, number>;
      shares?: Record<string, number>;
      adjustments?: Record<string, number>;
      date?: string;
      notes?: string;
      sourceQuote?: string;
    },
  ): Promise<DraftExpense | null> {
    const detail = await this.getGroupDetailById(groupId);
    if (!detail) return null;

    const amountCents = Math.round(input.amount * 100);
    const splitConfig = {
      participantIds: input.participantIds ?? [],
      exactShares: input.exactShares,
      percentages: input.percentages,
      shares: input.shares,
      adjustments: input.adjustments,
    };

    const res = await getPool().query(
      `INSERT INTO expenses
       (group_id, description, category, amount_cents, currency_code, split_mode, paid_by_id, split_config, expense_date, notes, source_quote)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)
       RETURNING *`,
      [
        groupId,
        input.description,
        input.category ?? 'general',
        amountCents,
        (input.currencyCode ?? detail.group.defaultCurrency ?? 'ARS').toUpperCase(),
        input.splitMode,
        input.paidByParticipantId,
        JSON.stringify(splitConfig),
        input.date ?? new Date().toISOString().slice(0, 10),
        input.notes ?? null,
        input.sourceQuote ?? null,
      ],
    );

    const created = mapExpenseRow(res.rows[0]);

    // Persist computed shares for SQL reporting/auditing
    const draftForCalc: ExpenseDraft = {
      id: detail.group.id,
      title: detail.group.name,
      defaultCurrency: detail.group.defaultCurrency,
      participants: detail.participants,
      expenses: [created],
      createdAt: detail.group.createdAt,
      updatedAt: detail.group.updatedAt,
    };
    const { paidCents, owedCents } = computeExpenseSharesCents(created, draftForCalc);
    const involvedIds = Array.from(new Set([...Object.keys(paidCents), ...Object.keys(owedCents)]));

    for (const pid of involvedIds) {
      await getPool().query(
        `INSERT INTO expense_shares (expense_id, participant_id, paid_cents, owed_cents)
         VALUES ($1, $2, $3, $4)`,
        [created.id, pid, paidCents[pid] ?? 0, owedCents[pid] ?? 0],
      );
    }

    return created;
  }

  async deleteExpense(id: string): Promise<boolean> {
    const res = await getPool().query('DELETE FROM expenses WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async createPayment(
    groupId: string,
    input: {
      fromId: string;
      toId: string;
      amount: number;
      currencyCode?: string;
      date?: string;
      notes?: string;
    },
  ): Promise<DraftPayment | null> {
    const amountCents = Math.round(input.amount * 100);
    const res = await getPool().query(
      `INSERT INTO payments (group_id, from_id, to_id, amount_cents, currency_code, payment_date, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        groupId,
        input.fromId,
        input.toId,
        amountCents,
        (input.currencyCode ?? 'ARS').toUpperCase(),
        input.date ?? new Date().toISOString().slice(0, 10),
        input.notes ?? null,
      ],
    );
    return res.rows[0] ? mapPaymentRow(res.rows[0]) : null;
  }

  async deletePayment(id: string): Promise<boolean> {
    const res = await getPool().query('DELETE FROM payments WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }
}
