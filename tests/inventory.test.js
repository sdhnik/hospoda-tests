// Сценарії з домашньої інвентаризації, усі на вигаданих товарах і числах. Те, що застосунки вже вміють,
// блокує реліз; те, що заплановано, записано як criterion і поки лише видно у звіті.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { inList, isShown, weekOf } from '../src/list.js';
import { account } from '../src/needs.js';
import { addDays, putSheet } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { dir } from '../src/versions.js';
import { device, iso, load, stocks } from '../src/world.js';

const SAT = '2026-12-26'; const SUN = '2026-12-27'; const MON = '2026-12-28';
const T = '2026-01-01T00:00:00.000Z';
const GOODS = {
  grain: { name: 'Крупа тестова', unit: 'g', packType: 'package', packSize: 500, storage: 'cupboard', shelfLifeDays: 300 },
  beans: { name: 'Боби тестові', unit: 'pcs', packType: 'package', packSize: 1, storage: 'cupboard', shelfLifeDays: 700 },
  clove: { name: 'Зубчикове тестове', unit: 'pcs', packType: 'package', packSize: 1, storage: 'cupboard', shelfLifeDays: 300 },
  leaf: { name: 'Листкове тестове', unit: 'pcs', packType: 'package', packSize: 1, storage: 'cupboard', shelfLifeDays: 300 },
  herb: { name: 'Трава тестова', unit: 'pcs', packType: 'package', packSize: 1, storage: 'cupboard', shelfLifeDays: 300 },
  liver: { name: 'Субпродукт тестовий', unit: 'pcs', packType: 'package', packSize: 1, storage: 'cupboard', shelfLifeDays: 300 },
  spread: { name: 'Масло тестове', unit: 'pcs', packType: 'package', packSize: 1, storage: 'cupboard', shelfLifeDays: 300 },
  bulb: { name: 'Цибулина тестова', unit: 'pcs', packType: 'piece', packSize: 1, storage: 'cupboard', shelfLifeDays: 30 },
  veg: { name: 'Овоч тестовий', unit: 'g', packType: 'weight', packSize: 1000, storage: 'fridge', shelfLifeDays: 9 },
  sauce: { name: 'Соус тестовий', unit: 'ml', packType: 'bottle', packSize: 500, storage: 'cupboard', shelfLifeDays: 200, openDays: 3 },
  meat: { name: 'М’ясо тестове', unit: 'g', packType: 'package', packSize: 450, storage: 'fridge', shelfLifeDays: 4, freezable: 'true' },
};
let g; let phone; let pad;
const at = (d, t = '08:00') => vi.setSystemTime(new Date(`${d}T${t}:00Z`));
const products = () => Object.entries(GOODS).map(([id, p]) => ({ id, icon: 'spices', daysPerPack: 7, updatedAt: T, ...p }));

/** ingredients: { страва: { товар: грами або «2 шт.» } }; bought: [[товар, дата, значення]]; plan: [[дата, страва]]; need: { товар: [докупити, усього] } */
async function start({ dishes = {}, bought = [], plan = [], need = {} }) {
  g = fakeGoogle();
  await putSheet(g, {
    products: products(), settings: [{ id: 'portionsMode', value: 'off', updatedAt: T }],
    recipes: Object.keys(dishes).map((id) => ({ id, name: `Страва ${id}`, category: 'lunchbox', slot: 'lunch', active: 'true', updatedAt: T })),
    ingredients: Object.entries(dishes).flatMap(([recipeId, x]) => Object.entries(x).map(([id, v], order) => ({ recipeId, order, productId: id, name: GOODS[id].name, ...(typeof v === 'number' ? { grams: v } : { qty: v }) }))),
    events: bought.map(([productId, date, value], i) => ({ id: `e${i}`, date, productId, type: 'bought', value, createdAt: `${date}T09:00:00.000Z` })),
    mealPlan: plan.map(([date, recipeId, slot = 'lunchbox']) => ({ id: `${date}/${slot}`, date, slot, recipeId, portion: 1, status: 'planned', updatedAt: T })),
    buyRequests: Object.entries(need).map(([productId, [qty, all]]) => ({ id: `${MON}/${productId}`, productId, qty, need: all, forWeek: MON, status: 'open', createdAt: `${SAT}T07:00:00.000Z`, updatedAt: `${SAT}T07:00:00.000Z` })),
  });
  phone = await device('komora', { g }); pad = await device('pich', { g });
  await both();
}
const both = async () => { await phone.sync(); await pad.sync(); };
const cook = async (recipeId, used, id = `c-${recipeId}-${iso()}`) => { await pad.add({ kind: 'cooklog', data: { id, at: iso(), recipeId, used, missing: '' } }); await both(); };
const home = async (id, date = iso().slice(0, 10)) => { const [a, b] = await stocks(phone, pad, date, id); expect(a).toEqual(b); return a; };
/** Запис точного обліку з Комори, як з екрана «Порахувати вдома» чи швидкої дії. */
const exact = async (id, type, data) => { const e = await phone.db.addEvent(id, type, '', iso().slice(0, 10), { data: { at: iso(), ...data } }); await both(); return e; };
const freezeList = async () => { const today = iso().slice(0, 10); const F = await load(`${dir('pich')}/src/core/freezer.js`); const S = await load(`${dir('pich')}/src/core/stock.js`); const r = pad.rows; return { F, today, list: F.freezeToday(S.stockState(r.products, r.events, today, { cooklog: r.cooklog, freezer: r.freezer, inRecipes: S.inRecipesOf(r.recipes, r.ingredients) }), r.products, [], today) }; };
const freeze = async (productId, grams, id) => { const now = iso(); await pad.add({ kind: 'freezer', data: { id, productId, grams: String(grams), date: now.slice(0, 10), status: 'frozen', createdAt: now, updatedAt: now } }); await both(); };

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at(SAT); });
afterEach(() => vi.useRealTimers());

