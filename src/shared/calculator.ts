import type {
  CurrencySummary,
  DraftExpense,
  DraftPayment,
  ExpenseDraft,
  PersonBalance,
  SettlementTransfer,
} from './types.js';

function toCents(amount: number): number {
  return Math.round((Number.isFinite(amount) ? amount : 0) * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

function distributeByWeightsCents(
  totalCents: number,
  entries: Array<[string, number]>,
): Record<string, number> {
  const owedCents: Record<string, number> = {};
  const positive = entries.filter(([, w]) => Number.isFinite(w) && w > 0);
  const totalWeight = positive.reduce((acc, [, w]) => acc + w, 0);
  if (positive.length === 0 || totalWeight <= 0) return owedCents;

  let assigned = 0;
  for (const [pid, w] of positive) {
    const share = Math.floor((totalCents * w) / totalWeight);
    owedCents[pid] = share;
    assigned += share;
  }

  let remainder = totalCents - assigned;
  for (const [pid] of positive) {
    if (remainder <= 0) break;
    owedCents[pid] += 1;
    remainder -= 1;
  }

  return owedCents;
}

export interface ExpenseShareCents {
  paidCents: Record<string, number>;
  owedCents: Record<string, number>;
  warning?: string;
}

export function computeExpenseSharesCents(
  expense: DraftExpense,
  draft: ExpenseDraft,
): ExpenseShareCents {
  const totalCents = toCents(expense.amount);
  const paidCents: Record<string, number> = {};
  const owedCents: Record<string, number> = {};
  const validParticipantIds = new Set(draft.participants.map((p) => p.id));

  if (totalCents <= 0) {
    return { paidCents, owedCents };
  }

  let warning: string | undefined;

  if (expense.paidByShares && Object.keys(expense.paidByShares).length > 0) {
    let paidSum = 0;
    for (const [pid, val] of Object.entries(expense.paidByShares)) {
      if (!validParticipantIds.has(pid)) continue;
      const c = toCents(val);
      if (c > 0) {
        paidCents[pid] = (paidCents[pid] ?? 0) + c;
        paidSum += c;
      }
    }
    if (paidSum !== totalCents) {
      warning = `Gasto "${expense.description}": la suma pagada (${fromCents(paidSum).toFixed(2)}) no coincide con el total (${fromCents(totalCents).toFixed(2)}).`;
    }
  } else if (validParticipantIds.has(expense.paidByParticipantId)) {
    paidCents[expense.paidByParticipantId] = totalCents;
  } else {
    return {
      paidCents,
      owedCents,
      warning: `Gasto "${expense.description}": pagador no encontrado (${expense.paidByParticipantId}).`,
    };
  }

  if (expense.splitMode === 'itemized') {
    const items = expense.items ?? [];
    if (items.length === 0) {
      return {
        paidCents,
        owedCents,
        warning: warning ?? `Gasto "${expense.description}": no hay ítems cargados.`,
      };
    }
    let itemsSum = 0;
    for (const item of items) {
      const itemCents = toCents(item.amount);
      if (itemCents <= 0) continue;
      itemsSum += itemCents;
      const targets = Array.from(
        new Set(
          (item.participantIds.length > 0
            ? item.participantIds
            : draft.participants.filter((p) => p.active).map((p) => p.id)
          ).filter((id) => validParticipantIds.has(id)),
        ),
      );
      if (targets.length === 0) continue;
      const base = Math.floor(itemCents / targets.length);
      const rem = itemCents - base * targets.length;
      targets.forEach((pid, idx) => {
        owedCents[pid] = (owedCents[pid] ?? 0) + base + (idx < rem ? 1 : 0);
      });
    }
    if (itemsSum !== totalCents && !warning) {
      warning = `Gasto "${expense.description}": la suma de ítems (${fromCents(itemsSum).toFixed(2)}) no coincide con el total (${fromCents(totalCents).toFixed(2)}).`;
    }
    return { paidCents, owedCents, warning };
  }

  if (expense.splitMode === 'exact') {
    const shares = expense.exactShares ?? {};
    let sumCents = 0;
    for (const [pid, val] of Object.entries(shares)) {
      if (!validParticipantIds.has(pid)) continue;
      const c = toCents(val);
      if (c > 0) {
        owedCents[pid] = (owedCents[pid] ?? 0) + c;
        sumCents += c;
      }
    }
    if (sumCents !== totalCents) {
      warning = `Gasto "${expense.description}": la suma exacta (${fromCents(sumCents).toFixed(2)}) no coincide con el total (${fromCents(totalCents).toFixed(2)}).`;
    }
    return { paidCents, owedCents, warning };
  }

  if (expense.splitMode === 'percentage') {
    const pctMap = expense.percentages ?? {};
    const entries = Object.entries(pctMap).filter(
      ([pid, pct]) => validParticipantIds.has(pid) && Number.isFinite(pct) && pct > 0,
    );
    const totalPct = entries.reduce((acc, [, pct]) => acc + pct, 0);
    if (entries.length === 0) {
      return {
        paidCents,
        owedCents,
        warning: `Gasto "${expense.description}": no hay porcentajes definidos.`,
      };
    }
    if (Math.abs(totalPct - 100) > 0.01) {
      warning = `Gasto "${expense.description}": los porcentajes suman ${totalPct.toFixed(2)}% en lugar de 100%.`;
    }
    const distributed = distributeByWeightsCents(totalCents, entries);
    return { paidCents, owedCents: distributed, warning };
  }

  if (expense.splitMode === 'shares') {
    const shareMap = expense.shares ?? {};
    const entries = Object.entries(shareMap).filter(
      ([pid, w]) => validParticipantIds.has(pid) && Number.isFinite(w) && w > 0,
    );
    if (entries.length === 0) {
      return {
        paidCents,
        owedCents,
        warning: `Gasto "${expense.description}": no hay cuotas/pesos definidos.`,
      };
    }
    const distributed = distributeByWeightsCents(totalCents, entries);
    return { paidCents, owedCents: distributed };
  }

  if (expense.splitMode === 'adjustment') {
    const targetIds = Array.from(
      new Set(
        (expense.participantIds.length > 0
          ? expense.participantIds
          : draft.participants.filter((p) => p.active).map((p) => p.id)
        ).filter((id) => validParticipantIds.has(id)),
      ),
    );
    if (targetIds.length === 0) {
      return {
        paidCents,
        owedCents,
        warning: `Gasto "${expense.description}": no hay participantes para aplicar ajustes.`,
      };
    }
    const adjMap = expense.adjustments ?? {};
    let totalAdjCents = 0;
    const adjCentsById: Record<string, number> = {};
    for (const pid of targetIds) {
      const c = toCents(adjMap[pid] ?? 0);
      adjCentsById[pid] = c;
      totalAdjCents += c;
    }
    const remainingCents = totalCents - totalAdjCents;
    if (remainingCents < 0) {
      warning = `Gasto "${expense.description}": los ajustes (${fromCents(totalAdjCents).toFixed(2)}) superan el total (${fromCents(totalCents).toFixed(2)}).`;
    }
    const baseShare = Math.floor(remainingCents / targetIds.length);
    const remainder = remainingCents - baseShare * targetIds.length;
    targetIds.forEach((pid, idx) => {
      owedCents[pid] = baseShare + (idx < remainder ? 1 : 0) + (adjCentsById[pid] ?? 0);
    });
    return { paidCents, owedCents, warning };
  }

  const targetIds =
    expense.splitMode === 'equal_all'
      ? draft.participants.filter((p) => p.active).map((p) => p.id)
      : expense.participantIds.filter((id) => validParticipantIds.has(id));

  const uniqueTargets = Array.from(new Set(targetIds));
  if (uniqueTargets.length === 0) {
    return {
      paidCents,
      owedCents,
      warning: `Gasto "${expense.description}": no hay participantes seleccionados para dividir.`,
    };
  }

  const baseShare = Math.floor(totalCents / uniqueTargets.length);
  const remainder = totalCents - baseShare * uniqueTargets.length;

  uniqueTargets.forEach((pid, idx) => {
    owedCents[pid] = baseShare + (idx < remainder ? 1 : 0);
  });

  return { paidCents, owedCents, warning };
}

export function simplifyDebtsCents(
  netByParticipant: Map<string, number>,
  nameById: Map<string, string>,
): SettlementTransfer[] {
  const debtors: Array<{ id: string; amount: number }> = [];
  const creditors: Array<{ id: string; amount: number }> = [];

  for (const [id, net] of netByParticipant.entries()) {
    if (net < 0) debtors.push({ id, amount: -net });
    else if (net > 0) creditors.push({ id, amount: net });
  }

  debtors.sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));
  creditors.sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));

  const transfers: SettlementTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const settled = Math.min(debtor.amount, creditor.amount);

    if (settled > 0) {
      transfers.push({
        fromId: debtor.id,
        fromName: nameById.get(debtor.id) ?? debtor.id,
        toId: creditor.id,
        toName: nameById.get(creditor.id) ?? creditor.id,
        amount: fromCents(settled),
      });
    }

    debtor.amount -= settled;
    creditor.amount -= settled;

    if (debtor.amount === 0) i++;
    if (creditor.amount === 0) j++;
  }

  return transfers;
}

