import pg from 'pg';

// What the stages need from a connection. A Client (CLI, tests) and a Pool (long-running servers) both fit.
export type Db = Pick<pg.Pool, 'query'>;

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url)
    throw new Error('DATABASE_URL is not set (copy .env.example to .env)');
  return url;
}

// An 'error' event with no listener kills the process (https://node-postgres.com/apis/client#error).
const logLost = (error: Error) =>
  console.error('database connection lost:', error.message);

// One connection for a short command; the CLI and tests open transactions on it.
export async function connect(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  client.on('error', logLost); // the next query on this client rejects
  await client.connect();
  return client;
}

// For the API and MCP servers, which live for hours: a lost connection (Postgres restart, laptop sleep) is
// logged and replaced on the next query instead of killing the process. max 1 keeps one session, so the
// SET in search applies to the query after it.
export function connectPool(): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl(), max: 1 });
  pool.on('error', logLost);
  return pool;
}
