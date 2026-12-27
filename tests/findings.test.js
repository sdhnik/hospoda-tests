// Постійні тести знахідок великого рев'ю, які колись перевірили разово, і сам реєстр: fam.json називає для кожної
// виправленої знахідки тест, який її стереже. Описів знахідок тут немає: репозиторій публічний.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { ROOT, atLeast } from '../scripts/lib.mjs';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { criterion } from '../src/stage.js';
import { dir, versions } from '../src/versions.js';
import { device, load, newDb } from '../src/world.js';

const core = versions.coreRepo.dir;
const pages = readdirSync(join(core, 'site')).filter((f) => f.endsWith('.html')).map((f) => [f, readFileSync(join(core, 'site', f), 'utf8')]);

describe('кожне виправлення має тест', () => {
  const fam = JSON.parse(readFileSync(join(ROOT, 'fam.json'), 'utf8'));
  const home = { 'hospoda-tests': ROOT, hospoda: core, komora: dir('komora'), pich: dir('pich'), bezmin: dir('bezmin') };
  // Тести ядра читаємо з його репозиторію: кандидата або опублікованого, а не з версії всередині застосунку.
  const versionOf = (app) => (app === 'core' ? JSON.parse(readFileSync(join(core, 'package.json'), 'utf8')).version : versions.now[app].version);
  it.each(Object.entries(fam))('%s', (id, { repo, file, title, since }) => {
    expect(id).toMatch(/^FAM-(0\d\d|10[0-4])$/);
    // Виправлення ще не опубліковане: тест з'явиться разом із цією версією застосунку.
    if (since && !Object.entries(since).every(([app, v]) => atLeast(versionOf(app), v))) return;
    expect(readFileSync(join(home[repo], file), 'utf8')).toContain(title);
  });
});

it('FAM-002: дві ваги за один день, давніша надходить пізніше: лишається новіша', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const g = fakeGoogle(); const at = (t) => vi.setSystemTime(new Date(`2026-12-28T${t}:00Z`)); at('06:00');
    const a = await device('bezmin', { g }); const b = await device('bezmin', { g }); await a.sync(); await b.sync();
    const weigh = (d, kg) => d.act('saveWeight', { date: '2026-12-28', kg, snackYesterday: '' });
    a.net.offline = true; at('07:00'); await weigh(a, 50); at('08:00'); await weigh(b, 51); await b.sync();
    a.net.offline = false; at('09:00'); await a.sync(); await b.sync(); await a.sync();
    expect(g.table(a.sheet, 'weights').map((r) => Number(r.kg))).toEqual([51]);
    for (const d of [a, b]) expect(d.state.weights.map((w) => Number(w.kg))).toEqual([51]);
  } finally { vi.useRealTimers(); }
});

it('FAM-072: власна формула в клітинці ціла після зміни іншого поля', async () => {
  const g = fakeGoogle(); const k = await device('komora', { g });
  const p = await k.db.saveProduct({ name: 'Крупа', icon: 'milk', packType: 'bottle', packSize: 1000, unit: 'ml', daysPerPack: 7, storage: 'fridge' }); await k.sync();
  const sheet = g.files[0].sheets.find((s) => s.title === 'products'); const col = (name) => sheet.rows[0].indexOf(name);
  const row = sheet.rows.find((r) => r[col('id')] === p.id);
  // Google віддає обчислене значення, а в клітинці лежить формула. Перезапис замінив би її числом.
  let formula = true; const value = row[col('packSize')];
  Object.defineProperty(row, col('packSize'), { configurable: true, enumerable: true, get: () => value, set: () => { formula = false; } });
  const now = (await k.db.loadAll()).products.find((x) => x.id === p.id);
  await k.db.saveProduct({ ...now, kcal100: 77 }); await k.sync();
  expect(String(row[col('kcal100')])).toBe('77'); expect(formula).toBe(true);
});

criterion('PK-06', 'FAM-023: запит пошти не вдався — вхід не збережено', async () => {
  const boot = async () => {
    vi.resetModules(); const c = await load(`${dir('komora')}/node_modules/hospoda-core/src/index.js`); c.setAuthServer('');
    const h = c.createHospoda({ app: 'komora', fetchFn: async () => ({ ok: false, status: 500, json: async () => ({}) }) }); await h.init(); return h;
  };
  globalThis.indexedDB = newDb();
  const oauth2 = { hasGrantedAllScopes: () => true, initTokenClient: (o) => ({ requestAccessToken: () => o.callback({ access_token: 't2', expires_in: 3600 }) }) };
  vi.stubGlobal('window', { google: { accounts: { oauth2 } } });
  try { await expect((await boot()).signIn()).rejects.toThrow(); } finally { vi.unstubAllGlobals(); }
  expect((await (await boot()).status()).signedIn).toBe(false);
}, ['core']);

it('FAM-042: збірка Печі без BASE_PATH має адресу /pich/', () => {
  const { BASE_PATH, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "const v = await import('vite'); console.log((await v.resolveConfig({ logLevel: 'silent' }, 'build')).base)"], { cwd: dir('pich'), env, encoding: 'utf8' });
  expect(r.stdout.trim()).toBe('/pich/');
});

it('FAM-100: права робочих процесів Печі не ширші за дозволені', () => {
  const allowed = {
    'auto-menu.yml': { top: { contents: 'read', deployments: 'read' }, report: { contents: 'read', issues: 'write' }, clock: { contents: 'read', actions: 'read' } },
    'deploy.yml': { top: { contents: 'read', deployments: 'read', pages: 'write', 'id-token': 'write' } },
  };
  const folder = join(dir('pich'), '.github/workflows'); const files = readdirSync(folder);
  expect(files.filter((f) => !allowed[f])).toEqual([]); // новий процес спершу описують тут
  const within = (got, max, where) => { expect(got, where).toBeTypeOf('object'); for (const [k, v] of Object.entries(got)) expect([max[k], 'read'].includes(v) && k in max, `${where}: ${k}: ${v}`).toBe(true); };
  for (const f of files) {
    const y = parse(readFileSync(join(folder, f), 'utf8')); within(y.permissions, allowed[f].top, f);
    for (const [name, job] of Object.entries(y.jobs)) if (job.permissions) within(job.permissions, allowed[f][name] || allowed[f].top, `${f}, ${name}`);
  }
});

describe('сторінки ядра', () => {
  it.each(pages)('FAM-101: %s має CSP і не має скриптів у розмітці', (_, html) => {
    expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'none';/); expect(html).not.toMatch(/<script|\son\w+=/i);
  });
  it('FAM-101: код ядра не вставляє HTML рядком', () => {
    const code = ['src', 'dev'].flatMap((d) => readdirSync(join(core, d), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => join(core, d, f)));
    expect(code.length).toBeGreaterThan(5);
    expect(code.filter((f) => /\.(innerHTML|outerHTML)\s*\+?=|insertAdjacentHTML\s*\(|document\.write\s*\(/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
  // Зміст політики перевіряє людина після кожної зміни надсилання фото.
  it('FAM-004: політика конфіденційності називає Gemini обома мовами', () => {
    const [, html] = pages.find(([f]) => f === 'privacy.html');
    expect(html).toContain('Фото етикеток (Google Gemini)'); expect(html).toContain('Label photos (Google Gemini)');
  });
});
