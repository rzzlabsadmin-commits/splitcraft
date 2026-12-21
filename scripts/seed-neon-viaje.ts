import 'dotenv/config';
import { closePool } from '../src/api/db.js';
import { PostgresRepository } from '../src/api/repository.js';

const GROUP_NAME = 'Viaje finde 19/12 (Villa Gesell)';

async function main() {
  const repo = new PostgresRepository();
  const existing = (await repo.listGroups()).find((g) => g.name === GROUP_NAME);
  if (existing) {
    const detail = await repo.getGroupDetailById(existing.id);
    console.log('ALREADY_SEEDED:', existing.id, 'SHARE_TOKEN:', existing.shareToken);
    console.log('TOTAL_ARS:', detail?.summaries[0]?.totalSpent, 'TRANSFERS:', detail?.summaries[0]?.settlements.length);
    await closePool();
    return;
  }

  const group = await repo.createGroup({
    name: GROUP_NAME,
    description: 'Importado desde Viaje_finde_19_12_(1).zip. Oro fue 1 día (0.5x), Facu Alva no come carne.',
    defaultCurrency: 'ARS',
    simplifyDebts: true,
  });

  await repo.updateGroup(group.id, {
    whiteboard:
      'Reglas del viaje:\n- Facu Alva no participa en Carne ($235.000)\n- Facundo Oropel (Oro) cuenta 0.5x en comida/bebida/almacén (fue 1 día)\n- Pendiente confirmar monto de Guido (audio) y nafta/lavado\n- Alquiler inicial: 8 pagaron $67.000 c/u a Pedro; falta ajustar Negron, Lucio y Facu Alva.',
  });

  const peopleDefs = [
    { key: 'juance', name: 'Juance (Tú)', defaultWeight: 1, notes: 'Armador de cuentas' },
    { key: 'marco', name: 'Marco Scheggia', defaultWeight: 1 },
    { key: 'tomas', name: 'Tomas Napoli', defaultWeight: 1 },
    { key: 'pedro', name: 'Pedro Previley', defaultWeight: 1 },
    { key: 'guille', name: 'Guille Lorenzo', defaultWeight: 1 },
    { key: 'negron', name: 'Negron', defaultWeight: 1, notes: 'Falta ajustar alquiler' },
    { key: 'facu_alva', name: 'Facu Alva', defaultWeight: 1, notes: 'No come carne' },
    { key: 'oro', name: 'Facundo Oropel (Oro)', defaultWeight: 0.5, notes: 'Fue 1 día (0.5x)' },
    { key: 'guido', name: 'Guido Ezequiel Cecive', defaultWeight: 1, notes: 'Falta monto de su audio' },
    { key: 'lucio', name: 'Lucio Napoli', defaultWeight: 1, notes: 'Falta ajustar hospedaje' },
    { key: 'palo', name: 'Palo', defaultWeight: 1 },
  ];

  const idByKey: Record<string, string> = {};
  for (const p of peopleDefs) {
    const created = await repo.addParticipant(group.id, {
      name: p.name,
      active: true,
      defaultWeight: p.defaultWeight,
      notes: p.notes,
    });
    if (!created) throw new Error(`Failed to add participant ${p.name}`);
    idByKey[p.key] = created.id;
  }

  const allSharesOroHalf = Object.fromEntries(
    peopleDefs.map((p) => [idByKey[p.key], p.defaultWeight]),
  );
  const meatSharesNoFacuOroHalf = Object.fromEntries(
    peopleDefs
      .filter((p) => p.key !== 'facu_alva')
      .map((p) => [idByKey[p.key], p.defaultWeight]),
  );
  const allIds = Object.values(idByKey);

  const expenses = [
    {
      description: 'Escabio (bebidas)',
      category: 'Comidas y bebidas',
      amount: 320000,
      paidByParticipantId: idByKey.pedro,
      splitMode: 'shares' as const,
      participantIds: allIds,
      shares: allSharesOroHalf,
      date: '2026-12-20',
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2649] Pedro Previley: 320mil escabio',
    },
    {
      description: 'Carne / Asado',
      category: 'Comidas y bebidas',
      amount: 235000,
      paidByParticipantId: idByKey.guille,
      splitMode: 'shares' as const,
      participantIds: peopleDefs.filter((p) => p.key !== 'facu_alva').map((p) => idByKey[p.key]),
      shares: meatSharesNoFacuOroHalf,
      date: '2026-12-20',
      notes: 'Sin Facu Alva; Oro 0.5x (1 día)',
      sourceQuote: '[L2662] Guille Lorenzo: 235 carne | [L2702] Lucio Napoli: Facu carne no',
    },
    {
      description: 'Almacén (Palo)',
      category: 'Almacén/Super',
      amount: 172000,
      paidByParticipantId: idByKey.palo,
      splitMode: 'shares' as const,
      participantIds: allIds,
      shares: allSharesOroHalf,
      date: '2026-12-20',
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2672] Palo: 172.000 almacén',
    },
    {
      description: 'Almacén (Negron)',
      category: 'Almacén/Super',
      amount: 97000,
      paidByParticipantId: idByKey.negron,
      splitMode: 'shares' as const,
      participantIds: allIds,
      shares: allSharesOroHalf,
      date: '2026-12-20',
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2660] Negron: 97 de almacén',
    },
    {
      description: 'Pan, almacén y verdulería',
      category: 'Almacén/Super',
      amount: 74500,
      paidByParticipantId: idByKey.lucio,
      splitMode: 'shares' as const,
      participantIds: allIds,
      shares: allSharesOroHalf,
      date: '2026-12-20',
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2650] Lucio Napoli: 74.500 pan almacén y verdu',
    },
    {
      description: 'Reserva hospedaje (extra)',
      category: 'Alojamiento/Casa',
      amount: 70000,
      paidByParticipantId: idByKey.negron,
      splitMode: 'equal_all' as const,
      participantIds: allIds,
      date: '2026-12-20',
      notes: 'Revisar junto con el alquiler de $67.000 ya pagado por 8 a Pedro',
      sourceQuote: '[L2660] Negron: 70 de reserva',
    },
    {
      description: 'Compras varias (Marco)',
      category: 'Varios',
      amount: 60000,
      paidByParticipantId: idByKey.marco,
      splitMode: 'shares' as const,
      participantIds: allIds,
      shares: allSharesOroHalf,
      date: '2026-12-20',
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2683] Marco Scheggia: Gaste $60.000',
    },
    {
      description: 'Gastos Guido (PENDIENTE MONTO)',
      category: 'Varios',
      amount: 0,
      paidByParticipantId: idByKey.guido,
      splitMode: 'equal_all' as const,
      participantIds: allIds,
      date: '2026-12-20',
      notes: 'Completar monto: audio omitido [L2663] y Marco dijo "Guido puso bastantes cosas"',
      sourceQuote: '[L2684] Marco Scheggia: Guido puso bastantes cosas',
    },
    {
      description: 'Nafta y lavado autos (PENDIENTE MONTO)',
      category: 'Transporte/Nafta',
      amount: 0,
      paidByParticipantId: idByKey.pedro,
      splitMode: 'equal_all' as const,
      participantIds: allIds,
      date: '2026-12-20',
      notes: 'Guille pidió sumar nafta y lavado de autos [L2674]',
      sourceQuote: '[L2674] Guille Lorenzo: Pibes!! Cuenten la nafta por favor y el lavado de los autos!',
    },
  ];

  for (const exp of expenses) {
    await repo.createExpense(group.id, { ...exp, currencyCode: 'ARS' });
  }

  const detail = await repo.getGroupDetailById(group.id);
  console.log('SEED_GROUP_ID:', group.id);
  console.log('SEED_SHARE_TOKEN:', group.shareToken);
  console.log('TOTAL_ARS:', detail?.summaries[0]?.totalSpent);
  console.log('TRANSFERS:', detail?.summaries[0]?.settlements.length);
  await closePool();
}

main().catch(async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
