// Starts the built application for the browser tests and the pictures, with a new database that has the sample data.
// The database is deleted at the end.
//   PORT=3210 SAMPLE_DATA=fi node e2e/server.mjs
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import pg from 'pg';

const server = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:test@127.0.0.1:55450/postgres';
const name = `e2e_${randomBytes(6).toString('hex')}`;
const onServer = async (sql) => {
  const client = new pg.Client({ connectionString: server });
  await client.connect();
  await client.query(sql).finally(() => client.end());
};

await onServer(`CREATE DATABASE ${name}`);
const url = new URL(server);
url.pathname = `/${name}`;
const app = spawn(process.execPath, ['dist/index.js'], {
  cwd: new URL('../server/', import.meta.url),
  env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: process.env.PORT ?? '3210', DATABASE_URL: url.href, SAMPLE_DATA: process.env.SAMPLE_DATA ?? 'en', TIME_ZONE: 'Europe/Helsinki' },
  stdio: 'inherit',
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.kill('SIGTERM'));
app.on('exit', (code) => {
  onServer(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).finally(() => process.exit(code ?? 0));
});
