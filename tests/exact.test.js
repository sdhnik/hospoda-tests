// Точна інвентаризація: підрахунок (counted) і рухи з часом у новій колонці data аркуша events. Вигадані дані.
// Випуск А (він же 1) лише читає новий формат: його критерії обов'язкові. Випуск Б (2) формат вмикає: критерії майбутні.
// Випуск Б не пройде, доки опублікована версія не вміє читати його записи: повернення перевіряється саме до неї.
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { criterion } from '../src/stage.js';
import { atLeast } from '../scripts/lib.mjs';
import { dir, versions } from '../src/versions.js';
import { putSheet, seed } from '../src/seed.js';
import { autoMenu } from '../src/automenu.js';
import { device, iso, load, newDb, quiet, stocks } from '../src/world.js';

const STAGE = 'Точний облік: читання'; // випуск А, реліз уже блокує
const LATER = 'Точний облік'; // випуск Б
const READER = '1.20.0'; // найменше ядро, яке розуміє новий формат (випуск А)
const DAY = '2026-12-28';
const T = (h) => `${DAY}T${h}:00Z`;
const now = (t) => vi.setSystemTime(new Date(t));
const MARK = '1.22.0'; // позначка «Увімкнути точний облік»: старішим ядрам писати вже не можна
/** Версія до випуску Б, яка вже читає новий формат: до неї має бути можливе повернення. Немає — випуск Б зарано. */
const reader = (app) => {
  const since = { komora: '0.46.0', pich: '0.33.0' }[app];
  const v = [versions.prev[app], versions.now[app]].find((x, i) => atLeast(x.core.version, MARK) && (i === 0 || !atLeast(x.version, since)));
  if (!v) throw new Error(`${app}: опублікована версія ще не читає нового формату на ядрі ${MARK}, спершу потрібен попередній випуск`);
  return v.dir;
};
let g; let k; let p; let b; let id; let sheet;

const tab = (t) => g.table(sheet, t);
const eventsOf = (type) => tab('events').filter((e) => e.type === type);

