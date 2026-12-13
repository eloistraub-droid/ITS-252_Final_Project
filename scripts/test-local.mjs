import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import EmbeddedPostgres from 'embedded-postgres';

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

const port = await availablePort();
const appPort = await availablePort();
const directory = await mkdtemp(join(tmpdir(), 'student-kanban-'));
const password = randomBytes(24).toString('hex');
const postgres = new EmbeddedPostgres({ databaseDir: join(directory, 'db'), password, port, persistent: false });
const env = {
  ...process.env,
  DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`,
  DATABASE_URL_UNPOOLED: '',
  BETTER_AUTH_URL: `http://127.0.0.1:${appPort}`,
  BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
};

function npm(script) {
  return new Promise((resolve, reject) => {
    const child = spawn('npm', ['run', script], { env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(script + ' exited with code ' + code)));
  });
}

let started = false;
try {
  await postgres.initialise();
  await postgres.start();
  started = true;
  await npm('db:migrate');
  await npm('db:migrate');
  await npm('test:e2e');
} finally {
  if (started) await postgres.stop();
  await rm(directory, { recursive: true, force: true });
}
