import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { consolidateSummariesToCurrency } from '../shared/calculator.js';
import type { DraftExpense } from '../shared/types.js';
import {
  api,
  CLIENT_ID,
  exportGroupToCsv,
  formatMoney,
  formatWhatsAppSummary,
  type FxRatesResponse,
  type GroupDetail,
  type GroupRecord,
} from './api.js';
import { AddExpenseModal } from './components/AddExpenseModal.js';
import { SettleUpModal } from './components/SettleUpModal.js';
import { WhatsAppImportModal } from './components/WhatsAppImportModal.js';

function getShareTokenFromUrl(): string | null {
  const match = window.location.pathname.match(/^\/g\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function SplitCraftApp() {
  const shareToken = useMemo(() => getShareTokenFromUrl(), []);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [search, setSearch] = useState('');
  const [rightTab, setRightTab] = useState<'balances' | 'charts' | 'people' | 'whiteboard' | 'share'>('balances');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // FX consolidation
  const [fxRates, setFxRates] = useState<FxRatesResponse | null>(null);
  const [consolidateTo, setConsolidateTo] = useState<'none' | 'ARS' | 'USD' | 'EUR'>('none');
  const [usdArsRate, setUsdArsRate] = useState(1180);

  // Modals
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [editingExpense, setEditingExpense] = useState<DraftExpense | null>(null);
  const [settlePreset, setSettlePreset] = useState<{
    fromId?: string;
    toId?: string;
    amount?: number;
    currency?: string;
  } | null>(null);
  const [showImport, setShowImport] = useState(false);

  // Quick forms
  const [newGroupName, setNewGroupName] = useState('');
  const [newParticipantName, setNewParticipantName] = useState('');
  const [whiteboardDraft, setWhiteboardDraft] = useState('');
  const whiteboardDirtyRef = useRef(false);
  const [liveStatus, setLiveStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const loadDetail = useCallback(
    async (groupId?: string | null, options?: { preserveWhiteboard?: boolean }) => {
      setError(null);
      try {
        const data = shareToken
          ? await api.getSharedGroup(shareToken)
          : groupId
            ? await api.getGroupDetail(groupId)
            : null;
        setDetail(data);
        if (data && (!options?.preserveWhiteboard || !whiteboardDirtyRef.current)) {
          setWhiteboardDraft(data.group.whiteboard || '');
          whiteboardDirtyRef.current = false;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [shareToken],
  );

  const loadGroups = useCallback(async (selectId?: string) => {
    if (shareToken) {
      await loadDetail();
      return;
    }
    try {
      const list = await api.listGroups();
      setGroups(list);
      const nextId = selectId ?? selectedGroupId ?? list[0]?.id ?? null;
      setSelectedGroupId(nextId);
      if (nextId) await loadDetail(nextId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [shareToken, selectedGroupId, loadDetail]);

  useEffect(() => {
    void loadGroups();
    api
      .getRates()
      .then((r) => {
        setFxRates(r);
        setUsdArsRate(r.usdToArs.mep);
      })
      .catch(() => {});
  }, [shareToken]);

  // Live sync via Server-Sent Events (SSE)
  useEffect(() => {
    if (!shareToken && !selectedGroupId) return;

    const streamUrl = shareToken
      ? `/api/share/${encodeURIComponent(shareToken)}/events`
      : `/api/groups/${encodeURIComponent(selectedGroupId!)}/events`;

    setLiveStatus('connecting');
    const es = new EventSource(streamUrl);
    let wasDisconnected = false;
    let refreshTimer: number | null = null;

    const liveToastLabel = (type?: string): string => {
      switch (type) {
        case 'expense_created':
          return 'Actualizado en vivo: nuevo gasto';
        case 'expense_updated':
          return 'Actualizado en vivo: gasto editado';
        case 'expense_deleted':
          return 'Actualizado en vivo: gasto eliminado';
        case 'payment_created':
          return 'Actualizado en vivo: pago registrado';
        case 'payment_deleted':
          return 'Actualizado en vivo: pago eliminado';
        case 'participant_created':
        case 'participant_updated':
        case 'participant_deleted':
          return 'Actualizado en vivo: participantes';
        case 'group_updated':
          return 'Actualizado en vivo: grupo / pizarra';
        default:
          return 'Actualizado en vivo';
      }
    };

    const handleConnected = () => {
      setLiveStatus('live');
      if (wasDisconnected) {
        wasDisconnected = false;
        void loadDetail(selectedGroupId, { preserveWhiteboard: true });
      }
    };

    es.addEventListener('connected', handleConnected);
    es.onopen = handleConnected;

    es.addEventListener('group_changed', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent).data) as {
          type?: string;
          actorClientId?: string;
        };
        if (payload.actorClientId && payload.actorClientId === CLIENT_ID) {
          return;
        }
        if (payload.type === 'group_deleted') {
          setDetail(null);
          setError('Este grupo fue eliminado por otro participante.');
          showToast('Este grupo fue eliminado');
          return;
        }
        if (refreshTimer !== null) {
          window.clearTimeout(refreshTimer);
        }
        refreshTimer = window.setTimeout(() => {
          refreshTimer = null;
          void loadDetail(selectedGroupId, { preserveWhiteboard: true });
          showToast(liveToastLabel(payload.type));
        }, 150);
      } catch {
        void loadDetail(selectedGroupId, { preserveWhiteboard: true });
      }
    });

    es.onerror = () => {
      wasDisconnected = true;
      setLiveStatus('reconnecting');
    };

    return () => {
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
      es.close();
    };
  }, [shareToken, selectedGroupId, loadDetail, showToast]);

  // Silent catch-up when returning to the tab or regaining connectivity
  useEffect(() => {
    if (!shareToken && !selectedGroupId) return;

    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadDetail(selectedGroupId, { preserveWhiteboard: true });
      }
    };
    const refreshOnOnline = () => {
      void loadDetail(selectedGroupId, { preserveWhiteboard: true });
    };

    document.addEventListener('visibilitychange', refreshIfVisible);
    window.addEventListener('online', refreshOnOnline);
    return () => {
      document.removeEventListener('visibilitychange', refreshIfVisible);
      window.removeEventListener('online', refreshOnOnline);
    };
  }, [shareToken, selectedGroupId, loadDetail]);

  const displayedSummaries = useMemo(() => {
    if (!detail) return [];
    if (consolidateTo === 'none') return detail.summaries;
    const eurUsd = fxRates?.eurToUsd ?? 1.08;
    const ratesToTarget: Record<string, number> =
      consolidateTo === 'ARS'
        ? { ARS: 1, USD: usdArsRate, EUR: usdArsRate * eurUsd }
        : consolidateTo === 'USD'
          ? { USD: 1, ARS: 1 / usdArsRate, EUR: eurUsd }
          : { EUR: 1, USD: 1 / eurUsd, ARS: 1 / (usdArsRate * eurUsd) };
    return [consolidateSummariesToCurrency(detail.summaries, consolidateTo, ratesToTarget)];
  }, [detail, consolidateTo, usdArsRate, fxRates]);

  const categoryChart = useMemo(() => {
    if (!detail) return [];
    const totals = new Map<string, number>();
    for (const e of detail.expenses) {
      const cat = e.category || 'General';
      totals.set(cat, (totals.get(cat) ?? 0) + e.amount);
    }
    const list = Array.from(totals.entries()).sort((a, b) => b[1] - a[1]);
    const max = list[0]?.[1] || 1;
    return list.map(([label, value]) => ({ label, value, pct: Math.round((value / max) * 100) }));
  }, [detail]);

  const monthChart = useMemo(() => {
    if (!detail) return [];
    const totals = new Map<string, number>();
    for (const e of detail.expenses) {
      const m = e.date.slice(0, 7);
      totals.set(m, (totals.get(m) ?? 0) + e.amount);
    }
    const list = Array.from(totals.entries()).sort((a, b) => b[0].localeCompare(a[0]));
    const max = Math.max(...list.map((x) => x[1]), 1);
    return list.map(([label, value]) => ({ label, value, pct: Math.round((value / max) * 100) }));
  }, [detail]);

  const filteredGroups = useMemo(
    () => groups.filter((g) => g.name.toLowerCase().includes(search.toLowerCase())),
    [groups, search],
  );

  const participantMap = useMemo(
    () => new Map((detail?.participants ?? []).map((p) => [p.id, p])),
    [detail],
  );

  const groupedByMonth = useMemo(() => {
    if (!detail) return [];
    const map = new Map<string, Array<{ type: 'expense' | 'payment'; date: string; item: unknown }>>();
    for (const exp of detail.expenses) {
      const key = exp.date.slice(0, 7);
      const arr = map.get(key) ?? [];
      arr.push({ type: 'expense', date: exp.date, item: exp });
      map.set(key, arr);
    }
    for (const pay of detail.payments) {
      const key = pay.date.slice(0, 7);
      const arr = map.get(key) ?? [];
      arr.push({ type: 'payment', date: pay.date, item: pay });
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [detail]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const g = await api.createGroup({ name: newGroupName.trim(), defaultCurrency: 'ARS' });
    setNewGroupName('');
    await loadGroups(g.id);
    showToast(`Grupo "${g.name}" creado`);
  };

  const handleAddParticipant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !newParticipantName.trim()) return;
    await api.addParticipant(detail.group.id, { name: newParticipantName.trim() });
    setNewParticipantName('');
    await loadDetail(detail.group.id);
  };

  const handleCopyShareLink = async () => {
    if (!detail) return;
    const url = `${window.location.origin}/g/${detail.group.shareToken}`;
    await navigator.clipboard.writeText(url);
    showToast('Link compartible copiado al portapapeles');
  };

  const handleCopyWhatsApp = async () => {
    if (!detail) return;
    await navigator.clipboard.writeText(formatWhatsAppSummary(detail));
    showToast('Resumen para WhatsApp copiado');
  };

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">SC</span>
          <span>SplitCraft</span>
          {shareToken && <span className="pill">Vista compartida</span>}
        </div>
        <div className="row">
          {!shareToken && (
            <button className="btn sm" onClick={() => setShowImport(true)}>
              Importar WhatsApp
            </button>
          )}
          <button
            className="btn sm"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'light' ? '🌙 Oscuro' : '☀️ Claro'}
          </button>
        </div>
      </header>

      <div className={`layout ${shareToken ? 'shared-mode' : ''}`}>
        {/* Left Sidebar */}
        {!shareToken && (
          <aside className="panel">
            <div className="panel-header">
              <strong>Grupos</strong>
              <span className="pill">{groups.length}</span>
            </div>
            <div className="panel-body col">
              <input
                placeholder="Filtrar por nombre..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="col" style={{ gap: 4 }}>
                {filteredGroups.map((g) => (
                  <button
                    key={g.id}
                    className={`group-item ${g.id === selectedGroupId ? 'active' : ''}`}
                    onClick={() => {
                      whiteboardDirtyRef.current = false;
                      setSelectedGroupId(g.id);
                      void loadDetail(g.id);
                    }}
                  >
                    <span>{g.name}</span>
                    <span className="muted">{g.defaultCurrency}</span>
                  </button>
                ))}
              </div>
              <form className="row" onSubmit={handleCreateGroup}>
                <input
                  style={{ flex: 1 }}
                  placeholder="Nuevo grupo..."
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                />
                <button className="btn primary sm" type="submit">+</button>
              </form>
            </div>
          </aside>
        )}

        {/* Center Feed */}
        <main className="panel">
          {error && <div className="panel-body neg">{error}</div>}
          {!detail ? (
            <div className="panel-body muted">
              Seleccioná o creá un grupo para empezar a dividir gastos sin límites.
            </div>
          ) : (
            <>
              <div className="panel-header">
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <h2 style={{ margin: 0, fontSize: 18 }}>{detail.group.name}</h2>
                    <span className="live-badge" title="Sincronización automática en tiempo real">
                      <span
                        className={`live-dot ${liveStatus === 'reconnecting' ? 'reconnecting' : liveStatus === 'connecting' ? 'connecting' : ''}`}
                      />
                      {liveStatus === 'live'
                        ? 'En vivo'
                        : liveStatus === 'reconnecting'
                          ? 'Reconectando...'
                          : 'Conectando...'}
                    </span>
                  </div>
                  <div className="muted">
                    {detail.participants.filter((p) => p.active).length} participantes activos ·{' '}
                    {detail.expenses.length} gastos
                  </div>
                </div>
                <div className="row">
                  <button className="btn orange" onClick={() => setShowAddExpense(true)}>
                    + Agregar gasto
                  </button>
                  <button className="btn primary" onClick={() => setSettlePreset({})}>
                    Saldar deuda
                  </button>
                  <button className="btn sm" onClick={handleCopyWhatsApp}>
                    Copiar WhatsApp
                  </button>
                  <button className="btn sm" onClick={handleCopyShareLink}>
                    Link
                  </button>
                </div>
              </div>

              {groupedByMonth.length === 0 ? (
                <div className="panel-body muted">
                  Todavía no hay gastos cargados. Hacé clic en "+ Agregar gasto" para empezar.
                </div>
              ) : (
                groupedByMonth.map(([month, rows]) => (
                  <div key={month}>
                    <div className="month-heading">{month}</div>
                    {rows.map((entry) => {
                      if (entry.type === 'payment') {
                        const pay = entry.item as GroupDetail['payments'][number];
                        const from = participantMap.get(pay.fromId)?.name ?? pay.fromId;
                        const to = participantMap.get(pay.toId)?.name ?? pay.toId;
                        return (
                          <div key={pay.id} className="expense-row">
                            <div className="expense-grid">
                              <div className="date-badge">{pay.date.slice(5)}</div>
                              <div>
                                <span className="pos">✓ Pago:</span> <strong>{from}</strong> pagó a{' '}
                                <strong>{to}</strong>
                                {pay.notes && <div className="muted">{pay.notes}</div>}
                              </div>
                              <div style={{ textAlign: 'right' }}>
                                <div className="pos">{formatMoney(pay.amount, pay.currencyCode)}</div>
                                <button
                                  className="btn sm danger"
                                  onClick={async () => {
                                    await api.deletePayment(pay.id);
                                    await loadDetail(detail.group.id);
                                  }}
                                >
                                  Borrar
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      const exp = entry.item as GroupDetail['expenses'][number];
                      const payer = participantMap.get(exp.paidByParticipantId)?.name ?? 'Desconocido';
                      const isExpanded = expandedId === exp.id;
                      return (
                        <div
                          key={exp.id}
                          className="expense-row"
                          onClick={() => setExpandedId(isExpanded ? null : exp.id)}
                        >
                          <div className="expense-grid">
                            <div className="date-badge">{exp.date.slice(5)}</div>
                            <div>
                              <strong>{exp.description}</strong>{' '}
                              {exp.category && <span className="pill">{exp.category}</span>}
                              {exp.amount === 0 && <span className="pill neg">Pendiente</span>}
                              <div className="muted">Pagó {payer}</div>
                            </div>
                            <div style={{ textAlign: 'right', fontWeight: 700 }}>
                              {formatMoney(exp.amount, exp.currencyCode)}
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="expense-detail" onClick={(e) => e.stopPropagation()}>
                              {exp.notes && <div><strong>Nota:</strong> {exp.notes}</div>}
                              {exp.sourceQuote && <div className="muted">WhatsApp: {exp.sourceQuote}</div>}
                              <div className="row" style={{ marginTop: 8, justifyContent: 'space-between' }}>
                                <span className="muted">Modo: {exp.splitMode}</span>
                                <div className="row">
                                  <button
                                    className="btn sm"
                                    onClick={() => setEditingExpense(exp)}
                                  >
                                    Editar
                                  </button>
                                  <button
                                    className="btn sm danger"
                                    onClick={async () => {
                                      await api.deleteExpense(exp.id);
                                      await loadDetail(detail.group.id);
                                      showToast('Gasto eliminado');
                                    }}
                                  >
                                    Eliminar
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
            </>
          )}
        </main>

        {/* Right Context Panel */}
        {detail && (
          <aside className="panel">
            <div className="tabs">
              <button
                className={`tab ${rightTab === 'balances' ? 'active' : ''}`}
                onClick={() => setRightTab('balances')}
              >
                Saldos
              </button>
              <button
                className={`tab ${rightTab === 'charts' ? 'active' : ''}`}
                onClick={() => setRightTab('charts')}
              >
                Gráficos
              </button>
              <button
                className={`tab ${rightTab === 'people' ? 'active' : ''}`}
                onClick={() => setRightTab('people')}
              >
                Personas
              </button>
              <button
                className={`tab ${rightTab === 'whiteboard' ? 'active' : ''}`}
                onClick={() => setRightTab('whiteboard')}
              >
                Pizarra
              </button>
              <button
                className={`tab ${rightTab === 'share' ? 'active' : ''}`}
                onClick={() => setRightTab('share')}
              >
                Compartir
              </button>
            </div>

            <div className="panel-body col">
              {rightTab === 'balances' && (
                <>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="muted">Moneda:</span>
                    <select
                      value={consolidateTo}
                      onChange={(e) => setConsolidateTo(e.target.value as 'none' | 'ARS' | 'USD' | 'EUR')}
                    >
                      <option value="none">Por moneda (separado)</option>
                      <option value="ARS">Consolidar en ARS</option>
                      <option value="USD">Consolidar en USD</option>
                      <option value="EUR">Consolidar en EUR</option>
                    </select>
                  </div>

                  {consolidateTo !== 'none' && (
                    <div className="expense-detail col" style={{ gap: 6 }}>
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <span className="muted">1 USD = ARS</span>
                        <input
                          type="number"
                          style={{ width: 95, textAlign: 'right' }}
                          value={usdArsRate}
                          onChange={(e) => setUsdArsRate(Number(e.target.value) || 1)}
                        />
                      </div>
                      {fxRates && (
                        <div className="row">
                          <button className="btn sm" onClick={() => setUsdArsRate(fxRates.usdToArs.mep)}>
                            MEP ({fxRates.usdToArs.mep})
                          </button>
                          <button className="btn sm" onClick={() => setUsdArsRate(fxRates.usdToArs.blue)}>
                            Blue ({fxRates.usdToArs.blue})
                          </button>
                          <button className="btn sm" onClick={() => setUsdArsRate(fxRates.usdToArs.oficial)}>
                            Oficial ({fxRates.usdToArs.oficial})
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {displayedSummaries.map((sum) => (
                    <div key={sum.currencyCode} className="col">
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <strong>Total ({sum.currencyCode})</strong>
                        <span className="pill">{formatMoney(sum.totalSpent, sum.currencyCode)}</span>
                      </div>

                      <strong style={{ fontSize: 13 }}>Quién le debe a quién</strong>
                      {sum.settlements.length === 0 ? (
                        <div className="muted">Todas las cuentas están saldadas.</div>
                      ) : (
                        sum.settlements.map((s, idx) => (
                          <div key={idx} className="transfer-card">
                            <div>
                              <strong>{s.fromName}</strong> → <strong>{s.toName}</strong>
                              <div className="pos">{formatMoney(s.amount, sum.currencyCode)}</div>
                            </div>
                            <button
                              className="btn sm primary"
                              onClick={() =>
                                setSettlePreset({
                                  fromId: s.fromId,
                                  toId: s.toId,
                                  amount: s.amount,
                                  currency: sum.currencyCode,
                                })
                              }
                            >
                              Saldar
                            </button>
                          </div>
                        ))
                      )}

                      <strong style={{ fontSize: 13, marginTop: 6 }}>Saldos por persona</strong>
                      {sum.balances.map((b) => (
                        <div key={b.participantId} className="row" style={{ justifyContent: 'space-between' }}>
                          <span>{b.name}</span>
                          <span className={b.net > 0 ? 'pos' : b.net < 0 ? 'neg' : 'muted'}>
                            {b.net > 0 ? '+' : ''}
                            {formatMoney(b.net, sum.currencyCode)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </>
              )}

              {rightTab === 'charts' && (
                <div className="col">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <strong>Por categoría</strong>
                    <button className="btn sm primary" onClick={() => exportGroupToCsv(detail)}>
                      Exportar CSV (Excel)
                    </button>
                  </div>
                  {categoryChart.map((c) => (
                    <div key={c.label} className="col" style={{ gap: 3 }}>
                      <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                        <span>{c.label}</span>
                        <strong>{formatMoney(c.value, detail.group.defaultCurrency)}</strong>
                      </div>
                      <div style={{ height: 8, background: 'var(--surface-alt)', borderRadius: 99, overflow: 'hidden' }}>
                        <div style={{ width: `${c.pct}%`, height: '100%', background: 'var(--accent)' }} />
                      </div>
                    </div>
                  ))}

                  <strong style={{ marginTop: 8 }}>Por mes</strong>
                  {monthChart.map((m) => (
                    <div key={m.label} className="col" style={{ gap: 3 }}>
                      <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                        <span>{m.label}</span>
                        <strong>{formatMoney(m.value, detail.group.defaultCurrency)}</strong>
                      </div>
                      <div style={{ height: 8, background: 'var(--surface-alt)', borderRadius: 99, overflow: 'hidden' }}>
                        <div style={{ width: `${m.pct}%`, height: '100%', background: 'var(--orange)' }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {rightTab === 'people' && (
                <div className="col">
                  {detail.participants.map((p) => (
                    <div key={p.id} className="row" style={{ justifyContent: 'space-between' }}>
                      <label className="row">
                        <input
                          type="checkbox"
                          checked={p.active}
                          onChange={async (e) => {
                            await api.updateParticipant(p.id, { active: e.target.checked });
                            await loadDetail(detail.group.id);
                          }}
                        />
                        <span>{p.name}</span>
                      </label>
                      <span className="pill">{p.defaultWeight}x</span>
                    </div>
                  ))}
                  <form className="row" onSubmit={handleAddParticipant}>
                    <input
                      style={{ flex: 1 }}
                      placeholder="Agregar persona..."
                      value={newParticipantName}
                      onChange={(e) => setNewParticipantName(e.target.value)}
                    />
                    <button className="btn primary sm" type="submit">+</button>
                  </form>
                </div>
              )}

              {rightTab === 'whiteboard' && (
                <div className="col">
                  <textarea
                    rows={8}
                    value={whiteboardDraft}
                    onChange={(e) => {
                      whiteboardDirtyRef.current = true;
                      setWhiteboardDraft(e.target.value);
                    }}
                    placeholder="Alias, CBU, reglas del viaje..."
                  />
                  <button
                    className="btn primary"
                    onClick={async () => {
                      await api.updateGroup(detail.group.id, { whiteboard: whiteboardDraft });
                      whiteboardDirtyRef.current = false;
                      await loadDetail(detail.group.id);
                      showToast('Pizarra guardada');
                    }}
                  >
                    Guardar pizarra
                  </button>
                </div>
              )}

              {rightTab === 'share' && (
                <div className="col">
                  <div className="muted">
                    Compartí este link con tus amigos para que vean las cuentas sin iniciar sesión:
                  </div>
                  <input readOnly value={`${window.location.origin}/g/${detail.group.shareToken}`} />
                  <button className="btn primary" onClick={handleCopyShareLink}>
                    Copiar link compartible
                  </button>
                  <button className="btn" onClick={handleCopyWhatsApp}>
                    Copiar resumen para WhatsApp
                  </button>
                  <textarea readOnly rows={8} value={formatWhatsAppSummary(detail)} />
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {(showAddExpense || editingExpense) && detail && (
        <AddExpenseModal
          detail={detail}
          initialExpense={editingExpense ?? undefined}
          onClose={() => {
            setShowAddExpense(false);
            setEditingExpense(null);
          }}
          onSaved={() => loadDetail(detail.group.id)}
        />
      )}

      {settlePreset && detail && (
        <SettleUpModal
          detail={detail}
          initialFromId={settlePreset.fromId}
          initialToId={settlePreset.toId}
          initialAmount={settlePreset.amount}
          initialCurrency={settlePreset.currency}
          onClose={() => setSettlePreset(null)}
          onSaved={() => loadDetail(detail.group.id)}
        />
      )}

      {showImport && (
        <WhatsAppImportModal
          onClose={() => setShowImport(false)}
          onGroupCreated={async (gid) => {
            await loadGroups(gid);
            showToast('Grupo importado desde WhatsApp');
          }}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