describe('1. Штучні товари без ваги', () => {
  criterion('G2.1', 'рецепт у штуках, каталог у штуках: 2 дні по 2 шт. при запасі 1 — у Списку 3 шт.', async () => {
    const { ctx } = await planned({ a: { bulb: '2 шт.' }, b: { bulb: '2 шт.' } }, [['bulb', '2026-12-25', '1@1']]);
    expect(ctx.bulb?.qty).toBe('3');
  });
  criterion('Точний облік', 'рецепт лише в штуках, без грамів: після готування залишок зменшився на ці штуки', async () => {
    await start({ dishes: { a: { bulb: '2 шт.' } }, bought: [['bulb', SAT, '3@1']] });
    const { buildLibrary } = await load(`${dir('pich')}/src/core/recipes.js`); const S = await load(`${dir('pich')}/src/core/session.js`);
    const card = buildLibrary(pad.rows).find((c) => c.key === 'a' || c.key === 'a/');
    let s = S.newSession([card]);
    for (const x of s.dishes[0].ingredients) s = S.toggleProduct(s, 0, x.key);
    const [entry] = S.cooklogEntries(s, Date.now(), pad.rows.products);
    at(SAT, '12:00'); await cook('a', entry.used); expect((await home('bulb')).stock).toBeCloseTo(1, 1);
  });
  criterion('Точний облік', 'з’їдене на сніданок до закупів не віднімається від купленого того самого дня', async () => {
    await start({ dishes: { a: { meat: 215 } }, bought: [['meat', '2026-12-10', '1@450']] });
    at(SUN, '06:00'); await cook('a', 'meat=215'); // домашнього за обліком уже немає: термін минув
    at(SUN, '09:00'); await phone.db.addEvent('meat', 'bought', '1@450', SUN); await both();
    expect((await home('meat', SUN)).stock).toBe(450);
  });
  criterion('Точний облік', 'заморожено дві пачки: страва розморожує одну, друга лишається в морозилці', async () => {
    await start({ dishes: { a: { meat: 190 } }, bought: [['meat', '2026-12-24', '2@450']] });
    at('2026-12-26', '18:00'); await freeze('meat', 900, 'f-two');
    at(MON, '11:00'); await cook('a', 'meat=190');
    expect(await home('meat', MON)).toMatchObject({ stock: 710, frozen: 450 });
  });
  it('незалежний облік рахує штуки й не зараховує пропущену потребу як забезпечену', () => {
    const p = products().find((x) => x.id === 'bulb');
    const a = account({ plan: [{ recipeId: 'a' }, { recipeId: 'b' }], buys: [], products: [p], home: new Map([['bulb', 1]]), ingredients: ['a', 'b'].map((recipeId) => ({ recipeId, productId: 'bulb', qty: '2 шт.' })) });
    expect(a.silent).toEqual([{ product: 'bulb', need: 4, lack: 3 }]); expect(a.coverage).toBe(1);
  });
});

