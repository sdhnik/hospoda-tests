// Ізоляція акаунтів (FAM-003, FAM-053, FAM-059): два акаунти Google, main і test, в одному браузері.
// Помилки відомі й плануються в PK-06, тож до того вони лише видні у звіті, а після — блокують (versions.json, stages).
// До того другий акаунт до застосунків не під'єднуємо.
import { beforeEach, describe, expect, it } from 'vitest';
import { criterion } from '../src/stage.js';
import { device, googles, iso } from '../src/world.js';

const PK06 = 'PK-06';
let g;
const rows = (name, tab) => (g[name].files.length ? g[name].table(g[name].files[0].id, tab) : []);
const start = (app) => device(app, { g, token: 'main' });
beforeEach(() => { g = googles('main', 'test'); });

describe('один акаунт', () => {
  it('повторний вхід тим самим акаунтом: черга й історія лишаються, таблиця та сама', async () => {
    const b = await start('bezmin'); const sheet = b.sheet;
    b.net.offline = true; await b.act('saveWeight', { date: '2026-12-26', kg: 50, snackYesterday: '' }); b.net.offline = false;
    expect(await b.login('main')).toBe(sheet); await b.sync();
    expect(rows('main', 'weights')).toHaveLength(1); expect(b.state.weights).toHaveLength(1);
  });
  it('імітація не дає токену одного акаунта доступу до таблиці іншого', async () => {
    const b = await start('bezmin');
    const r = await g.fetch(`https://sheets.googleapis.com/v4/spreadsheets/${b.sheet}/values:batchGet?ranges=weights`, { headers: { Authorization: 'Bearer test' } });
    expect(r.ok).toBe(false);
  });
});

describe('інший акаунт у тому самому браузері', () => {
  criterion(PK06, 'реальна черга не потрапляє в тестову таблицю', async () => {
    const b = await start('bezmin'); b.net.offline = true;
    await b.act('saveWeight', { date: '2026-12-26', kg: 50, snackYesterday: '' }); b.net.offline = false;
    await b.login('test'); await b.sync();
    expect(rows('test', 'weights')).toHaveLength(0);
    await b.login('main'); await b.sync();
    expect(rows('main', 'weights')).toHaveLength(1); // і не губиться
  });
  criterion(PK06, 'тестова черга не потрапляє в основну таблицю', async () => {
    const b = await start('bezmin'); await b.login('test'); b.net.offline = true;
    await b.act('saveWeight', { date: '2026-12-27', kg: 11, snackYesterday: '' }); b.net.offline = false;
    await b.login('main'); await b.sync();
    expect(rows('main', 'weights')).toHaveLength(0);
  });
  criterion(PK06, 'тестовий вхід не стирає локальної історії Безміна, навіть якщо основну таблицю видалено', async () => {
    const b = await start('bezmin');
    for (let i = 1; i <= 5; i++) await b.act('saveWeight', { date: `2026-12-0${i}`, kg: 50 + i, snackYesterday: '' });
    await b.sync(); await b.login('test'); await b.sync().catch(() => {});
    g.main.files.length = 0;
    await b.login('main'); await b.sync();
    expect(b.state.weights).toHaveLength(5); expect(rows('main', 'weights')).toHaveLength(5);
  });
  criterion(PK06, 'Комора: дата закупів і товари тестової таблиці не переходять в основну', async () => {
    const k = await start('komora');
    await k.db.saveProduct({ name: 'Основний', icon: 'milk', packType: 'bottle', packSize: 1000, unit: 'ml', daysPerPack: 7, storage: 'fridge' });
    await k.db.saveShopRow({ id: 'shopDate:2099-01-05', value: '2099-01-04', updatedAt: '2026-12-26T08:00:00.000Z' }); await k.sync();
    await k.login('test'); await k.sync();
    await k.h.upsert('settings', { id: 'shopDate:2099-01-05', value: '2099-01-01', updatedAt: '2026-12-26T09:00:00.000Z' });
    await k.h.upsert('products', { id: 'tp', name: 'Тестовий', unit: 'pcs', updatedAt: iso() }); await k.sync();
    await k.login('main'); await k.sync();
    expect(rows('main', 'settings').find((r) => r.id === 'shopDate:2099-01-05').value).toBe('2099-01-04');
    expect(rows('main', 'products').map((p) => p.name)).toEqual(['Основний']);
    expect((await k.db.loadAll()).products.map((p) => p.name)).toEqual(['Основний']);
    expect(rows('test', 'products').map((p) => p.name)).toEqual(['Тестовий']);
  });
  criterion(PK06, 'черга й кеш Печі належать своїй таблиці', async () => {
    const p = await start('pich'); p.net.offline = true;
    await p.add({ kind: 'cooklog', data: { id: 'c1', at: iso(), recipeId: 'd', used: 'x=1', missing: '' } }); p.net.offline = false;
    await p.login('test'); await p.sync();
    expect(rows('test', 'cooklog')).toHaveLength(0);
  });
  criterion(PK06, 'стара відкрита вкладка не пише в таблицю іншого акаунта після входу в новій');
});

describe('Безмін 0.4.2', () => {
  const B = 'Безмін 0.4.2';
  criterion(B, 'FAM-058: вага, записана під час синхронізації, не зникає з екрана', async () => {
    let hook = null;
    const inner = g.fetch;
    g.fetch = async (u, o) => { const r = await inner(u, o); if (hook && /batchGet/.test(u) && /weights/.test(u)) { const x = hook; hook = null; await x(); } return r; };
    const b = await start('bezmin'); await b.sync();
    const before = b.state;
    hook = () => b.data.saveWeight(b.h, before, { date: '2026-12-26', kg: 50, snackYesterday: '' });
    await b.sync(); expect(hook).toBe(null);
    expect(b.state.weights).toHaveLength(1);
  });
});
