import React, { useMemo, useState } from 'react';
import { computeExpenseSharesCents } from '../../shared/calculator.js';
import type { SplitMode } from '../../shared/types.js';
import { api, formatMoney, type GroupDetail } from '../api.js';

const CATEGORIES = [
  'Comidas y bebidas',
  'Almacén/Super',
  'Alojamiento/Casa',
  'Transporte/Nafta',
  'Entretenimiento',
  'Servicios',
  'Varios',
  'General',
];

interface Props {
  detail: GroupDetail;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function AddExpenseModal({ detail, onClose, onSaved }: Props) {
  const activeParticipants = detail.participants.filter((p) => p.active);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Comidas y bebidas');
  const [amount, setAmount] = useState('');
  const [currencyCode, setCurrencyCode] = useState(detail.group.defaultCurrency || 'ARS');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [paidBy, setPaidBy] = useState(activeParticipants[0]?.id ?? detail.participants[0]?.id ?? '');
  const [splitMode, setSplitMode] = useState<SplitMode>('equal_all');
  const [selectedIds, setSelectedIds] = useState<string[]>(activeParticipants.map((p) => p.id));
  const [shares, setShares] = useState<Record<string, number>>(
    Object.fromEntries(detail.participants.map((p) => [p.id, p.active ? p.defaultWeight : 0])),
  );
  const [exactShares, setExactShares] = useState<Record<string, number>>({});
  const [percentages, setPercentages] = useState<Record<string, number>>({});
  const [adjustments, setAdjustments] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = useMemo(() => {
    const numAmount = Number(amount) || 0;
    return computeExpenseSharesCents(
      {
        id: 'preview',
        description: description || 'Gasto',
        amount: numAmount,
        currencyCode,
        date,
        paidByParticipantId: paidBy,
        splitMode,
        participantIds: selectedIds,
        shares,
        exactShares,
        percentages,
        adjustments,
      },
      {
        id: detail.group.id,
        title: detail.group.name,
        defaultCurrency: detail.group.defaultCurrency,
        participants: detail.participants,
        expenses: [],
        createdAt: detail.group.createdAt,
        updatedAt: detail.group.updatedAt,
      },
    );
  }, [amount, currencyCode, date, description, detail, paidBy, splitMode, selectedIds, shares, exactShares, percentages, adjustments]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || !paidBy) {
      setError('Completá la descripción y quién pagó.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.createExpense(detail.group.id, {
        description: description.trim(),
        category,
        amount: Number(amount) || 0,
        currencyCode,
        splitMode,
        paidByParticipantId: paidBy,
        participantIds: selectedIds,
        shares: splitMode === 'shares' ? shares : undefined,
        exactShares: splitMode === 'exact' ? exactShares : undefined,
        percentages: splitMode === 'percentage' ? percentages : undefined,
        adjustments: splitMode === 'adjustment' ? adjustments : undefined,
        date,
        notes: notes.trim() || undefined,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <strong>Agregar un gasto</strong>
          <button className="btn sm" onClick={onClose}>×</button>
        </div>

        <form className="panel-body col" onSubmit={handleSubmit}>
          {error && <div className="neg">{error}</div>}

          <div className="row">
            <input
              style={{ flex: 2 }}
              placeholder="Descripción (ej. Asado, Nafta, Cabaña)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div className="row">
            <select value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)}>
              <option value="ARS">ARS</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </select>
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              style={{ flex: 1 }}
            />
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>

          <div className="row">
            <span className="muted">Pagado por</span>
            <select value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
              {detail.participants.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <span className="muted">y dividido</span>
            <select value={splitMode} onChange={(e) => setSplitMode(e.target.value as SplitMode)}>
              <option value="equal_all">= Todos los activos</option>
              <option value="equal_selected">= Selección</option>
              <option value="shares">Cuotas / Pesos (0.5x, 1x)</option>
              <option value="exact">1.23 Montos exactos</option>
              <option value="percentage">% Porcentajes</option>
              <option value="adjustment">+/- Ajustes</option>
            </select>
          </div>

          {splitMode === 'equal_selected' && (
            <div className="col" style={{ gap: 6 }}>
              {detail.participants.map((p) => (
                <label key={p.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(p.id)}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id),
                        )
                      }
                    />{' '}
                    {p.name}
                  </span>
                  <span className="muted">
                    {formatMoney((preview.owedCents[p.id] ?? 0) / 100, currencyCode)}
                  </span>
                </label>
              ))}
            </div>
          )}

          {splitMode === 'shares' && (
            <div className="col" style={{ gap: 6 }}>
              {detail.participants.map((p) => (
                <div key={p.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span>{p.name}</span>
                  <div className="row">
                    {[0, 0.5, 1, 2].map((w) => (
                      <button
                        type="button"
                        key={w}
                        className={`btn sm ${shares[p.id] === w ? 'primary' : ''}`}
                        onClick={() => setShares((prev) => ({ ...prev, [p.id]: w }))}
                      >
                        {w}x
                      </button>
                    ))}
                    <span className="muted" style={{ width: 85, textAlign: 'right' }}>
                      {formatMoney((preview.owedCents[p.id] ?? 0) / 100, currencyCode)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {(splitMode === 'exact' || splitMode === 'percentage' || splitMode === 'adjustment') && (
            <div className="col" style={{ gap: 6 }}>
              {detail.participants.map((p) => {
                const map =
                  splitMode === 'exact'
                    ? exactShares
                    : splitMode === 'percentage'
                      ? percentages
                      : adjustments;
                const setter =
                  splitMode === 'exact'
                    ? setExactShares
                    : splitMode === 'percentage'
                      ? setPercentages
                      : setAdjustments;
                return (
                  <div key={p.id} className="row" style={{ justifyContent: 'space-between' }}>
                    <span>{p.name}</span>
                    <input
                      type="number"
                      step="0.01"
                      style={{ width: 110, textAlign: 'right' }}
                      placeholder={splitMode === 'percentage' ? '%' : '0.00'}
                      value={map[p.id] ?? ''}
                      onChange={(e) =>
                        setter((prev) => ({ ...prev, [p.id]: Number(e.target.value) || 0 }))
                      }
                    />
                  </div>
                );
              })}
            </div>
          )}

          {preview.warning && <div className="neg">{preview.warning}</div>}

          <textarea
            rows={2}
            placeholder="Notas opcionales (ej. cita de WhatsApp o detalle)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn orange" disabled={saving}>
              {saving ? 'Guardando...' : 'Guardar gasto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
