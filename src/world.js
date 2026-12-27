// Пристрої та Google у пам'яті. Пристрій — окрема база (IndexedDB) і свій набір модулів потрібної версії.
import 'fake-indexeddb/auto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';
import { fakeGoogle } from './fakeGoogle.js';
import { atLeast } from '../scripts/lib.mjs';
import { dir } from './versions.js';

// Web Locks, як у браузері: один замок на всі застосунки одного пристрою (бази idb), різні пристрої не чекають одне
// одного. Без нього Комора й Безмін одночасно відправляли б ту саму чергу, чого на телефоні не буває.
const here = new AsyncLocalStorage();
const tails = new WeakMap();
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request(name, fn) {
  const own = here.getStore() || globalThis; if (!tails.has(own)) tails.set(own, new Map());
  const map = tails.get(own); const run = (map.get(name) || Promise.resolve()).then(() => fn({ name }));
  map.set(name, run.catch(() => {})); return run;
} } } });

export const load = (path) => import(/* @vite-ignore */ path);
export const newDb = () => new IDBFactory();
export const iso = () => new Date().toISOString();
export const quiet = (p) => p.catch(() => {});
export const pause = (ms = 4) => new Promise((r) => setTimeout(r, ms));

/** Кілька акаунтів Google одночасно: хто відповідає, вирішує токен. google('main', 'test') → { main, test, fetch }. */
export function googles(...names) {
  const all = Object.fromEntries(names.map((n) => [n, fakeGoogle({ token: n, email: `${n}@example.invalid` })]));
  return {
    ...all,
    fetch: (url, opts = {}) => (all[String(opts.headers?.Authorization || '').replace('Bearer ', '')] || all[names[0]]).fetch(url, opts),
  };
}

/**
 * Застосунок на пристрої. app — komora | pich | bezmin; root — папка версії; g — імітація Google.
 * idb — база пристрою (спільна для Комори й Безміна на одному телефоні); from — попередній запуск цього ж
 * застосунку: оновлення чи відкат із тією самою базою й чергою, без нового входу. Він же — друга вкладка.
 */
export async function device(app, { root = dir(app), g, from = null, idb = from?.idb || newDb(), net = from?.net || { offline: false }, token = 't1' }) {
  const t = { app, root, net, idb, token: from?.token || token };
  const on = (fn) => (...a) => here.run(idb, () => { globalThis.indexedDB = idb; return fn(...a); });
  // Той самий шлях, що після вікна Google. Інший акаунт (ядро 1.19): людина погоджується, і сторінка перезавантажується.
  // replace — таблиця зникла, і людина згодна взяти іншу; без згоди вхід кидає помилку.
  t.login = on(async (tok, { replace = false } = {}) => {
    t.token = tok; await t.core.setToken(tok);
    const st = await t.h.signIn();
    if (st.otherAccount) { await t.h.switchAccount(); await boot(t, g); }
    t.sheet = (await t.h.connect({ replace })).id; return t.sheet;
  });
  await boot(t, g, from ? null : token, on);
  if (from) t.sheet = from.sheet; else await t.login(token);
  return t;
}

/** Завантажити сторінку: свіжі модулі застосунку над базою пристрою. */
async function boot(t, g, token = null, on = t.on) {
  const { app, root, net, idb } = t; t.on = on;
  vi.resetModules();
  globalThis.indexedDB = idb;
  const core = await load(`${root}/node_modules/hospoda-core/src/index.js`);
  const tabs = app === 'bezmin' ? undefined : (await load(`${root}/src/hospoda.js`))[app === 'komora' ? 'KOMORA_TABS' : 'PICH_TABS'];
  t.core = core;
  if (token) await core.setToken(token);
  t.h = core.createHospoda({ app, tabs, fetchFn: async (...a) => { if (net.offline) throw new TypeError('Failed to fetch'); return g.fetch(...a); } });
  await t.h.init();
  const signed = () => core.setToken(t.token); // токен живе годину, а в тестах минають дні
  t.pending = async () => (await t.h.status()).pending;

  if (app === 'bezmin') {
    t.data = await load(`${root}/src/data.js`);
    t.state = await t.data.loadLocal();
    t.act = on(async (name, ...a) => { t.state = await t.data[name](t.h, t.state, ...a); return t.state; });
    t.sync = on(async () => { await signed(); t.state = (await t.data.syncData(t.h, t.state)) || t.state; return t.state; });
    return;
  }
  t.db = await load(`${root}/src/db.js`);
  const sync = await load(`${root}/src/sync.js`);
  if (app === 'komora') {
    t.sync = on(async () => { await signed(); return sync.syncNow(t.h); });
    return;
  }
  const { createFlusher } = await load(`${root}/src/flusher.js`);
  t.queue = (await t.db.getMeta('testQueue')) || [];
  t.rows = (await t.db.getMeta('rows')) || undefined;
  const save = async (l) => { t.queue = l; await t.db.setMeta('testQueue', l); };
  const f = createFlusher({ h: t.h, get: () => t.queue, save, connected: async () => true });
  t.add = on(async (...ops) => { await signed(); await save(t.queue.concat(ops)); return f.flush(); });
  t.sync = on(async () => {
    await signed(); const r = await f.flush();
    t.rows = await (sync.pullSafe ? sync.pullSafe(t.h, t.rows) : sync.pullRecipes(t.h)); // pullSafe — з PK-06
    await t.db.setMeta('rows', t.rows); return r.ok;
  });
}

