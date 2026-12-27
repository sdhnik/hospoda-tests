// Список Комори так, як його складає екран (src/ui/App.jsx): із власної бази телефона. Версії до ядра 1.18 не знають
// штучного без ваги (pieces) і сніданку дня закупів (withBreakfast) — для них ці кроки порожні, як і на їхньому екрані.
import { load } from './world.js';
import { dir } from './versions.js';

/** → тиждень зі Списком, а ще risks (попередження про страви) та unsure (кількість не порахувати). */
export async function weekOf(phone, today, root = dir('komora')) {
  const at = (p) => load(`${root}/src/core/${p}.js`);
  const [{ buildWeek }, { weekPlanUse, shopWeekOf }, { shopTrip }, { cookUsage }, { dateRisks, withBreakfast }] = await Promise.all(['model', 'plan', 'shop', 'cooklog', 'dateRisks'].map(at));
  const d = await phone.db.loadAll();
  const settings = { ...d.settings, shop: d.shop };
  const { trip, next, usual } = shopTrip(today, settings);
  const pieces = d.planUse?.pieces;
  const usage = cookUsage(d.cooklog, d.products, d.freezer, [], pieces);
  const plan = weekPlanUse(d.planUse, today, trip, d.events, d.products);
  const cooked = new Set((d.cooklog || []).map((r) => `${r.date}/${r.recipeId}`));
  const risks = plan?.dishes ? dateRisks({ dishes: plan.dishes, products: d.products, events: d.events, usage, trip, next, usual, pieces, cooked, breakfastAfter: !!d.shop?.after?.has(trip) }) : [];
  let requests = plan?.requests ?? null;
  if (withBreakfast) requests = withBreakfast(requests, risks, d.shop.after.get(trip) ?? '', (d.planUse?.missing || []).filter((r) => r.forWeek === shopWeekOf(trip)).map((r) => r.productId));
  const week = buildWeek(d.products, d.events, settings, today, usage, plan?.menu ?? d.menuUse, requests, plan?.counted ?? null, plan?.dishes ?? null, pieces);
  return { ...week, risks, unsure: plan?.unsure ?? [] };
}
/** Рядок Списку для товару або undefined. */
export const inList = async (phone, today, id) => (await weekOf(phone, today)).list.find((x) => x.product.id === id);
/** Чи видно товар людині: у Списку або серед «Перевір у шафі». */
export const isShown = async (phone, today, id) => { const w = await weekOf(phone, today); return [...w.list, ...w.check].some((x) => x.product.id === id); };
