// Незалежний облік потреб меню: рахує сам, без коду застосунків, щоб не повторити їхню помилку.
// Потреба, яку не можна перевірити, — окремий рядок звіту. Вона ніколи не рахується як забезпечена.

const num = (v) => Number(String(v ?? '').replace(',', '.')) || 0;

/** Інгредієнт → { amount } в одиницях товару або { why }, чому не порахувати. */
export function needOf(ing, p) {
  if (!p) return { why: 'немає товару' };
  const pieces = String(ing.qty || '').match(/^(\d+(?:[.,]\d+)?)\s*шт/);
  const grams = num(ing.grams);
  if (p.unit === 'pcs') {
    if (pieces) return { amount: num(pieces[1]) };
    if (grams && num(p.gramsPerPiece)) return { amount: grams / num(p.gramsPerPiece) };
    return { why: 'грами без ваги штуки' };
  }
  if (grams) return { amount: grams };
  if (pieces && num(p.gramsPerPiece)) return { amount: num(pieces[1]) * num(p.gramsPerPiece) };
  return { why: 'кількість без грамів' };
}

/**
 * plan — рядки mealPlan, buys — buyRequests, home — Map productId → є вдома (одиниці товару).
 * → { short, silent, unverified, total, coverage, dishes }: short — фактичні нестачі; silent — потреба є, а товар
 * не вистачає й у закупах його немає; unverified — перевірити неможливо; coverage — частка перевірених інгредієнтів;
 * dishes — частка страв, у яких перевірено все.
 */
export function account({ plan, buys, ingredients, products, home, tolerance = 0.5 }) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const need = new Map(); const unverified = []; let total = 0; let full = 0;
  for (const m of plan) {
    let ok = true;
    for (const ing of ingredients.filter((x) => x.recipeId === m.recipeId && x.optional !== 'true')) {
      total++;
      const n = needOf(ing, byId.get(ing.productId));
      if (n.why) { ok = false; unverified.push({ dish: m.recipeId, product: ing.productId || ing.name, why: n.why }); continue; }
      need.set(ing.productId, (need.get(ing.productId) || 0) + n.amount * (num(m.portion) || 1));
    }
    if (ok) full++;
  }
  const short = []; const silent = [];
  for (const [id, amount] of need) {
    const row = buys.find((b) => b.productId === id && !['dropped', 'missing'].includes(b.status));
    const lack = amount - (home.get(id) || 0) - num(row?.qty);
    if (lack <= (byId.get(id).unit === 'pcs' ? 0.01 : tolerance)) continue;
    (row ? short : silent).push({ product: id, need: amount, lack });
  }
  return { short, silent, unverified, total, coverage: total ? (total - unverified.length) / total : 0, dishes: plan.length ? full / plan.length : 0 };
}
