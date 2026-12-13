import { Pool, type PoolClient } from 'pg';

let pool: Pool | undefined;
export function database() {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL.');
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, idleTimeoutMillis: 5000 });
  }
  return pool;
}

export async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await database().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
