// Надійність журналу: жоден запис не рахується двічі, і всі застосунки читають таблицю однаково. Вигадані дані.
import { beforeEach, expect } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { criterion } from '../src/stage.js';
import { dir } from '../src/versions.js';
import { device, iso, load, newDb, quiet, stocks } from '../src/world.js';

const STAGE = 'Надійність журналу';
const TODAY = iso().slice(0, 10);
let g; let phone; let pad; let weight; let milk;
const tab = (t) => g.table(phone.sheet, t);
const api = () => phone.core.sheetsApi('t1', g.fetch);
/** Рядки прямо в таблицю, повз чергу. */
const put = async (t, rows) => { const a = api(); const { [t]: { header } } = await a.read(phone.sheet, [t]); await a.append(phone.sheet, t, header, rows); };
const edit = async (t, id, fields) => { const a = api(); const { [t]: { header, rows } } = await a.read(phone.sheet, [t]); const r = rows.find((x) => x.id === id); await a.update(phone.sheet, t, header, [{ row: r._row, obj: { ...r, ...fields } }]); };
const same = async () => { const [a, b] = await stocks(phone, pad, TODAY, milk.id); expect(a).toEqual(b); return a.stock; };
const both = async () => { await phone.sync(); await pad.sync(); };
/** Подія через min хвилин від початку сценарію: після додавання товару, як у житті. */
const T0 = Date.now() + 60000;
const at = (min) => ({ createdAt: new Date(T0 + min * 60000).toISOString(), seq: String((T0 + min * 60000) * 1000) });
const buy = (id, more) => ({ id, date: TODAY, productId: milk.id, type: 'bought', value: '1', by: 'komora', ...at(0), ...more });
const cook = (id, grams) => ({ id, at: at(5).createdAt, recipeId: 'dish', used: `${milk.id}=${grams}`, missing: '' });

beforeEach(async () => {
  g = fakeGoogle(); const idb = newDb();
  phone = await device('komora', { g, idb }); weight = await device('bezmin', { g, idb, net: phone.net }); pad = await device('pich', { g });
  await phone.h.upsert('recipes', { id: 'dish', name: 'Страва тестова', active: 'true' });
  milk = await phone.db.saveProduct({ name: 'Напій тестовий', icon: 'milk', packType: 'bottle', packSize: 1000, unit: 'ml', daysPerPack: 7, storage: 'fridge', shelfLifeDays: 90 });
  await phone.h.append('ingredients', { recipeId: 'dish', name: 'Напій тестовий', grams: '200', productId: milk.id });
  await both();
});

criterion(STAGE, 'FAM-054: два рядки з одним id, навіть різні, — один запис і однаковий залишок у Коморі й Печі', async () => {
  const a = buy('e1'); const b = buy('e1', { value: '3', ...at(1) });
  await put('events', [b, a]); await put('cooklog', [cook('c1', 200), cook('c1', 200)]);
  await both(); expect(await same()).toBe(800);
  await phone.sync(); await pad.sync(); expect(await same()).toBe(800);
});

criterion(STAGE, 'FAM-054: порядок рядків у таблиці нічого не змінює', async () => {
  await put('events', [buy('e2', { ...at(1), type: 'ranOut', value: '' }), buy('e3', at(2)), buy('e1')]);
  await both(); expect(await same()).toBe(1000);
});

criterion(STAGE, 'покупка й приготування: відповідь на запис загубилась на обох пристроях — по одному рядку', async () => {
  for (const [app, act] of [['phone', () => phone.db.addEvent(milk.id, 'bought', '1', TODAY)], ['pad', () => quiet(pad.add({ kind: 'cooklog', data: cook('c1', 200) }))]]) {
    g.fail(/:append/, 'after', 1); await act(); if (app === 'phone') await quiet(phone.sync());
  }
  await both(); await both();
  expect(tab('events').filter((e) => e.type === 'bought')).toHaveLength(1); expect(tab('cooklog')).toHaveLength(1); expect(await same()).toBe(800);
});

