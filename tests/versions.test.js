// Різні версії на різних пристроях кілька днів; оновлення й відкат із невідправленою чергою.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { dir } from '../src/versions.js';
import { device, iso, newDb, quiet, stocks } from '../src/world.js';

let g; let n = 0;
const DAY = 864e5;
const day = () => iso().slice(0, 10);
const step = (ms) => vi.setSystemTime(Date.now() + ms);
const tab = (w, t) => g.table(w.k.sheet, t);
const shopValue = (d) => `2027-01-0${1 + (d % 3)}`;

async function world([K, P, B]) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T07:00:00Z') });
  g = fakeGoogle();
  const idb = newDb();
  const w = { did: [] };
  w.k = await device('komora', { root: dir('komora', K), g, idb });
  await w.k.h.upsert('recipes', { id: 'dish', name: 'Страва тестова', active: 'true' });
  w.milk = await w.k.db.saveProduct({ name: 'Напій тестовий', icon: 'milk', packType: 'bottle', packSize: 1000, unit: 'ml', daysPerPack: 7, storage: 'fridge', shelfLifeDays: 90 });
  await w.k.h.append('ingredients', { recipeId: 'dish', name: 'Напій тестовий', grams: '200', productId: w.milk.id });
  await w.k.sync();
  w.b = await device('bezmin', { root: dir('bezmin', B), g, idb, net: w.k.net });
  w.p = await device('pich', { root: dir('pich', P), g }); await w.p.sync();
  return w;
}
/** Один день користування всіма трьома. */
async function act(w, d) {
  const id = `d${d}-${n++}`;
  await w.k.db.addEvent(w.milk.id, 'bought', '1', day());
  await w.k.db.saveProduct({ ...w.milk, kcal100: 40 + d });
  await w.k.db.saveShopRow({ id: 'shopDate:2027-01-04', value: shopValue(d), updatedAt: iso() });
  await w.b.act('saveWeight', { date: day(), kg: 50 + d, snackYesterday: '' });
  await w.b.act('setOverride', day(), 'rest');
  if (d % 2) await w.b.act('setOverride', day(), null);
  await quiet(w.p.add({ kind: 'cooklog', data: { id, at: iso(), recipeId: 'dish', used: `${w.milk.id}=200`, missing: '' } }));
  w.did.push(id);
}
const syncAll = async (w) => { await quiet(w.k.sync()); await quiet(w.p.sync()); await quiet(w.b.sync()); };
async function check(w, days) {
  await syncAll(w); await w.b.sync(); await w.k.sync(); await w.p.sync();
  expect(tab(w, 'events').filter((e) => e.type === 'bought')).toHaveLength(days);
  expect(new Set(tab(w, 'events').map((e) => e.id)).size).toBe(tab(w, 'events').length);
  expect(tab(w, 'cooklog').map((c) => c.id).sort()).toEqual([...w.did].sort());
  expect(tab(w, 'weights')).toHaveLength(days);
  expect(w.b.state.weights).toHaveLength(days);
  expect(tab(w, 'trainingOverrides')).toHaveLength(Math.ceil(days / 2));
  expect(tab(w, 'products').map((p) => p.kcal100)).toEqual([String(40 + days - 1)]);
  expect(tab(w, 'settings').find((r) => r.id === 'shopDate:2027-01-04').value).toBe(shopValue(days - 1));
  const [a, b] = await stocks(w.k, w.p, day(), w.milk.id);
  expect(a).toEqual(b);
  expect(a.stock).toBe(800 * days);
  expect(await w.k.pending()).toBe(0); expect(w.p.queue).toHaveLength(0);
}
afterEach(() => vi.useRealTimers());

describe.each(['prev', 'oldest'])('разом із версіями %s', (old) => {
  const set = (c) => [...c].map((x) => (x === 'N' ? 'now' : old));
  it.each(['NNN', 'NOO', 'NON', 'NNO', 'ONO', 'OON', 'ONN', 'OOO'])('Комора/Піч/Безмін %s: 7 днів, через день без зв’язку', async (c) => {
    const w = await world(set(c));
    for (let d = 0; d < 7; d++) {
      w.k.net.offline = d % 2 === 1; w.p.net.offline = d % 3 === 1;
      await act(w, d); await syncAll(w); step(DAY);
    }
    step(-DAY + 6e4);
    w.k.net.offline = false; w.p.net.offline = false;
    await check(w, 7);
  });

  describe.each([['оновлення', old, 'now'], ['відкат', 'now', old]])('%s з невідправленою чергою', (_, from, to) => {
    it.each(['komora', 'pich', 'bezmin', 'усі'])('%s', async (who) => {
      const w = await world([from, from, from]);
      w.k.net.offline = true; w.p.net.offline = true;
      for (let d = 0; d < 3; d++) { await act(w, d); await syncAll(w); if (d < 2) step(DAY); }
      const before = await w.k.pending();
      expect(before).toBeGreaterThan(0); expect(tab(w, 'cooklog')).toHaveLength(0);
      const again = async (key, app) => { if (who === app || who === 'усі') w[key] = await device(app, { root: dir(app, to), g, from: w[key] }); };
      await again('k', 'komora'); await again('b', 'bezmin'); await again('p', 'pich');
      expect(await w.k.pending()).toBe(before);
      w.k.net.offline = false; w.p.net.offline = false; step(6e4);
      await check(w, 3);
    });
  });
});
