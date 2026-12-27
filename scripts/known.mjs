#!/usr/bin/env node
// Чи всі відомі проблеми (versions.json, known) досі перевіряються. Запускати після npm test.
import { join } from 'node:path';
import { ROOT, missingKnown } from './lib.mjs';

const lost = missingKnown(join(ROOT, '.result'));
if (lost.length) { console.error(`Зникли з перевірок:\n${lost.map((t) => `- ${t}`).join('\n')}`); process.exit(1); }
console.log('Усі відомі проблеми досі перевіряються.');
