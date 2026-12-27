// FAM-061: рядки в таблиці стоять у порядку відправки з пристроїв, а не подій. Залишки обох застосунків від місця рядка
// не залежать. Дані йдуть справжнім шляхом: таблиця → синхронізація → база Комори й рядки Печі.
import { describe, expect, it } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { addDays, putSheet, random, seed } from '../src/seed.js';
import { dir } from '../src/versions.js';
import { comparable, device, stocks } from '../src/world.js';

const FROM = '2026-12-01'; const DAYS = 26;
const shuffle = (list, rnd) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Місяць життя: кілька подій одного товару за день, скасовані покупки, готування, морозилка. */
function journal(value) {
  const rnd = random(value * 101); const pick = (l) => l[Math.floor(rnd() * l.length)];
  const rows = { ...seed({ today: FROM, value }), events: [], cooklog: [], freezer: [] }; let seq = 0;
  const event = (date, productId, type, v = '') => {
    seq++; const id = `e-${seq}`;
    rows.events.push({ id, date, productId, type, value: v, createdAt: `${date}T${String(8 + (seq % 12)).padStart(2, '0')}:00:00.000Z`, seq });
    return id;
  };
  for (let d = 0; d < DAYS; d++) {
    const date = addDays(FROM, d);
    for (const p of rows.products) {
      if (rnd() < 0.05) { event(date, p.id, 'ranOut'); event(date, p.id, 'bought', `1@${p.packSize}`); } // уранці закінчилось, увечері купили
      if (rnd() < 0.1) { const id = event(date, p.id, 'bought', pick(['1', `2@${p.packSize}`])); if (rnd() < 0.2) event(date, p.id, 'undone', id); }
      if (rnd() < 0.05) event(date, p.id, 'checked', pick(['none', 'week', 'twoWeeks', 'more']));
      if (p.freezable && rnd() < 0.08) rows.freezer.push({ id: `f-${date}-${p.id}`, productId: p.id, grams: '100', date, status: pick(['frozen', 'frozen', 'thrown']), createdAt: `${date}T18:00:00.000Z`, updatedAt: `${date}T18:00:00.000Z` });
    }
    const r = pick(rows.recipes);
    const used = rows.ingredients.filter((i) => i.recipeId === r.id && i.grams).map((i) => `${i.productId}=${i.grams}`).join('; ');
    rows.cooklog.push({ id: `c-${d}`, at: `${date}T10:00:00.000Z`, recipeId: r.id, used, missing: '' });
  }
  return rows;
}

async function read(rows, K, P) {
  const g = fakeGoogle(); await putSheet(g, rows);
  const phone = await device('komora', { g, root: dir('komora', K) }); const pad = await device('pich', { g, root: dir('pich', P) });
  await phone.sync(); await pad.sync();
  return stocks(phone, pad, addDays(FROM, DAYS));
}

describe.each([['now', 'now'], ['now', 'prev'], ['prev', 'now']])('FAM-061: Комора %s, Піч %s', (K, P) => {
  it.each([1, 2, 3])('журнал %i, перемішаний чотирма способами: залишки ті самі в обох', async (value) => {
    const rows = journal(value); const [komora, pich] = await read(rows, K, P);
    const same = comparable(rows.products, K, P, rows);
    expect(Object.keys(same(komora)).length).toBeGreaterThan(10);
    expect(same(komora)).toEqual(same(pich));
    expect(Object.values(komora).filter((s) => s?.stock > 0).length).toBeGreaterThan(10); // порівнюємо не порожнє
    for (const way of [1, 2, 3, 4]) {
      const rnd = random(way);
      const mixed = { ...rows, ...Object.fromEntries(['events', 'cooklog', 'freezer', 'products', 'ingredients'].map((t) => [t, shuffle(rows[t], rnd)])) };
      const [a, b] = await read(mixed, K, P);
      expect(a, `Комора, спосіб ${way}`).toEqual(komora); expect(b, `Піч, спосіб ${way}`).toEqual(pich);
    }
  });
});
