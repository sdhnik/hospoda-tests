// Телефон (Комора) і планшет (Піч) з однією таблицею; Комора й Безмін на одному телефоні.
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { dir } from '../src/versions.js';
import { device, iso, newDb, pause, stocks } from '../src/world.js';

const TODAY = iso().slice(0, 10);
const NEXT = '2099-01-05'; // тиждень, для якого переносимо дату закупів
const MILK = { name: 'Напій тестовий', icon: 'milk', packType: 'bottle', packSize: 1000, unit: 'ml', daysPerPack: 7, storage: 'fridge', shelfLifeDays: 90 };
let g; let phone; let pad; let milk;
const tab = (t) => g.table(phone.sheet, t);
const cook = (id, grams) => ({ kind: 'cooklog', data: { id, at: iso(), recipeId: 'dish', used: `${milk.id}=${grams}`, missing: '' } });
const same = async () => { const [a, b] = await stocks(phone, pad, TODAY); expect(a).toEqual(b); return a[milk.id]; };

const pairs = [['now', 'now'], ['now', 'prev'], ['prev', 'now'], ['now', 'oldest'], ['oldest', 'now'], ['prev', 'prev']];
describe.each(pairs)('Комора %s, Піч %s', (K, P) => {
  beforeEach(async () => {
    g = fakeGoogle();
    phone = await device('komora', { root: dir('komora', K), g });
    pad = await device('pich', { root: dir('pich', P), g });
    await phone.h.upsert('recipes', { id: 'dish', name: 'Страва тестова', active: 'true' });
    milk = await phone.db.saveProduct(MILK);
    await phone.h.append('ingredients', { recipeId: 'dish', name: MILK.name, grams: '200', productId: milk.id });
    await phone.sync(); await pad.sync();
  });

  it('характеристики: зміна в Коморі доходить до Печі', async () => {
    await phone.db.saveProduct({ ...milk, kcal100: 45, openDays: 4 }); await phone.sync(); await pad.sync();
    expect(pad.rows.products[0]).toMatchObject({ kcal100: '45', openDays: '4' });
  });
  it('покупка й приготування: залишок однаковий на обох', async () => {
    await phone.db.addEvent(milk.id, 'bought', '1', TODAY); await phone.sync(); await pad.sync();
    await pad.add(cook('c1', 200)); await phone.sync(); await pad.sync();
    expect((await same()).stock).toBe(800);
  });
  it('морозилка: «Заморозив», потім «Його там немає» — Комора бачить обидва стани', async () => {
    const row = { id: 'f1', productId: milk.id, grams: '650', date: TODAY, status: 'frozen', createdAt: iso(), updatedAt: iso() };
    await pad.add({ kind: 'freezer', data: row }); await phone.sync();
    const frozen = async () => (await phone.db.loadAll()).freezer.filter((f) => !['thrown', 'used'].includes(f.status)); // нова Комора тримає й викинуте: підрахунок має його бачити
    expect(await frozen()).toHaveLength(1);
    await pause(); await pad.add({ kind: 'freezer', data: { ...row, status: 'thrown', updatedAt: iso() } }); await phone.sync();
    expect(await frozen()).toHaveLength(0);
    expect(tab('freezer')).toHaveLength(1);
  });
  it('дата закупів, змінена на двох пристроях без зв’язку: обидва бачать пізнішу', async () => {
    phone.net.offline = true;
    const row = (value) => ({ id: `shopDate:${NEXT}`, value, updatedAt: iso() });
    await phone.db.saveShopRow(row('2099-01-03')); await pause();
    await pad.add({ kind: 'setting', data: row('2099-01-04') });
    phone.net.offline = false; await phone.sync(); await pad.sync();
    expect(tab('settings').find((r) => r.id === `shopDate:${NEXT}`).value).toBe('2099-01-04');
    expect((await phone.db.loadAll()).shop.dates.get(NEXT)).toBe('2099-01-04');
  });
  it('обидва без зв’язку: покупки й готування доходять по одному разу', async () => {
    phone.net.offline = true; pad.net.offline = true;
    // окремі покупки, а не повторний дотик: кожна має свій id (захист дій, ядро 1.21)
    for (let i = 0; i < 6; i++) await phone.db.addEvent(milk.id, 'bought', '1', TODAY, { id: `b${i}` });
    for (let i = 0; i < 6; i++) await pad.add(cook(`c${i}`, 100));
    await expect(phone.sync()).rejects.toThrow();
    phone.net.offline = false; pad.net.offline = false;
    await Promise.all([phone.sync(), pad.sync()]);
    await phone.sync(); await pad.sync(); await phone.sync();
    expect(tab('events').filter((e) => e.type === 'bought')).toHaveLength(6);
    expect(tab('cooklog')).toHaveLength(6);
    expect((await same()).stock).toBe(5400);
  });
  it('20 одночасних синхронізацій: нічого не губиться й не дублюється', async () => {
    for (let i = 0; i < 20; i++) {
      await phone.db.addEvent(milk.id, 'bought', '1', TODAY, { id: `b${i}` });
      await Promise.all([phone.sync(), pad.add(cook(`x${i}`, 10))]);
    }
    await phone.sync(); await pad.sync();
    expect(new Set(tab('events').map((e) => e.id)).size).toBe(tab('events').length);
    expect(tab('events').filter((e) => e.type === 'bought')).toHaveLength(20);
    expect(tab('cooklog')).toHaveLength(20);
    expect((await same()).stock).toBe(19800);
  });
  it('повторний імпорт страви: зайвих рядків не видно нікому', async () => {
    await pad.h.append('ingredients', { recipeId: 'x', name: 'Крупа А' }); await pad.h.sync();
    await phone.h.remove('ingredients', { recipeId: 'x' }); await phone.h.append('ingredients', { recipeId: 'x', name: 'Крупа Б' }); await phone.h.sync();
    await pad.h.patch('ingredients', { name: 'Крупа Б' }, { productId: 'b' }); await pad.h.sync(); await pad.sync(); await phone.sync();
    expect(pad.rows.ingredients.map((r) => [r.name, r.productId])).toEqual([[MILK.name, milk.id], ['Крупа Б', 'b']]);
  });
});

