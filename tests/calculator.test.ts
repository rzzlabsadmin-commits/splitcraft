import { describe, expect, it } from 'vitest';
import { calculateDraftSummary, consolidateSummariesToCurrency } from '../src/shared/calculator.js';
import type { ExpenseDraft } from '../src/shared/types.js';

function makeDraft(overrides: Partial<ExpenseDraft> = {}): ExpenseDraft {
  return {
    id: 'test-draft',
    title: 'Viaje Test',
    defaultCurrency: 'ARS',
    participants: [
      { id: 'a', name: 'Ana', active: true },
      { id: 'b', name: 'Beto', active: true },
      { id: 'c', name: 'Cami', active: true },
      { id: 'd', name: 'Dani', active: false },
    ],
    expenses: [],
    payments: [],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('calculateDraftSummary', () => {
  it('splits equal_all among active participants with deterministic remainder cents', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Asado',
          amount: 100,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'a',
          splitMode: 'equal_all',
          participantIds: [],
        },
      ],
    });

    const [sum] = calculateDraftSummary(draft);
    expect(sum.totalSpent).toBe(100);
    expect(sum.balances.find((x) => x.participantId === 'd')).toBeUndefined();
    const totalOwed = sum.balances.reduce((acc, b) => acc + Math.round(b.owed * 100), 0);
    expect(totalOwed).toBe(10000);
    expect(sum.settlements).toHaveLength(2);
    expect(sum.settlements.reduce((acc, s) => acc + Math.round(s.amount * 100), 0)).toBe(6666);
  });

  it('handles equal_selected and multi-currency independently', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Nafta',
          amount: 50000,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'a',
          splitMode: 'equal_selected',
          participantIds: ['a', 'b'],
        },
        {
          id: 'e2',
          description: 'Cabaña',
          amount: 300,
          currencyCode: 'USD',
          date: '2026-12-19',
          paidByParticipantId: 'b',
          splitMode: 'equal_all',
          participantIds: [],
        },
      ],
    });

    const summaries = calculateDraftSummary(draft);
    expect(summaries).toHaveLength(2);
    const ars = summaries.find((s) => s.currencyCode === 'ARS')!;
    const usd = summaries.find((s) => s.currencyCode === 'USD')!;

    expect(ars.settlements).toEqual([
      { fromId: 'b', fromName: 'Beto', toId: 'a', toName: 'Ana', amount: 25000 },
    ]);
    expect(usd.settlements).toHaveLength(2);
    expect(usd.totalSpent).toBe(300);
  });

  it('warns when exact shares do not match total amount', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Super',
          amount: 1000,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'a',
          splitMode: 'exact',
          participantIds: [],
          exactShares: { a: 400, b: 400 },
        },
      ],
    });

    const [sum] = calculateDraftSummary(draft);
    expect(sum.warnings.length).toBe(1);
    expect(sum.warnings[0]).toContain('no coincide');
  });

  it('supports shares mode with fractional 0.5x weights', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Escabio',
          amount: 25000,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'a',
          splitMode: 'shares',
          participantIds: ['a', 'b', 'c'],
          shares: { a: 1, b: 1, c: 0.5 },
        },
      ],
    });

    const [sum] = calculateDraftSummary(draft);
    expect(sum.warnings).toHaveLength(0);
    expect(sum.balances.find((x) => x.participantId === 'a')?.owed).toBe(10000);
    expect(sum.balances.find((x) => x.participantId === 'b')?.owed).toBe(10000);
    expect(sum.balances.find((x) => x.participantId === 'c')?.owed).toBe(5000);
  });

  it('supports percentage mode and warns if sum != 100%', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Alquiler',
          amount: 10000,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'a',
          splitMode: 'percentage',
          participantIds: ['a', 'b'],
          percentages: { a: 60, b: 40 },
        },
        {
          id: 'e2',
          description: 'Incompleto',
          amount: 1000,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'a',
          splitMode: 'percentage',
          participantIds: ['a', 'b'],
          percentages: { a: 50, b: 30 },
        },
      ],
    });

    const [sum] = calculateDraftSummary(draft);
    expect(sum.warnings).toHaveLength(1);
    expect(sum.warnings[0]).toContain('80.00%');
  });

  it('supports adjustment mode (+/- on top of equal split)', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Cena',
          amount: 10000,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'a',
          splitMode: 'adjustment',
          participantIds: ['a', 'b'],
          adjustments: { b: 2000 },
        },
      ],
    });

    const [sum] = calculateDraftSummary(draft);
    expect(sum.warnings).toHaveLength(0);
    expect(sum.balances.find((x) => x.participantId === 'a')?.owed).toBe(4000);
    expect(sum.balances.find((x) => x.participantId === 'b')?.owed).toBe(6000);
  });

  it('applies Settle Up payments to reduce and clear simplified debts', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Nafta',
          amount: 30000,
          currencyCode: 'ARS',
          date: '2026-12-19',
          paidByParticipantId: 'a',
          splitMode: 'equal_all',
          participantIds: [],
        },
      ],
      payments: [
        {
          id: 'pay1',
          fromId: 'b',
          toId: 'a',
          amount: 10000,
          currencyCode: 'ARS',
          date: '2026-12-20',
          notes: 'Transferencia MP',
        },
      ],
    });

    const [sum] = calculateDraftSummary(draft);
    expect(sum.totalSpent).toBe(30000);
    expect(sum.balances.find((x) => x.participantId === 'b')?.net).toBe(0);
    expect(sum.settlements).toEqual([
      { fromId: 'c', fromName: 'Cami', toId: 'a', toName: 'Ana', amount: 10000 },
    ]);
  });

  it('supports multiple payers (paidByShares) and itemized splits', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Supermercado',
          amount: 15000,
          currencyCode: 'ARS',
          date: '2026-12-20',
          paidByParticipantId: 'a',
          paidByShares: { a: 10000, b: 5000 },
          splitMode: 'itemized',
          participantIds: ['a', 'b', 'c'],
          items: [
            { id: 'i1', name: 'Carne', amount: 10000, participantIds: ['a', 'b'] },
            { id: 'i2', name: 'Verdura', amount: 5000, participantIds: ['b', 'c'] },
          ],
        },
      ],
    });

    const [sum] = calculateDraftSummary(draft);
    expect(sum.warnings).toHaveLength(0);
    expect(sum.balances.find((x) => x.participantId === 'a')?.paid).toBe(10000);
    expect(sum.balances.find((x) => x.participantId === 'a')?.owed).toBe(5000);
    expect(sum.balances.find((x) => x.participantId === 'b')?.owed).toBe(7500);
    expect(sum.balances.find((x) => x.participantId === 'c')?.owed).toBe(2500);
  });

  it('consolidates multi-currency summaries into a single base currency', () => {
    const draft = makeDraft({
      expenses: [
        {
          id: 'e1',
          description: 'Cena ARS',
          amount: 30000,
          currencyCode: 'ARS',
          date: '2026-12-20',
          paidByParticipantId: 'a',
          splitMode: 'equal_all',
          participantIds: [],
        },
        {
          id: 'e2',
          description: 'Hotel USD',
          amount: 30,
          currencyCode: 'USD',
          date: '2026-12-20',
          paidByParticipantId: 'b',
          splitMode: 'equal_all',
          participantIds: [],
        },
      ],
    });

    const summaries = calculateDraftSummary(draft);
    const consolidated = consolidateSummariesToCurrency(summaries, 'ARS', { ARS: 1, USD: 1000 });
    expect(consolidated.currencyCode).toBe('ARS');
    expect(consolidated.totalSpent).toBe(60000);
    expect(consolidated.settlements).toHaveLength(2);
  });
});
