import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface JournalEntry { idx: number; when: number; tag: string; }

const journalPath = join(import.meta.dirname, '../src/db/migrations/meta/_journal.json');
const { entries } = JSON.parse(readFileSync(journalPath, 'utf-8')) as { entries: JournalEntry[] };

// 7 días de margen para fechas ligeramente adelantadas (dev multi-día normal)
const MAX_AHEAD_MS = 7 * 24 * 60 * 60 * 1000;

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

test('journal: ninguna migración excede 7 días en el futuro', () => {
  const now = Date.now();
  for (const e of entries) {
    assert.ok(
      e.when <= now + MAX_AHEAD_MS,
      `${e.tag}: fecha ${new Date(e.when).toISOString()} supera now+7d (${new Date(now + MAX_AHEAD_MS).toISOString()})`,
    );
  }
});
