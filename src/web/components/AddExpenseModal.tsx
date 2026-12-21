import React, { useMemo, useRef, useState } from 'react';
import { computeExpenseSharesCents } from '../../shared/calculator.js';
import { parseReceiptOcrText } from '../../shared/receipt-parser.js';
import type { DraftExpense, ExpenseLineItem, SplitMode } from '../../shared/types.js';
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
  initialExpense?: DraftExpense;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function AddExpenseModal({ detail, initialExpense, onClose, onSaved }: Props) {
  const activeParticipants = detail.participants.filter((p) => p.active);
  const activeIds = activeParticipants.map((p) => p.id);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [description, setDescription] = useState(initialExpense?.description ?? '');
  const [category, setCategory] = useState(initialExpense?.category ?? 'Comidas y bebidas');
  const [amount, setAmount] = useState(initialExpense ? String(initialExpense.amount) : '');
  const [currencyCode, setCurrencyCode] = useState(
    initialExpense?.currencyCode ?? detail.group.defaultCurrency ?? 'ARS',
  );
  const [date, setDate] = useState(initialExpense?.date ?? new Date().toISOString().slice(0, 10));
  const [multiPayer, setMultiPayer] = useState(
    Boolean(initialExpense?.paidByShares && Object.keys(initialExpense.paidByShares).length > 0),
  );
  const [paidBy, setPaidBy] = useState(
    initialExpense?.paidByParticipantId ?? activeParticipants[0]?.id ?? detail.participants[0]?.id ?? '',
  );
  const [paidByShares, setPaidByShares] = useState<Record<string, number>>(
    initialExpense?.paidByShares ?? {},
  );
  const [splitMode, setSplitMode] = useState<SplitMode>(initialExpense?.splitMode ?? 'equal_all');
  const [selectedIds, setSelectedIds] = useState<string[]>(
    initialExpense?.participantIds?.length ? initialExpense.participantIds : activeIds,
  );
  const [shares, setShares] = useState<Record<string, number>>(
    initialExpense?.shares ??
      Object.fromEntries(detail.participants.map((p) => [p.id, p.active ? p.defaultWeight : 0])),
  );
  const [exactShares, setExactShares] = useState<Record<string, number>>(
    initialExpense?.exactShares ?? {},
  );
  const [percentages, setPercentages] = useState<Record<string, number>>(
    initialExpense?.percentages ?? {},
  );
  const [adjustments, setAdjustments] = useState<Record<string, number>>(
    initialExpense?.adjustments ?? {},
  );
  const [items, setItems] = useState<ExpenseLineItem[]>(
    initialExpense?.items?.length
      ? initialExpense.items
      : [{ id: `item-${Date.now()}`, name: '', amount: 0, participantIds: activeIds }],
  );
  const [notes, setNotes] = useState(initialExpense?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const effectiveAmount =
    splitMode === 'itemized'
      ? items.reduce((acc, it) => acc + (Number(it.amount) || 0), 0)
      : Number(amount) || 0;

  const preview = useMemo(() => {
    return computeExpenseSharesCents(
      {
        id: initialExpense?.id ?? 'preview',
        description: description || 'Gasto',
        amount: effectiveAmount,
        currencyCode,
        date,
        paidByParticipantId: paidBy,
        paidByShares: multiPayer ? paidByShares : undefined,
        splitMode,
        participantIds: selectedIds,
        shares,
        exactShares,
        percentages,
        adjustments,
        items: splitMode === 'itemized' ? items : undefined,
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
  }, [
    effectiveAmount,
    currencyCode,
    date,
    description,
    detail,
    initialExpense,
    paidBy,
    multiPayer,
    paidByShares,
    splitMode,
    selectedIds,
    shares,
    exactShares,
    percentages,
    adjustments,
    items,
  ]);

  const applyScanResult = (
    res: { description?: string; date?: string; currencyCode?: string; total?: number; items?: Array<{ name: string; amount: number }> },
    engineLabel: string,
  ) => {
    if (res.description) setDescription(res.description);
    if (res.date) setDate(res.date.slice(0, 10));
    if (res.currencyCode) setCurrencyCode(res.currencyCode.toUpperCase());
    if (res.items && res.items.length > 0) {
      setSplitMode('itemized');
      setItems(
        res.items.map((it, idx) => ({
          id: `scan-${Date.now()}-${idx}`,
          name: it.name,
          amount: Number(it.amount) || 0,
          participantIds: activeIds,
        })),
      );
      setScanStatus(`${engineLabel}: ${res.items.length} ítems detectados.`);
    } else if (res.total) {
      setAmount(String(res.total));
      setScanStatus(`${engineLabel}: total detectado (${res.total}).`);
    } else {
      setScanStatus(`${engineLabel}: texto leído, revisá los montos manualmente.`);
    }
  };

  const handleScanReceipt = async (file: File) => {
    setScanning(true);
    setScanStatus('Analizando ticket...');
    setError(null);
    try {
      // 1. Try Gemini Vision if configured on server
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        const res = await api.scanReceipt(btoa(binary), file.type || 'image/jpeg');
        applyScanResult(res, 'Gemini Vision');
        return;
      } catch {
        // Automatic fallback to free local browser OCR (tesseract.js)
      }

      setScanStatus('Iniciando OCR gratuito local (0%)...');
      const { recognize } = await import('tesseract.js');
      const ocrResult = await recognize(file, 'spa+eng', {
        logger: (m) => {
          if (m.status === 'recognizing text' && typeof m.progress === 'number') {
            setScanStatus(`OCR gratuito local: ${Math.round(m.progress * 100)}%`);
          }
        },
      });
      const parsed = parseReceiptOcrText(ocrResult.data.text || '');
      applyScanResult(parsed, 'OCR gratuito local');
    } catch (err) {
      setScanStatus(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || !paidBy) {
      setError('Completá la descripción y quién pagó.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        description: description.trim(),
        category,
        amount: effectiveAmount,
        currencyCode,
        splitMode,
        paidByParticipantId: paidBy,
        paidByShares: multiPayer ? paidByShares : undefined,
        participantIds: selectedIds,
        shares: splitMode === 'shares' ? shares : undefined,
        exactShares: splitMode === 'exact' ? exactShares : undefined,
        percentages: splitMode === 'percentage' ? percentages : undefined,
        adjustments: splitMode === 'adjustment' ? adjustments : undefined,
        items: splitMode === 'itemized' ? items.filter((it) => it.name.trim()) : undefined,
        date,
        notes: notes.trim() || undefined,
      };
      if (initialExpense) {
        await api.updateExpense(initialExpense.id, payload);
      } else {
        await api.createExpense(detail.group.id, payload);
      }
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
          <strong>{initialExpense ? 'Editar gasto' : 'Agregar un gasto'}</strong>
          <div className="row">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleScanReceipt(f);
              }}
            />
            <button
              type="button"
              className="btn sm"
              disabled={scanning}
              onClick={() => fileRef.current?.click()}
            >
              {scanning ? 'Escaneando...' : '📷 Escanear ticket (IA)'}
            </button>
            <button className="btn sm" onClick={onClose}>×</button>
          </div>
        </div>

        <form className="panel-body col" onSubmit={handleSubmit}>
          {error && <div className="neg">{error}</div>}
          {scanStatus && <div className="pos" style={{ fontSize: 12 }}>{scanStatus}</div>}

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
              value={splitMode === 'itemized' ? effectiveAmount.toFixed(2) : amount}
              readOnly={splitMode === 'itemized'}
              onChange={(e) => setAmount(e.target.value)}
              style={{ flex: 1 }}
            />
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>

          <div className="row">
            <span className="muted">Pagado por</span>
            {!multiPayer ? (
              <select value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
                {detail.participants.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            ) : (
              <span className="pill">Varias personas</span>
            )}
            <button
              type="button"
              className="btn sm"
              onClick={() => setMultiPayer((v) => !v)}
            >
              {multiPayer ? '1 pagador' : 'Varios pagadores'}
            </button>
            <span className="muted">Dividir:</span>
            <select value={splitMode} onChange={(e) => setSplitMode(e.target.value as SplitMode)}>
              <option value="equal_all">= Todos los activos</option>
              <option value="equal_selected">= Selección</option>
              <option value="shares">Cuotas / Pesos (0.5x, 1x)</option>
              <option value="exact">1.23 Montos exactos</option>
              <option value="percentage">% Porcentajes</option>
              <option value="adjustment">+/- Ajustes</option>
              <option value="itemized">🧾 Desglosado por ítem</option>
            </select>
          </div>

          {multiPayer && (
            <div className="expense-detail col" style={{ gap: 6 }}>
              <strong style={{ fontSize: 12 }}>¿Cuánto pagó cada persona?</strong>
              {detail.participants.map((p) => (
                <div key={p.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span>{p.name}</span>
                  <input
                    type="number"
                    step="0.01"
                    style={{ width: 110, textAlign: 'right' }}
                    placeholder="0.00"
                    value={paidByShares[p.id] ?? ''}
                    onChange={(e) =>
                      setPaidByShares((prev) => ({ ...prev, [p.id]: Number(e.target.value) || 0 }))
                    }
                  />
                </div>
              ))}
            </div>
          )}

          {splitMode === 'itemized' && (
            <div className="col" style={{ gap: 8 }}>
              {items.map((it, idx) => (
                <div key={it.id} className="expense-detail col" style={{ gap: 6 }}>
                  <div className="row">
                    <input
                      style={{ flex: 2 }}
                      placeholder={`Ítem ${idx + 1} (ej. Carne, Bebidas)`}
                      value={it.name}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((x) => (x.id === it.id ? { ...x, name: e.target.value } : x)),
                        )
                      }
                    />
                    <input
                      type="number"
                      step="0.01"
                      style={{ width: 100, textAlign: 'right' }}
                      placeholder="0.00"
                      value={it.amount || ''}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((x) =>
                            x.id === it.id ? { ...x, amount: Number(e.target.value) || 0 } : x,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="btn sm danger"
                      onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                    >
                      ×
                    </button>
                  </div>
                  <div className="row">
                    {detail.participants.map((p) => (
                      <label key={p.id} className="pill" style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={it.participantIds.includes(p.id)}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.id === it.id
                                  ? {
                                      ...x,
                                      participantIds: e.target.checked
                                        ? [...x.participantIds, p.id]
                                        : x.participantIds.filter((id) => id !== p.id),
                                    }
                                  : x,
                              ),
                            )
                          }
                        />{' '}
                        {p.name.split(' ')[0]}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  setItems((prev) => [
                    ...prev,
                    { id: `item-${Date.now()}`, name: '', amount: 0, participantIds: activeIds },
                  ])
                }
              >
                + Agregar ítem
              </button>
            </div>
          )}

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
              {saving ? 'Guardando...' : initialExpense ? 'Guardar cambios' : 'Guardar gasto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
