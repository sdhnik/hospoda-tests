// Поганий зв'язок і відмови Google: кожна зміна доходить до таблиці рівно один раз, скільки б спроб не було.
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { random } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { dir } from '../src/versions.js';
import { device, iso, load, newDb, pause, quiet, stocks } from '../src/world.js';

const TODAY = iso().slice(0, 10);
let g; let phone; let pad; let weight; let milk;
const tab = (t) => g.table(phone.sheet, t);
beforeEach(async () => {
  g = fakeGoogle(); const idb = newDb();
  phone = await device('komora', { g, idb }); weight = await device('bezmin', { g, idb, net: phone.net }); pad = await device('pich', { g });
  await phone.h.upsert('recipes', { id: 'dish', name: 'Страва тестова', active: 'true' });
  milk = await phone.db.saveProduct({ name: 'Напій тестовий', icon: 'milk', packType: 'bottle', packSize: 1000, unit: 'ml', daysPerPack: 7, storage: 'fridge', shelfLifeDays: 90 });
  await phone.h.append('ingredients', { recipeId: 'dish', name: 'Напій тестовий', grams: '200', productId: milk.id });
  await phone.sync(); await weight.sync(); await pad.sync();
});
const change = {
  komora: async (i) => { await phone.db.addEvent(milk.id, 'bought', '1', TODAY, { id: `b${i}` }); await phone.db.saveProduct({ ...milk, kcal100: 40 + i }); },
  pich: (i) => quiet(pad.add({ kind: 'cooklog', data: { id: `c${i}`, at: new Date(Date.now() + 60000).toISOString(), recipeId: 'dish', used: `${milk.id}=10`, missing: '' } })),
  bezmin: (i) => quiet(weight.act('saveWeight', { date: `2026-12-1${i}`, kg: 50 + i, snackYesterday: '' })),
};
const settle = async () => { for (let i = 0; i < 4; i++) { await quiet(phone.sync()); await quiet(weight.sync()); await quiet(pad.sync()); } };
async function once(n) {
  await settle();
  expect(tab('events').filter((e) => e.type === 'bought')).toHaveLength(n);
  expect(tab('cooklog').map((c) => c.id).sort()).toEqual(Array.from({ length: n }, (_, i) => `c${i}`));
  expect(tab('weights').map((w) => w.kg).sort()).toEqual(Array.from({ length: n }, (_, i) => String(50 + i)));
  expect(tab('products')).toHaveLength(1); expect(tab('products')[0].kcal100).toBe(String(39 + n));
  for (const t of ['events', 'cooklog', 'weights', 'settings']) expect(new Set(tab(t).map((r) => r.id)).size, t).toBe(tab(t).length);
  expect([await phone.pending(), await weight.pending(), pad.queue.length]).toEqual([0, 0, 0]);
  const [a, b] = await stocks(phone, pad, TODAY, milk.id); expect(a).toEqual(b); expect(a.stock).toBe(1000 * n - 10 * n);
}

const WRITE = /^POST .*(:append|values:batchUpdate)/; const READ = /^GET .*values:batchGet/;
describe.each([[429], [500], [503], ['before'], ['after'], ['cut']])('збій %s', (what) => {
  it.each([['перший запис', WRITE, 1], ['кожен запис, 3 рази', WRITE, 3], ['читання', READ, 2], ['дописування', /:append/, 1]])('%s: зміни трьох застосунків доходять по одному разу', async (_, match, times) => {
    for (const app of ['komora', 'pich', 'bezmin']) {
      g.fail(match, what, times);
      await change[app](0); await quiet({ komora: phone, pich: pad, bezmin: weight }[app].sync());
      g.faults.length = 0;
    }
    await once(1);
  });
});

it.each([401, 403, 404])('відмова %s: черга лишається, після відновлення доходить', async (status) => {
  g.fail(/./, status, 1000);
  for (const app of ['komora', 'pich', 'bezmin']) await change[app](0);
  await settle(); g.faults.length = 0;
  // 404 — таблицю видалено чи немає доступу: застосунок просить підключити її знову.
  if (status === 404) for (const d of [phone, weight, pad]) await d.login('t1');
  else expect(tab('events').filter((e) => e.type === 'bought')).toHaveLength(0);
  expect(await phone.pending() + (await weight.pending()) + pad.queue.length + (await pad.pending())).toBeGreaterThan(0);
  await once(1);
});

