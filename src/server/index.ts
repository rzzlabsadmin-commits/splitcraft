import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { calculateDraftSummary, computeExpenseSharesCents } from '../shared/calculator.js';
import type {
  AppConnectionStatus,
  AppStatePayload,
  ExpenseDraft,
  SplitwiseGroup,
} from '../shared/types.js';
import { SplitwiseClient } from './splitwise-client.js';
import { LocalStorage } from './storage.js';
import { parseWhatsAppExport } from './whatsapp-parser.js';

const APP_URI = 'ui://splitwise/app.html';

function parseDataDirArg(): string {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--data-dir' && args[i + 1]) {
      return args[i + 1];
    }
    if (args[i].startsWith('--data-dir=')) {
      return args[i].slice('--data-dir='.length);
    }
  }
  return process.env.SPLITWISE_DATA_DIR || path.resolve(process.cwd(), 'data');
}

function loadAppHtml(): string {
  const overridePath = process.env.SPLITWISE_APP_HTML;
  const candidates = [
    overridePath,
    path.resolve(__dirname, 'app.html'),
    path.resolve(process.cwd(), 'dist', 'app.html'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf-8');
    }
  }

  return `<!DOCTYPE html><html><body><p>Splitwise MCP App HTML not found. Run npm.cmd run build.</p></body></html>`;
}

const storage = new LocalStorage(parseDataDirArg());

function getClient(): SplitwiseClient {
  const apiKey = storage.getEffectiveApiKey();
  if (!apiKey) {
    throw new Error(
      'No hay una API Key de Splitwise configurada. Abrí la pestaña Configuración en la MCP App de Splitwise o definí la variable SPLITWISE_API_KEY.',
    );
  }
  return new SplitwiseClient(apiKey);
}

async function getConnectionStatus(): Promise<AppConnectionStatus> {
  const cfg = storage.readConfig();
  const apiKey = storage.getEffectiveApiKey();
  if (!apiKey) {
    return {
      connected: false,
      hasApiKey: false,
      defaultCurrency: cfg.defaultCurrency || 'ARS',
    };
  }
  try {
    const client = new SplitwiseClient(apiKey);
    const user = await client.getCurrentUser();
    return {
      connected: true,
      hasApiKey: true,
      defaultCurrency: cfg.defaultCurrency || user.default_currency || 'ARS',
      user,
    };
  } catch (err) {
    return {
      connected: false,
      hasApiKey: true,
      defaultCurrency: cfg.defaultCurrency || 'ARS',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function buildAppState(opts?: {
  activeDraftId?: string;
  activeTab?: 'drafts' | 'dashboard' | 'settings';
}): Promise<AppStatePayload> {
  const connection = await getConnectionStatus();
  const drafts = storage.listDrafts();
  let groups: SplitwiseGroup[] = [];
  if (connection.connected) {
    try {
      groups = await getClient().getGroups();
    } catch {
      groups = [];
    }
  }
  return {
    connection,
    drafts,
    activeDraftId: opts?.activeDraftId ?? drafts[0]?.id,
    activeTab: opts?.activeTab ?? 'drafts',
    groups,
  };
}

const server = new McpServer({
  name: 'splitwise',
  version: '1.0.0',
});

// Register MCP App UI resource
server.registerResource(
  'splitwise-app',
  APP_URI,
  {
    title: 'Splitwise MCP App',
    description: 'Interfaz interactiva para revisar gastos de WhatsApp y sincronizarlos con Splitwise',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: loadAppHtml(),
      },
    ],
  }),
);

// 1. UI Entrypoint tool (inline + aux_pane + global)
server.registerTool(
  'open_splitwise_app',
  {
    title: 'Splitwise',
    description:
      'Abre la aplicación interactiva de Splitwise para revisar borradores de gastos de WhatsApp, ver balances/deudas simplificadas, consultar grupos de Splitwise o configurar la API Key.',
    inputSchema: {
      draftId: z.string().optional().describe('ID opcional del borrador a abrir'),
      tab: z.enum(['drafts', 'dashboard', 'settings']).optional().describe('Pestaña inicial'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Splitwise', hideFloatingComposer: true },
          { type: 'global', title: 'Splitwise' },
        ],
      },
    },
  },
  async (args) => {
    const state = await buildAppState({
      activeDraftId: args?.draftId,
      activeTab: args?.tab,
    });
    const activeDraft = state.drafts.find((d) => d.id === state.activeDraftId);
    const summaryText = activeDraft
      ? `Splitwise abierto. Borrador activo: "${activeDraft.title}" (${activeDraft.participants.filter((p) => p.active).length} participantes activos, ${activeDraft.expenses.length} gastos). Conexión Splitwise: ${state.connection.connected ? `conectado como ${state.connection.user?.first_name}` : 'modo borrador offline'}.`
      : `Splitwise abierto. Borradores guardados: ${state.drafts.length}. Conexión Splitwise: ${state.connection.connected ? `conectado como ${state.connection.user?.first_name}` : 'modo borrador offline'}.`;

    return {
      content: [{ type: 'text', text: summaryText }],
      structuredContent: state as unknown as Record<string, unknown>,
    };
  },
);

