import fs from 'node:fs';
import path from 'node:path';
import { calculateDraftSummary } from '../src/shared/calculator.ts';

const participants = [
  { id: 'juance', name: 'Juance (Tú)', active: true, messageCount: 68, notes: 'Armador de cuentas' },
  { id: 'marco', name: 'Marco Scheggia', active: true, messageCount: 352 },
  { id: 'tomas', name: 'Tomas Napoli', active: true, messageCount: 266 },
  { id: 'pedro', name: 'Pedro Previley', active: true, messageCount: 190 },
  { id: 'guille', name: 'Guille Lorenzo', active: true, messageCount: 155 },
  { id: 'negron', name: 'Negron', active: true, messageCount: 97, notes: 'Falta ajustar alquiler' },
  { id: 'facu_alva', name: 'Facu Alva', active: true, messageCount: 74, notes: 'No come carne' },
  { id: 'oro', name: 'Facundo Oropel (Oro)', active: true, messageCount: 72, notes: 'Fue 1 día (0.5x)' },
  { id: 'guido', name: 'Guido Ezequiel Cecive', active: true, messageCount: 61, notes: 'Falta monto de su audio' },
  { id: 'lucio', name: 'Lucio Napoli', active: true, messageCount: 59, notes: 'Falta ajustar hospedaje' },
  { id: 'palo', name: 'Palo', active: true, messageCount: 57 },
];

function proportionalShares(totalAmount, weights) {
  const totalCents = Math.round(totalAmount * 100);
  const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0);
  const entries = Object.entries(weights);
  const sharesCents = {};
  let assigned = 0;
  for (const [id, w] of entries) {
    const c = Math.floor((totalCents * w) / totalWeight);
    sharesCents[id] = c;
    assigned += c;
  }
  let rem = totalCents - assigned;
  for (const [id] of entries) {
    if (rem <= 0) break;
    sharesCents[id] += 1;
    rem -= 1;
  }
  const result = {};
  for (const [id, c] of Object.entries(sharesCents)) {
    result[id] = Math.round(c) / 100;
  }
  return result;
}

const allWeightsOroHalf = Object.fromEntries(
  participants.map((p) => [p.id, p.id === 'oro' ? 0.5 : 1]),
);

const meatWeightsNoFacuOroHalf = Object.fromEntries(
  participants
    .filter((p) => p.id !== 'facu_alva')
    .map((p) => [p.id, p.id === 'oro' ? 0.5 : 1]),
);

const now = new Date().toISOString();
const draft = {
  id: 'viaje-finde-19-12',
  title: 'Viaje finde 19/12 (Villa Gesell)',
  defaultCurrency: 'ARS',
  sourceFile: 'Viaje_finde_19_12_(1).zip',
  participants,
  expenses: [
    {
      id: 'exp-pedro-escabio',
      description: 'Escabio (bebidas)',
      amount: 320000,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'pedro',
      splitMode: 'exact',
      participantIds: participants.map((p) => p.id),
      exactShares: proportionalShares(320000, allWeightsOroHalf),
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2649] Pedro Previley: 320mil escabio',
    },
    {
      id: 'exp-guille-carne',
      description: 'Carne / Asado',
      amount: 235000,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'guille',
      splitMode: 'exact',
      participantIds: participants.filter((p) => p.id !== 'facu_alva').map((p) => p.id),
      exactShares: proportionalShares(235000, meatWeightsNoFacuOroHalf),
      notes: 'Sin Facu Alva; Oro 0.5x (1 día)',
      sourceQuote: '[L2662] Guille Lorenzo: 235 carne | [L2702] Lucio Napoli: Facu carne no',
    },
    {
      id: 'exp-palo-almacen',
      description: 'Almacén (Palo)',
      amount: 172000,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'palo',
      splitMode: 'exact',
      participantIds: participants.map((p) => p.id),
      exactShares: proportionalShares(172000, allWeightsOroHalf),
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2672] Palo: 172.000 almacén',
    },
    {
      id: 'exp-negron-almacen',
      description: 'Almacén (Negron)',
      amount: 97000,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'negron',
      splitMode: 'exact',
      participantIds: participants.map((p) => p.id),
      exactShares: proportionalShares(97000, allWeightsOroHalf),
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2660] Negron: 97 de almacén',
    },
    {
      id: 'exp-lucio-pan-verdu',
      description: 'Pan, almacén y verdulería',
      amount: 74500,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'lucio',
      splitMode: 'exact',
      participantIds: participants.map((p) => p.id),
      exactShares: proportionalShares(74500, allWeightsOroHalf),
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2650] Lucio Napoli: 74.500 pan almacén y verdu',
    },
    {
      id: 'exp-negron-reserva',
      description: 'Reserva hospedaje (extra)',
      amount: 70000,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'negron',
      splitMode: 'equal_all',
      participantIds: participants.map((p) => p.id),
      notes: 'Revisar junto con el alquiler de $67.000 ya pagado por 8 a Pedro',
      sourceQuote: '[L2660] Negron: 70 de reserva',
    },
    {
      id: 'exp-marco-varios',
      description: 'Compras varias (Marco)',
      amount: 60000,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'marco',
      splitMode: 'exact',
      participantIds: participants.map((p) => p.id),
      exactShares: proportionalShares(60000, allWeightsOroHalf),
      notes: 'Oro 0.5x (1 día), resto 1x',
      sourceQuote: '[L2683] Marco Scheggia: Gaste $60.000',
    },
    {
      id: 'exp-guido-pendiente',
      description: 'Gastos Guido (PENDIENTE MONTO)',
      amount: 0,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'guido',
      splitMode: 'equal_all',
      participantIds: participants.map((p) => p.id),
      notes: 'Completar monto: audio omitido [L2663] y Marco dijo "Guido puso bastantes cosas"',
      sourceQuote: '[L2684] Marco Scheggia: Guido puso bastantes cosas',
    },
    {
      id: 'exp-nafta-pendiente',
      description: 'Nafta y lavado autos (PENDIENTE MONTO)',
      amount: 0,
      currencyCode: 'ARS',
      date: '2026-12-20',
      paidByParticipantId: 'pedro',
      splitMode: 'equal_all',
      participantIds: participants.map((p) => p.id),
      notes: 'Guille pidió sumar nafta y lavado de autos [L2674]',
      sourceQuote: '[L2674] Guille Lorenzo: Pibes!! Cuenten la nafta por favor y el lavado de los autos!',
    },
  ],
  createdAt: now,
  updatedAt: now,
};

const dataDir = path.resolve('data');
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'drafts.json'), JSON.stringify({ drafts: [draft] }, null, 2), 'utf-8');

const [summary] = calculateDraftSummary(draft);
console.log(JSON.stringify(summary, null, 2));