export function calculateDraftSummary(draft: ExpenseDraft): CurrencySummary[] {
  const byCurrency = new Map<string, { expenses: DraftExpense[]; payments: DraftPayment[] }>();

  for (const exp of draft.expenses) {
    const code = (exp.currencyCode || draft.defaultCurrency || 'ARS').toUpperCase();
    const bucket = byCurrency.get(code) ?? { expenses: [], payments: [] };
    bucket.expenses.push(exp);
    byCurrency.set(code, bucket);
  }

  for (const pay of draft.payments ?? []) {
    const code = (pay.currencyCode || draft.defaultCurrency || 'ARS').toUpperCase();
    const bucket = byCurrency.get(code) ?? { expenses: [], payments: [] };
    bucket.payments.push(pay);
    byCurrency.set(code, bucket);
  }

  if (byCurrency.size === 0) {
    const defaultCode = (draft.defaultCurrency || 'ARS').toUpperCase();
    return [
      {
        currencyCode: defaultCode,
        totalSpent: 0,
        balances: draft.participants
          .filter((p) => p.active)
          .map((p) => ({
            participantId: p.id,
            name: p.name,
            paid: 0,
            owed: 0,
            net: 0,
          })),
        settlements: [],
        warnings: [],
      },
    ];
  }

  const nameById = new Map(draft.participants.map((p) => [p.id, p.name]));
  const summaries: CurrencySummary[] = [];

  for (const [currencyCode, { expenses, payments }] of byCurrency.entries()) {
    const paidMap = new Map<string, number>();
    const owedMap = new Map<string, number>();
    const paymentDeltaMap = new Map<string, number>();
    const warnings: string[] = [];
    let totalSpentCents = 0;

    for (const p of draft.participants) {
      if (p.active) {
        paidMap.set(p.id, 0);
        owedMap.set(p.id, 0);
      }
    }

    for (const exp of expenses) {
      totalSpentCents += toCents(exp.amount);
      const { paidCents, owedCents, warning } = computeExpenseSharesCents(exp, draft);
      if (warning) warnings.push(warning);
      for (const [pid, c] of Object.entries(paidCents)) {
        paidMap.set(pid, (paidMap.get(pid) ?? 0) + c);
      }
      for (const [pid, c] of Object.entries(owedCents)) {
        owedMap.set(pid, (owedMap.get(pid) ?? 0) + c);
      }
    }

    for (const pay of payments) {
      const c = toCents(pay.amount);
      if (c <= 0) continue;
      paymentDeltaMap.set(pay.fromId, (paymentDeltaMap.get(pay.fromId) ?? 0) + c);
      paymentDeltaMap.set(pay.toId, (paymentDeltaMap.get(pay.toId) ?? 0) - c);
    }

    const involvedIds = new Set<string>([
      ...paidMap.keys(),
      ...owedMap.keys(),
      ...paymentDeltaMap.keys(),
    ]);
    const balances: PersonBalance[] = [];
    const netMap = new Map<string, number>();

    for (const pid of involvedIds) {
      const paid = paidMap.get(pid) ?? 0;
      const owed = owedMap.get(pid) ?? 0;
      const payDelta = paymentDeltaMap.get(pid) ?? 0;
      const net = paid - owed + payDelta;
      netMap.set(pid, net);
      balances.push({
        participantId: pid,
        name: nameById.get(pid) ?? pid,
        paid: fromCents(paid),
        owed: fromCents(owed),
        net: fromCents(net),
      });
    }

    balances.sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));

    summaries.push({
      currencyCode,
      totalSpent: fromCents(totalSpentCents),
      balances,
      settlements: simplifyDebtsCents(netMap, nameById),
      warnings,
    });
  }

  return summaries;
}