// 2. WhatsApp Parser tool
server.registerTool(
  'parse_whatsapp_chat',
  {
    title: 'Parse WhatsApp Chat',
    description:
      'Parsea un archivo exportado de WhatsApp (.zip o .txt) y devuelve participantes, eventos de alta/baja, rango de fechas y mensajes filtrados relevantes a gastos o confirmaciones de asistencia.',
    inputSchema: {
      filePath: z.string().describe('Ruta absoluta al archivo .zip o .txt exportado de WhatsApp'),
      mode: z
        .enum(['summary', 'expenses', 'attendance', 'all_filtered'])
        .optional()
        .default('all_filtered')
        .describe('Qué sección devolver (summary, expenses, attendance, all_filtered)'),
      maxMessages: z
        .number()
        .int()
        .positive()
        .optional()
        .default(250)
        .describe('Cantidad máxima de mensajes filtrados a devolver'),
    },
  },
  async ({ filePath, mode = 'all_filtered', maxMessages = 250 }) => {
    const parsed = parseWhatsAppExport(filePath);
    const output: Record<string, unknown> = {
      sourceFile: parsed.sourceFile,
      totalLines: parsed.totalLines,
      totalMessages: parsed.totalMessages,
      dateRange: parsed.dateRange,
      participants: parsed.participants,
      systemEvents: parsed.systemEvents,
    };

    if (mode === 'expenses' || mode === 'all_filtered') {
      output.expenseMessagesCount = parsed.expenseMessages.length;
      output.expenseMessages = parsed.expenseMessages.slice(0, maxMessages);
    }
    if (mode === 'attendance' || mode === 'all_filtered') {
      output.attendanceMessagesCount = parsed.attendanceMessages.length;
      output.attendanceMessages = parsed.attendanceMessages.slice(0, maxMessages);
    }

    return {
      content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
      structuredContent: output,
    };
  },
);

// 3. Draft management tools (Model + App)
const participantSchema = z.object({
  id: z.string(),
  name: z.string(),
  aliases: z.array(z.string()).optional(),
  active: z.boolean().default(true),
  splitwiseUserId: z.number().optional(),
  splitwiseName: z.string().optional(),
  messageCount: z.number().optional(),
  notes: z.string().optional(),
});

const draftExpenseSchema = z.object({
  id: z.string(),
  description: z.string(),
  amount: z.number().nonnegative(),
  currencyCode: z.string().default('ARS'),
  date: z.string(),
  paidByParticipantId: z.string(),
  splitMode: z.enum(['equal_all', 'equal_selected', 'exact']).default('equal_all'),
  participantIds: z.array(z.string()).default([]),
  exactShares: z.record(z.number()).optional(),
  notes: z.string().optional(),
  sourceQuote: z.string().optional(),
  splitwiseExpenseId: z.number().optional(),
  syncedAt: z.string().optional(),
});

