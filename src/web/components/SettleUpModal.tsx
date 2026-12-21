import React, { useState } from 'react';
import { api, type GroupDetail } from '../api.js';

interface Props {
  detail: GroupDetail;
  initialFromId?: string;
  initialToId?: string;
  initialAmount?: number;
  initialCurrency?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function SettleUpModal({
  detail,
  initialFromId,
  initialToId,
  initialAmount,
  initialCurrency,
  onClose,
  onSaved,
}: Props) {
  const [fromId, setFromId] = useState(initialFromId ?? detail.participants[0]?.id ?? '');
  const [toId, setToId] = useState(initialToId ?? detail.participants[1]?.id ?? '');
  const [amount, setAmount] = useState(initialAmount ? String(initialAmount) : '');
  const [currencyCode, setCurrencyCode] = useState(initialCurrency ?? detail.group.defaultCurrency ?? 'ARS');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('Transferencia');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromId || !toId || fromId === toId || !(Number(amount) > 0)) {
      setError('Seleccioná dos personas distintas y un monto mayor a 0.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.createPayment(detail.group.id, {
        fromId,
        toId,
        amount: Number(amount),
        currencyCode,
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
          <strong>Liquidar deuda (Settle Up)</strong>
          <button className="btn sm" onClick={onClose}>×</button>
        </div>

        <form className="panel-body col" onSubmit={handleSubmit}>
          {error && <div className="neg">{error}</div>}

          <div className="row" style={{ justifyContent: 'center' }}>
            <select value={fromId} onChange={(e) => setFromId(e.target.value)}>
              {detail.participants.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <strong>→ pagó a →</strong>
            <select value={toId} onChange={(e) => setToId(e.target.value)}>
              {detail.participants.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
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
              min="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              style={{ flex: 1 }}
              required
            />
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>

          <input
            placeholder="Nota (ej. Transferencia Mercado Pago)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Registrando...' : 'Registrar pago'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
