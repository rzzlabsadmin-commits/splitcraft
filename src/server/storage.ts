import fs from 'node:fs';
import path from 'node:path';
import type { ExpenseDraft } from '../shared/types.js';

export interface StoredConfig {
  apiKey?: string;
  defaultCurrency: string;
}

interface StoredDraftsFile {
  drafts: ExpenseDraft[];
}

export class LocalStorage {
  private readonly dataDir: string;
  private readonly configPath: string;
  private readonly draftsPath: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.configPath = path.join(this.dataDir, 'config.json');
    this.draftsPath = path.join(this.dataDir, 'drafts.json');
  }

  getDataDir(): string {
    return this.dataDir;
  }

  private writeJsonAtomic(filePath: string, data: unknown): void {
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  }

  readConfig(): StoredConfig {
    if (!fs.existsSync(this.configPath)) {
      return { defaultCurrency: 'ARS' };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf-8')) as Partial<StoredConfig>;
      return {
        apiKey: typeof parsed.apiKey === 'string' && parsed.apiKey.trim() ? parsed.apiKey.trim() : undefined,
        defaultCurrency: parsed.defaultCurrency || 'ARS',
      };
    } catch {
      return { defaultCurrency: 'ARS' };
    }
  }

  saveConfig(update: Partial<StoredConfig>): StoredConfig {
    const current = this.readConfig();
    const next: StoredConfig = {
      apiKey: update.apiKey !== undefined ? (update.apiKey.trim() || undefined) : current.apiKey,
      defaultCurrency: update.defaultCurrency || current.defaultCurrency || 'ARS',
    };
    this.writeJsonAtomic(this.configPath, next);
    return next;
  }

  getEffectiveApiKey(): string | undefined {
    const envKey = process.env.SPLITWISE_API_KEY?.trim();
    if (envKey) return envKey;
    return this.readConfig().apiKey;
  }

  listDrafts(): ExpenseDraft[] {
    if (!fs.existsSync(this.draftsPath)) {
      return [];
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.draftsPath, 'utf-8')) as Partial<StoredDraftsFile>;
      return Array.isArray(parsed.drafts) ? parsed.drafts : [];
    } catch {
      return [];
    }
  }

  getDraft(id: string): ExpenseDraft | undefined {
    return this.listDrafts().find((d) => d.id === id);
  }

  saveDraft(draft: ExpenseDraft): ExpenseDraft {
    const drafts = this.listDrafts();
    const now = new Date().toISOString();
    const updated: ExpenseDraft = {
      ...draft,
      createdAt: draft.createdAt || now,
      updatedAt: now,
    };
    const idx = drafts.findIndex((d) => d.id === updated.id);
    if (idx >= 0) {
      drafts[idx] = updated;
    } else {
      drafts.unshift(updated);
    }
    this.writeJsonAtomic(this.draftsPath, { drafts });
    return updated;
  }

  deleteDraft(id: string): boolean {
    const drafts = this.listDrafts();
    const filtered = drafts.filter((d) => d.id !== id);
    if (filtered.length === drafts.length) return false;
    this.writeJsonAtomic(this.draftsPath, { drafts: filtered });
    return true;
  }
}