it.each([1, 2, 3, 4])('безлад %i: затримки, випадкові збої й три застосунки одночасно', async (seed) => {
  const rnd = random(seed);
  g.delay = () => rnd() * 4;
  const kinds = [429, 500, 'before', 'after', 'cut'];
  for (let i = 0; i < 5; i++) {
    if (rnd() < 0.7) g.fail(rnd() < 0.6 ? WRITE : READ, kinds[Math.floor(rnd() * kinds.length)], 1 + Math.floor(rnd() * 2));
    await Promise.all([change.komora(i).then(() => quiet(phone.sync())), change.pich(i), change.bezmin(i).then(() => quiet(weight.sync()))]);
  }
  g.faults.length = 0; await once(5);
});

it('ліміт 60 запитів на хвилину: відмова 429 нічого не губить', async () => {
  g.quota = 8;
  for (let i = 0; i < 4; i++) { await change.komora(i); await quiet(phone.sync()); await change.pich(i); await change.bezmin(i); await quiet(weight.sync()); }
  expect((await g.fetch(`https://sheets.googleapis.com/v4/spreadsheets/${phone.sheet}?fields=sheets.properties(sheetId)`, { headers: { Authorization: 'Bearer t1' } })).status).toBe(429);
  g.quota = Infinity; await once(4);
});

describe('двоє вперше пишуть той самий рядок одночасно', () => {
  const ID = 'shopDate:2099-01-05';
  const row = (value, updatedAt) => ({ id: ID, value, updatedAt });
  const race = async () => {
    g.delay = () => 3;
    await phone.db.saveShopRow(row('2099-01-03', '2026-12-26T10:00:00.000Z'));
    await Promise.all([quiet(phone.sync()), quiet(pad.add({ kind: 'setting', data: row('2099-01-04', '2026-12-26T10:00:01.000Z') }))]);
    g.delay = null; await settle();
  };
  it('діє пізніша зміна, і наступна зміна теж доходить до обох', async () => {
    await race();
    const seen = async () => [(await phone.db.loadAll()).shop.dates.get('2099-01-05'), shopOf(pad.rows.settings).dates.get('2099-01-05')];
    const { shopSettings: shopOf } = await load(`${dir('pich')}/node_modules/hospoda-core/src/shopping.js`);
    expect(await seen()).toEqual(['2099-01-04', '2099-01-04']);
    await phone.db.saveShopRow(row('2099-01-02', '2026-12-26T11:00:00.000Z')); await settle();
    expect(await seen()).toEqual(['2099-01-02', '2099-01-02']);
  });
  criterion('PK-05', 'у таблиці лишається один рядок, а не два з однаковим id', async () => {
    await race(); expect(tab('settings').filter((r) => r.id === ID)).toHaveLength(1);
  });
  const meal = (recipeId, updatedAt) => ({ id: '2099-01-05/breakfast', date: '2099-01-05', slot: 'breakfast', recipeId, portion: '1', status: 'planned', locked: '', updatedAt });
  const both = async (order) => {
    const auto = await device('pich', { g }); g.delay = () => 3; // автоменю пише найдавнішим часом
    // Обидва вже прочитали таблицю без цього рядка; порядок самих записів задаємо затримкою.
    const slow = JSON.stringify(order[1] === 'auto' ? 'auto' : 'dish'); const inner = g.fetch;
    g.fetch = async (u, o) => { if (/:append/.test(u) && o.body.includes(slow)) await pause(30); return inner(u, o); };
    const write = { auto: () => quiet(auto.add({ kind: 'plan', data: meal('auto', '2000-01-01T00:00:00.000Z') })), person: () => quiet(pad.add({ kind: 'plan', data: meal('dish', iso()) })) };
    await Promise.all(order.map((k) => write[k]()));
    g.delay = null; await settle(); await auto.sync();
    expect(tab('mealPlan').map((m) => m.recipeId)).toEqual(order.map((k) => (k === 'auto' ? 'auto' : 'dish'))); // подвійна поява, яку перевіряємо
    const { planIndex } = await load(`${dir('pich')}/src/core/plan.js`);
    for (const d of [pad, auto]) expect(planIndex(d.rows.mealPlan).get('2099-01-05/breakfast').recipeId).toBe('dish');
    expect((await phone.db.loadAll()).planUse.plan.filter((x) => x.date === '2099-01-05').map((x) => x.recipeId)).toEqual(['dish']);
  };
  it.each([[['auto', 'person']], [['person', 'auto']]])('меню: %j пишуть майже одночасно — діє вибір людини', both);
});
