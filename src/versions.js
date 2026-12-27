import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../scripts/lib.mjs';

export const versions = JSON.parse(readFileSync(join(ROOT, '.result', 'versions.json'), 'utf8'));
/** Папка застосунку: dir('komora', 'prev'). */
export const dir = (app, set = 'now') => versions[set][app].dir;
