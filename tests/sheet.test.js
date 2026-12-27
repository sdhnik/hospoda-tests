// Таблиця, яку змінила людина або яку замінено іншою, в межах одного акаунта.
import { describe, expect, it } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { addDays, putSheet, seed } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { comparable, device, iso, quiet, stocks } from '../src/world.js';

const TODAY = '2026-12-26';
const both = async (g) => { const phone = await device('komora', { g }); const pad = await device('pich', { g }); await phone.sync(); await pad.sync(); return [phone, pad]; };

describe('ручне редагування таблиці', () => {
  it('Google віддає числа й TRUE замість тексту: залишки такі самі, як до правки', async () => {
    const rows = seed({ today: TODAY });
    const read = async (edit) => { const g = fakeGoogle(); await putSheet(g, rows); edit(g); const [phone, pad] = await both(g); return stocks(phone, pad, addDays(TODAY, 1)); };
    const text = await read(() => {});
    const typed = await read((g) => {
      for (const s of g.files[0].sheets) for (const r of s.rows.slice(1)) r.forEach((v, i) => { if (/^\d+(\.\d+)?$/.test(v)) r[i] = Number(v); else if (v === 'true') r[i] = true; });
    });
    expect(typed).toEqual(text);
    const same = comparable(rows.products); expect(same(typed[0])).toEqual(same(typed[1]));
  });

  it('людина пересортувала рядки між читанням і наступною зміною: зміна йде у свій рядок', async () => {
    const g = fakeGoogle(); await putSheet(g, seed({ today: TODAY })); const [phone, pad] = await both(g);
    const s = g.files[0].sheets.find((x) => x.title === 'products'); s.rows = [s.rows[0], ...s.rows.slice(1).reverse()];
    const p = (await phone.db.loadAll()).products[3]; const before = g.table('s1', 'products');
    await phone.db.saveProduct({ ...p, kcal100: 77 }); await phone.sync(); await pad.sync();
    const after = g.table('s1', 'products');
    expect(after.find((r) => r.id === p.id).kcal100).toBe('77');
    expect(after.filter((r) => r.id !== p.id)).toEqual(before.filter((r) => r.id !== p.id));
  });
});

