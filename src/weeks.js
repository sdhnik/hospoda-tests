// Кілька тижнів життя на вигаданому каталозі: у суботу автоменю, у неділю закупи за Списком Комори, щодня готування
// (у неділю сніданок до магазину, обід після).
// Холодильник тут свій, написаний окремо від застосунків: він знає лише, що куплено, коли відкрито й коли зіпсувалось.
// Порожніх «нестач немає» не буває: разом із нестачами повертається, скільки потреб перевірено.

import { vi } from 'vitest';
import { fakeGoogle } from './fakeGoogle.js';
import { autoMenu } from './automenu.js';
import { needOf } from './needs.js';
import { weekOf } from './list.js';
import { addDays, putSheet, seed } from './seed.js';
import { dir } from './versions.js';
import { device, load, piecesOf } from './world.js';

const num = (v) => Number(String(v ?? '').replace(',', '.')) || 0;

/** Контейнери морозилки, які людина дістає на need: ті, що радить картка Печі, — разом найменше зайвого. Замало — усі. */
function boxes(ice, need) {
  let best = null;
  const go = (i, set, u) => {
    if (u + 1e-6 >= need) { if (!best || u < best.u - 1e-6 || (u < best.u + 1e-6 && set.length < best.set.length)) best = { set, u }; return; }
    if (i < ice.length) { go(i + 1, [...set, ice[i]], u + ice[i].u); go(i + 1, set, u); }
  };
  go(0, [], 0); return best ? best.set : ice;
}

function fridge(products) {
  const lots = new Map(products.map((p) => [p.id, []])); const byId = new Map(products.map((p) => [p.id, p]));
  const waste = [];
  const spoil = (day) => { for (const [id, list] of lots) for (const l of list) if (l.u > 1e-6 && !l.frozen && l.exp < day) { waste.push({ id, u: l.u, day }); l.u = 0; } };
  return {
    waste, spoil,
    buy(id, packs, size, day) {
      const p = byId.get(id); const exp = p.shelfLifeDays ? addDays(day, p.shelfLifeDays) : '9999-12-31';
      for (let left = packs; left > 1e-9; left--) lots.get(id).push({ u: Math.min(1, left) * size, exp, bought: day });
    },
    /** Узяти amount: спершу відкрите, потім те, що псується раніше; куплене сьогодні — останнім. → скільки забракло. */
    use(id, amount, day) {
      const p = byId.get(id); const opens = p.openDays && !['piece', 'weight'].includes(p.packType);
      const list = lots.get(id).filter((l) => l.u > 1e-6 && (l.frozen || l.exp >= day));
      list.sort((a, b) => (a.bought === day) - (b.bought === day) || !!a.frozen - !!b.frozen || !!b.opened - !!a.opened || (a.exp < b.exp ? -1 : a.exp > b.exp ? 1 : 0));
      let left = amount;
      const own = list.filter((l) => !l.frozen && l.bought !== day); const need = amount - own.reduce((a, l) => a + l.u, 0);
      for (const l of [...own, ...(need > 1e-6 ? boxes(list.filter((l) => l.frozen), need) : []), ...list.filter((l) => !l.frozen && l.bought === day)]) {
        if (left <= 1e-6) break;
        const k = Math.min(l.u, left); l.u -= k; left -= k;
        if (l.frozen) { l.frozen = false; l.thawed = true; l.exp = addDays(day, 1); } // розморожене живе 2 дні
        else if (opens && !l.opened) { l.opened = day; const until = addDays(day, p.openDays - 1); if (until < l.exp) l.exp = until; }
      }
      return left;
    },
    /** Заморозити amount свіжого, яке псується найраніше; розморожене вдруге — ніколи. */
    freeze(id, amount, day) {
      let left = amount;
      for (const l of lots.get(id).filter((x) => x.u > 1e-6 && !x.frozen && !x.thawed && x.exp >= day).sort((a, b) => (a.exp < b.exp ? -1 : 1))) {
        const k = Math.min(l.u, left); if (k <= 1e-6) break;
        l.u -= k; left -= k; lots.get(id).push({ u: k, exp: l.exp, bought: l.bought, frozen: true });
      }
      return left;
    },
  };
}