server.registerTool(
  'create_expense_draft',
  {
    title: 'Create or Update Expense Draft',
    description:
      'Crea o actualiza un borrador estructurado de gastos (por ejemplo, extraído de un chat de WhatsApp) y lo abre en la MCP App para revisión del usuario antes de sincronizar con Splitwise.',
    inputSchema: {
      id: z.string().optional().describe('ID del borrador (se genera automáticamente si se omite)'),
      title: z.string().describe('Título del viaje o grupo de gastos'),
      defaultCurrency: z.string().optional().default('ARS'),
      sourceFile: z.string().optional(),
      splitwiseGroupId: z.number().optional(),
      participants: z.array(participantSchema),
      expenses: z.array(draftExpenseSchema),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
    },
  },
  async (args) => {
    const now = new Date().toISOString();
    const id = args.id || `draft-${Date.now()}`;
    const existing = storage.getDraft(id);
    const draft: ExpenseDraft = {
      id,
      title: args.title,
      defaultCurrency: (args.defaultCurrency || 'ARS').toUpperCase(),
      sourceFile: args.sourceFile,
      splitwiseGroupId: args.splitwiseGroupId,
      participants: args.participants,
      expenses: args.expenses,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    const saved = storage.saveDraft(draft);
    const summaries = calculateDraftSummary(saved);
    const state = await buildAppState({ activeDraftId: saved.id, activeTab: 'drafts' });

    const textLines = [
      `Borrador "${saved.title}" guardado (ID: ${saved.id}).`,
      `Participantes activos: ${saved.participants.filter((p) => p.active).length} / ${saved.participants.length}.`,
      `Gastos registrados: ${saved.expenses.length}.`,
      ...summaries.map(
        (s) =>
          `Total ${s.currencyCode}: ${s.totalSpent.toFixed(2)} (${s.settlements.length} transferencias simplificadas).`,
      ),
    ];

    return {
      content: [{ type: 'text', text: textLines.join('\n') }],
      structuredContent: state as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  'list_expense_drafts',
  {
    title: 'List Expense Drafts',
    description: 'Lista todos los borradores de gastos guardados localmente.',
    inputSchema: {},
  },
  async () => {
    const drafts = storage.listDrafts();
    const list = drafts.map((d) => ({
      id: d.id,
      title: d.title,
      defaultCurrency: d.defaultCurrency,
      activeParticipants: d.participants.filter((p) => p.active).length,
      totalParticipants: d.participants.length,
      expenseCount: d.expenses.length,
      updatedAt: d.updatedAt,
    }));
    return {
      content: [{ type: 'text', text: JSON.stringify(list, null, 2) }],
      structuredContent: { drafts: list },
    };
  },
);

server.registerTool(
  'get_expense_draft',
  {
    title: 'Get Expense Draft',
    description: 'Obtiene un borrador de gastos por ID junto con el cálculo de balances y deudas simplificadas.',
    inputSchema: {
      draftId: z.string(),
    },
  },
  async ({ draftId }) => {
    const draft = storage.getDraft(draftId);
    if (!draft) {
      return {
        isError: true,
        content: [{ type: 'text', text: `No se encontró el borrador con ID: ${draftId}` }],
      };
    }
    const summaries = calculateDraftSummary(draft);
    return {
      content: [{ type: 'text', text: JSON.stringify({ draft, summaries }, null, 2) }],
      structuredContent: { draft, summaries },
    };
  },
);

// 4. Splitwise API tools (Model + App)
server.registerTool(
  'splitwise_get_current_user',
  {
    title: 'Splitwise: Get Current User',
    description: 'Obtiene el usuario autenticado en Splitwise.',
    inputSchema: {},
  },
  async () => {
    const user = await getClient().getCurrentUser();
    return {
      content: [{ type: 'text', text: JSON.stringify(user, null, 2) }],
      structuredContent: { user },
    };
  },
);

server.registerTool(
  'splitwise_list_groups',
  {
    title: 'Splitwise: List Groups',
    description: 'Lista los grupos de Splitwise del usuario autenticado.',
    inputSchema: {},
  },
  async () => {
    const groups = await getClient().getGroups();
    return {
      content: [{ type: 'text', text: JSON.stringify(groups, null, 2) }],
      structuredContent: { groups },
    };
  },
);

server.registerTool(
  'splitwise_get_group',
  {
    title: 'Splitwise: Get Group',
    description: 'Obtiene el detalle, miembros y balances de un grupo de Splitwise.',
    inputSchema: {
      groupId: z.number().int(),
    },
  },
  async ({ groupId }) => {
    const group = await getClient().getGroup(groupId);
    return {
      content: [{ type: 'text', text: JSON.stringify(group, null, 2) }],
      structuredContent: { group },
    };
  },
);

server.registerTool(
  'splitwise_list_friends',
  {
    title: 'Splitwise: List Friends',
    description: 'Lista los amigos del usuario autenticado en Splitwise.',
    inputSchema: {},
  },
  async () => {
    const friends = await getClient().getFriends();
    return {
      content: [{ type: 'text', text: JSON.stringify(friends, null, 2) }],
      structuredContent: { friends },
    };
  },
);

server.registerTool(
  'splitwise_list_expenses',
  {
    title: 'Splitwise: List Expenses',
    description: 'Lista gastos recientes en Splitwise (opcionalmente filtrados por grupo).',
    inputSchema: {
      groupId: z.number().int().optional(),
      limit: z.number().int().min(1).max(100).optional().default(25),
    },
  },
  async ({ groupId, limit }) => {
    const expenses = await getClient().getExpenses({ groupId, limit });
    return {
      content: [{ type: 'text', text: JSON.stringify(expenses, null, 2) }],
      structuredContent: { expenses },
    };
  },
);

server.registerTool(
  'splitwise_create_group',
  {
    title: 'Splitwise: Create Group',
    description: 'Crea un nuevo grupo en Splitwise. Requiere confirmed: true tras confirmación explícita del usuario.',
    inputSchema: {
      name: z.string().min(1),
      groupType: z.enum(['home', 'trip', 'couple', 'other']).optional().default('trip'),
      confirmed: z.boolean().describe('Debe ser true solo después de que el usuario confirmó la creación'),
    },
  },
  async ({ name, groupType, confirmed }) => {
    if (!confirmed) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'Operación cancelada: confirmed debe ser true tras confirmación explícita del usuario.',
          },
        ],
      };
    }
    const group = await getClient().createGroup({ name, groupType });
    return {
      content: [{ type: 'text', text: JSON.stringify(group, null, 2) }],
      structuredContent: { group },
    };
  },
);

