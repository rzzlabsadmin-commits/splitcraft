import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { calculateDraftSummary } from '../shared/calculator.js';
import type {
  AppStatePayload,
  DraftExpense,
  ExpenseDraft,
  Participant,
  SplitMode,
} from '../shared/types.js';

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('es-AR', {
      style: 'currency',
      currency: currency || 'ARS',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function AppView() {
  const appRef = useRef<App | null>(null);
  const [connectedHost, setConnectedHost] = useState(false);
  const [state, setState] = useState<AppStatePayload>({
    connection: { connected: false, hasApiKey: false, defaultCurrency: 'ARS' },
    drafts: [],
    groups: [],
    activeTab: 'drafts',
  });
  const [activeTab, setActiveTab] = useState<'drafts' | 'dashboard' | 'settings'>('drafts');
  const [activeDraftId, setActiveDraftId] = useState<string | undefined>(undefined);
  const [statusMsg, setStatusMsg] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmSync, setConfirmSync] = useState(false);

  // Settings form
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [defaultCurrencyInput, setDefaultCurrencyInput] = useState('ARS');

  // Add participant / manual expense inputs
  const [newParticipantName, setNewParticipantName] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<number | undefined>(undefined);
  const [manualDesc, setManualDesc] = useState('');
  const [manualCost, setManualCost] = useState('');

  const applyIncomingState = useCallback((payload: AppStatePayload) => {
    setState(payload);
    if (payload.activeTab) setActiveTab(payload.activeTab);
    if (payload.activeDraftId) {
      setActiveDraftId(payload.activeDraftId);
    } else if (payload.drafts.length > 0) {
      setActiveDraftId((prev) => prev ?? payload.drafts[0].id);
    }
    if (payload.connection?.defaultCurrency) {
      setDefaultCurrencyInput(payload.connection.defaultCurrency);
    }
    if (payload.groups.length > 0) {
      setSelectedGroupId((prev) => prev ?? payload.groups[0].id);
    }
  }, []);

  const callTool = useCallback(async (name: string, args: Record<string, unknown> = {}) => {
    const app = appRef.current;
    if (!app) throw new Error('MCP App no conectada al host.');
    const result = await app.callServerTool({ name, arguments: args });
    return result;
  }, []);

  useEffect(() => {
    const app = new App({ name: 'Splitwise', version: '1.0.0' }, {});
    appRef.current = app;

    app.ontoolinput = () => {
      setBusy(true);
    };

    app.ontoolresult = (result) => {
      setBusy(false);
      const sc = result?.structuredContent as unknown as AppStatePayload | undefined;
      if (sc && Array.isArray(sc.drafts) && sc.connection) {
        applyIncomingState(sc);
      }
    };

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    app
      .connect()
      .then(async () => {
        setConnectedHost(true);
        const ctx = app.getHostContext();
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

        try {
          const res = await app.callServerTool({ name: 'app_get_state', arguments: {} });
          const sc = res?.structuredContent as unknown as AppStatePayload | undefined;
          if (sc && Array.isArray(sc.drafts) && sc.connection) {
            applyIncomingState(sc);
          }
        } catch {
          // Initial state may arrive via ontoolresult
        }
      })
      .catch(() => {
        setConnectedHost(false);
      });
  }, [applyIncomingState]);

  const activeDraft = useMemo(
    () => state.drafts.find((d) => d.id === activeDraftId) ?? state.drafts[0],
    [state.drafts, activeDraftId],
  );

  const summaries = useMemo(
    () => (activeDraft ? calculateDraftSummary(activeDraft) : []),
    [activeDraft],
  );

  const persistDraft = useCallback(
    async (nextDraft: ExpenseDraft) => {
      setState((prev) => ({
        ...prev,
        drafts: prev.drafts.map((d) => (d.id === nextDraft.id ? nextDraft : d)),
      }));
      if (!connectedHost) return;
      try {
        await callTool('app_save_draft', { draft: nextDraft });
      } catch (err) {
        setStatusMsg({
          type: 'error',
          text: `Error al guardar borrador: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },
    [callTool, connectedHost],
  );

  const handleCreateDraft = async () => {
    const now = new Date().toISOString();
    const fresh: ExpenseDraft = {
      id: `draft-${Date.now()}`,
      title: 'Nuevo viaje / grupo',
      defaultCurrency: state.connection.defaultCurrency || 'ARS',
      participants: [],
      expenses: [],
      createdAt: now,
      updatedAt: now,
    };
    setState((prev) => ({ ...prev, drafts: [fresh, ...prev.drafts] }));
    setActiveDraftId(fresh.id);
    if (connectedHost) {
      await callTool('app_save_draft', { draft: fresh });
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    if (!connectedHost) return;
    setBusy(true);
    try {
      const res = await callTool('app_delete_draft', { draftId });
      const sc = res?.structuredContent as unknown as AppStatePayload | undefined;
      if (sc) applyIncomingState(sc);
      setStatusMsg({ type: 'info', text: 'Borrador eliminado.' });
    } finally {
      setBusy(false);
    }
  };

  const toggleParticipantActive = (pid: string) => {
    if (!activeDraft) return;
    const next: ExpenseDraft = {
      ...activeDraft,
      participants: activeDraft.participants.map((p) =>
        p.id === pid ? { ...p, active: !p.active } : p,
      ),
    };
    void persistDraft(next);
  };

  const mapParticipantSplitwise = (pid: string, splitwiseUserIdStr: string) => {
    if (!activeDraft) return;
    const uid = splitwiseUserIdStr ? Number(splitwiseUserIdStr) : undefined;
    const group = state.groups.find((g) => g.id === (activeDraft.splitwiseGroupId ?? selectedGroupId));
    const member = group?.members.find((m) => m.id === uid);
    const next: ExpenseDraft = {
      ...activeDraft,
      participants: activeDraft.participants.map((p) =>
        p.id === pid
          ? {
              ...p,
              splitwiseUserId: uid,
              splitwiseName: member ? `${member.first_name} ${member.last_name ?? ''}`.trim() : undefined,
            }
          : p,
      ),
    };
    void persistDraft(next);
  };

  const addParticipant = () => {
    if (!activeDraft || !newParticipantName.trim()) return;
    const p: Participant = {
      id: `p-${Date.now()}`,
      name: newParticipantName.trim(),
      active: true,
    };
    setNewParticipantName('');
    void persistDraft({ ...activeDraft, participants: [...activeDraft.participants, p] });
  };

  const addExpense = () => {
    if (!activeDraft) return;
    const defaultPayer = activeDraft.participants.find((p) => p.active)?.id ?? activeDraft.participants[0]?.id ?? '';
    const exp: DraftExpense = {
      id: `exp-${Date.now()}`,
      description: 'Nuevo gasto',
      amount: 0,
      currencyCode: activeDraft.defaultCurrency || 'ARS',
      date: new Date().toISOString().slice(0, 10),
      paidByParticipantId: defaultPayer,
      splitMode: 'equal_all',
      participantIds: activeDraft.participants.filter((p) => p.active).map((p) => p.id),
    };
    void persistDraft({ ...activeDraft, expenses: [...activeDraft.expenses, exp] });
  };

  const updateExpense = (expId: string, patch: Partial<DraftExpense>) => {
    if (!activeDraft) return;
    const next: ExpenseDraft = {
      ...activeDraft,
      expenses: activeDraft.expenses.map((e) => (e.id === expId ? { ...e, ...patch } : e)),
    };
    void persistDraft(next);
  };

  const deleteExpense = (expId: string) => {
    if (!activeDraft) return;
    void persistDraft({
      ...activeDraft,
      expenses: activeDraft.expenses.filter((e) => e.id !== expId),
    });
  };

  const handleSyncDraft = async () => {
    if (!activeDraft) return;
    const groupId = activeDraft.splitwiseGroupId ?? selectedGroupId;
    if (!groupId) {
      setStatusMsg({ type: 'error', text: 'Seleccioná un grupo de Splitwise antes de sincronizar.' });
      return;
    }
    setBusy(true);
    setConfirmSync(false);
    try {
      const res = await callTool('app_sync_draft_to_splitwise', {
        draftId: activeDraft.id,
        groupId,
      });
      const sc = res?.structuredContent as
        | { draft?: ExpenseDraft; results?: Array<{ status: string; description: string; error?: string }> }
        | undefined;
      if (sc?.draft) {
        setState((prev) => ({
          ...prev,
          drafts: prev.drafts.map((d) => (d.id === sc.draft!.id ? sc.draft! : d)),
        }));
      }
      const synced = sc?.results?.filter((r) => r.status === 'synced').length ?? 0;
      const errors = sc?.results?.filter((r) => r.status === 'error') ?? [];
      if (errors.length > 0) {
        setStatusMsg({
          type: 'error',
          text: `Se sincronizaron ${synced} gastos. Errores: ${errors.map((e) => `${e.description}: ${e.error}`).join(' | ')}`,
        });
      } else {
        setStatusMsg({ type: 'success', text: `¡Listo! Se sincronizaron ${synced} gastos a Splitwise.` });
      }
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async (clearApiKey = false) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await callTool('app_save_config', {
        apiKey: clearApiKey ? undefined : apiKeyInput || undefined,
        defaultCurrency: defaultCurrencyInput,
        clearApiKey,
      });
      const sc = res?.structuredContent as unknown as AppStatePayload | undefined;
      if (sc) applyIncomingState(sc);
      setApiKeyInput('');
      if (sc?.connection.connected) {
        setStatusMsg({
          type: 'success',
          text: `Conectado a Splitwise como ${sc.connection.user?.first_name ?? ''}.`,
        });
      } else if (sc?.connection.error) {
        setStatusMsg({ type: 'error', text: sc.connection.error });
      } else {
        setStatusMsg({ type: 'info', text: 'Configuración guardada.' });
      }
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateManualExpense = async () => {
    if (!selectedGroupId || !manualDesc.trim() || !Number(manualCost)) return;
    setBusy(true);
    try {
      await callTool('app_create_manual_expense', {
        groupId: selectedGroupId,
        description: manualDesc.trim(),
        cost: Number(manualCost),
        currencyCode: state.connection.defaultCurrency || 'ARS',
      });
      setManualDesc('');
      setManualCost('');
      setStatusMsg({ type: 'success', text: 'Gasto manual creado en Splitwise.' });
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const targetGroup = state.groups.find((g) => g.id === (activeDraft?.splitwiseGroupId ?? selectedGroupId));
  const unsyncedCount = activeDraft?.expenses.filter((e) => !e.splitwiseExpenseId && e.amount > 0).length ?? 0;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-dot" />
          <span>Splitwise</span>
          <span className={`status-pill ${state.connection.connected ? 'connected' : ''}`}>
            {state.connection.connected
              ? `Conectado: ${state.connection.user?.first_name ?? 'OK'}`
              : 'Modo borrador offline'}
          </span>
        </div>

        <nav className="tabs">
          <button
            className={`tab-btn ${activeTab === 'drafts' ? 'active' : ''}`}
            onClick={() => setActiveTab('drafts')}
          >
            Borradores WhatsApp ({state.drafts.length})
          </button>
          <button
            className={`tab-btn ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            Dashboard Splitwise
          </button>
          <button
            className={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            Configuración
          </button>
        </nav>
      </header>

      <main className="content">
        {statusMsg && <div className={`banner ${statusMsg.type}`}>{statusMsg.text}</div>}

        {activeTab === 'drafts' && (
          <>
            <div className="card">
              <div className="card-header">
                <div className="row">
                  <select
                    value={activeDraft?.id ?? ''}
                    onChange={(e) => setActiveDraftId(e.target.value)}
                  >
                    {state.drafts.length === 0 && <option value="">Sin borradores</option>}
                    {state.drafts.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({d.expenses.length} gastos)
                      </option>
                    ))}
                  </select>
                  <button onClick={handleCreateDraft}>+ Nuevo borrador</button>
                  {activeDraft && (
                    <button className="danger" onClick={() => handleDeleteDraft(activeDraft.id)}>
                      Eliminar
                    </button>
                  )}
                </div>

                {activeDraft && (
                  <div className="row">
                    {state.connection.connected ? (
                      <>
                        <select
                          value={activeDraft.splitwiseGroupId ?? selectedGroupId ?? ''}
                          onChange={(e) => {
                            const gid = Number(e.target.value) || undefined;
                            setSelectedGroupId(gid);
                            void persistDraft({ ...activeDraft, splitwiseGroupId: gid });
                          }}
                        >
                          <option value="">Seleccionar grupo Splitwise...</option>
                          {state.groups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name} ({g.members.length} miembros)
                            </option>
                          ))}
                        </select>
                        {!confirmSync ? (
                          <button
                            className="primary"
                            disabled={busy || unsyncedCount === 0}
                            onClick={() => setConfirmSync(true)}
                          >
                            Sincronizar a Splitwise ({unsyncedCount})
                          </button>
                        ) : (
                          <div className="row">
                            <button className="primary" disabled={busy} onClick={handleSyncDraft}>
                              Confirmar envío ({unsyncedCount})
                            </button>
                            <button onClick={() => setConfirmSync(false)}>Cancelar</button>
                          </div>
                        )}
                      </>
                    ) : (
                      <button onClick={() => setActiveTab('settings')}>
                        Conectar API Key para sincronizar
                      </button>
                    )}
                  </div>
                )}
              </div>

              {!activeDraft ? (
                <p className="muted">
                  Todavía no hay borradores. Pedile a Antigravity que analice un chat de WhatsApp o creá uno nuevo.
                </p>
              ) : (
                <>
                  {/* Participantes */}
                  <div style={{ marginBottom: 14 }}>
                    <div className="card-header">
                      <h3 className="card-title">
                        Participantes ({activeDraft.participants.filter((p) => p.active).length} activos de{' '}
                        {activeDraft.participants.length})
                      </h3>
                      <div className="row">
                        <input
                          placeholder="Agregar participante..."
                          value={newParticipantName}
                          onChange={(e) => setNewParticipantName(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && addParticipant()}
                        />
                        <button onClick={addParticipant}>+ Agregar</button>
                      </div>
                    </div>

                    <div className="row">
                      {activeDraft.participants.map((p) => (
                        <div key={p.id} className={`participant-chip ${p.active ? '' : 'inactive'}`}>
                          <input
                            type="checkbox"
                            checked={p.active}
                            onChange={() => toggleParticipantActive(p.id)}
                            title="Incluir en división equitativa"
                          />
                          <span>{p.name}</span>
                          {p.notes && (
                            <span className="muted" title={p.notes}>
                              ({p.notes.slice(0, 22)}{p.notes.length > 22 ? '…' : ''})
                            </span>
                          )}
                          {targetGroup && (
                            <select
                              value={p.splitwiseUserId ?? ''}
                              onChange={(e) => mapParticipantSplitwise(p.id, e.target.value)}
                              title="Mapear a usuario de Splitwise"
                            >
                              <option value="">Sin mapear</option>
                              {targetGroup.members.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.first_name} {m.last_name ?? ''}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Gastos */}
                  <div>
                    <div className="card-header">
                      <h3 className="card-title">Gastos ({activeDraft.expenses.length})</h3>
                      <button onClick={addExpense}>+ Agregar gasto</button>
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Descripción</th>
                            <th>Pagó</th>
                            <th className="num">Monto</th>
                            <th>Moneda</th>
                            <th>División</th>
                            <th>Estado</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeDraft.expenses.map((exp) => (
                            <tr key={exp.id}>
                              <td>
                                <input
                                  value={exp.description}
                                  onChange={(e) => updateExpense(exp.id, { description: e.target.value })}
                                  style={{ width: '100%', minWidth: 140 }}
                                />
                                {(exp.notes || exp.sourceQuote) && (
                                  <div className="muted" title={exp.sourceQuote}>
                                    {exp.notes || exp.sourceQuote}
                                  </div>
                                )}
                              </td>
                              <td>
                                <select
                                  value={exp.paidByParticipantId}
                                  onChange={(e) =>
                                    updateExpense(exp.id, { paidByParticipantId: e.target.value })
                                  }
                                >
                                  {activeDraft.participants.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="num">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={exp.amount}
                                  onChange={(e) =>
                                    updateExpense(exp.id, { amount: Number(e.target.value) || 0 })
                                  }
                                  style={{ width: 95, textAlign: 'right' }}
                                />
                              </td>
                              <td>
                                <select
                                  value={exp.currencyCode}
                                  onChange={(e) => updateExpense(exp.id, { currencyCode: e.target.value })}
                                >
                                  <option value="ARS">ARS</option>
                                  <option value="USD">USD</option>
                                  <option value="EUR">EUR</option>
                                </select>
                              </td>
                              <td>
                                <select
                                  value={exp.splitMode}
                                  onChange={(e) =>
                                    updateExpense(exp.id, { splitMode: e.target.value as SplitMode })
                                  }
                                >
                                  <option value="equal_all">Todos los activos</option>
                                  <option value="equal_selected">Selección</option>
                                  <option value="exact">Exacto</option>
                                </select>
                              </td>
                              <td>
                                {exp.splitwiseExpenseId ? (
                                  <span className="badge synced">Subido #{exp.splitwiseExpenseId}</span>
                                ) : (
                                  <span className="badge pending">Pendiente</span>
                                )}
                              </td>
                              <td>
                                <button className="danger" onClick={() => deleteExpense(exp.id)}>
                                  ×
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Resumen y Deudas Simplificadas */}
            {activeDraft &&
              summaries.map((sum) => (
                <div key={sum.currencyCode} className="grid-2">
                  <div className="card">
                    <div className="card-header">
                      <h3 className="card-title">Balances ({sum.currencyCode})</h3>
                      <span className="badge">
                        Total: {formatMoney(sum.totalSpent, sum.currencyCode)}
                      </span>
                    </div>
                    {sum.warnings.map((w, i) => (
                      <div key={i} className="banner error" style={{ marginBottom: 8 }}>
                        {w}
                      </div>
                    ))}
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Participante</th>
                            <th className="num">Pagó</th>
                            <th className="num">Le corresponde</th>
                            <th className="num">Balance</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sum.balances.map((b) => (
                            <tr key={b.participantId}>
                              <td>{b.name}</td>
                              <td className="num">{formatMoney(b.paid, sum.currencyCode)}</td>
                              <td className="num">{formatMoney(b.owed, sum.currencyCode)}</td>
                              <td className={`num ${b.net > 0 ? 'pos' : b.net < 0 ? 'neg' : ''}`}>
                                {b.net > 0 ? '+' : ''}
                                {formatMoney(b.net, sum.currencyCode)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-header">
                      <h3 className="card-title">Quién le debe a quién ({sum.currencyCode})</h3>
                      <span className="muted">{sum.settlements.length} transferencias</span>
                    </div>
                    {sum.settlements.length === 0 ? (
                      <p className="muted">Todas las cuentas están saldadas.</p>
                    ) : (
                      sum.settlements.map((s, idx) => (
                        <div key={idx} className="settlement-item">
                          <span>
                            <strong>{s.fromName}</strong> → <strong>{s.toName}</strong>
                          </span>
                          <span className="pos">{formatMoney(s.amount, sum.currencyCode)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
          </>
        )}

        {activeTab === 'dashboard' && (
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Dashboard Splitwise</h3>
            </div>
            {!state.connection.connected ? (
              <div>
                <p className="muted">
                  Conectá tu API Key personal de Splitwise para ver tus grupos, saldos y cargar gastos manuales.
                </p>
                <button className="primary" onClick={() => setActiveTab('settings')}>
                  Ir a Configuración
                </button>
              </div>
            ) : (
              <div className="grid-2">
                <div>
                  <h4 style={{ marginTop: 0 }}>Tus grupos ({state.groups.length})</h4>
                  {state.groups.map((g) => (
                    <div
                      key={g.id}
                      className="settlement-item"
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedGroupId(g.id)}
                    >
                      <div>
                        <strong>{g.name}</strong>
                        <div className="muted">{g.members.length} miembros</div>
                      </div>
                      {selectedGroupId === g.id && <span className="badge synced">Seleccionado</span>}
                    </div>
                  ))}
                </div>

                <div>
                  <h4 style={{ marginTop: 0 }}>Gasto manual rápido (división equitativa)</h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <select
                      value={selectedGroupId ?? ''}
                      onChange={(e) => setSelectedGroupId(Number(e.target.value) || undefined)}
                    >
                      {state.groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                    <input
                      placeholder="Descripción (ej. Asado)"
                      value={manualDesc}
                      onChange={(e) => setManualDesc(e.target.value)}
                    />
                    <input
                      type="number"
                      placeholder="Monto"
                      value={manualCost}
                      onChange={(e) => setManualCost(e.target.value)}
                    />
                    <button
                      className="primary"
                      disabled={busy || !selectedGroupId || !manualDesc.trim() || !Number(manualCost)}
                      onClick={handleCreateManualExpense}
                    >
                      Crear gasto en Splitwise
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Configuración de Splitwise</h3>
            </div>
            <p className="muted">
              Tu API Key se guarda únicamente en el almacenamiento local del plugin y nunca se comparte con el modelo de IA.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 460 }}>
              <label>
                <div className="muted" style={{ marginBottom: 4 }}>
                  API Key personal de Splitwise (Bearer token)
                </div>
                <input
                  type="password"
                  placeholder={state.connection.hasApiKey ? '•••••••••••••••• (guardada)' : 'Pegá tu API Key...'}
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  style={{ width: '100%' }}
                />
              </label>

              <label>
                <div className="muted" style={{ marginBottom: 4 }}>
                  Moneda por defecto
                </div>
                <select
                  value={defaultCurrencyInput}
                  onChange={(e) => setDefaultCurrencyInput(e.target.value)}
                >
                  <option value="ARS">ARS — Peso argentino</option>
                  <option value="USD">USD — Dólar estadounidense</option>
                  <option value="EUR">EUR — Euro</option>
                </select>
              </label>

              <div className="row">
                <button className="primary" disabled={busy} onClick={() => handleSaveConfig(false)}>
                  Guardar y probar conexión
                </button>
                {state.connection.hasApiKey && (
                  <button className="danger" disabled={busy} onClick={() => handleSaveConfig(true)}>
                    Quitar API Key
                  </button>
                )}
                <button
                  onClick={() => {
                    if (appRef.current) {
                      void appRef.current.openLink({ url: 'https://secure.splitwise.com/apps' });
                    }
                  }}
                >
                  Obtener API Key en Splitwise ↗
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
