import { defineConfig } from 'vitest/config';

// Браузерні перевірки окремо: повільніші й потребують зібраних застосунків (setup --build).
export default defineConfig({ test: { root: '.', include: ['browser/**/*.test.js'], setupFiles: ['src/afterEach.js'], globalSetup: ['src/globalSetup.js'], environment: 'node', testTimeout: 90_000, hookTimeout: 60_000, fileParallelism: false } });
