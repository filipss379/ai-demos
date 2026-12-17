import { existsSync } from 'node:fs';
import pg from 'pg';

/** Recreates the test database once per run; the app's migrations then build the schema on startup. */
export default async function setup() {
  for (const file of ['.env.local', '.env', '../../.env.local', '../../.env']) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
  const database = `${process.env.DB_NAME ?? 'demo'}_test`;
  const client = new pg.Client({
    host: process.env.TEST_DB_HOST ?? 'localhost',
    port: Number(process.env.TEST_DB_PORT ?? process.env.DB_HOST_PORT ?? 5432),
    user: process.env.DB_USER ?? 'demo',
    password: process.env.DB_PASSWORD ?? 'demo',
    database: 'postgres',
  });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${database}"`);
  await client.end();
}
