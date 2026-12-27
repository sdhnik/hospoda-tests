import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../scripts/lib.mjs';

export default function setup() {
  process.env.TZ = 'Asia/Nicosia';
  if (!process.env.PART) throw new Error('Запускайте через npm run test або npm run browser');
  if (!existsSync(join(ROOT, '.result', 'versions.json'))) throw new Error('Спершу підготуйте версії: npm run setup');
  rmSync(join(ROOT, '.result', `stages-${process.env.PART}.jsonl`), { force: true });
}
