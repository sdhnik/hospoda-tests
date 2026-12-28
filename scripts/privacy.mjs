#!/usr/bin/env node
// Репозиторій публічний: у ньому лише вигадані дані. Шукає пошти, ключі, токени й id таблиць у всіх файлах.
//   node scripts/privacy.mjs                       те, що перевіряє CI
//   node scripts/privacy.mjs --private <файл.json>  ще й назви та id зі справжнього експорту (лише локально; файл не копіюється)

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ROOT } from './lib.mjs';

export const RULES = [
  ['пошта', /[\w.+-]+@(?!example\.(?:com|invalid)\b|anthropic\.com\b|v?\d|[0-9a-f]{40})[\w-]+\.[a-z]{2,}/gi],
  ['закритий ключ', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ['токен', /\b(?:gh[pousr]_|github_pat_|ya29\.|AIza)[\w-]{10,}/g],
  ['адреса таблиці', /docs\.google\.com\/spreadsheets\/d\/[\w-]+/g],
  // id файла Google: 33 або 44 знаки, є і великі, і малі літери, і цифри
  ['id таблиці', /(?<![\w/+=-])(?=[\w-]*[A-Z])(?=[\w-]*[a-z])(?=[\w-]*\d)1[\w-]{32}(?:[\w-]{11})?(?![\w/+=-])/g],
];
function main() {
  const { values: o } = parseArgs({ options: { private: { type: 'string' }, root: { type: 'string', default: ROOT } } });
  const SKIP = new Set(['node_modules', '.git', '.cache', '.result', 'dist']);
  const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (SKIP.has(e.name) ? [] : e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));

  let names = [];
  if (o.private) {
    const data = JSON.parse(readFileSync(o.private, 'utf8'));
    const own = new Set();
    for (const tab of ['products', 'recipes']) for (const r of data[tab] || []) for (const v of [r.id, r.name]) if (String(v || '').length >= 4) own.add(String(v).toLowerCase());
    names = [...own];
  }
  const found = [];
  for (const f of files(o.root)) {
    if (f.endsWith('package-lock.json')) continue;
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      for (const [what, re] of RULES) for (const m of line.matchAll(re)) found.push(`${relative(o.root, f)}:${i + 1}: ${what}: ${m[0].slice(0, 12)}…`);
      const low = line.toLowerCase();
      for (const n of names) {
        const at = low.indexOf(n);
        if (at >= 0 && !/[\p{L}\d]/u.test(low[at - 1] || ' ') && !/[\p{L}\d]/u.test(low[at + n.length] || ' ')) found.push(`${relative(o.root, f)}:${i + 1}: збігається зі справжньою назвою чи id: ${n}`);
      }
    });
  }
  if (found.length) { console.error(`Приватне у репозиторії:\n${found.join('\n')}`); process.exit(1); }
  console.log(`Приватних даних не знайдено${names.length ? ` (звірено ${names.length} справжніх назв та id)` : ''}.`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
