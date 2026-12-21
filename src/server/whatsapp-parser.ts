import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';

export interface ParsedMessage {
  index: number;
  timestamp: string;
  author: string | null;
  text: string;
  isSystem: boolean;
}

export interface FilteredMessage {
  index: number;
  timestamp: string;
  author: string;
  text: string;
  matchedCategories: Array<'expense' | 'attendance'>;
  matchedKeywords: string[];
}

export interface WhatsAppParseResult {
  sourceFile: string;
  totalLines: number;
  totalMessages: number;
  dateRange: { start: string | null; end: string | null };
  participants: Array<{ name: string; messageCount: number }>;
  systemEvents: Array<{ index: number; timestamp: string; text: string }>;
  expenseMessages: FilteredMessage[];
  attendanceMessages: FilteredMessage[];
}

const INVISIBLE_MARKS = /[\u200e\u200f\u202a-\u202e\ufeff]/g;

// iOS: [11/17/26, 9:59:04 AM] Marco Scheggia: Buenas
// iOS system: [11/17/26, 12:05:01 PM] - Guille Lorenzo añadió a Guido Ezequiel Cecive
const IOS_LINE_RE = /^\[(\d{1,2}\/\d{1,2}\/\d{2,4},\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\]\s*(.*)$/;

// Android: 17/11/2026, 09:59 - Marco Scheggia: Buenas
const ANDROID_LINE_RE = /^(\d{1,2}\/\d{1,2}\/\d{2,4},\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap]\.?\s*[Mm]\.?)?)\s*-\s*(.*)$/;

const SYSTEM_PATTERNS = [
  /añadió a/i,
  /agregó a/i,
  /salió/i,
  /eliminó a/i,
  /creó el grupo/i,
  /cambió el asunto/i,
  /cambió el ícono/i,
  /cifrados de extremo a extremo/i,
  /added /i,
  /left$/i,
  /removed /i,
  /created group/i,
  /changed the subject/i,
];

const EXPENSE_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'monto/$', re: /\$\s*\d|\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?\b|\b\d+\s*(?:k|lucas|mil|pesos|ars|usd|dolares|dólares)\b/i },
  { label: 'pago/transferencia', re: /\b(?:pagu[eé]|pague|pag[oó]|pago|transfer[ií]|transfe|cbu|alias|mercado\s*pago|\bmp\b|seña|señ[eé]|reserva|alquiler|gast[eé]|gasto|gastos|ticket|comprobante|factura|cuenta|cuentas|divid|splitwise|debo|debe|pongo|puso|pusimos|total|sale|sali[oó]|cuesta|precio|plata|guita)\b/i },
  { label: 'rubro_viaje', re: /\b(?:cabaña|cabañas|hotel|nafta|combustible|peaje|peajes|super|supermercado|carnic|carne|asado|vacio|vacío|chorizo|morcilla|carbon|carbón|leña|hielo|bebida|birra|cerveza|fernet|vino|coca|pan|desayuno|almuerzo|cena|compra|compras|uber|taxi)\b/i },
];

const ATTENDANCE_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'asistencia', re: /\b(?:confirm[oó]|confirmad|voy|no\s+voy|me\s+bajo|me\s+baj[eé]|se\s+baj[oó]|me\s+sumo|cancel[oó]|no\s+puedo\s+ir|puedo\s+ir|quienes\s+vamos|quiénes\s+vamos|cuantos\s+somos|cuántos\s+somos|lista\s+de|somos\s+\d)\b/i },
];

function cleanLine(line: string): string {
  return line.replace(INVISIBLE_MARKS, '').replace(/\r$/, '');
}

function isSystemMessage(body: string, author: string | null): boolean {
  if (!author) return true;
  if (author.startsWith('- ') || author.startsWith('~ ')) return true;
  return SYSTEM_PATTERNS.some((re) => re.test(body));
}