describe('інша таблиця в тому самому акаунті', () => {
  const start = async () => {
    const g = fakeGoogle(); const b = await device('bezmin', { g });
    for (let i = 1; i <= 3; i++) await b.act('saveWeight', { date: `2026-12-0${i}`, kg: 50 + i, snackYesterday: '' });
    await b.sync(); return { g, b, old: b.sheet };
  };
  // Стара версія на вході сама бере нову таблицю, з PK-06 — лише за згодою людини (replace).
  it('таблицю видалено, запис у черзі не губиться й не подвоюється', async () => {
    const { g, b, old } = await start();
    b.net.offline = true; await b.act('saveWeight', { date: '2026-12-04', kg: 54, snackYesterday: '' }); b.net.offline = false;
    g.files.find((f) => f.id === old).trashed = true; await quiet(b.sync());
    const fresh = await b.login('t1', { replace: true }); expect(fresh).not.toBe(old); await b.sync(); await b.sync();
    expect(g.table(fresh, 'weights').filter((r) => r.date === '2026-12-04')).toHaveLength(1);
  });
  criterion('PK-06', 'таблицю видалено й створено нову: історія Безміна не стирається з телефона', async () => {
    const { g, b, old } = await start();
    g.files.find((f) => f.id === old).trashed = true; await quiet(b.sync()); await b.login('t1', { replace: true }); await b.sync();
    expect(b.state.weights).toHaveLength(3); expect(g.table(b.sheet, 'weights')).toHaveLength(3);
  }, ['bezmin']);
  criterion('PK-06', 'таблиця зникла: без згоди людини нової немає, а відновлена з кошика працює сама', async () => {
    const { g, b, old } = await start(); const file = g.files.find((f) => f.id === old);
    file.trashed = true; await b.act('saveWeight', { date: '2026-12-04', kg: 54, snackYesterday: '' }); await quiet(b.sync());
    await expect(b.login('t1')).rejects.toMatchObject({ status: 404 }); expect(g.files).toHaveLength(1);
    file.trashed = false; await b.sync(); expect(g.table(old, 'weights')).toHaveLength(4);
  });
  criterion('PK-06', 'таблицю спорожнили: історія Безміна й рецепти Печі лишаються, повертаються за згодою', async () => {
    const g = fakeGoogle(); await putSheet(g, seed({ today: TODAY })); const pad = await device('pich', { g }); const b = await device('bezmin', { g });
    await b.act('saveWeight', { date: '2026-12-01', kg: 51, snackYesterday: '' }); await b.sync(); await pad.sync();
    const tabs = ['recipes', 'ingredients', 'steps', 'mealPlan', 'cooklog', 'weights']; const before = tabs.map((x) => g.table('s1', x).length);
    for (const s of g.files[0].sheets) if (tabs.includes(s.title)) s.rows = [s.rows[0]];
    await expect(b.sync()).rejects.toMatchObject({ name: 'SheetEmpty' }); await expect(pad.sync()).rejects.toMatchObject({ name: 'SheetEmpty' });
    expect((await b.data.loadLocal()).weights).toHaveLength(1); expect(pad.rows.recipes).toHaveLength(before[0]);
    await b.on(b.data.askRefill)(); await b.sync(); await pad.on(() => pad.db.setMeta('linkedSheet', ''))(); await pad.sync(); await pad.sync();
    expect(tabs.map((x) => g.table('s1', x).length)).toEqual(before);
  });
  criterion('PK-06', 'нову таблицю взяв один застосунок: решта дописує в неї своє, товари Комори цілі', async () => {
    const g = fakeGoogle(); await putSheet(g, seed({ today: TODAY })); const phone = await device('komora', { g }); const b = await device('bezmin', { g, from: null, idb: phone.idb }); const pad = await device('pich', { g });
    await b.act('saveWeight', { date: '2026-12-01', kg: 51, snackYesterday: '' }); await b.sync(); await phone.sync(); await pad.sync();
    const all = ['products', 'events', 'recipes', 'ingredients', 'steps', 'mealPlan', 'cooklog', 'freezer', 'weights']; const count = (id) => all.map((x) => g.table(id, x).length); const before = count('s1');
    const p = (await phone.db.loadAll()).products[0]; await phone.db.saveProduct({ ...p, kcal100: 77 }); // уривок товару в черзі
    g.files[0].trashed = true; await quiet(phone.sync()); await quiet(pad.sync());
    const fresh = await b.login('t1', { replace: true }); await b.sync(); await phone.sync();
    expect(await pad.login('t1', { replace: true })).toBe(fresh); await pad.sync(); await phone.sync(); // планшет бере ту саму
    expect(count(fresh)).toEqual(before); expect(g.table(fresh, 'products').find((r) => r.id === p.id)).toMatchObject({ name: p.name, kcal100: '77' });
    expect((await phone.db.loadAll()).products.find((r) => r.id === p.id)).toMatchObject({ name: p.name, kcal100: 77 });
  });
  criterion('PK-06', 'черга однієї таблиці не йде в іншу таблицю того самого акаунта', async () => {
    const g = fakeGoogle(); const rows = seed({ today: TODAY }); await putSheet(g, rows, 's1'); await putSheet(g, rows, 's2');
    g.files[1].trashed = true;
    const pad = await device('pich', { g }); await pad.sync(); expect(pad.sheet).toBe('s1');
    pad.net.offline = true; await pad.add({ kind: 'cooklog', data: { id: 'c-own', at: iso(), recipeId: 'd-1', used: '', missing: '' } }); pad.net.offline = false;
    g.files[0].trashed = true; g.files[1].trashed = false; await quiet(pad.sync()); await quiet(pad.login('t1')); await quiet(pad.sync());
    expect(g.table('s2', 'cooklog')).toHaveLength(0);
  });
});
