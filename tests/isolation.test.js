// Ізоляція акаунтів (FAM-003, FAM-053, FAM-059): два акаунти Google, main і test, в одному браузері.
// Виправлено в PK-06 (ядро 1.19): до цих версій сценарії лише видні у звіті, з ними — блокують (versions.json, stages).
import { beforeEach, describe, expect, it } from 'vitest';
import { criterion } from '../src/stage.js';
import { device, googles, iso, quiet } from '../src/world.js';
import { dir } from '../src/versions.js';

const PK06 = 'PK-06';
let g;
const rows = (name, tab) => (g[name].files.length ? g[name].table(g[name].files.at(-1).id, tab) : []);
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
    expect(rows('test', 'weights')).toHaveLength(0);
    g.main.files[0].trashed = true;
    await expect(b.login('main')).rejects.toMatchObject({ status: 404 }); expect(g.main.files).toHaveLength(1);
    expect(b.state.weights).toHaveLength(5);
    await b.login('main', { replace: true }); await b.sync();
    expect(b.state.weights).toHaveLength(5); expect(rows('main', 'weights')).toHaveLength(5);
  }, ['bezmin']);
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
  }, ['komora']);
  criterion(PK06, 'черга й кеш Печі належать своїй таблиці', async () => {
    const p = await start('pich'); p.net.offline = true;
    await p.add({ kind: 'cooklog', data: { id: 'c1', at: iso(), recipeId: 'd', used: 'x=1', missing: '' } }); p.net.offline = false;
    await p.login('test'); await p.sync();
    expect(rows('test', 'cooklog')).toHaveLength(0);
  }, ['pich']);
  // Стара вкладка — та сама нова версія або попередня, яку ще не перезавантажили після оновлення.
  for (const [what, set] of [['нової версії', 'now'], ['попередньої версії', 'prev']]) for (const app of ['bezmin', 'komora', 'pich']) {
    criterion(PK06, `стара відкрита вкладка не пише в таблицю іншого акаунта після входу в новій: ${app}, вкладка ${what}`, async () => {
      const first = await start(app); const old = await device(app, { g, from: first, root: dir(app, set) });
      const now = await device(app, { g, from: first }); await now.login('test');
      const add = (d, id) => (app === 'bezmin' ? d.act('saveWeight', { date: id, kg: 50, snackYesterday: '' })
        : app === 'komora' ? d.on(() => d.db.saveProduct({ name: id, icon: 'milk', packType: 'bottle', packSize: 1, unit: 'pcs', daysPerPack: 7, storage: 'fridge' }))()
          : d.add({ kind: 'cooklog', data: { id, at: iso(), recipeId: 'd', used: '', missing: '' } }));
      const tab = { bezmin: 'weights', komora: 'products', pich: 'cooklog' }[app]; const key = { bezmin: 'date', komora: 'name', pich: 'id' }[app];
      await add(now, '2026-12-02'); await add(old, '2026-12-01'); await old.sync(); await now.sync(); await old.sync(); await quiet(now.sync());
      expect(rows('main', tab).map((r) => r[key])).toEqual(['2026-12-01']); expect(rows('test', tab).map((r) => r[key])).toEqual(['2026-12-02']);
      expect(await old.pending()).toBe(0); expect(await now.pending()).toBe(0);
    }, [app]);
  }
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
