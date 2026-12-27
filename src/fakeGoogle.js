// Імітація Google Drive + Sheets API: таблиці як масиви рядків (перший — заголовки). Виросла з tests/fakeGoogle.js
// ядра й суворіша за неї: кожен запит звіряється з офіційним описом (contract.js), є межі аркуша, ліміт запитів,
// затримки, помилки й обриви. Правила поведінки взято з документації Google, посилання — біля кожного.
import { vi } from 'vitest';
import { violations } from './contract.js';

/** Розбіжності з описом API за весь тест: src/afterEach.js вимагає, щоб їх не було. */
export const broken = [];
const ROWS = 1000; // стільки рядків має новий аркуш

const letterToNum = (s) => [...s].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0);

/** 'products'!B1:D1 → { tab, c1, r1, c2, r2 } (1-based; рядок або колонка можуть бути відсутні). */
export function parseRange(raw) {
  const s = decodeURIComponent(raw);
  const m = s.match(/^'?(.*?)'?!(.*)$/);
  const tab = m[1].replace(/''/g, "'");
  const [a, b = a] = m[2].split(':');
  const part = (x) => {
    const mm = x.match(/^([A-Z]*)(\d*)$/);
    return { c: mm[1] ? letterToNum(mm[1]) : null, r: mm[2] ? Number(mm[2]) : null };
  };
  const p1 = part(a);
  const p2 = part(b);
  return { tab, c1: p1.c ?? 1, r1: p1.r ?? 1, c2: p2.c ?? 702, r2: p2.r ?? 1e6 };
}

/**
 * g.delay = () => мс — скільки триває кожна половина запиту (до й після зміни таблиці), тож відповіді приходять врозкид;
 * g.quota = 60 — стільки читань і стільки записів на хвилину (https://developers.google.com/sheets/api/limits), далі 429;
 * g.fail(зразок, що, скільки разів) — наступні запити, чия адреса підходить під зразок: число — HTTP-помилка,
 * 'before' — обрив до запису, 'after' — Google записав, а відповідь загубилась, 'cut' — відповідь обірвано посередині.
 */
