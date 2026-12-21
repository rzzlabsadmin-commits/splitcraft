import { describe, expect, it } from 'vitest';
import { parseReceiptNumber, parseReceiptOcrText } from '../src/shared/receipt-parser.js';

describe('receipt-parser', () => {
  it('parses Argentine and US price formats', () => {
    expect(parseReceiptNumber('$12.500,50')).toBe(12500.5);
    expect(parseReceiptNumber('45.000')).toBe(45000);
    expect(parseReceiptNumber('1,250.75')).toBe(1250.75);
    expect(parseReceiptNumber('850.00')).toBe(850);
  });

  it('extracts merchant, date, items and total from an Argentine supermarket receipt', () => {
    const sample = [
      'SUPERMERCADO LA ANONIMA',
      'CUIT 30-50000000-1',
      'FECHA 19/12/2026 18:40',
      'ASADO NOVILLO 2KG        $ 28.500,00',
      'COCA COLA 2.25L          $ 4.200,50',
      'CARBON 4KG               $ 3.800,00',
      'SUBTOTAL                 $ 36.500,50',
      'TOTAL A PAGAR            $ 36.500,50',
    ].join('\n');

    const parsed = parseReceiptOcrText(sample);
    expect(parsed.description).toBe('SUPERMERCADO LA ANONIMA');
    expect(parsed.date).toBe('2026-12-19');
    expect(parsed.currencyCode).toBe('ARS');
    expect(parsed.total).toBe(36500.5);
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0]).toEqual({ name: 'ASADO NOVILLO 2KG', amount: 28500 });
  });
});
