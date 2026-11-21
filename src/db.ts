import pg from 'pg';

export async function connect(): Promise<pg.Client> {
  const url = process.env.DATABASE_URL;
  if (!url)
    throw new Error('DATABASE_URL is not set (copy .env.example to .env)');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}
