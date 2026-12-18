import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface JournalEntry { idx: number; when: number; tag: string; }

const journalPath = join(import.meta.dirname, '../src/db/migrations/meta/_journal.json');
const { entries } = JSON.parse(readFileSync(journalPath, 'utf-8')) as { entries: JournalEntry[] };

// 1 hora de margen: evita el antipatrón de crear migraciones con fechas futuras
// (Drizzle compara created_at con el when del journal; un when futuro se aplicaría
// de nuevo si se crea otra migración antes de que llegue esa fecha).
const MAX_AHEAD_MS = 60 * 60 * 1000;

test('journal: when es estrictamente creciente', () => {
  for (let i = 1; i < entries.length; i++) {
    const prev = entries[i - 1];
    const cur  = entries[i];
    assert.ok(
      cur.when > prev.when,
      `${cur.tag} (when=${cur.when}) no supera a ${prev.tag} (when=${prev.when})`,
    );
  }
});

test('journal: idx es consecutivo desde 0', () => {
  for (let i = 0; i < entries.length; i++) {
    assert.equal(entries[i].idx, i, `idx incorrecto en "${entries[i].tag}": esperado ${i}, encontrado ${entries[i].idx}`);
  }
});

test('journal: ninguna migración excede 1 hora en el futuro', () => {
  const now = Date.now();
  for (const e of entries) {
    assert.ok(
      e.when <= now + MAX_AHEAD_MS,
      `${e.tag}: fecha ${new Date(e.when).toISOString()} supera now+1h (${new Date(now + MAX_AHEAD_MS).toISOString()})`,
    );
  }
});
