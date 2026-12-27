// Регресія G1 і G2.1: шість тижнів поспіль на чотирьох вигаданих каталогах, меню → закупи → готування → морозилка.
// Нестачі рахує окремий холодильник (src/weeks.js), а не самі застосунки.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { criterion } from '../src/stage.js';
import { live } from '../src/weeks.js';

const VALUES = [1, 2, 3, 4];
const run = async (options, values = VALUES) => { const out = []; for (const value of values) out.push(await live({ value, ...options })); return out; };
let now; let prev; let bare;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  now = await run({ set: 'now' }); prev = await run({ set: 'prev' }); bare = await run({ set: 'now', bare: true }, [...VALUES, 8]); // 8: м’ясо куплено й приготовано одного дня
}, 240000);
afterAll(() => vi.useRealTimers());
const BEFORE_G21 = 14709; // г на тиждень, сума 9 каталогів на версіях 0.40.0 / 0.27.0
const sum = (list, f) => list.reduce((a, r) => a + f(r), 0);
const meat = (s) => s.product.startsWith('М’ясо');
const unwarned = (list) => list.flatMap((r) => r.short).filter((s) => !s.warned);

describe('шість тижнів', () => {
  it('G1: усі слоти заповнено, страви не повторюються два тижні поспіль, різних страв не менше 36 із 40', () => {
    for (const r of [...now, ...bare]) { expect(r.empty).toBe(0); expect(r.repeats).toBe(0); expect(r.dishes).toBeGreaterThanOrEqual(36); }
  });
  it('перевірено всі потреби: неперевірене не вважається забезпеченим', () => {
    for (const r of [...now, ...bare]) { expect(r.checked).toBeGreaterThan(400); expect(r.unverified).toBe(0); }
  });
  it('товари з відомою вагою: нестач без попередження немає, крім уже відомих у м’яса з морозилки', () => {
    expect(unwarned(now).filter((s) => !meat(s))).toEqual([]);
  });
  it('нестач не більше, ніж в опублікованій версії', () => {
    expect(sum(now, (r) => r.short.length)).toBeLessThanOrEqual(sum(prev, (r) => r.short.length));
  });
  // 25 % — запас на погоджене зростання відходів G2.1 (на справжніх даних близько 11 %). Більше — лише свідомою правкою тут.
  it('відходів не більше, ніж у попередньої версії, плюс чверть', () => {
    expect(sum(now, (r) => r.waste)).toBeLessThanOrEqual(sum(prev, (r) => r.waste) * 1.25);
  });
  criterion('G2.1', 'штучні товари без ваги: за шість тижнів нічого не забракло', () => {
    expect(unwarned(bare).filter((s) => s.unit === 'pcs')).toEqual([]);
  });
  // Домашнього не вистачає на сніданок дня закупів: купувати вже пізно, тож про кожну таку нестачу має бути попередження.
  criterion('G2.1', 'сніданок дня закупів: про кожну нестачу Комора попередила', () => {
    expect(unwarned([...now, ...bare]).filter((s) => s.shopBreakfast)).toEqual([]);
  });
  // Дозволено дві. Причини окремо відтворює inventory.test.js, етап «Точний облік»: сніданок віднімається від купленого
  // пізніше того самого дня, а дві заморожені пачки розморожуються разом. Збільшувати число тут не можна.
  criterion('G2.1', 'м’ясо: за 54 тижні не більше двох нестач без попередження', () => {
    expect(unwarned([...now, ...bare]).filter(meat).length).toBeLessThanOrEqual(2);
  });
  criterion('Точний облік', 'закупи й готування одного дня не плутаються: м’яса вистачає завжди', () => {
    expect(unwarned([...now, ...bare]).filter(meat)).toEqual([]);
  });
  // Сума відходів за тиждень на всіх каталогах. Число — до G2.1. Порівняння лише з попередньою
  // версією пропустило б повільне зростання, тож межа стала; міняти її можна тільки разом зі зміною каталогів.
  it('відходи не ростуть непомітно від версії до версії', () => {
    expect(sum([...now, ...bare], (r) => r.waste)).toBeLessThanOrEqual(BEFORE_G21 * 1.1);
  });
  criterion('Оптимізація відходів', 'відходів не більше, ніж до G2.1, а повторів і нестач не додалося', () => {
    expect(sum([...now, ...bare], (r) => r.waste)).toBeLessThanOrEqual(BEFORE_G21);
    expect(sum([...now, ...bare], (r) => r.repeats)).toBe(0);
    expect(unwarned([...now, ...bare]).length).toBeLessThanOrEqual(2);
  });
});