describe.each([['now', 'now'], ['now', 'prev'], ['prev', 'now'], ['now', 'oldest'], ['oldest', 'now']])('один телефон: Комора %s, Безмін %s', (K, B) => {
  let bez;
  beforeEach(async () => {
    g = fakeGoogle();
    const idb = newDb();
    phone = await device('komora', { root: dir('komora', K), g, idb });
    bez = await device('bezmin', { root: dir('bezmin', B), g, idb });
    milk = await phone.db.saveProduct(MILK);
    await phone.h.upsert('buyRequests', { id: 'w/milk', productId: milk.id, qty: '1', status: 'open' });
    await phone.sync();
  });
  it('чергу Комори, створену без зв’язку, повністю й по разу відправляє Безмін', async () => {
    phone.net.offline = true; await pause();
    await phone.db.saveProduct({ ...milk, kcal100: 45 });
    await phone.db.addEvent(milk.id, 'bought', '1', TODAY);
    await phone.db.setRequestStatus(['w/milk'], 'missing');
    await phone.db.saveShopRow({ id: `shopDate:${NEXT}`, value: '2099-01-04', updatedAt: iso() });
    await expect(phone.sync()).rejects.toThrow();
    await bez.act('saveWeight', { date: TODAY, kg: 50, snackYesterday: '' }); await bez.sync();
    expect(tab('products').map((p) => p.kcal100)).toEqual(['45']);
    expect(tab('events').filter((e) => e.type === 'bought')).toHaveLength(1);
    expect(tab('buyRequests')[0].status).toBe('missing');
    expect(tab('settings').find((r) => r.id === `shopDate:${NEXT}`).value).toBe('2099-01-04');
    phone.net.offline = false; await phone.sync();
    expect(tab('events').filter((e) => e.type === 'bought')).toHaveLength(1);
    expect(tab('weights')).toHaveLength(1);
    expect(await bez.pending()).toBe(0);
  });
  it('обидва синхронізуються в ту саму мить: залишок не подвоюється', async () => {
    await phone.h.append('events', { id: 'e-same', date: TODAY, productId: milk.id, type: 'bought', value: '1' });
    await Promise.all([phone.h.sync(), bez.h.sync()]); await phone.sync();
    expect((await phone.db.loadAll()).events.filter((e) => e.id === 'e-same')).toHaveLength(1);
  });
});
