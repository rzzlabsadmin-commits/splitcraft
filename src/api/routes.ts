import AdmZip from 'adm-zip';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { parseWhatsAppText } from '../server/whatsapp-parser.js';
import { GroupEventHub } from './events.js';
import type { SplitCraftRepository } from './repository.js';

const createGroupSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  defaultCurrency: z.string().length(3).optional(),
  simplifyDebts: z.boolean().optional(),
});

const updateGroupSchema = createGroupSchema.partial().extend({
  whiteboard: z.string().max(10000).optional(),
});

const participantSchema = z.object({
  name: z.string().min(1).max(100),
  active: z.boolean().optional(),
  defaultWeight: z.number().positive().max(100).optional(),
  notes: z.string().max(500).optional(),
});

const createExpenseSchema = z.object({
  description: z.string().min(1).max(200),
  category: z.string().max(60).optional(),
  amount: z.number().nonnegative(),
  currencyCode: z.string().length(3).optional(),
  splitMode: z
    .enum(['equal_all', 'equal_selected', 'exact', 'percentage', 'shares', 'adjustment', 'itemized'])
    .default('equal_all'),
  paidByParticipantId: z.string().min(1),
  paidByShares: z.record(z.number()).optional(),
  participantIds: z.array(z.string()).optional(),
  exactShares: z.record(z.number()).optional(),
  percentages: z.record(z.number()).optional(),
  shares: z.record(z.number()).optional(),
  adjustments: z.record(z.number()).optional(),
  items: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().min(1),
        amount: z.number().nonnegative(),
        participantIds: z.array(z.string()),
      }),
    )
    .optional(),
  date: z.string().optional(),
  notes: z.string().max(1000).optional(),
  sourceQuote: z.string().max(1000).optional(),
});

const createPaymentSchema = z.object({
  fromId: z.string().min(1),
  toId: z.string().min(1),
  amount: z.number().positive(),
  currencyCode: z.string().length(3).optional(),
  date: z.string().optional(),
  notes: z.string().max(500).optional(),
});

function getActorClientId(req: Request): string | undefined {
  const val = req.header('x-client-id')?.trim();
  return val || undefined;
}