/** Меню з рівно цими стравами складає Піч; → рядки закупів за товаром. */
async function planned(dishes, bought) {
  await start({ dishes, bought });
  const { requestRows } = await requestsApi();
  const rows = await requestRows(Object.keys(dishes).map((id, i) => [addDays(MON, i), id]));
  return { ctx: Object.fromEntries(rows.map((r) => [r.productId, { ...r, qty: String(r.qty) }])) };
}
async function requestsApi() {
  const [A, P, L] = await Promise.all(['autoWeek', 'plan', 'recipes'].map((x) => load(`${dir('pich')}/src/core/${x}.js`)));
  return { requestRows: async (list) => {
    const r = pad.rows; const cards = L.buildLibrary(r);
    const ctx = A.weekContext({ ...r, weekStart: MON, today: SAT, cards });
    const plan = Object.fromEntries(list.map(([date, id]) => {
      const card = cards.find((c) => c.key === id || c.key === `${id}/`); if (!card) throw new Error(`немає страви ${id}`);
      return [`${date}/lunchbox`, card.key];
    }));
    return P.requestsOf(MON, plan, ctx, { now: iso() });
  } };
}
/** Те саме, але закупи Печі вже в таблиці й у Коморі. */
async function plannedToList(opts, plan) {
  await start({ ...opts, plan });
  for (const data of await (await requestsApi()).requestRows(plan)) await pad.add({ kind: 'buy', data });
  await both();
}

describe('2. Потрібного товару немає вдома', () => {
  it('боби без ваги банки, 150 г у рецепті, запасу немає: товар видно в Списку або «Перевір у шафі»', async () => {
    await start({ dishes: { a: { beans: 150, grain: 80 } }, plan: [[MON, 'a']], need: { grain: [80, 80] } });
    expect(await isShown(phone, SAT, 'beans')).toBe(true);
  });
  criterion('G2.1', 'боби без ваги банки: Комора називає товар серед тих, кількість яких не порахувати', async () => {
    await start({ dishes: { a: { beans: 150, grain: 80 } }, plan: [[MON, 'a']], need: { grain: [80, 80] } });
    expect((await weekOf(phone, SAT)).unsure.map((u) => u.id ?? u.productId)).toEqual(['beans']);
  });
  criterion('G2.1', 'сніданок дня закупів: Комора попереджає, а після «Приготую після закупів» просить купити', async () => {
    await start({ dishes: { a: { grain: 80 }, b: { veg: 100 } }, plan: [[SUN, 'a', 'breakfast'], [MON, 'b']], need: { veg: [100, 100] } });
    const [risk] = (await weekOf(phone, SAT)).risks;
    expect(risk).toMatchObject({ date: SUN, recipeId: 'a', morning: true }); expect(risk.products[0]).toMatchObject({ id: 'grain', need: 80 });
    expect(await inList(phone, SAT, 'grain')).toBeUndefined();
    const { breakfastRow } = await load(`${dir('komora')}/node_modules/hospoda-core/src/shopping.js`);
    await phone.db.saveShopRow(breakfastRow(SUN, true, iso())); await both();
    expect((await inList(phone, SAT, 'grain')).packs).toBe(1);
    expect(pad.rows.settings.find((r) => r.id === `breakfastAfter:${SUN}`)?.value).toBe('1');
  });
  // Ті самі п’ять видів невідомого, що є в справжніх рецептах: зубчик, листок, ложка, грами штучного двічі.
  const UNSURE = { clove: '2 зуб.', leaf: '1 листок', herb: '1 ч. л.', liver: '200 г', spread: '10 г' };
  criterion('G2.1', 'п’ять продуктів, кількість яких не порахувати, названо в Коморі, жодного не пропущено мовчки', async () => {
    await start({ dishes: { a: { ...UNSURE, grain: 80 } }, plan: [[MON, 'a']], need: { grain: [80, 80] } });
    expect((await weekOf(phone, SAT)).unsure.map((u) => u.productId).sort()).toEqual(Object.keys(UNSURE).sort());
  });
  it('продукт без ваги після підтвердження ваги рахується й потрапляє в закупи', async () => {
    await start({ dishes: { a: { liver: '200 г' } } });
    const p = (await phone.db.loadAll()).products.find((x) => x.id === 'liver');
    await phone.db.saveProduct({ ...p, gramsPerPiece: 400 }); await both();
    const rows = await (await requestsApi()).requestRows([[MON, 'a']]);
    expect(rows.find((r) => r.productId === 'liver')).toMatchObject({ status: 'open' });
    for (const data of rows) await pad.add({ kind: 'buy', data });
    await pad.add({ kind: 'plan', data: { id: `${MON}/lunchbox`, date: MON, slot: 'lunchbox', recipeId: 'a', portion: 1, status: 'planned', updatedAt: iso() } }); await both();
    expect((await weekOf(phone, SAT)).unsure).toEqual([]); expect((await inList(phone, SAT, 'liver')).packs).toBe(1);
  });
  it('товар із відомою вагою й нульовим запасом завжди в Списку', async () => {
    await start({ dishes: { a: { grain: 80 } }, plan: [[MON, 'a']], need: { grain: [80, 80] } });
    expect((await inList(phone, SAT, 'grain')).packs).toBe(1);
  });
});