export function fakeGoogle({ token = 't1', email = 'me@example.invalid' } = {}) {
  const g = { files: [], calls: [], offline: false, delay: null, quota: Infinity, faults: [] };
  g.fail = (match, what, times = 1) => g.faults.push({ match, what, times });
  const stamps = { read: [], write: [] };
  const wait = () => (g.delay ? new Promise((ok) => setTimeout(ok, g.delay())) : null);
  const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
  // https://developers.google.com/workspace/sheets/api/reference/rest/v4/Code: помилка має код, текст і статус
  const error = (status, message = 'error') => json({ error: { code: status, message, status: String(status) } }, status);
  const rowsOf = (grid) => Math.max(grid.rowCount || ROWS, grid.rows.length);
  const file = (id) => g.files.find((f) => f.id === id);

  const slice = (grid, { r1, r2, c1, c2 }) => {
    const out = [];
    for (let r = r1; r <= Math.min(r2, grid.rows.length); r++) {
      const row = (grid.rows[r - 1] || []).slice(c1 - 1, c2);
      while (row.length && (row[row.length - 1] === '' || row[row.length - 1] === undefined)) row.pop();
      out.push(row);
    }
    while (out.length && !out[out.length - 1].length) out.pop();
    return out;
  };
  /**
   * Куди append допише рядки: під останню «таблицю» в межах діапазону, з її першої колонки. Таблиці розділяє порожній
   * рядок (https://developers.google.com/workspace/sheets/api/guides/values#appending_values). Порожні колонки
   * між таблицями не враховано: застосунки ставлять дані впритул.
   */
  const tableEnd = (grid, { r1, c1, r2 }) => {
    const full = (r) => (grid.rows[r - 1] || []).some((v) => v !== '' && v !== undefined && v !== null);
    let end = Math.min(r2, grid.rows.length);
    while (end >= r1 && !full(end)) end--;
    if (end < r1) return { r1, c1 };
    while (full(end + 1)) end++;
    let first = Infinity;
    for (let r = end; r >= 1 && full(r); r--) first = Math.min(first, grid.rows[r - 1].findIndex((v) => v !== '' && v !== undefined && v !== null) + 1);
    return { r1: end + 1, c1: first };
  };
  const write = (grid, { r1, c1 }, values) => {
    values.forEach((row, i) => {
      const target = (grid.rows[r1 - 1 + i] ||= []);
      row.forEach((v, j) => {
        if (c1 + j > grid.cols) throw new Error(`grid too narrow: ${grid.cols} < ${c1 + j}`);
        target[c1 - 1 + j] = v;
      });
    });
  };

  g.fetch = vi.fn(async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const lost = () => new TypeError('Failed to fetch');
    g.calls.push({ url, method });
    if (g.offline) throw lost();
    const fault = g.faults.find((x) => x.times > 0 && x.match.test(`${method} ${decodeURIComponent(url)}`));
    if (fault) fault.times--;
    if (fault?.what === 'before') throw lost();
    if (typeof fault?.what === 'number') return error(fault.what);
    if (g.delay) await wait();
    if (new URL(url).hostname === 'sheets.googleapis.com' && g.quota !== Infinity) {
      const list = stamps[method === 'GET' ? 'read' : 'write']; const now = Date.now();
      while (list.length && list[0] <= now - 60000) list.shift();
      if (list.length >= g.quota) return error(429, 'Quota exceeded');
      list.push(now);
    }
    const res = await answer(url, opts);
    const o = await res.json();
    broken.push(...violations(url, method, opts.body ? JSON.parse(opts.body) : null, res.ok ? o : undefined));
    if (g.delay) await wait();
    if (fault?.what === 'after') throw lost();
    if (fault?.what === 'cut') return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } };
    return res;
  });

  async function answer(url, opts) {
    if (opts.headers?.Authorization !== `Bearer ${token}`) return error(401);
    const u = new URL(url);
    const body = opts.body ? JSON.parse(opts.body) : null;

    if (u.pathname === '/oauth2/v3/userinfo') return json({ email });

    if (u.hostname === 'www.googleapis.com' && u.pathname === '/drive/v3/files') {
      const q = u.searchParams.get('q');
      const [, key, value] = q.match(/key='(.*?)' and value='(.*?)'/);
      return json({ files: g.files.filter((f) => !f.trashed && f.appProperties?.[key] === value).map(({ id, title }) => ({ id, name: title })) });
    }
    if (u.pathname.startsWith('/drive/v3/files/')) {
      const f = file(u.pathname.split('/').pop());
      if (!f) return error(404);
      Object.assign(f, body);
      return json({ id: f.id });
    }

    if (u.pathname === '/v4/spreadsheets' && opts.method === 'POST') {
      const id = `s${g.files.length + 1}`;
      const sheets = body.sheets.map((s, i) => ({
        sheetId: i,
        title: s.properties.title,
        cols: s.properties.gridProperties.columnCount,
        rowCount: s.properties.gridProperties.rowCount || ROWS,
        rows: [s.data[0].rowData[0].values.map((v) => v.userEnteredValue.stringValue)],
      }));
      g.files.push({ id, title: body.properties.title, sheets });
      return json({ spreadsheetId: id });
    }

    const m = u.pathname.match(/^\/v4\/spreadsheets\/([^/:]+)(.*)$/);
    if (!m) return error(400);
    const f = file(m[1]);
    if (!f || f.trashed) return error(404);
    const rest = m[2];
    const grid = (tab) => f.sheets.find((s) => s.title === tab);

    if (rest === '' && (opts.method || 'GET') === 'GET' && (u.searchParams.get('fields') || '').startsWith('developerMetadata')) {
      return json({ developerMetadata: (f.meta || []).map((x) => ({ ...x })) });
    }
    if (rest === '' && (opts.method || 'GET') === 'GET') {
      return json({ sheets: f.sheets.map((s) => ({ properties: { sheetId: s.sheetId, title: s.title, gridProperties: { columnCount: s.cols } } })) });
    }
    if (rest === ':batchUpdate') {
      // Або всі зміни, або жодної: https://developers.google.com/workspace/sheets/api/guides/batchupdate
      const names = new Set(f.sheets.map((s) => s.title));
      for (const r of body.requests) {
        const t = r.addSheet?.properties.title;
        if (t !== undefined) { if (names.has(t)) return error(400, `A sheet with the name "${t}" already exists`); names.add(t); }
        const id = r.appendDimension?.sheetId ?? r.deleteDimension?.range.sheetId;
        if (id !== undefined && !f.sheets.some((s) => s.sheetId === id)) return error(400, `No grid with id: ${id}`);
      }
      for (const r of body.requests) {
        if (r.addSheet) {
          const p = r.addSheet.properties;
          f.sheets.push({ sheetId: f.sheets.length, title: p.title, cols: p.gridProperties.columnCount, rowCount: p.gridProperties.rowCount || ROWS, rows: [] });
        }
        if (r.createDeveloperMetadata) {
          f.meta ||= [];
          f.meta.push({ metadataId: f.meta.length + 1, ...r.createDeveloperMetadata.developerMetadata });
        }
        if (r.updateDeveloperMetadata) {
          const mid = r.updateDeveloperMetadata.dataFilters[0].developerMetadataLookup.metadataId;
          Object.assign(f.meta.find((x) => x.metadataId === mid), r.updateDeveloperMetadata.developerMetadata);
        }
        if (r.appendDimension) f.sheets.find((s) => s.sheetId === r.appendDimension.sheetId).cols += r.appendDimension.length;
        if (r.deleteDimension) {
          const { sheetId, startIndex, endIndex } = r.deleteDimension.range;
          f.sheets.find((s) => s.sheetId === sheetId).rows.splice(startIndex, endIndex - startIndex);
        }
      }
      return json({ spreadsheetId: f.id, replies: body.requests.map(() => ({})) });
    }
    if (rest === '/values:batchGet') {
      const ranges = u.searchParams.getAll('ranges').map(parseRange);
      for (const r of ranges) if (!grid(r.tab)) return error(400);
      return json({ valueRanges: ranges.map((r) => ({ values: slice(grid(r.tab), r) })) });
    }
    if (rest === '/values:batchUpdate') {
      // Запис сітки не розширює: поза межами — 400, і не записується нічого.
      const list = body.data.map((d) => ({ r: parseRange(d.range), values: d.values }));
      for (const { r, values } of list) {
        const gr = grid(r.tab);
        if (!gr) return error(400, `Unable to parse range: ${r.tab}`);
        if (r.r1 - 1 + values.length > rowsOf(gr) || values.some((v) => r.c1 - 1 + v.length > gr.cols)) return error(400, `Range exceeds grid limits. Max rows: ${rowsOf(gr)}, max columns: ${gr.cols}`);
        if (values.length > r.r2 - r.r1 + 1 || values.some((v) => v.length > r.c2 - r.c1 + 1)) return error(400, 'Requested writing within range, but tried writing outside');
      }
      for (const { r, values } of list) write(grid(r.tab), r, values);
      return json({ spreadsheetId: f.id });
    }
    const ap = rest.match(/^\/values\/(.+):append$/);
    if (ap) {
      const r = parseRange(ap[1]);
      const gr = grid(r.tab);
      if (!gr) return error(400, `Unable to parse range: ${r.tab}`);
      const at = tableEnd(gr, r);
      if (body.values.some((v) => at.c1 - 1 + v.length > gr.cols)) gr.cols = Math.max(...body.values.map((v) => at.c1 - 1 + v.length));
      if (u.searchParams.get('insertDataOption') === 'INSERT_ROWS' && at.r1 <= gr.rows.length) gr.rows.splice(at.r1 - 1, 0, ...body.values.map(() => []));
      write(gr, at, body.values);
      return json({ spreadsheetId: f.id });
    }
    return error(400);
  }

  /** Рядки вкладки як об'єкти, без порожніх, як їх бачать застосунки (для перевірок). */
  g.table = (id, tab) => {
    const s = file(id).sheets.find((x) => x.title === tab);
    const [h, ...rows] = s.rows;
    return rows.filter((r) => r.some((v) => v !== '' && v !== undefined)).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
  };
  /** Позначка в метаданих таблиці (для перевірок і підготовки тестів). */
  g.setMeta = (id, key, value) => {
    const f = file(id);
    f.meta ||= [];
    const m = f.meta.find((x) => x.metadataKey === key);
    if (m) m.metadataValue = value;
    else f.meta.push({ metadataId: f.meta.length + 1, metadataKey: key, metadataValue: value, location: { spreadsheet: true }, visibility: 'DOCUMENT' });
  };
  g.meta = (id) => file(id).meta || [];
  /** Скільки запитів змінювали дані (не GET). */
  g.writes = () => g.calls.filter((c) => c.method !== 'GET').length;
  g.header = (id, tab) => file(id).sheets.find((x) => x.title === tab).rows[0];
  return g;
}
