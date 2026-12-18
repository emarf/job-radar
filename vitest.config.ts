import { defineConfig } from 'vitest/config';

if (!process.env.TEST_DATABASE_URL) {
  throw new Error(
    'TEST_DATABASE_URL is not set: copy it from .env.example into .env',
  );
}

export default defineConfig({
  // tests must never touch the real data in DATABASE_URL
  test: {
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL },
    // 17 files share one test DB and insert the same unique keys (lever/test-co, ...) in open
    // transactions; parallel files wait on each other and deadlock
    fileParallelism: false,
  },
});