export function parseWhatsAppText(rawText: string, sourceFile = 'chat.txt'): WhatsAppParseResult {
  const lines = rawText.split('\n');
  const messages: ParsedMessage[] = [];
  let current: ParsedMessage | null = null;

  for (const rawLine of lines) {
    const line = cleanLine(rawLine);
    if (!line.trim()) continue;

    const iosMatch = line.match(IOS_LINE_RE);
    const androidMatch = !iosMatch ? line.match(ANDROID_LINE_RE) : null;
    const match = iosMatch || androidMatch;

    if (match) {
      if (current) messages.push(current);
      const timestamp = match[1].trim();
      const rest = match[2].trim();

      const colonIdx = rest.indexOf(': ');
      let author: string | null = null;
      let text = rest;

      if (colonIdx > 0 && !rest.startsWith('- ')) {
        author = rest.slice(0, colonIdx).trim();
        text = rest.slice(colonIdx + 2).trim();
      }

      const system = isSystemMessage(rest, author);
      current = {
        index: messages.length,
        timestamp,
        author: system ? null : author,
        text: system ? rest : text,
        isSystem: system,
      };
    } else if (current) {
      current.text = `${current.text}\n${line}`;
    }
  }

  if (current) messages.push(current);

  const participantCounts = new Map<string, number>();
  const systemEvents: Array<{ index: number; timestamp: string; text: string }> = [];
  const expenseMessages: FilteredMessage[] = [];
  const attendanceMessages: FilteredMessage[] = [];

  for (const msg of messages) {
    if (msg.isSystem || !msg.author) {
      if (SYSTEM_PATTERNS.some((re) => re.test(msg.text)) || msg.text.startsWith('- ')) {
        systemEvents.push({ index: msg.index, timestamp: msg.timestamp, text: msg.text });
      }
      continue;
    }

    participantCounts.set(msg.author, (participantCounts.get(msg.author) ?? 0) + 1);

    const matchedExp = EXPENSE_PATTERNS.filter((p) => p.re.test(msg.text)).map((p) => p.label);
    const matchedAtt = ATTENDANCE_PATTERNS.filter((p) => p.re.test(msg.text)).map((p) => p.label);

    if (matchedExp.length > 0) {
      expenseMessages.push({
        index: msg.index,
        timestamp: msg.timestamp,
        author: msg.author,
        text: msg.text,
        matchedCategories: matchedAtt.length > 0 ? ['expense', 'attendance'] : ['expense'],
        matchedKeywords: [...matchedExp, ...matchedAtt],
      });
    }

    if (matchedAtt.length > 0) {
      attendanceMessages.push({
        index: msg.index,
        timestamp: msg.timestamp,
        author: msg.author,
        text: msg.text,
        matchedCategories: matchedExp.length > 0 ? ['expense', 'attendance'] : ['attendance'],
        matchedKeywords: [...matchedExp, ...matchedAtt],
      });
    }
  }

  const participants = Array.from(participantCounts.entries())
    .map(([name, messageCount]) => ({ name, messageCount }))
    .sort((a, b) => b.messageCount - a.messageCount || a.name.localeCompare(b.name));

  return {
    sourceFile,
    totalLines: lines.length,
    totalMessages: messages.length,
    dateRange: {
      start: messages.length > 0 ? messages[0].timestamp : null,
      end: messages.length > 0 ? messages[messages.length - 1].timestamp : null,
    },
    participants,
    systemEvents,
    expenseMessages,
    attendanceMessages,
  };
}

export function parseWhatsAppExport(filePath: string): WhatsAppParseResult {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`No se encontró el archivo: ${resolved}`);
  }

  const ext = path.extname(resolved).toLowerCase();
  if (ext === '.zip') {
    const zip = new AdmZip(resolved);
    const entries = zip.getEntries();
    const txtEntry =
      entries.find((e) => !e.isDirectory && path.basename(e.entryName).toLowerCase() === 'chat.txt') ??
      entries.find((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('.txt'));

    if (!txtEntry) {
      throw new Error(`El archivo .zip no contiene ningún archivo .txt de chat (${resolved}).`);
    }
    const rawText = txtEntry.getData().toString('utf-8');
    return parseWhatsAppText(rawText, `${path.basename(resolved)}::${txtEntry.entryName}`);
  }

  const rawText = fs.readFileSync(resolved, 'utf-8');
  return parseWhatsAppText(rawText, path.basename(resolved));
}