/** Чи рахує застосунок штучне без ваги (pieceInfo ядра 1.18). Саме застосунок: нове ядро зі старим застосунком цього ще не робить. */
const knowsPieces = (root) => ['plan', 'autoWeek'].some((n) => { const f = join(root, `src/core/${n}.js`); return existsSync(f) && readFileSync(f, 'utf8').includes('pieceInfo'); });

/** Ядро застосунку від 1.23: порядок покупки й готування одного дня — за часом. */
const knowsOrder = (root) => atLeast(JSON.parse(readFileSync(`${root}/node_modules/hospoda-core/package.json`, 'utf8')).version, '1.23.0');

/** Як рецепти рахують штучне без ваги штуки; застосунок, який цього не знає, — undefined. */
export async function piecesOf(root, recipes, ingredients) {
  if (!knowsPieces(root)) return undefined;
  const { pieceInfo } = await load(`${root}/node_modules/hospoda-core/src/portions.js`);
  return pieceInfo(recipes, ingredients);
}

/** Залишки, як їх бачать Комора (зі своєї бази) і Піч (з таблиці): [{ stock, frozen, lots }, …]. */
export async function stocks(phone, pad, date, productId) {
  const KS = await load(`${phone.root}/node_modules/hospoda-core/src/stock.js`);
  const PS = await load(`${pad.root}/src/core/stock.js`);
  const k = await phone.db.loadAll();
  const { recipes, ingredients, products, events, cooklog, freezer } = pad.rows;
  const inRecipes = PS.inRecipesOf(recipes, ingredients);
  const pieces = await piecesOf(pad.root, recipes, ingredients);
  const a = KS.stockState(k.products, k.events, date, { cooklog: k.cooklog, freezer: k.freezer, inRecipes, packs: true, pieces: k.planUse?.pieces });
  const b = PS.stockState(products, events, date, { cooklog, freezer, inRecipes, pieces });
  const view = (m) => (productId ? pick(m.get(productId)) : Object.fromEntries([...m].map(([id, s]) => [id, pick(s)])));
  return [view(a), view(b)];
}
/**
 * Залишки, які в обох застосунків мають збігатися: → функція, що відкидає решту. Штучне без ваги рахують Комора з 0.41 і Піч з 0.28,
 * тож поки оновлено лише один застосунок (K і P — набори версій), саме такі товари різняться. Ядро 1.23 ще й не списує
 * страви з купленого пізніше того самого дня і морозить кожну пачку окремо: за різних ядер відкидаємо товари, у яких таке
 * було (rows — журнал). Решта — однакова завжди.
 */
export function comparable(products, K = 'now', P = 'now', rows = {}) {
  const skip = knowsPieces(dir('komora', K)) === knowsPieces(dir('pich', P)) ? new Set() : new Set(products.filter((p) => p.name.startsWith('Штучне без ваги')).map((p) => p.id));
  if (knowsOrder(dir('komora', K)) !== knowsOrder(dir('pich', P))) {
    const eaten = (id, e) => (rows.cooklog || []).some((c) => c.used.includes(`${id}=`) && c.at.slice(0, 10) === e.date && c.at < e.createdAt);
    for (const { id } of products) if ((rows.events || []).some((e) => e.productId === id && e.type === 'bought' && eaten(id, e)) || (rows.freezer || []).some((f) => f.productId === id)) skip.add(id);
  }
  return (list) => Object.fromEntries(Object.entries(list).filter(([id]) => !skip.has(id)));
}
const round = (n) => (n === null || n === undefined ? null : Math.round(n * 1e6) / 1e6);
const pick = (s) => s && { stock: round(s.stock), frozen: round(s.frozen), lots: (s.lots || []).map((l) => ({ u: round(l.u), exp: l.exp, frozen: !!l.frozen, opened: l.opened || '' })) };
