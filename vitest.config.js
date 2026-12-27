export default {
  server: { fs: { strict: false }, watch: null },
  test: {
    include: ['tests/**/*.test.js'],
    setupFiles: ['./src/afterEach.js'],
    globalSetup: ['./src/globalSetup.js'],
    // Застосунки й ядро імпортуються з їхніх папок: кожен зі своїми залежностями.
    server: { deps: { inline: [/hospoda-core/, /\/idb\//, /\.cache\/apps/] } },
    exclude: ['.cache/**', 'node_modules/**'],
    env: { TZ: 'Asia/Nicosia' },
    testTimeout: 30000,
  },
};
