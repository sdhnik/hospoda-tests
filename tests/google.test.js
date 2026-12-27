// Сама імітація: правила документації Google і звірка з описом API справді спрацьовують.
import { beforeEach, describe, expect, it } from 'vitest';
import { violations } from '../src/contract.js';
import { broken, fakeGoogle } from '../src/fakeGoogle.js';

const S = 'https://sheets.googleapis.com/v4/spreadsheets';
const H = { Authorization: 'Bearer t1' };
let g;
const call = async (path, method = 'GET', body) => { const r = await g.fetch(S + path, { method, headers: H, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const append = (range, row = ['x'], more = '') => call(`/s/values/${encodeURIComponent(range)}:append?valueInputOption=RAW${more}`, 'POST', { values: [row] });
const update = (range, row) => call('/s/values:batchUpdate', 'POST', { valueInputOption: 'RAW', data: [{ range, values: [row] }] });
const sheet = (title, rows, more = {}) => ({ sheetId: g.files[0]?.sheets.length || 0, title, cols: 10, rowCount: 20, rows, ...more });
const grid = () => g.files[0].sheets[0].rows;
beforeEach(() => { g = fakeGoogle(); g.files.push({ id: 's', sheets: [] }); });

describe('поведінка за документацією', () => {
  // Приклад Google: таблиці A1:C2 і B4:D6.
  const example = () => { g.files[0].sheets = [sheet('A', [['1', '2', '3'], ['4', '5', '6'], [], ['', 'a', 'b', 'c'], ['', 'd', 'e', 'f'], ['', 'g', 'h', 'i']])]; };
  it.each([["'A'!A1:J", 7, 1], ["'A'!B2:D4", 7, 1], ["'A'!A3:G10", 7, 1], ["'A'!A1:A1", 3, 0], ["'A'!C5:D5", 7, 1]])('append у %s дописує під останню таблицю діапазону', async (range, row, col) => {
    example(); await append(range); expect(grid()[row - 1][col]).toBe('x');
  });
  it('INSERT_ROWS вставляє рядок, а не пише поверх', async () => {
    example(); await append("'A'!A1:A1", ['x'], '&insertDataOption=INSERT_ROWS');
    expect(grid()[2]).toEqual(['x']); expect(grid()[4][1]).toBe('a');
  });
  it('запис поза межами аркуша — 400, і не записано нічого', async () => {
    g.files[0].sheets = [sheet('A', [['id']])];
    const r = await call('/s/values:batchUpdate', 'POST', { valueInputOption: 'RAW', data: [{ range: "'A'!A2:A2", values: [['ok']] }, { range: "'A'!A21:A21", values: [['ні']] }] });
    expect(r.status).toBe(400); expect(grid()).toEqual([['id']]);
    expect((await update("'A'!K1:K1", ['ні'])).status).toBe(400);
  });
  it('друга вкладка з тією самою назвою — 400, решта змін не застосовується', async () => {
    g.files[0].sheets = [sheet('A', [])];
    const add = (title) => ({ addSheet: { properties: { title, gridProperties: { columnCount: 3 } } } });
    expect((await call('/s:batchUpdate', 'POST', { requests: [add('B'), add('A')] })).status).toBe(400);
    expect(g.files[0].sheets).toHaveLength(1);
  });
  it('понад 60 читань на хвилину — 429', async () => {
    g.quota = 60; g.files[0].sheets = [sheet('A', [])];
    for (let i = 0; i < 60; i++) expect((await call('/s?fields=sheets.properties(sheetId)')).status).toBe(200);
    expect((await call('/s?fields=sheets.properties(sheetId)')).status).toBe(429);
  });
});

describe('звірка з описом API', () => {
  const batch = `${S}/s/values:batchUpdate`;
  it.each([
    ['невідомий метод', `${S}/s/values:batchWrite`, 'POST', {}],
    ['зайвий параметр', `${S}/s/values:batchGet?rangez=A`, 'GET', null],
    ['значення поза переліком', `${S}/s/values/A:append?valueInputOption=TEXT`, 'POST', { values: [['1']] }],
    ['зайве поле в тілі', batch, 'POST', { valueInputOption: 'RAW', rows: [] }],
    ['неправильний тип', batch, 'POST', { valueInputOption: 'RAW', data: [{ range: 'A', values: 'x' }] }],
    ['назва поля в масці', `${S}/s?fields=sheets.properties(id,title)`, 'GET', null],
    ['одруківка в глибині запиту', `${S}/s:batchUpdate`, 'POST', { requests: [{ addSheet: { properties: { name: 'A' } } }] }],
  ])('%s — розбіжність', (_, url, method, body) => { expect(violations(url, method, body)).not.toEqual([]); });
  it('імітація записує розбіжність, навіть коли сама відповіла успіхом', async () => {
    g.files[0].sheets = [sheet('A', [])]; await call('/s?fields=sheets.nazva');
    expect(broken.splice(0)).toHaveLength(1);
  });
});