/** Телефон (Комора й Безмін) і планшет (Піч) певних версій; у рецепті 200 мл напою, пляшка 1000 мл. */
async function world(K = 'now', P = 'now', B = 'now') {
  now(T('06:00')); g = fakeGoogle(); const idb = newDb();
  k = await device('komora', { root: dir('komora', K), g, idb }); sheet = k.sheet;
  await k.h.upsert('recipes', { id: 'dish', name: 'Страва', active: 'true' });
  id = (await k.db.saveProduct({ name: 'Напій тестовий', icon: 'milk', packType: 'bottle', packSize: 1000, unit: 'ml', daysPerPack: 7, storage: 'fridge', shelfLifeDays: 90 })).id;
  await k.h.append('ingredients', { recipeId: 'dish', name: 'Напій тестовий', grams: '200', productId: id });
  await k.sync();
  b = await device('bezmin', { root: dir('bezmin', B), g, idb, net: k.net });
  p = await device('pich', { root: dir('pich', P), g }); await p.sync();
}
const buy = (n) => k.db.addEvent(id, 'bought', String(n), DAY);
/** Запис нового формату від пристрою dev. */
const event = (dev, eid, type, value, data = {}, at = iso()) => dev.h.append('events', {
  id: eid, date: at.slice(0, 10), productId: id, type, value, createdAt: at, seq: String(Date.parse(at) * 1000), by: 'x', data: JSON.stringify({ at, ...data }),
});
const count = (dev, eid, q, at = iso(), seen = []) => event(dev, eid, 'counted', `${q} ml`, { seen, lots: [{ q }] }, at);
const cook = (cid, at = iso(), q = 200) => p.add({ kind: 'cooklog', data: { id: cid, at, recipeId: 'dish', used: `${id}=${q}`, missing: '' } });
const all = async () => { for (let i = 0; i < 2; i++) { await k.sync(); await p.sync(); } };
const both = async () => { const [x, y] = await stocks(k, p, DAY, id); expect(x).toEqual(y); return x; };
const left = async () => (await both()).stock;
/** Другий телефон із новою Коморою, який забороняє писати застосункам зі старим ядром. */
async function closeForOld(before = async () => {}) {
  const k2 = await device('komora', { root: dir('komora'), g }); await k2.sync();
  await before(k2); await k2.sync(); await k2.h.requireWriterVersion(READER);
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

describe('підрахунок', () => {
  criterion(STAGE, 'одразу після підрахунку Комора й Піч показують введене', async () => {
    await world(); await buy(2); now(T('07:00')); await count(k, 'c1', 650); await all();
    expect(await left()).toBe(650);
  });
  criterion(STAGE, 'обрив після запису й повторна синхронізація підрахунок не подвоюють', async () => {
    await world(); await count(k, 'c1', 650);
    g.fail(/^POST .*:append/, 'after', 1); await quiet(k.sync()); await all(); await all();
    expect(eventsOf('counted')).toHaveLength(1); expect(await left()).toBe(650);
  });
  criterion(STAGE, 'два підрахунки з двох пристроїв: обидва збережено, діє пізніший', async () => {
    await world(); now(T('07:00')); await count(k, 'c1', 650); now(T('07:01')); await count(p, 'c2', 500);
    await Promise.all([k.sync(), p.sync()]); await all();
    expect(eventsOf('counted')).toHaveLength(2); expect(await left()).toBe(500);
  });
  criterion(STAGE, 'запізнілий запис про страву до підрахунку не списується, після підрахунку списується раз', async () => {
    await world(); now(T('10:00')); await count(k, 'c1', 650); await k.sync();
    now(T('15:00')); await cook('late', T('09:00')); await all(); expect(await left()).toBe(650);
    await cook('new', T('15:00')); await cook('new', T('15:00')); await all(); expect(await left()).toBe(450);
  });
  criterion(STAGE, 'годинник планшета поспішає на 2 години: відоме телефону не списується вдруге', async () => {
    await world(); now(T('08:00')); await cook('c', T('10:00')); await all();
    now(T('09:00')); await count(k, 'c1', 650, iso(), ['c']); await all(); expect(await left()).toBe(650);
  });
  criterion(STAGE, 'скасований підрахунок не забирає пізнішої покупки й лишається в журналі', async () => {
    await world(); now(T('07:00')); await count(k, 'c1', 650); now(T('08:00')); await count(k, 'c2', 64);
    now(T('09:00')); await k.sync(); await buy(1); await k.db.addEvent(id, 'undone', 'c2', DAY); await all();
    expect(await left()).toBe(1650); expect(eventsOf('counted')).toHaveLength(2);
  });
  criterion(STAGE, 'розморозили 170 і 130, приготували 295: лишилось 5 розмороженого й 480 у морозилці', async () => {
    await world(); now(T('07:00')); await event(k, 'c', 'counted', '780 ml', { lots: [170, 480, 130].map((q) => ({ q, frozen: true })) });
    now(T('08:00')); await event(k, 't', 'thaw', '300 ml', { lots: ['c#0', 'c#2'] }); await k.sync();
    now(T('12:00')); await cook('d', iso(), 295); await all();
    expect(await both()).toMatchObject({ stock: 485, frozen: 480 });
  });
  criterion(STAGE, 'приблизна відповідь про залишок не перезаписує підрахованого', async () => {
    await world(); now(T('07:00')); await count(k, 'c1', 650); await all();
    now(T('08:00')); await k.db.addEvent(id, 'checked', 'more', DAY); await all(); expect(await left()).toBe(650);
    now(T('09:00')); await k.db.addEvent(id, 'ranOut', null, DAY); await all(); expect(await left()).toBe(0); // «закінчилось» — точна відповідь
  });
  criterion(STAGE, 'покупка й готування одного дня: порядок за часом, у якій черговості не прийшли б записи', async () => {
    for (const order of [0, 1]) {
      await world(); now(T('06:30')); await count(k, 'c1', 150);
      const acts = [() => event(k, 'b', 'bought', '1', { exp: '2027-02-10' }, T('11:00')), () => cook('morning', T('07:00'), 150), () => cook('lunch', T('12:00'), 200)];
      for (const f of order ? acts.reverse() : acts) await f();
      await all(); const x = await both();
      expect(x).toMatchObject({ stock: 800, lots: [{ u: 800, exp: '2027-02-10' }] }); // сніданок узято з домашніх 150, обід — з купленого
    }
  });
  criterion(LATER, 'непідтверджений ваговий штрихкод не змінює залишку', async () => {
    await world(); now(T('07:00')); await count(k, 'c1', 650); const N = await load(`${dir('komora')}/src/core/nutrition.js`);
    // Код ваг (вигаданий): 21 + товар + вага + контрольна. Та сама річ іншої ваги — інший код.
    const [one, two] = ['2100001005002', '2100001007303']; let d = await k.db.loadAll(); const of = () => d.products.find((x) => x.id === id);
    await k.db.saveProduct({ ...of(), barcode: N.withCode(of(), one) }); d = await k.db.loadAll();
    expect(N.findByCode(d.products, one)?.id).toBe(id); expect(N.findByCode(d.products, two)).toBeFalsy();
    await all(); expect(await left()).toBe(650); expect(eventsOf('bought')).toEqual([]);
  }, ['komora']);
  criterion(STAGE, 'невідомі поля в data зберігаються, коли запис змінює інша версія', async () => {
    await world(); now(T('07:00')); await event(p, 'c1', 'counted', '650 ml', { lots: [{ q: 650, variant: 'v1' }], price: 1.5 }); await all();
    const was = eventsOf('counted')[0].data;
    g.files[0].trashed = true; await k.login('t1', { replace: true }); await k.sync(); // нова таблиця: Комора дописує в неї все своє
    expect(k.sheet).not.toBe(sheet); sheet = k.sheet; expect(eventsOf('counted')[0].data).toBe(was);
  });
  criterion(STAGE, 'контейнери зі старого аркуша freezer переходять у новий облік без подвійного рахунку', async () => {
    await world(); await buy(1); const f = (fid, grams, at) => p.add({ kind: 'freezer', data: { id: fid, productId: id, grams: String(grams), date: DAY, status: 'frozen', createdAt: at, updatedAt: at } });
    now(T('07:00')); await f('f1', 300, T('07:00')); await all(); expect(await both()).toMatchObject({ stock: 1000, frozen: 300 });
    now(T('08:00')); await event(k, 'c1', 'counted', '900 ml', { lots: [{ q: 600 }, { q: 300, frozen: true }] }); await all();
    expect(await both()).toMatchObject({ stock: 900, frozen: 300 }); expect(tab('freezer')).toHaveLength(1);
    now(T('09:00')); await f('f2', 100, T('09:00')); await all(); expect(await both()).toMatchObject({ stock: 900, frozen: 400 });
  });
  criterion(LATER, 'повторне «Увімкнути точний облік» нічого не змінює', async () => {
    await world(); await buy(2); now(T('07:00')); await count(k, 'c1', 650); await all();
    expect((await k.h.status()).exact).toBe(false);
    await k.h.enableExact(); await all(); const was = JSON.stringify(g.files);
    expect((await k.h.status()).exact).toBe(true);
    const k2 = await device('komora', { root: dir('komora'), g }); await k2.sync(); expect((await k2.h.status()).exact).toBe(true);
    await k2.h.enableExact(); await k.h.enableExact(); await all();
    expect(JSON.stringify(g.files)).toBe(was); expect(await left()).toBe(650);
  }, ['komora']);
  criterion(LATER, 'точний облік увімкнено без зв’язку не вийде, а ввімкнений пам’ятається офлайн', async () => {
    await world(); k.net.offline = true; await expect(k.h.enableExact()).rejects.toBeTruthy(); expect((await k.h.status()).exact).toBe(false);
    k.net.offline = false; await k.h.enableExact(); k.net.offline = true;
    k = await device('komora', { root: dir('komora'), g, from: k }); expect((await k.h.status()).exact).toBe(true);
  }, ['komora']);
});

describe('колонка data і старі версії', () => {
  criterion(STAGE, 'колонка додається один раз, хоч обидва пристрої оновилися одночасно, а рядки ті самі', async () => {
    await world('oldest', 'oldest', 'oldest'); await buy(2); await k.sync(); const before = tab('events');
    expect(before.length).toBeGreaterThan(0); expect(before[0]).not.toHaveProperty('data');
    k = await device('komora', { root: dir('komora'), g, from: k }); p = await device('pich', { root: dir('pich'), g, from: p });
    await Promise.all([k.sync(), p.sync()]); await all();
    const after = tab('events');
    expect(Object.keys(after[0]).filter((x) => x === 'data')).toHaveLength(1);
    expect(after.map(({ data, ...r }) => r)).toEqual(before); expect(after.every((r) => !r.data)).toBe(true);
  });
  criterion(STAGE, 'стара Комора після появи колонки пише правильно', async () => {
    await world('oldest', 'now');
    await count(p, 'c1', 650); await all(); await buy(1); await k.sync();
    expect(tab('events')[0]).toHaveProperty('data'); expect(eventsOf('bought')).toMatchObject([{ productId: id, value: '1' }]);
  });
  criterion(STAGE, 'нові види записів старі застосунки пропускають без помилки', async () => {
    await world('oldest', 'oldest'); await buy(2); await all(); const was = tab('events').length;
    const w = await device('komora', { root: dir('komora'), g }); await w.sync(); now(T('07:00'));
    for (const [i, t] of ['counted', 'used', 'thrown', 'froze', 'thaw', 'ok'].entries()) await event(w, `n${i}`, t, '100 ml', { q: 100, lots: t === 'counted' ? [{ q: 650 }] : [] });
    await w.sync(); await all();
    expect(tab('events')).toHaveLength(was + 6); expect(tab('events')[0]).toHaveProperty('data'); expect(await left()).toBe(2000);
  });
});

describe('застосункам зі старим ядром писати заборонено', () => {
  criterion(STAGE, 'стара Комора офлайн із покупкою: не пише, черга ціла, після оновлення доходить раз', async () => {
    await world('oldest'); k.net.offline = true; now(T('07:00')); await buy(1);
    now(T('08:00')); await closeForOld((k2) => count(k2, 'c1', 650));
    k.net.offline = false; now(T('09:00')); await expect(k.sync()).rejects.toMatchObject({ name: 'UpdateRequired' });
    const n = await k.pending(); expect(n).toBeGreaterThan(0); expect(eventsOf('bought')).toEqual([]);
    k = await device('komora', { root: dir('komora'), g, from: k }); expect(await k.pending()).toBe(n); await all();
    expect(eventsOf('bought')).toHaveLength(1); expect(await k.pending()).toBe(0); expect(await left()).toBe(650);
  });
  criterion(STAGE, 'старий Безмін: вага чекає на телефоні й доходить після оновлення', async () => {
    await world('now', 'now', 'oldest'); await closeForOld();
    await quiet(b.act('saveWeight', { date: DAY, kg: 51, snackYesterday: '' })); await quiet(b.sync());
    expect(tab('weights')).toEqual([]); expect(await b.pending()).toBeGreaterThan(0);
    b = await device('bezmin', { root: dir('bezmin'), g, from: b }); await b.sync(); expect(tab('weights')).toHaveLength(1);
  });
  criterion(STAGE, 'стара Піч: готування чекає на планшеті й доходить після оновлення', async () => {
    await world('now', 'oldest'); await closeForOld();
    await quiet(cook('x')); await quiet(p.sync()); expect(tab('cooklog')).toEqual([]);
    p = await device('pich', { root: dir('pich'), g, from: p }); now(T('08:00')); await all(); expect(tab('cooklog')).toHaveLength(1);
  });
  criterion(STAGE, 'автоменю зі старим ядром не пише, з ядром випуску 1 пише', async () => {
    await world(); await closeForOld();
    const run = async (root) => { const c = await load(`${root}/node_modules/hospoda-core/src/index.js`); return c.assertCanWrite(c.sheetsApi('t1', (...a) => g.fetch(...a)), sheet); };
    await expect(run(dir('pich', 'oldest'))).rejects.toMatchObject({ name: 'UpdateRequired' });
    await expect(run(dir('pich'))).resolves.toMatchObject({ allowed: true });
  });
  criterion(LATER, 'копія Комори перед увімкненням відновлюється цілком: підрахунок, контейнери й дати ті самі', async () => {
    await world(); now(T('07:00')); await event(k, 'c1', 'counted', '950 ml', { lots: [{ q: 650, exp: '2027-02-10', sealed: true }, { q: 300, frozen: true, since: '2026-12-20' }] }); await all();
    const copy = JSON.parse(JSON.stringify(await k.db.exportBackup())); const was = await both();
    now(T('08:00')); await k.db.addEvent(id, 'used', '', DAY, { data: { at: iso(), q: 140, unit: 'ml' } });
    await k.db.importBackup(copy); expect((await stocks(k, p, DAY, id))[0]).toEqual(was);
    await all(); expect(await both()).toEqual(was); expect(eventsOf('counted')).toHaveLength(1); expect(eventsOf('used')).toEqual([]); // невідправлене після копії не йде в таблицю
  }, ['komora']);
  // Так працює «Історія версій» Google Таблиць: той самий файл, рядки — як до ввімкнення.
  criterion(LATER, 'таблицю повернули до стану перед увімкненням: застосунки працюють, а «Дописати» повертає нове по одному разу', async () => {
    await world(); await buy(2); await all(); const file = g.files[0]; const copy = structuredClone(file.sheets);
    await k.h.enableExact(); now(T('07:00')); await k.db.addEvent(id, 'counted', '650 мл', DAY, { data: { at: iso(), lots: [{ q: 650, unit: 'ml' }] } }); await all(); expect(await left()).toBe(650);
    file.sheets = copy; now(T('08:00')); await all();
    expect(eventsOf('counted')).toEqual([]); // Комора бачить, що рядок зник, і питає; сама нічого не дописує
    expect((await stocks(k, p, DAY, id)).map((x) => x.stock)).toEqual([650, 2000]);
    await k.db.resolveMissing(true); await all(); await all();
    expect(eventsOf('counted')).toHaveLength(1); expect(eventsOf('bought')).toHaveLength(1); expect(await left()).toBe(650);
  }, ['komora']);
  criterion(LATER, 'повернення з випуску 2 до випуску 1 з невідправленою чергою: усе доходить раз, писати можна', async () => {
    const back = { komora: reader('komora'), pich: reader('pich') };
    await world(); await k.h.enableExact(); await all(); now(T('07:00')); k.net.offline = true; await count(k, 'c1', 650);
    const n = await k.pending(); k = await device('komora', { root: back.komora, g, from: k }); p = await device('pich', { root: back.pich, g, from: p });
    expect(await k.pending()).toBe(n); k.net.offline = false; await all();
    expect(eventsOf('counted')).toHaveLength(1); expect(await left()).toBe(650);
    now(T('08:00')); await buy(1); await all(); expect(await left()).toBe(1650);
  });

  criterion(STAGE, 'автоменю складає тиждень за таблицею з новими записами', async () => {
    const menu = async (rows) => {
      const x = fakeGoogle(); const data = seed({ today: '2026-12-26' }); await putSheet(x, { ...data, events: [...data.events, ...rows(data)] });
      await autoMenu(x, { now: '2026-12-26T09:02:00+02:00' }); return { plan: x.table('s1', 'mealPlan'), buys: x.table('s1', 'buyRequests'), data };
    };
    const at = '2026-12-26T06:00:00Z'; const base = await menu(() => []); expect(base.plan.length).toBeGreaterThan(13);
    // Пораховано 10 пачок кожного товару, що був у закупах: купувати їх уже не треба.
    const want = new Set(base.buys.filter((r) => Number(r.qty) > 0).map((r) => String(r.productId))); expect(want.size).toBeGreaterThan(0);
    const full = await menu((d) => d.products.filter((q) => want.has(String(q.id))).map((q, i) => ({
      id: `n${i}`, date: '2026-12-26', productId: q.id, type: 'counted', value: '', createdAt: at, seq: String(1e15 + i), by: 'x',
      data: JSON.stringify({ at, lots: Array.from({ length: 10 }, () => ({ q: Number(q.packSize), sealed: true, exp: '2027-06-01' })) }) })));
    expect(full.plan.length).toBe(base.plan.length);
    expect(full.buys.filter((r) => Number(r.qty) > 0 && want.has(String(r.productId)))).toEqual([]);
  });
});
