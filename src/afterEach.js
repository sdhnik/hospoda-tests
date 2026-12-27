import { afterEach, expect } from 'vitest';
import { broken } from './fakeGoogle.js';

// Запит, якого справжній Google не прийняв би, — помилка, навіть якщо сценарій закінчився добре.
afterEach(() => { const list = [...new Set(broken.splice(0))]; expect(list, 'розбіжності з описом Google API').toEqual([]); });
