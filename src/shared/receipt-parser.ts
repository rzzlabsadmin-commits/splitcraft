export interface ParsedReceipt {
  description?: string;
  date?: string;
  currencyCode: string;
  total?: number;
  items: Array<{ name: string; amount: number }>;
  rawText: string;
}

/**
 * Parses Argentine (12.500,50 / 12.500) and US (12,500.50 / 12500.50) price strings.
 */
export function parseReceiptNumber(raw: string): number | null {
  const cleaned = raw.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');

  let normalized = cleaned;
  if (lastComma > lastDot) {
    // 12.500,50 -> 12500.50
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma) {
    // Check if dot is thousands separator (e.g. 12.500 with 3 digits after dot)
    const decimals = cleaned.slice(lastDot + 1);
    if (decimals.length === 3 && lastComma === -1) {
      normalized = cleaned.replace(/\./g, '');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1 && lastDot === -1) {
    const decimals = cleaned.slice(lastComma + 1);
    normalized = decimals.length === 3 ? cleaned.replace(/,/g, '') : cleaned.replace(',', '.');
  }

  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : null;
}

const SKIP_ITEM_RE =
  /\b(?:total|subtotal|sub\s*total|iva|impuesto|vuelto|cambio|efectivo|tarjeta|debito|débito|credito|crédito|visa|mastercard|mercado\s*pago|descuento|propina|cuit|ing\.?\s*brutos|cae|nro|factura|ticket|fecha|hora|caja)\b/i;

const TOTAL_LINE_RE = /\b(?:total\s*a\s*pagar|importe\s*total|total)\b/i;
const DATE_RE = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/;

export function parseReceiptOcrText(rawText: string): ParsedReceipt {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let currencyCode = 'ARS';
  if (/\b(?:USD|US\$|U\$S)\b/i.test(rawText)) currencyCode = 'USD';
  else if (/\b(?:EUR|€)\b/i.test(rawText)) currencyCode = 'EUR';

  let date: string | undefined;
  for (const l of lines) {
    const m = l.match(DATE_RE);
    if (m) {
      const dd = m[1].padStart(2, '0');
      const mm = m[2].padStart(2, '0');
      const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
      date = `${yyyy}-${mm}-${dd}`;
      break;
    }
  }

  // First clean non-numeric header line as merchant/description
  const description = lines.find(
    (l) => l.length >= 3 && !/^\d+[\d\s\/\-.:]+$/.test(l) && !/\b(?:cuit|fecha|hora|ticket|factura)\b/i.test(l),
  );

  let detectedTotal: number | undefined;
  const items: Array<{ name: string; amount: number }> = [];

  for (const line of lines) {
    const priceMatch = line.match(/(\$?\s*\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\$?\s*\d+(?:[.,]\d{1,2})?)\s*$/);
    if (!priceMatch) continue;

    const amount = parseReceiptNumber(priceMatch[1]);
    if (!amount) continue;

    if (TOTAL_LINE_RE.test(line)) {
      detectedTotal = amount;
      continue;
    }

    if (SKIP_ITEM_RE.test(line)) continue;

    const name = line
      .slice(0, priceMatch.index)
      .replace(/[\s\-.:$]+$/, '')
      .trim();

    if (name.length >= 2) {
      items.push({ name, amount });
    }
  }

  const itemsSum = Math.round(items.reduce((acc, it) => acc + it.amount * 100, 0)) / 100;

  return {
    description: description ? description.slice(0, 80) : 'Ticket escaneado',
    date,
    currencyCode,
    total: detectedTotal ?? (itemsSum > 0 ? itemsSum : undefined),
    items,
    rawText,
  };
}
