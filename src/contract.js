// Звірка запиту й відповіді імітації з офіційним описом API (google/*.json). Опис знає адреси, параметри й форму
// даних, але не поведінку: куди стане рядок і що буде за одночасного запису, описує fakeGoogle.js.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../scripts/lib.mjs';

const apis = ['sheets', 'drive'].map((n) => JSON.parse(readFileSync(join(ROOT, 'google', `${n}.json`), 'utf8')));
const methods = apis.flatMap((api) => Object.entries(api.methods).map(([name, m]) => ({
  name, api, ...m, re: new RegExp(`^${(api.root + m.path).replace(/[.$?*+()[\]\\]/g, '\\$&').replace(/\{\+?(\w+)\}/g, '(?<$1>[^/:]+)')}$`),
})));

/** Значення за схемою → список розбіжностей. */
function valid(v, s, api, at, out) {
  if (s.$ref) { valid(v, api.schemas[s.$ref], api, at, out); return; }
  if (s.type === 'any' || !s.type) return;
  if (v === null) return;
  if (s.type === 'array') { if (!Array.isArray(v)) out.push(`${at}: не масив`); else v.forEach((x, i) => valid(x, s.items, api, `${at}[${i}]`, out)); return; }
  if (s.type === 'object') {
    if (typeof v !== 'object' || Array.isArray(v)) { out.push(`${at}: не об’єкт`); return; }
    for (const [k, x] of Object.entries(v)) {
      const f = s.properties?.[k] || s.additionalProperties;
      if (!f) out.push(`${at}.${k}: такого поля немає`); else valid(x, f, api, `${at}.${k}`, out);
    }
    return;
  }
  const ok = { string: typeof v === 'string', boolean: typeof v === 'boolean', integer: Number.isInteger(v), number: typeof v === 'number' }[s.type];
  if (!ok) out.push(`${at}: ${typeof v} замість ${s.type}`);
  if (s.enum && !s.enum.includes(v)) out.push(`${at}: значення «${v}» не дозволено`);
}

/** Маска fields: кожна назва має існувати у відповіді. sheets.properties(sheetId,title) */
function mask(text, schema, api, out) {
  const s = (x) => (x?.$ref ? s(api.schemas[x.$ref]) : x?.type === 'array' ? s(x.items) : x);
  let i = 0;
  const list = (cur) => {
    while (i < text.length) {
      let at = cur; let name = '';
      for (;;) {
        name = /^[\w*]+/.exec(text.slice(i))?.[0] || ''; i += name.length;
        if (name !== '*') { at = s(at?.properties?.[name]); if (!at) { out.push(`fields: немає «${name}»`); return; } }
        if (text[i] !== '.' && text[i] !== '/') break;
        i++;
      }
      if (text[i] === '(') { i++; list(at); if (text[i] === ')') i++; }
      if (text[i] !== ',') return;
      i++;
    }
  };
  list(s(schema));
}

/** → [розбіжність]. response — тіло успішної відповіді або undefined. */
export function violations(url, method, body, response) {
  const u = new URL(url);
  if (!['sheets.googleapis.com', 'www.googleapis.com'].includes(u.hostname) || u.pathname.startsWith('/oauth2/')) return [];
  const m = methods.find((x) => x.httpMethod === method && x.re.test(u.origin + u.pathname));
  if (!m) return [`${method} ${u.pathname}: такого методу в описі немає`];
  const out = [];
  for (const k of new Set(u.searchParams.keys())) {
    const p = m.parameters?.[k];
    if (!p) { if (!m.api.common.includes(k)) out.push(`параметр ${k}: немає в описі`); continue; }
    const all = u.searchParams.getAll(k);
    if (all.length > 1 && !p.repeated) out.push(`параметр ${k}: повторюється`);
    if (p.enum) for (const v of all) if (!p.enum.includes(v)) out.push(`параметр ${k}: «${v}» не дозволено`);
  }
  for (const [k, p] of Object.entries(m.parameters || {})) if (p.required && p.location === 'query' && !u.searchParams.has(k)) out.push(`параметр ${k}: обов’язковий`);
  if (body) { if (m.request) valid(body, m.request, m.api, 'запит', out); else out.push('запит: тіло не передбачено'); }
  if (u.searchParams.get('fields')) mask(u.searchParams.get('fields'), m.response, m.api, out);
  if (response) valid(response, m.response, m.api, 'відповідь', out);
  return out.map((x) => `${m.name}: ${x}`);
}
