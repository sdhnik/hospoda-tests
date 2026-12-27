#!/usr/bin/env node
// Офіційний опис Sheets і Drive API (Discovery): Google віддає його всім, без ключа й входу. Імітація звіряє з ним
// кожен запит. У google/ — знімок лише потрібних методів і схем; тут порівнюємо його з тим, що Google публікує зараз.
//   node scripts/google-api.mjs            порівняти: код 1, якщо щось потрібне нам змінилося
//   node scripts/google-api.mjs --write    оновити знімок
// Google недоступний — це не помилка застосунку: працюємо зі знімком і кажемо про це.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const SOURCES = {
  sheets: ['https://sheets.googleapis.com/$discovery/rest?version=v4', ['spreadsheets.get', 'spreadsheets.create', 'spreadsheets.batchUpdate', 'spreadsheets.values.append', 'spreadsheets.values.batchGet', 'spreadsheets.values.batchUpdate']],
  drive: ['https://www.googleapis.com/discovery/v1/apis/drive/v3/rest', ['files.list', 'files.update']],
};
const DROP = new Set(['description', 'enumDescriptions', 'scopes', 'mediaUpload', 'parameterOrder', 'annotations', 'enumDeprecated', 'deprecated']);
const strip = (o, inNames = false) => (Array.isArray(o) ? o.map((x) => strip(x)) : o && typeof o === 'object'
  ? Object.fromEntries(Object.entries(o).filter(([k]) => inNames || !DROP.has(k)).map(([k, v]) => [k, strip(v, k === 'properties' || k === 'parameters')])) : o);

export function trim(doc, names) {
  const methods = {}; const schemas = {};
  const take = (o) => { if (o && typeof o === 'object') { if (typeof o.$ref === 'string' && !schemas[o.$ref]) { schemas[o.$ref] = strip(doc.schemas[o.$ref]); take(doc.schemas[o.$ref]); } Object.values(o).forEach(take); } };
  for (const name of names) {
    const parts = name.split('.'); const id = parts.pop();
    const m = parts.reduce((r, p) => r.resources[p], doc).methods[id];
    methods[name] = strip({ httpMethod: m.httpMethod, path: `${doc.servicePath || ''}${m.flatPath || m.path}`, parameters: m.parameters, request: m.request, response: m.response }); take(m);
  }
  const sorted = Object.fromEntries(Object.entries(schemas).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { root: doc.rootUrl, revision: doc.revision, common: Object.keys(doc.parameters), methods, schemas: sorted };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const lines = []; let changed = false;
  for (const [api, [url, names]] of Object.entries(SOURCES)) {
    const file = join(ROOT, 'google', `${api}.json`);
    let now;
    try { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); now = trim(await r.json(), names); } catch (e) { lines.push(`${api}: Google не відповів (${e.message}), перевірено за знімком`); continue; }
    if (process.argv.includes('--write')) { writeFileSync(file, `${JSON.stringify(now)}\n`); lines.push(`${api}: знімок оновлено, редакція ${now.revision}`); continue; }
    const was = JSON.parse(readFileSync(file, 'utf8'));
    // Нові можливості Google нам не шкодять. Важить те, що зникло або змінилося.
    const gone = [];
    const cmp = (a, b, at) => { for (const [k, v] of Object.entries(a)) { const p = `${at}.${k}`; if (!(k in (b || {}))) gone.push(p); else if (v && typeof v === 'object') { if (Array.isArray(v)) { if (v.some((x) => !b[k].includes(x))) gone.push(p); } else cmp(v, b[k], p); } else if (v !== b[k]) gone.push(p); } };
    cmp(was.methods, now.methods, 'методи'); cmp(was.schemas, now.schemas, 'схеми');
    if (gone.length) { changed = true; lines.push(`${api}: Google змінив ${gone.length} місць: ${gone.slice(0, 10).join(', ')}`); } else lines.push(`${api}: опис збігається, редакція Google ${now.revision}`);
  }
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Опис Google API\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\n`);
  if (changed) process.exitCode = 1;
}
