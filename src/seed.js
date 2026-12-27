// Вигаданий каталог, страви й журнал. Усі назви й числа створює ця програма: справжніх даних тут немає
// і бути не може (scripts/privacy.mjs). Той самий seed завжди дає ті самі рядки, а дати рахуються від today.

import { load } from './world.js';
import { dir } from './versions.js';

const DAY = 864e5;
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export function random(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// [вид, скільки, поля товару, грами в страві]
const KINDS = [
  ['Крупа', 10, { unit: 'g', packType: 'package', packSize: 500, storage: 'cupboard', shelfLifeDays: 300, kcal100: 340, protein100: 11 }, [50, 90]],
  ['Овоч на вагу', 12, { unit: 'g', packType: 'weight', packSize: 1000, storage: 'fridge', shelfLifeDays: 8, kcal100: 30, protein100: 1 }, [80, 200]],
  ['М’ясо', 8, { unit: 'g', packType: 'package', packSize: 450, storage: 'fridge', shelfLifeDays: 3, freezable: 'true', kcal100: 140, protein100: 21 }, [120, 220]],
  ['Молочне', 6, { unit: 'g', packType: 'package', packSize: 250, storage: 'fridge', shelfLifeDays: 20, openDays: 5, kcal100: 90, protein100: 10 }, [60, 150]],
  ['Напій', 3, { unit: 'ml', packType: 'bottle', packSize: 1000, storage: 'fridge', shelfLifeDays: 60, openDays: 5, kcal100: 50, protein100: 3 }, [100, 250]],
  ['Соус', 5, { unit: 'ml', packType: 'bottle', packSize: 500, storage: 'cupboard', shelfLifeDays: 200, openDays: 6, kcal100: 40, protein100: 1 }, [60, 200]],
  ['Штучне з вагою', 7, { unit: 'pcs', packType: 'package', packSize: 6, storage: 'fridge', shelfLifeDays: 21, gramsPerPiece: 55, kcal100: 150, protein100: 12 }, [1, 3]],
  ['Морозиво-овоч', 5, { unit: 'g', packType: 'package', packSize: 400, storage: 'freezer', shelfLifeDays: 300, kcal100: 45, protein100: 3 }, [80, 200]],
  ['Штучне без ваги', 4, { unit: 'pcs', packType: 'piece', packSize: 1, storage: 'cupboard', shelfLifeDays: 20, kcal100: 60, protein100: 1 }, [1, 2]],
];
const T = '2026-01-01T00:00:00.000Z';

/** Рядки таблиці. today — «сьогодні» тесту; bare: false — без товарів, які поки не можна порахувати. */
export function seed({ today, value = 1, bare = true }) {
  const rnd = random(value);
  const between = ([a, b], step = 5) => Math.round((a + rnd() * (b - a)) / step) * step;
  const products = []; const amount = new Map();
  for (const [kind, n, fields, range] of KINDS) {
    if (!bare && kind === 'Штучне без ваги') continue;
    for (let i = 1; i <= n; i++) {
      const id = `t-${products.length + 1}`;
      products.push({ id, name: `${kind} ${i}`, icon: 'spices', daysPerPack: 7, updatedAt: T, ...fields });
      amount.set(id, fields.unit === 'pcs' ? { pcs: true, range } : { range });
    }
  }
  const pick = (kind) => { const l = products.filter((p) => p.name.startsWith(kind)); return l[Math.floor(rnd() * l.length)]; };
  const recipes = []; const ingredients = []; const steps = [];
  for (const [category, n, slot] of [['breakfast', 14, 'breakfast'], ['lunchbox', 16, 'lunch'], ['weekend', 5, 'breakfast'], ['weekend', 5, 'lunch']]) {
    for (let i = 1; i <= n; i++) {
      const id = `d-${recipes.length + 1}`;
      recipes.push({ id, name: `Страва ${recipes.length + 1}`, category, slot, active: 'true', minDaysBetween: 7, rating: 3, family: '', updatedAt: T });
      steps.push({ recipeId: id, order: 1, text: 'Змішати все.' });
      const kinds = ['Крупа', 'Овоч на вагу', category === 'breakfast' ? 'Молочне' : 'М’ясо', i % 2 ? 'Соус' : 'Напій', i % 3 ? 'Штучне з вагою' : 'Морозиво-овоч'];
      if (bare && i % 3 === 0) kinds.push('Штучне без ваги');
      const own = new Set();
      for (const k of kinds) {
        const p = pick(k); if (own.has(p.id)) continue; own.add(p.id);
        const a = amount.get(p.id);
        const n = a.pcs && between(a.range, 1);
        // Штучне без ваги: у рядку рецепта є й штуки, і грами (вага лише для цієї страви), як у справжніх рецептах.
        const x = a.pcs ? { qty: `${n} шт.`, grams: k === 'Штучне без ваги' ? String(n * (60 + 5 * i)) : '' } : { grams: String(between(a.range)), qty: '' };
        ingredients.push({ recipeId: id, order: own.size, productId: p.id, name: p.name, ...x });
      }
    }
  }
  const events = []; let seq = 0;
  for (const p of products) {
    if (rnd() < 0.5) continue;
    const packs = p.packType === 'weight' ? `1@${between([300, 900], 10)}` : `${1 + Math.floor(rnd() * 2)}@${p.packSize}`;
    events.push({ id: `e-${++seq}`, date: addDays(today, -1 - Math.floor(rnd() * 5)), productId: p.id, type: 'bought', value: packs, createdAt: `${addDays(today, -6)}T08:00:00.000Z`, seq });
  }
  return { products, recipes, ingredients, steps, events, settings: [{ id: 'generatorMode', value: 'auto', updatedAt: T }, { id: 'portionsMode', value: 'off', updatedAt: T }] };
}

/** Записати рядки в імітацію Google як готову таблицю «Господа». Повертає id. */
export async function putSheet(g, rows, id = 's1') {
  const { TABS } = await load(`${dir('pich')}/node_modules/hospoda-core/src/schema.js`);
  const text = (v) => (v === undefined || v === null ? '' : String(v));
  g.files.push({ id, title: 'Господа', appProperties: { hospoda: '1' }, sheets: Object.entries(TABS).map(([title, cols], sheetId) => ({ sheetId, title, cols: cols.length + 10, rows: [[...cols], ...(rows[title] || []).map((r) => cols.map((c) => text(r[c])))] })) });
  return id;
}