describe('3. Різна вага овочів', () => {
  it('зважена покупка 730 г: обидва застосунки рахують 730 г, а не типову вагу', async () => {
    await start({ dishes: { a: { veg: 200 } }, bought: [['veg', '2026-12-25', '1@730']] });
    expect((await home('veg')).stock).toBe(730);
    at(SAT, '12:00'); await cook('a', 'veg=200');
    expect((await home('veg')).stock).toBe(530);
  });
  criterion('Точний облік', 'після зважування вдома залишок виправлено на точні грами без покупки', async () => {
    await start({ dishes: { a: { veg: 200 } }, bought: [['veg', '2026-12-25', '1@730']] });
    await exact('veg', 'counted', { lots: [{ q: 650, unit: 'g' }] }); expect((await home('veg')).stock).toBe(650);
    at(SAT, '12:00'); await cook('a', 'veg=200'); expect((await home('veg')).stock).toBe(450);
    expect(g.table('s1', 'events').filter((e) => e.type === 'bought')).toHaveLength(1);
  });
});

describe('4. Два пропущені приготування поспіль', () => {
  it('страви не приготовано: запас не списано, купленого вдруге не просимо', async () => {
    await start({ dishes: { a: { grain: 150 }, b: { grain: 150 }, c: { grain: 100 } }, bought: [['grain', '2026-12-20', '1@500']], plan: [['2026-12-25', 'a'], [SAT, 'b'], [MON, 'c']], need: { grain: [0, 100] } });
    at(SUN); await both();
    expect((await home('grain')).stock).toBe(500);
    expect(await inList(phone, SUN, 'grain')).toBeUndefined();
  });
  criterion('Виконання меню', 'страву можна позначити «пропущено»; без позначки пропуск не вважається підтвердженим');
});

describe('5. Закрита пачка й залишок попередньої', () => {
  it('спершу йде почата, закрита зберігає свій термін і не вважається відкритою', async () => {
    await start({ dishes: { a: { sauce: 300 }, b: { sauce: 100 } }, bought: [['sauce', '2026-12-20', '1@500'], ['sauce', '2026-12-26', '1@500']] });
    at(SAT, '10:00'); await cook('a', 'sauce=300');
    at(SUN, '10:00'); await cook('b', 'sauce=100');
    const s = await home('sauce');
    expect(s.stock).toBe(600);
    expect(s.lots.map((l) => [l.u, l.opened])).toEqual([[100, SAT], [500, '']]);
    expect(s.lots[1].exp).toBe(addDays(SAT, 200));
  });
});

describe('6. Термін після відкриття минає між двома стравами', () => {
  const plan = [[MON, 'a'], ['2027-01-01', 'b']];
  it('залишок відкритої пачки не доживає, і Список просить стільки пачок, скільки справді треба', async () => {
    await plannedToList({ dishes: { a: { sauce: 200 }, b: { sauce: 200 } } }, plan);
    expect((await inList(phone, SUN, 'sauce')).packs).toBe(2); // 400 мл умістились би в одну
  });
  it('є одна закрита пачка: просить ще одну, хоча за кількістю вистачило б', async () => {
    await plannedToList({ dishes: { a: { sauce: 200 }, b: { sauce: 200 } }, bought: [['sauce', '2026-12-20', '1@500']] }, plan);
    expect((await inList(phone, SUN, 'sauce')).packs).toBe(1);
  });
  it('після терміну залишок відкритої списано в обох застосунках', async () => {
    await start({ dishes: { a: { sauce: 200 } }, bought: [['sauce', '2026-12-26', '1@500']] });
    at(SAT, '12:00'); await cook('a', 'sauce=200');
    expect((await home('sauce', addDays(SAT, 2))).stock).toBe(300);
    expect((await home('sauce', addDays(SAT, 3))).stock).toBe(0);
  });
});

describe('7. Бракує кількох грамів', () => {
  it('нестача до 0,5 г — похибка, понад 0,5 г — нестача', () => {
    const p = products().find((x) => x.id === 'grain');
    const run = (stock) => account({ plan: [{ recipeId: 'a' }], buys: [], products: [p], home: new Map([['grain', stock]]), ingredients: [{ recipeId: 'a', productId: 'grain', grams: 183 }] });
    expect(run(182.6).silent).toEqual([]); expect(run(180).silent).toHaveLength(1);
  });
  criterion('Адаптація рецептів', 'є 180 г із потрібних 183 г: страва бере 180 г, нової пачки не купуємо, калорії й списання за 180 г');
});

