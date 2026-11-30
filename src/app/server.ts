import { buildApp } from './api.ts';
import { connectPool } from '../db.ts';

const db = connectPool();
const app = buildApp(db);
app.addHook('onClose', () => db.end());

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '127.0.0.1' });
console.log(`radar API on http://localhost:${port}/postings`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void app.close());
}