server.registerTool(
  'splitwise_create_expense',
  {
    title: 'Splitwise: Create Expense',
    description:
      'Crea un gasto real en Splitwise. Requiere confirmed: true tras confirmación explícita del usuario.',
    inputSchema: {
      description: z.string().min(1),
      cost: z.number().positive(),
      currencyCode: z.string().optional().default('ARS'),
      groupId: z.number().int().optional(),
      date: z.string().optional(),
      details: z.string().optional(),
      splitEqually: z.boolean().optional(),
      users: z
        .array(
          z.object({
            userId: z.number().int(),
            paidShare: z.number().nonnegative(),
            owedShare: z.number().nonnegative(),
          }),
        )
        .optional(),
      confirmed: z.boolean().describe('Debe ser true solo después de que el usuario confirmó la creación'),
    },
  },
  async (args) => {
    if (!args.confirmed) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'Operación cancelada: confirmed debe ser true tras confirmación explícita del usuario.',
          },
        ],
      };
    }
    const expense = await getClient().createExpense({
      description: args.description,
      cost: args.cost,
      currencyCode: args.currencyCode,
      groupId: args.groupId,
      date: args.date,
      details: args.details,
      splitEqually: args.splitEqually,
      users: args.users,
    });
    return {
      content: [{ type: 'text', text: JSON.stringify(expense, null, 2) }],
      structuredContent: { expense },
    };
  },
);

server.registerTool(
  'splitwise_delete_expense',
  {
    title: 'Splitwise: Delete Expense',
    description: 'Elimina un gasto de Splitwise por ID. Requiere confirmed: true.',
    inputSchema: {
      expenseId: z.number().int(),
      confirmed: z.boolean(),
    },
  },
  async ({ expenseId, confirmed }) => {
    if (!confirmed) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Operación cancelada: confirmed debe ser true.' }],
      };
    }
    const success = await getClient().deleteExpense(expenseId);
    return {
      content: [{ type: 'text', text: JSON.stringify({ success, expenseId }) }],
      structuredContent: { success, expenseId },
    };
  },
);

// 5. App-Only tools (hidden from model)
const APP_ONLY_META = { ui: { visibility: ['app'] } };

