import { readdir, readFile } from 'node:fs/promises';
import { getMigrations } from 'better-auth/db/migration';
import { auth } from '../lib/auth';
import { database } from '../lib/db';

if (process.env.DATABASE_URL_UNPOOLED) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;

async function migrate() {
  const pool = database();
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(252, 1)");
    const authMigrations = await getMigrations(auth().options);
    await authMigrations.runMigrations();
    await client.query('CREATE TABLE IF NOT EXISTS kanban_migrations (filename text PRIMARY KEY)');
    const files = await readdir('db');
    for (const filename of files.filter((file) => /^\d+-.+\.sql$/.test(file)).sort()) {
      const applied = await client.query('SELECT 1 FROM kanban_migrations WHERE filename=$1', [filename]);
      if (applied.rowCount) continue;
      const sql = await readFile('db/' + filename, 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO kanban_migrations VALUES($1)', [filename]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      console.log('Applied ' + filename);
    }
  } finally {
    try { await client.query("SELECT pg_advisory_unlock(252, 1)"); }
    finally { client.release(); await pool.end(); }
  }
}

migrate().catch((error) => { console.error(error); process.exitCode = 1; });
