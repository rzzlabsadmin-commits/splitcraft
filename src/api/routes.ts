import AdmZip from 'adm-zip';
import { Router } from 'express';
import { z } from 'zod';
import { parseWhatsAppText } from '../server/whatsapp-parser.js';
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
    .enum(['equal_all', 'equal_selected', 'exact', 'percentage', 'shares', 'adjustment'])
    .default('equal_all'),
  paidByParticipantId: z.string().min(1),
  participantIds: z.array(z.string()).optional(),
  exactShares: z.record(z.number()).optional(),
  percentages: z.record(z.number()).optional(),
  shares: z.record(z.number()).optional(),
  adjustments: z.record(z.number()).optional(),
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

export function createApiRouter(repo: SplitCraftRepository): Router {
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
      res.json({ deleted: true });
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
      res.json({ participant });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/participants/:id', async (req, res, next) => {
    try {
      const deleted = await repo.deleteParticipant(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Participante no encontrado' });
        return;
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
      res.status(201).json({ expense });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/expenses/:id', async (req, res, next) => {
    try {
      const deleted = await repo.deleteExpense(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Gasto no encontrado' });
        return;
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
      res.status(201).json({ payment });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/payments/:id', async (req, res, next) => {
    try {
      const deleted = await repo.deletePayment(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Pago no encontrado' });
        return;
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

  return router;
}
