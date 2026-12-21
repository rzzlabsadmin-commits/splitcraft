import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { parseWhatsAppExport, parseWhatsAppText } from '../src/server/whatsapp-parser.js';

describe('whatsapp-parser', () => {
  it('parses iOS and Android messages, multiline text, and system events', () => {
    const sample = [
      '[11/17/26, 9:59:04 AM] Marco Scheggia: Buenas!',
      'Confirmado que voy',
      '[11/17/26, 12:05:01 PM] - Guille Lorenzo añadió a Guido Ezequiel Cecive',
      '18/11/2026, 14:30 - Pedro Previley: Pagué $45.000 de seña de la cabaña',
    ].join('\n');

    const res = parseWhatsAppText(sample, 'sample.txt');
    expect(res.totalMessages).toBe(3);
    expect(res.participants).toHaveLength(2);
    expect(res.systemEvents).toHaveLength(1);
    expect(res.expenseMessages).toHaveLength(1);
    expect(res.expenseMessages[0].author).toBe('Pedro Previley');
    expect(res.attendanceMessages).toHaveLength(1);
    expect(res.attendanceMessages[0].author).toBe('Marco Scheggia');
  });

  it('parses the real uploaded Viaje_finde_19_12_(1).zip when present', () => {
    const zipPath =
      'C:/Users/u610059/.gemini/antigravity/brain/c4cf4e08-df42-4599-8a22-144c7997b8d1/.user_uploaded/media_1797819615385_e272497d.zip';
    if (!fs.existsSync(zipPath)) return;

    const res = parseWhatsAppExport(zipPath);
    expect(res.totalMessages).toBeGreaterThan(100);
    expect(res.participants.length).toBeGreaterThan(3);
    expect(res.expenseMessages.length).toBeGreaterThan(0);
  });
});
