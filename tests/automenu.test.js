// Автоменю на вигаданому каталозі: складає повний тиждень, не дублює, поступається людині, не пише приватного.
import { beforeEach, describe, expect, it } from 'vitest';
import { autoMenu } from '../src/automenu.js';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { account } from '../src/needs.js';
import { addDays, putSheet, seed } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { dir } from '../src/versions.js';
import { device, load, piecesOf } from '../src/world.js';

const SAT = '2026-12-26'; const WEEK = '2026-12-28'; const NOW = `${SAT}T09:02:00+02:00`;
let g; let rows;
const tab = (t) => g.table('s1', t);
const start = async (opts = {}) => { g = fakeGoogle(); rows = seed({ today: SAT, ...opts }); await putSheet(g, rows); };
const week = () => tab('mealPlan').filter((r) => r.date >= WEEK && r.date <= addDays(WEEK, 6) && r.status !== 'dropped');

async function counted(r) {
  const { stockState, inRecipesOf } = await load(`${dir('pich')}/src/core/stock.js`);
  const state = stockState(r.products, r.events, '2026-12-27', { inRecipes: inRecipesOf(r.recipes, r.ingredients), pieces: await piecesOf(dir('pich'), r.recipes, r.ingredients) });
  // Придатне на день закупів; скільки доживе до кожної страви, перевіряє симуляція G2.1.
  const home = new Map([...state].map(([id, s]) => [id, s.stock ?? 0]));
  return account({ plan: week(), buys: tab('buyRequests'), ingredients: r.ingredients, products: r.products, home });
}

describe('автоменю', () => {
  beforeEach(() => start());

  it('складає повний тиждень: 14 прийомів їжі, без порожніх, усі страви існують', async () => {
    expect(await autoMenu(g, { now: NOW })).toMatch(/Записано/);
    expect(week()).toHaveLength(14);
    for (const m of week()) expect(rows.recipes.some((r) => r.id === m.recipeId)).toBe(true);
    expect(new Set(week().map((m) => `${m.date}/${m.slot}`)).size).toBe(14);
  });
  it('повторні запуски того самого дня нічого не змінюють', async () => {
    await autoMenu(g, { now: NOW });
    const made = JSON.stringify([tab('mealPlan'), tab('buyRequests')]); const writes = g.writes();
    for (const h of ['10', '15', '21']) expect(await autoMenu(g, { now: `${SAT}T${h}:02:00+02:00` })).toMatch(/план на цей тиждень уже є/);
    expect(JSON.stringify([tab('mealPlan'), tab('buyRequests')])).toBe(made); expect(g.writes()).toBe(writes);
  });
  it('показ меню та запуск не вчасно нічого не пишуть', async () => {
    await autoMenu(g, { now: NOW, env: { DRY_RUN: '1', FORCE: '1' } });
    expect(await autoMenu(g, { now: '2026-12-24T12:02:00+02:00' })).toMatch(/ще не час/);
    expect(await autoMenu(g, { now: `${SAT}T03:00:00+02:00` })).toMatch(/Ще немає 6:00/);
    expect(g.writes()).toBe(0);
  });
  it('збій посеред запису: наступний запуск завершує без дублікатів', async () => {
    const broken = (url, o) => (o?.method === 'POST' && /mealPlan/.test(decodeURIComponent(String(url))) ? Promise.resolve({ ok: false, status: 503, json: async () => ({}), text: async () => '' }) : g.fetch(url, o));
    await expect(autoMenu(g, { now: NOW, fetchFn: broken })).rejects.toThrow();
    expect(week()).toHaveLength(0);
    await autoMenu(g, { now: NOW });
    expect(week()).toHaveLength(14);
    for (const t of ['mealPlan', 'buyRequests']) expect(new Set(tab(t).map((r) => r.id)).size).toBe(tab(t).length);
  });
  it('меню, підтверджене людиною без зв’язку, перемагає автоменю', async () => {
    const pad = await device('pich', { g }); await pad.sync(); pad.net.offline = true;
    const mine = { id: `${WEEK}/breakfast`, date: WEEK, slot: 'breakfast', recipeId: 'd-3', portion: '1', status: 'planned', locked: '', updatedAt: `${SAT}T07:00:00.000Z` };
    await pad.add({ kind: 'plan', data: mine });
    await autoMenu(g, { now: NOW });
    const ids = week().map((m) => m.id); expect(ids).toContain(mine.id);
    pad.net.offline = false; await pad.sync();
    expect(week().find((m) => m.id === mine.id).recipeId).toBe('d-3');
    expect(week()).toHaveLength(14);
  });
  it('журнал запуску не містить назв, кількостей і id таблиці', async () => {
    const log = await autoMenu(g, { now: NOW });
    for (const x of [...rows.products, ...rows.recipes]) expect(log).not.toContain(x.name);
    expect(log).not.toMatch(/\bs1\b/);
  });
  it('Комора отримує меню й складає Список під нього', async () => {
    await autoMenu(g, { now: NOW });
    const phone = await device('komora', { g }); await phone.sync();
    const { planUse } = await phone.db.loadAll();
    expect(planUse.plan.filter((x) => x.date >= WEEK)).toHaveLength(14);
    expect(planUse.requests.length).toBe(tab('buyRequests').filter((b) => b.status === 'open').length);
  });
});

describe('потреби меню', () => {
  it.each([1, 2, 3, 4, 5])('каталог %i, усе можна порахувати: нестач і мовчазних пропусків немає', async (value) => {
    await start({ value, bare: false }); await autoMenu(g, { now: NOW });
    const a = await counted(rows);
    expect(a.unverified).toEqual([]); expect(a.short).toEqual([]); expect(a.silent).toEqual([]);
    expect(a.coverage).toBe(1); expect(a.dishes).toBe(1);
  });
  it('потреба, яку не можна порахувати, стає окремим рядком, а не успіхом', async () => {
    await start(); const p = rows.products.find((x) => x.name === 'Штучне без ваги 1');
    const a = account({ plan: [{ recipeId: 'q' }], buys: [], products: [p], home: new Map([[p.id, 99]]), ingredients: [{ recipeId: 'q', productId: p.id, grams: '150' }] });
    expect(a.unverified).toHaveLength(1); expect(a.coverage).toBe(0); expect(a.dishes).toBe(0);
  });
  criterion('G2.1', 'штучні товари без ваги, у рецепті штуки: меню просить рівно стільки штук, мовчазних пропусків немає', async () => {
    await start(); await autoMenu(g, { now: NOW });
    const a = await counted(rows);
    expect(a.silent).toEqual([]); expect(a.short).toEqual([]);
  });
});