/** → { short, unverified, checked, waste, dishes, repeats, empty } за weeks тижнів. set — версії ('now', 'prev'). */
export async function live({ value, weeks = 6, bare = false, set = 'now', from = '2026-12-26', roots = { komora: dir('komora', set), pich: dir('pich', set) } }) {
  const g = fakeGoogle(); const rows = seed({ today: from, value, bare }); rows.events = [];
  await putSheet(g, rows);
  const phone = await device('komora', { root: roots.komora, g }); const pad = await device('pich', { root: roots.pich, g });
  const home = fridge(rows.products); const byId = new Map(rows.products.map((p) => [p.id, p]));
  const out = { short: [], unverified: 0, checked: 0, dishes: new Set(), repeats: 0, empty: 0, waste: 0, phantom: 0 };
  const at = (n) => load(`${roots.pich}/src/core/${n}.js`);
  const [F, S, P, L] = await Promise.all(['freezer', 'stock', 'plan', 'recipes'].map(at));
  let last = new Set();
  /** Увечері людина морозить те, що радить Піч. */
  const evening = async (day) => {
    await pad.sync(); const t = pad.rows; const cards = L.buildLibrary(t); const products = new Map(t.products.map((p) => [String(p.id), p]));
    const state = S.stockState(t.products, t.events, day, { cooklog: t.cooklog, freezer: t.freezer, inRecipes: S.inRecipesOf(t.recipes, t.ingredients), pieces: await piecesOf(roots.pich, t.recipes, t.ingredients) });
    for (const f of F.freezeToday(state, t.products, P.plannedUses(P.planIndex(t.mealPlan), cards, products, day, addDays(day, 7), t.cooklog), day)) {
      const missed = home.freeze(f.productId, f.grams, day); if (missed > 0.5) out.phantom += missed;
      await pad.add({ kind: 'freezer', data: F.freezerRow(f, day) });
    }
  };
  /** warned — лише для сніданку дня закупів: Set id товарів, про нестачу яких на нього Комора попередила. */
  const cook = async (m, week, warned) => {
    vi.setSystemTime(new Date(`${m.date}T${m.slot === 'breakfast' ? '06' : '11'}:00:00Z`)); home.spoil(m.date);
    const used = [];
    for (const ing of rows.ingredients.filter((i) => i.recipeId === m.recipeId)) {
      const p = byId.get(ing.productId); const n = needOf(ing, p);
      if (n.why) { out.unverified++; continue; }
      out.checked++;
      const lack = home.use(p.id, n.amount, m.date);
      if (lack > (p.unit === 'pcs' ? 0.01 : 0.5)) out.short.push({ product: p.name, unit: p.unit, lack: Math.round(lack * 100) / 100, dish: m.recipeId, date: m.date, week, shopBreakfast: !!warned, warned: !!warned?.has(p.id) });
      const grams = num(ing.grams) || (p.unit === 'pcs' ? n.amount * num(p.gramsPerPiece) : n.amount); // так пише журнал Піч
      if (grams) used.push(`${p.id}=${grams}`);
    }
    await pad.add({ kind: 'cooklog', data: { id: `c-${m.id}`, at: new Date().toISOString(), recipeId: m.recipeId, used: used.join('; '), missing: '' } });
    if (m.slot !== 'breakfast') await evening(m.date);
  };
  // День закупів (G2.1, 27 грудня): сніданок готують із домашнього до магазину, про нестачу попереджають, а не купують;
  // обід — після магазину, і чого для нього бракує, те є у Списку.
  // Тому останній оберт — лише закупи й неділя, щоб порахувати всі страви останнього тижня.
  let sunday = [];
  for (let w = 0; w <= weeks; w++) {
    const sat = addDays(from, w * 7); const sun = addDays(sat, 1); const mon = addDays(sat, 2);
    vi.setSystemTime(new Date(`${sat}T07:02:00Z`));
    await autoMenu(g, { now: `${sat}T07:02:00Z`, root: roots.pich });
    vi.setSystemTime(new Date(`${sun}T05:00:00Z`)); await phone.sync();
    const { risks } = await weekOf(phone, sun, roots.komora);
    const warned = new Set(risks.filter((r) => r.date === sun && r.morning).flatMap((r) => r.products.map((p) => p.id)));
    for (const m of sunday.filter((x) => x.slot === 'breakfast')) await cook(m, w, warned);
    vi.setSystemTime(new Date(`${sun}T09:00:00Z`)); await phone.sync();
    home.spoil(sun);
    for (const x of (await weekOf(phone, sun, roots.komora)).list) {
      if (x.eat) continue;
      const { packs, size } = x.plan?.pack || { packs: x.packs, size: x.product.packSize };
      if (!(packs > 0) || !(size > 0)) continue;
      home.buy(x.product.id, packs, size, sun);
      await phone.db.addEvent(x.product.id, 'bought', `${packs}@${size}`, sun);
    }
    await phone.sync();
    for (const m of sunday.filter((x) => x.slot !== 'breakfast')) await cook(m, w);
    if (w === weeks) break;
    const plan = g.table('s1', 'mealPlan').filter((m) => m.date >= mon && m.date <= addDays(mon, 6) && m.status !== 'dropped').sort((a, b) => (a.id < b.id ? -1 : 1));
    out.empty += 14 - plan.length;
    const now = new Set(plan.map((m) => m.recipeId)); for (const id of now) { if (last.has(id)) out.repeats++; out.dishes.add(id); } last = now;
    for (const m of plan) if (m.date < addDays(sun, 7)) await cook(m, w + 1);
    sunday = plan.filter((m) => m.date === addDays(sun, 7));
  }
  out.waste = home.waste.filter((x) => byId.get(x.id).unit !== 'pcs').reduce((a, x) => a + x.u, 0) / weeks;
  out.dishes = out.dishes.size;
  return out;
}
