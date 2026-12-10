#!/usr/bin/env node
/**
 * Verifica que no haya imports relativos con extensión .js en web/src/.
 * Next.js no resuelve extensiones .js en imports TypeScript relativos.
 * Ejecutar con: node scripts/check-imports.mjs
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, extname } from 'path';

const SRC = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const BAD_IMPORT = /from\s+['"](\.[^'"]*\.js)['"]/;

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...walk(full));
    } else if (['.ts', '.tsx'].includes(extname(full))) {
      files.push(full);
    }
  }
  return files;
}

const errors = [];
for (const file of walk(SRC)) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const m = BAD_IMPORT.exec(line);
    if (m) errors.push(`${file}:${i + 1}  ${line.trim()}`);
  });
}

if (errors.length > 0) {
  console.error('❌  Imports relativos con .js encontrados en src/:\n');
  errors.forEach(e => console.error('  ', e));
  console.error('\nQuita la extensión .js de estos imports.');
  process.exit(1);
}
console.log('✔  Sin imports relativos con .js en src/.');