criterion(STAGE, 'FAM-005: рядок рецепта без id після втраченої відповіді не дописується вдруге', async () => {
  await pad.h.append('ingredients', { recipeId: 'dish', name: 'Крупа А', grams: '50' });
  g.fail(/:append/, 'after', 1); await quiet(pad.h.sync()); await pad.h.sync(); await pad.sync();
  expect(tab('ingredients').filter((r) => r.name === 'Крупа А')).toHaveLength(1);
});

criterion(STAGE, 'запис, виправлений у таблиці, однаково видно в обох застосунках', async () => {
  await put('events', [buy('e1')]); await put('cooklog', [cook('c1', 200)]); await both(); expect(await same()).toBe(800);
  await edit('events', 'e1', { value: '2' }); await edit('cooklog', 'c1', { used: `${milk.id}=500` });
  await both(); expect(await same()).toBe(1500);
});

criterion(STAGE, 'скасована покупка скасована в обох, навіть якщо скасування записали двічі', async () => {
  const e = await phone.db.addEvent(milk.id, 'bought', '1', TODAY); await phone.db.addEvent(milk.id, 'bought', '2', TODAY); await phone.sync();
  await put('events', ['u1', 'u1', 'u2'].map((id) => buy(id, { type: 'undone', value: e.id })));
  await both(); expect(await same()).toBe(2000);
});

criterion(STAGE, 'зміни, що ще не дійшли: Комора показує свою покупку, таблиця її не стирає, після зв’язку все сходиться', async () => {
  await phone.db.addEvent(milk.id, 'bought', '1', TODAY); await both();
  phone.net.offline = true; await phone.db.addEvent(milk.id, 'bought', '2', TODAY); await quiet(phone.sync());
  await pad.add({ kind: 'cooklog', data: cook('c1', 200) }); await pad.sync();
  expect((await stocks(phone, pad, TODAY, milk.id)).map((x) => x.stock)).toEqual([3000, 800]);
  phone.net.offline = false; await both(); expect(await same()).toBe(2800);
});

criterion(STAGE, 'FAM-055: рядок, вставлений у таблицю під час відправки, не зсуває правки на чужий', async () => {
  await phone.db.addEvent(milk.id, 'bought', '1', TODAY); await phone.db.saveProduct({ ...milk, kcal100: 45 });
  const inner = g.fetch; let done = false;
  g.fetch = async (u, o) => {
    if (!done && /:append/.test(u) && /events/.test(decodeURIComponent(u))) { done = true; const t = g.files.find((f) => f.id === phone.sheet).sheets.find((s) => s.title === 'products'); t.rows.splice(1, 0, ['other', 'Чужий товар']); }
    return inner(u, o);
  };
  await phone.sync(); g.fetch = inner; expect(done).toBe(true);
  expect(tab('products').map((r) => [r.id, r.name, r.kcal100 || ''])).toEqual([['other', 'Чужий товар', ''], [milk.id, milk.name, '45']]);
});

criterion(STAGE, 'FAM-074: «так» і 1 означають те саме в Коморі й Печі', async () => {
  for (const yes of ['TRUE', '1', 'так']) {
    await edit('products', milk.id, { pantry: yes, archived: yes }); await both();
    expect((await phone.db.loadAll()).products.find((x) => x.id === milk.id)).toMatchObject({ pantry: true, archived: true });
    expect((await stocks(phone, pad, TODAY))).toEqual([{}, {}]); // архівний товар не рахує ніхто
  }
  const { bool } = await load(`${dir('pich')}/node_modules/hospoda-core/src/rows.js`); expect(bool('так')).toBe(true);
});

criterion(STAGE, 'Безмін: вага, записана в таблицю двічі, — одне зважування, діє пізніша', async () => {
  const w = { id: TODAY, date: TODAY, kg: '50', createdAt: '2026-01-01T00:00:00.000Z' };
  await put('weights', [{ ...w, kg: '51', createdAt: '2026-01-02T00:00:00.000Z' }, w]); await weight.sync();
  expect(weight.state.weights.map((x) => Number(x.kg))).toEqual([51]);
});