server.registerTool(
  'app_get_state',
  {
    title: 'App: Get State',
    description: 'Internal app tool to fetch drafts, Splitwise connection status, and groups.',
    inputSchema: {
      activeDraftId: z.string().optional(),
      activeTab: z.enum(['drafts', 'dashboard', 'settings']).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const state = await buildAppState(args);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: state as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  'app_save_draft',
  {
    title: 'App: Save Draft',
    description: 'Internal app tool to eagerly persist draft edits.',
    inputSchema: {
      draft: z.object({
        id: z.string(),
        title: z.string(),
        defaultCurrency: z.string(),
        sourceFile: z.string().optional(),
        splitwiseGroupId: z.number().optional(),
        participants: z.array(participantSchema),
        expenses: z.array(draftExpenseSchema),
        createdAt: z.string(),
        updatedAt: z.string(),
      }),
    },
    _meta: APP_ONLY_META,
  },
  async ({ draft }) => {
    const saved = storage.saveDraft(draft);
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: { draft: saved },
    };
  },
);

server.registerTool(
  'app_delete_draft',
  {
    title: 'App: Delete Draft',
    description: 'Internal app tool to delete a draft.',
    inputSchema: {
      draftId: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ draftId }) => {
    const deleted = storage.deleteDraft(draftId);
    const state = await buildAppState();
    return {
      content: [{ type: 'text', text: deleted ? 'deleted' : 'not_found' }],
      structuredContent: state as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  'app_save_config',
  {
    title: 'App: Save Config',
    description: 'Internal app tool to save Splitwise API Key and default currency without exposing the key to the model.',
    inputSchema: {
      apiKey: z.string().optional(),
      defaultCurrency: z.string().optional(),
      clearApiKey: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ apiKey, defaultCurrency, clearApiKey }) => {
    storage.saveConfig({
      apiKey: clearApiKey ? '' : apiKey,
      defaultCurrency: defaultCurrency ? defaultCurrency.toUpperCase() : undefined,
    });
    const state = await buildAppState({ activeTab: 'settings' });
    return {
      content: [{ type: 'text', text: state.connection.connected ? 'connected' : 'saved' }],
      structuredContent: state as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  'app_sync_draft_to_splitwise',
  {
    title: 'App: Sync Draft to Splitwise',
    description: 'Internal app tool to sync unsynced draft expenses to a Splitwise group.',
    inputSchema: {
      draftId: z.string(),
      groupId: z.number().int(),
      expenseIds: z.array(z.string()).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ draftId, groupId, expenseIds }) => {
    const draft = storage.getDraft(draftId);
    if (!draft) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Borrador no encontrado.' }],
      };
    }

    const client = getClient();
    const participantById = new Map(draft.participants.map((p) => [p.id, p]));
    const targetExpenses = draft.expenses.filter(
      (e) =>
        !e.splitwiseExpenseId &&
        e.amount > 0 &&
        (!expenseIds || expenseIds.length === 0 || expenseIds.includes(e.id)),
    );

    const results: Array<{ expenseId: string; description: string; status: 'synced' | 'error'; splitwiseExpenseId?: number; error?: string }> = [];

    for (const exp of targetExpenses) {
      try {
        const { paidCents, owedCents, warning } = computeExpenseSharesCents(exp, draft);
        if (warning) {
          throw new Error(warning);
        }

        const involvedIds = Array.from(new Set([...Object.keys(paidCents), ...Object.keys(owedCents)]));
        const users: Array<{ userId: number; paidShare: number; owedShare: number }> = [];

        for (const pid of involvedIds) {
          const p = participantById.get(pid);
          if (!p?.splitwiseUserId) {
            throw new Error(`El participante "${p?.name ?? pid}" no está mapeado a un usuario de Splitwise.`);
          }
          users.push({
            userId: p.splitwiseUserId,
            paidShare: (paidCents[pid] ?? 0) / 100,
            owedShare: (owedCents[pid] ?? 0) / 100,
          });
        }

        const created = await client.createExpense({
          description: exp.description,
          cost: exp.amount,
          currencyCode: exp.currencyCode || draft.defaultCurrency || 'ARS',
          groupId,
          date: exp.date,
          details: exp.notes || exp.sourceQuote,
          users,
        });

        exp.splitwiseExpenseId = created.id;
        exp.syncedAt = new Date().toISOString();
        results.push({
          expenseId: exp.id,
          description: exp.description,
          status: 'synced',
          splitwiseExpenseId: created.id,
        });
      } catch (err) {
        results.push({
          expenseId: exp.id,
          description: exp.description,
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    draft.splitwiseGroupId = groupId;
    const saved = storage.saveDraft(draft);

    return {
      content: [{ type: 'text', text: `Sincronización finalizada: ${results.filter((r) => r.status === 'synced').length}/${results.length} gastos subidos.` }],
      structuredContent: { draft: saved, results },
    };
  },
);

server.registerTool(
  'app_create_manual_expense',
  {
    title: 'App: Create Manual Expense',
    description: 'Internal app tool to create a quick manual expense in Splitwise from the Dashboard tab.',
    inputSchema: {
      groupId: z.number().int(),
      description: z.string().min(1),
      cost: z.number().positive(),
      currencyCode: z.string().default('ARS'),
    },
    _meta: APP_ONLY_META,
  },
  async ({ groupId, description, cost, currencyCode }) => {
    const expense = await getClient().createExpense({
      groupId,
      description,
      cost,
      currencyCode,
      splitEqually: true,
    });
    return {
      content: [{ type: 'text', text: `Gasto "${expense.description}" creado (ID ${expense.id}).` }],
      structuredContent: { expense },
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Splitwise MCP Server fatal error:', err);
  process.exit(1);
});
