// Точна інвентаризація: підрахунок (counted) і рухи з часом у новій колонці data аркуша events. Вигадані дані.
// Майбутні критерії: поки функції немає, реліз не блокують. Випуск 1 лише читає новий формат, випуск 2 його вмикає.
// Коли випуск 1 опубліковано, його коміти записують у versions.json, first: з'являється повернення з 2 до 1.
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { criterion } from '../src/stage.js';
import { dir, versions } from '../src/versions.js';
import { device, iso, load, newDb, quiet, stocks } from '../src/world.js';

const STAGE = 'Точний облік';
const READER = '1.20.0'; // найменше ядро, яке розуміє новий формат: 1.19.0 зайняв PK-06, номер уточнює випуск 1
const DAY = '2026-12-28';
const T = (h) => `${DAY}T${h}:00Z`;
const now = (t) => vi.setSystemTime(new Date(t));
const first = versions.first; // випуск 1, доки його немає — undefined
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
  criterion(STAGE, 'приблизна відповідь про залишок не перезаписує підрахованого');
  criterion(STAGE, 'покупка й готування одного дня: порядок за часом, у якій черговості не прийшли б записи');
  criterion(STAGE, 'непідтверджений ваговий штрихкод не змінює залишку');
  criterion(STAGE, 'невідомі поля в data зберігаються, коли запис змінює інша версія');
  criterion(STAGE, 'контейнери зі старого аркуша freezer переходять у новий облік без подвійного рахунку');
  criterion(STAGE, 'повторне «Увімкнути точний облік» нічого не змінює');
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
    await expect(run(first?.pich.dir || dir('pich'))).resolves.toMatchObject({ allowed: true });
  });
  criterion(STAGE, 'повернення з випуску 2 до випуску 1 з невідправленою чергою: усе доходить раз, писати можна', first && (async () => {
    await world(); await closeForOld(); now(T('07:00')); k.net.offline = true; await count(k, 'c1', 650);
    const n = await k.pending(); k = await device('komora', { root: first.komora.dir, g, from: k }); p = await device('pich', { root: first.pich.dir, g, from: p });
    expect(await k.pending()).toBe(n); k.net.offline = false; await all();
    expect(eventsOf('counted')).toHaveLength(1); expect(await left()).toBe(650);
    now(T('08:00')); await buy(1); await all(); expect(await left()).toBe(1650);
  }));
  criterion(STAGE, 'застосунок, який не розуміє підрахунку, показує «Оновіть, щоб побачити залишок», а не старе число');
  criterion(STAGE, 'автоменю складає тиждень за таблицею з новими записами');
});
