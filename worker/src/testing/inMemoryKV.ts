/**
 * In-Memory-Doppel für die KV-Schnittstelle (nur für Tests).
 *
 * Emuliert die relevanten Eigenschaften der echten KVNamespace:
 * get/put/delete sowie `expirationTtl` (TTL in Sekunden, relativ zur
 * hier gesetzten Uhr). Die Uhr ist injizierbar, damit Tests die Zeit
 * vorwärts springen lassen können.
 */

import type { KVBinder } from '../types.js';

interface Entry {
  value: string;
  expiresAt: number | null; // epoch ms
}

export class InMemoryKV implements KVBinder {
  private data = new Map<string, Entry>();
  /** Uhr (epoch ms). Standard: echte Uhr. */
  now: () => number = () => Date.now();

  async get(key: string): Promise<string | null> {
    const entry = this.data.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= this.now()) {
      this.data.delete(key);
      return null;
    }
    return entry.value;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    this.data.set(key, {
      value,
      expiresAt: options?.expirationTtl != null ? this.now() + options.expirationTtl * 1000 : null,
    });
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  /** Test-Hilfe: Anzahl der gespeicherten Schlüssel (ohne Expiry-Prüfung). */
  size(): number {
    return this.data.size;
  }
}