describe('8. Окремі контейнери морозилки', () => {
  it('два заморожені контейнери: разом сума, страва бере потрібне, решта лишається', async () => {
    await start({ dishes: { a: { meat: 200 } }, bought: [['meat', SAT, '2@450']] });
    await freeze('meat', 450, 'f1'); at(SAT, '09:00'); await freeze('meat', 230, 'f2');
    expect(await home('meat')).toMatchObject({ stock: 900, frozen: 680 });
    at(SAT, '12:00'); await cook('a', 'meat=200');
    expect(await home('meat')).toMatchObject({ stock: 700, frozen: 680 }); // спершу свіже
  });
  criterion('Точний облік', 'контейнер має власну вагу й дату: страва на 200 г розморожує рівно контейнер 230 г, а не частину іншого', async () => {
    await start({ dishes: { a: { meat: 200 } } });
    await exact('meat', 'counted', { lots: [{ q: 450, unit: 'g', frozen: true, since: '2026-12-10' }, { q: 230, unit: 'g', frozen: true, since: '2026-12-20' }] });
    at(SAT, '12:00'); await cook('a', 'meat=200'); const x = await home('meat');
    expect(x).toMatchObject({ stock: 480, frozen: 450 });
    expect(x.lots.map((l) => [Math.round(l.u), l.frozen])).toEqual(expect.arrayContaining([[450, true], [30, false]]));
  });
});

describe('9. Повторне й помилкове заморожування', () => {
  it('подвійне натискання не морозить більше, ніж є', async () => {
    await start({ dishes: { a: { meat: 200 } }, bought: [['meat', SAT, '1@450']] });
    await freeze('meat', 300, 'f1'); at(SAT, '08:01'); await freeze('meat', 300, 'f2');
    expect(await home('meat')).toMatchObject({ stock: 450, frozen: 450 });
  });
  it('розморожене вдруге заморозити не пропонує', async () => {
    await start({ dishes: { a: { meat: 200 } }, bought: [['meat', '2026-12-24', '1@450']] });
    await freeze('meat', 450, 'f1');
    at(SAT, '12:00'); await cook('a', 'meat=200');
    const { list } = await freezeList(); expect(list).toEqual([]);
    expect((await home('meat')).lots).toHaveLength(1);
  });
  it('свіже, що псується завтра, заморозити пропонує', async () => {
    await start({ dishes: { a: { meat: 200 } }, bought: [['meat', '2026-12-23', '1@450']] });
    const { list } = await freezeList(); expect(list.map((x) => [x.productId, x.grams])).toEqual([['meat', 450]]);
  });
  criterion('Точний облік', 'помилкове «Заморозив» можна скасувати: товар знову свіжий зі старим терміном, нічого не викинуто', async () => {
    await start({ dishes: { a: { meat: 200 } } });
    await exact('meat', 'counted', { lots: [{ q: 450, unit: 'g', exp: '2026-12-29' }] }); const was = await home('meat');
    at(SAT, '09:00'); const e = await exact('meat', 'froze', { q: 450, unit: 'g' }); expect(await home('meat')).toMatchObject({ stock: 450, frozen: 450 });
    at(SAT, '09:05'); await phone.db.undoEvent(e); await both();
    expect(await home('meat')).toEqual(was); expect(was.lots[0].exp).toBe('2026-12-29');
  });
});

describe('10. Зміна характеристик після покупки', () => {
  it('новий розмір пачки не змінює вже купленого', async () => {
    await start({ dishes: { a: { grain: 80 } }, bought: [['grain', '2026-12-20', '2@500']] });
    const p = (await phone.db.loadAll()).products.find((x) => x.id === 'grain');
    await phone.db.saveProduct({ ...p, packSize: 800 }); await both();
    expect((await home('grain')).stock).toBe(1000);
  });
  criterion('Автоматичний аудит', 'зміна одиниці виміру не перетворює старі покупки на інші кількості мовчки', async () => {
    await start({ dishes: { a: { grain: 80 } }, bought: [['grain', '2026-12-20', '2@500']] });
    const p = (await phone.db.loadAll()).products.find((x) => x.id === 'grain');
    await phone.db.saveProduct({ ...p, unit: 'pcs', packSize: 1, gramsPerPiece: 500 }); await both();
    expect((await home('grain')).stock).toBe(2);
  });
});
// 11. Оновлення застосунку з невідправленими операціями: tests/versions.test.js і browser/apps.test.js.