export function createApiRouter(
  repo: SplitCraftRepository,
  hub: GroupEventHub = new GroupEventHub(),
): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    try {
      const ok = await repo.healthCheck();
      res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', service: 'splitcraft-api' });
    } catch (err) {
      res.status(503).json({ status: 'error', error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/groups', async (_req, res, next) => {
    try {
      const groups = await repo.listGroups();
      res.json({ groups });
    } catch (err) {
      next(err);
    }
  });

  router.post('/groups', async (req, res, next) => {
    try {
      const parsed = createGroupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
        return;
      }
      const group = await repo.createGroup(parsed.data);
      res.status(201).json({ group });
    } catch (err) {
      next(err);
    }
  });

  router.get('/groups/:id', async (req, res, next) => {
    try {
      const detail = await repo.getGroupDetailById(req.params.id);
      if (!detail) {
        res.status(404).json({ error: 'Grupo no encontrado' });
        return;
      }
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/groups/:id', async (req, res, next) => {
    try {
      const parsed = updateGroupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
        return;
      }
      const group = await repo.updateGroup(req.params.id, parsed.data);
      if (!group) {
        res.status(404).json({ error: 'Grupo no encontrado' });
        return;
      }
      hub.publish(req.params.id, { type: 'group_updated', actorClientId: getActorClientId(req) });
      res.json({ group });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/groups/:id', async (req, res, next) => {
    try {
      const deleted = await repo.deleteGroup(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Grupo no encontrado' });
        return;
      }
      hub.publish(req.params.id, { type: 'group_deleted', actorClientId: getActorClientId(req) });
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  // Server-Sent Events (SSE) for real-time group updates
  router.get('/groups/:id/events', async (req, res, next) => {
    try {
      const exists = repo.groupExists
        ? await repo.groupExists(req.params.id)
        : Boolean(await repo.getGroupDetailById(req.params.id));
      if (!exists) {
        res.status(404).json({ error: 'Grupo no encontrado' });
        return;
      }
      hub.subscribe(req.params.id, res);
    } catch (err) {
      next(err);
    }
  });

  // Public scoped access by share_token (no login required for friends)
  router.get('/share/:shareToken', async (req, res, next) => {
    try {
      const detail = await repo.getGroupDetailByShareToken(req.params.shareToken);
      if (!detail) {
        res.status(404).json({ error: 'Link compartido no válido o grupo eliminado' });
        return;
      }
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.get('/share/:shareToken/events', async (req, res, next) => {
    try {
      const groupId = repo.getGroupIdByShareToken
        ? await repo.getGroupIdByShareToken(req.params.shareToken)
        : (await repo.getGroupDetailByShareToken(req.params.shareToken))?.group.id ?? null;
      if (!groupId) {
        res.status(404).json({ error: 'Link compartido no válido o grupo eliminado' });
        return;
      }
      hub.subscribe(groupId, res);
    } catch (err) {
      next(err);
    }
  });

  router.post('/groups/:id/participants', async (req, res, next) => {
    try {
      const parsed = participantSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
        return;
      }
      const participant = await repo.addParticipant(req.params.id, parsed.data);
      if (!participant) {
        res.status(404).json({ error: 'Grupo no encontrado' });
        return;
      }
      hub.publish(req.params.id, { type: 'participant_created', actorClientId: getActorClientId(req) });
      res.status(201).json({ participant });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/participants/:id', async (req, res, next) => {
    try {
      const parsed = participantSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
        return;
      }
      const participant = await repo.updateParticipant(req.params.id, parsed.data);
      if (!participant) {
        res.status(404).json({ error: 'Participante no encontrado' });
        return;
      }
      const groupId = await repo.getEntityGroupId?.('participant', req.params.id);
      if (groupId) {
        hub.publish(groupId, { type: 'participant_updated', actorClientId: getActorClientId(req) });
      }
      res.json({ participant });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/participants/:id', async (req, res, next) => {
    try {
      const groupId = await repo.getEntityGroupId?.('participant', req.params.id);
      const deleted = await repo.deleteParticipant(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Participante no encontrado' });
        return;
      }
      if (groupId) {
        hub.publish(groupId, { type: 'participant_deleted', actorClientId: getActorClientId(req) });
      }
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/groups/:id/expenses', async (req, res, next) => {
    try {
      const parsed = createExpenseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
        return;
      }
      const expense = await repo.createExpense(req.params.id, parsed.data);
      if (!expense) {
        res.status(404).json({ error: 'Grupo no encontrado' });
        return;
      }
      hub.publish(req.params.id, { type: 'expense_created', actorClientId: getActorClientId(req) });
      res.status(201).json({ expense });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/expenses/:id', async (req, res, next) => {
    try {
      const parsed = createExpenseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
        return;
      }
      const expense = await repo.updateExpense(req.params.id, parsed.data);
      if (!expense) {
        res.status(404).json({ error: 'Gasto no encontrado' });
        return;
      }
      const groupId = await repo.getEntityGroupId?.('expense', req.params.id);
      if (groupId) {
        hub.publish(groupId, { type: 'expense_updated', actorClientId: getActorClientId(req) });
      }
      res.json({ expense });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/expenses/:id', async (req, res, next) => {
    try {
      const groupId = await repo.getEntityGroupId?.('expense', req.params.id);
      const deleted = await repo.deleteExpense(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Gasto no encontrado' });
        return;
      }
      if (groupId) {
        hub.publish(groupId, { type: 'expense_deleted', actorClientId: getActorClientId(req) });
      }
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/groups/:id/payments', async (req, res, next) => {
    try {
      const parsed = createPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
        return;
      }
      if (parsed.data.fromId === parsed.data.toId) {
        res.status(400).json({ error: 'El pagador y el receptor deben ser distintos' });
        return;
      }
      const payment = await repo.createPayment(req.params.id, parsed.data);
      if (!payment) {
        res.status(404).json({ error: 'Grupo no encontrado' });
        return;
      }
      hub.publish(req.params.id, { type: 'payment_created', actorClientId: getActorClientId(req) });
      res.status(201).json({ payment });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/payments/:id', async (req, res, next) => {
    try {
      const groupId = await repo.getEntityGroupId?.('payment', req.params.id);
      const deleted = await repo.deletePayment(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Pago no encontrado' });
        return;
      }
      if (groupId) {
        hub.publish(groupId, { type: 'payment_deleted', actorClientId: getActorClientId(req) });
      }
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/whatsapp/parse', (req, res) => {
    const schema = z.object({
      filename: z.string().min(1),
      contentBase64: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Archivo inválido', details: parsed.error.flatten() });
      return;
    }

    try {
      const buf = Buffer.from(parsed.data.contentBase64, 'base64');
      let rawText = '';
      if (parsed.data.filename.toLowerCase().endsWith('.zip')) {
        const zip = new AdmZip(buf);
        const entries = zip.getEntries();
        const txtEntry =
          entries.find((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('chat.txt')) ??
          entries.find((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('.txt'));
        if (!txtEntry) {
          res.status(400).json({ error: 'El .zip no contiene ningún archivo .txt de chat.' });
          return;
        }
        rawText = txtEntry.getData().toString('utf-8');
      } else {
        rawText = buf.toString('utf-8');
      }

      const result = parseWhatsAppText(rawText, parsed.data.filename);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error al parsear chat' });
    }
  });

  // FX Rates (DolarApi ARS/USD + EUR/USD with 15-min cache and safe fallback)
  let ratesCache: { fetchedAt: number; data: Record<string, unknown> } | null = null;
  router.get('/rates', async (_req, res) => {
    const now = Date.now();
    if (ratesCache && now - ratesCache.fetchedAt < 15 * 60 * 1000) {
      res.json(ratesCache.data);
      return;
    }

    const fallback = {
      source: 'fallback',
      updatedAt: new Date().toISOString(),
      usdToArs: { oficial: 1050, blue: 1200, mep: 1180 },
      eurToUsd: 1.08,
    };

    try {
      const [dolarRes, eurRes] = await Promise.all([
        fetch('https://dolarapi.com/v1/dolares', { signal: AbortSignal.timeout(4000) }),
        fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(4000) }),
      ]);
      const dolares = dolarRes.ok ? ((await dolarRes.json()) as Array<{ casa: string; venta: number }>) : [];
      const eurData = eurRes.ok ? ((await eurRes.json()) as { rates?: { EUR?: number } }) : {};
      const byCasa = (casa: string, def: number) =>
        dolares.find((d) => d.casa === casa)?.venta ?? def;
      const usdPerEur = eurData.rates?.EUR ? Number((1 / eurData.rates.EUR).toFixed(4)) : 1.08;

      const data = {
        source: 'live',
        updatedAt: new Date().toISOString(),
        usdToArs: {
          oficial: byCasa('oficial', 1050),
          blue: byCasa('blue', 1200),
          mep: byCasa('bolsa', 1180),
        },
        eurToUsd: usdPerEur,
      };
      ratesCache = { fetchedAt: now, data };
      res.json(data);
    } catch {
      res.json(fallback);
    }
  });

  // Receipt OCR via Gemini Vision (gemini-2.5-flash)
  router.post('/receipts/scan', async (req, res) => {
    const schema = z.object({
      imageBase64: z.string().min(10),
      mimeType: z.string().default('image/jpeg'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Imagen inválida', details: parsed.error.flatten() });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'Escaneo IA no configurado: agregá la variable de entorno GEMINI_API_KEY en Render (o .env local) para activar Gemini Vision.',
      });
      return;
    }

    try {
      const prompt =
        'Analizá este ticket o factura y devolvé SOLO JSON válido con esta forma exacta: ' +
        '{"description": "nombre del comercio o resumen corto", "date": "YYYY-MM-DD", "currencyCode": "ARS|USD|EUR", "total": 1234.50, "items": [{"name": "producto", "amount": 123.45}]}. ' +
        'Si no hay fecha visible usá la fecha de hoy. Todos los montos deben ser números positivos.';

      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  {
                    inline_data: {
                      mime_type: parsed.data.mimeType,
                      data: parsed.data.imageBase64,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
            },
          }),
        },
      );

      if (!geminiRes.ok) {
        const errText = await geminiRes.text();
        res.status(502).json({ error: `Gemini Vision devolvió HTTP ${geminiRes.status}: ${errText.slice(0, 200)}` });
        return;
      }

      const payload = (await geminiRes.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawJson = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
      const extracted = JSON.parse(rawJson);
      res.json(extracted);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Error al procesar el ticket con Gemini Vision',
      });
    }
  });

  return router;
}