/**
 * Consolidates multiple CurrencySummary entries into a single target currency
 * using ratesToTarget (e.g. { ARS: 1, USD: 1200, EUR: 1300 } when targetCurrency='ARS')
 * and recalculates minimum simplified settlements.
 */
export function consolidateSummariesToCurrency(
  summaries: CurrencySummary[],
  targetCurrency: string,
  ratesToTarget: Record<string, number>,
): CurrencySummary {
  const target = targetCurrency.toUpperCase();
  const paidMap = new Map<string, number>();
  const owedMap = new Map<string, number>();
  const netMap = new Map<string, number>();
  const nameById = new Map<string, string>();
  const warnings: string[] = [];
  let totalSpentCents = 0;

  for (const s of summaries) {
    const code = s.currencyCode.toUpperCase();
    const rate = code === target ? 1 : ratesToTarget[code];
    if (!rate || !Number.isFinite(rate) || rate <= 0) {
      warnings.push(`Falta tipo de cambio para convertir ${code} a ${target}.`);
      continue;
    }
    totalSpentCents += Math.round(s.totalSpent * rate * 100);
    for (const w of s.warnings) warnings.push(w);
    for (const b of s.balances) {
      nameById.set(b.participantId, b.name);
      paidMap.set(b.participantId, (paidMap.get(b.participantId) ?? 0) + Math.round(b.paid * rate * 100));
      owedMap.set(b.participantId, (owedMap.get(b.participantId) ?? 0) + Math.round(b.owed * rate * 100));
      netMap.set(b.participantId, (netMap.get(b.participantId) ?? 0) + Math.round(b.net * rate * 100));
    }
  }

  const balances: PersonBalance[] = [];
  for (const [pid, name] of nameById.entries()) {
    balances.push({
      participantId: pid,
      name,
      paid: fromCents(paidMap.get(pid) ?? 0),
      owed: fromCents(owedMap.get(pid) ?? 0),
      net: fromCents(netMap.get(pid) ?? 0),
    });
  }
  balances.sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));

  return {
    currencyCode: target,
    totalSpent: fromCents(totalSpentCents),
    balances,
    settlements: simplifyDebtsCents(netMap, nameById),
    warnings,
  };
}
