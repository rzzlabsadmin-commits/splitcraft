import React, { useState } from 'react';
import { api, type WhatsAppParseResponse } from '../api.js';

interface Props {
  onClose: () => void;
  onGroupCreated: (groupId: string) => Promise<void>;
}

export function WhatsAppImportModal({ onClose, onGroupCreated }: Props) {
  const [parsed, setParsed] = useState<WhatsAppParseResponse | null>(null);
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    setLoading(true);
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      const base64 = btoa(binary);
      const res = await api.parseWhatsApp(file.name, base64);
      setParsed(res);
      setSelectedNames(res.participants.map((p) => p.name));
      setGroupName(file.name.replace(/\.(zip|txt)$/i, '').replace(/_/g, ' '));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCreateGroup = async () => {
    if (!groupName.trim()) return;
    setLoading(true);
    try {
      const group = await api.createGroup({
        name: groupName.trim(),
        description: `Importado desde ${parsed?.sourceFile ?? 'WhatsApp'}`,
        defaultCurrency: 'ARS',
      });
      for (const name of selectedNames) {
        await api.addParticipant(group.id, { name });
      }
      await onGroupCreated(group.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <strong>Importar chat de WhatsApp (.zip / .txt)</strong>
          <button className="btn sm" onClick={onClose}>×</button>
        </div>

        <div className="panel-body col">
          {error && <div className="neg">{error}</div>}
          <input
            type="file"
            accept=".zip,.txt"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
            }}
          />

          {loading && <div className="muted">Procesando archivo...</div>}

          {parsed && (
            <>
              <div className="muted">
                {parsed.totalMessages} mensajes ({parsed.dateRange.start} → {parsed.dateRange.end}) ·{' '}
                {parsed.expenseMessages.length} mensajes con posibles gastos detectados.
              </div>

              <label className="col" style={{ gap: 4 }}>
                <span className="muted">Nombre del grupo a crear</span>
                <input value={groupName} onChange={(e) => setGroupName(e.target.value)} />
              </label>

              <div>
                <div className="muted" style={{ marginBottom: 6 }}>
                  Participantes detectados ({selectedNames.length}/{parsed.participants.length}):
                </div>
                <div className="row">
                  {parsed.participants.map((p) => (
                    <label key={p.name} className="pill" style={{ cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={selectedNames.includes(p.name)}
                        onChange={(e) =>
                          setSelectedNames((prev) =>
                            e.target.checked ? [...prev, p.name] : prev.filter((n) => n !== p.name),
                          )
                        }
                      />{' '}
                      {p.name} ({p.messageCount})
                    </label>
                  ))}
                </div>
              </div>

              {parsed.expenseMessages.length > 0 && (
                <div>
                  <div className="muted" style={{ marginBottom: 4 }}>
                    Últimos mensajes de gastos detectados:
                  </div>
                  <div style={{ maxHeight: 160, overflowY: 'auto', fontSize: 12 }}>
                    {parsed.expenseMessages.slice(-10).map((m) => (
                      <div key={m.index} style={{ padding: '4px 0', borderBottom: '1px solid var(--border)' }}>
                        <strong>{m.author}:</strong> {m.text}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn" onClick={onClose}>Cancelar</button>
                <button className="btn primary" disabled={loading || !groupName.trim()} onClick={handleCreateGroup}>
                  Crear grupo con {selectedNames.length} participantes
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
