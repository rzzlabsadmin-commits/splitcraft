export interface Participant {
  id: string;
  name: string;
  aliases?: string[];
  active: boolean;
  splitwiseUserId?: number;
  splitwiseName?: string;
  messageCount?: number;
  notes?: string;
}

export type SplitMode =
  | 'equal_all'
  | 'equal_selected'
  | 'exact'
  | 'percentage'
  | 'shares'
  | 'adjustment'
  | 'itemized';

export interface ExpenseLineItem {
  id: string;
  name: string;
  amount: number;
  participantIds: string[];
}

export interface DraftExpense {
  id: string;
  description: string;
  category?: string;
  amount: number;
  currencyCode: string;
  date: string;
  paidByParticipantId: string;
  paidByShares?: Record<string, number>;
  splitMode: SplitMode;
  participantIds: string[];
  exactShares?: Record<string, number>;
  percentages?: Record<string, number>;
  shares?: Record<string, number>;
  adjustments?: Record<string, number>;
  items?: ExpenseLineItem[];
  notes?: string;
  sourceQuote?: string;
  splitwiseExpenseId?: number;
  syncedAt?: string;
}

export interface DraftPayment {
  id: string;
  fromId: string;
  toId: string;
  amount: number;
  currencyCode: string;
  date: string;
  notes?: string;
}

export interface ExpenseDraft {
  id: string;
  title: string;
  defaultCurrency: string;
  sourceFile?: string;
  splitwiseGroupId?: number;
  participants: Participant[];
  expenses: DraftExpense[];
  payments?: DraftPayment[];
  createdAt: string;
  updatedAt: string;
}

export interface PersonBalance {
  participantId: string;
  name: string;
  paid: number;
  owed: number;
  net: number;
}

export interface SettlementTransfer {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  amount: number;
}

export interface CurrencySummary {
  currencyCode: string;
  totalSpent: number;
  balances: PersonBalance[];
  settlements: SettlementTransfer[];
  warnings: string[];
}

export interface SplitwiseUser {
  id: number;
  first_name: string;
  last_name?: string | null;
  email?: string;
  default_currency?: string;
  picture?: { small?: string; medium?: string; large?: string };
}

export interface SplitwiseGroupMember {
  id: number;
  first_name: string;
  last_name?: string | null;
  email?: string;
  balance?: Array<{ currency_code: string; amount: string }>;
}

export interface SplitwiseGroup {
  id: number;
  name: string;
  group_type?: string;
  updated_at?: string;
  members: SplitwiseGroupMember[];
  simplify_by_default?: boolean;
  simplified_debts?: Array<{
    from: number;
    to: number;
    amount: string;
    currency_code: string;
  }>;
}

export interface SplitwiseExpenseUser {
  user_id: number;
  paid_share: string;
  owed_share: string;
  net_balance?: string;
  user?: { id: number; first_name: string; last_name?: string | null };
}

export interface SplitwiseExpense {
  id: number;
  group_id: number | null;
  description: string;
  cost: string;
  currency_code: string;
  date: string;
  deleted_at?: string | null;
  payment?: boolean;
  users?: SplitwiseExpenseUser[];
}

export interface SplitwiseFriend {
  id: number;
  first_name: string;
  last_name?: string | null;
  email?: string;
  balance?: Array<{ currency_code: string; amount: string }>;
}

export interface AppConnectionStatus {
  connected: boolean;
  hasApiKey: boolean;
  defaultCurrency: string;
  user?: SplitwiseUser;
  error?: string;
}

export interface AppStatePayload {
  connection: AppConnectionStatus;
  drafts: ExpenseDraft[];
  activeDraftId?: string;
  activeTab?: 'drafts' | 'dashboard' | 'settings';
  groups: SplitwiseGroup[];
}
