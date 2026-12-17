// Environment of the e2e tests: the docker compose Postgres (`make up`), seen from the host, and a separate database
// (<DB_NAME>_test) so the tests never touch the demo data. Loaded before every test file (vitest setupFiles).
import { existsSync } from 'node:fs';

for (const file of ['.env.local', '.env', '../../.env.local', '../../.env']) {
  if (existsSync(file)) process.loadEnvFile(file);
}

process.env.DB_HOST = process.env.TEST_DB_HOST ?? 'localhost';
process.env.DB_PORT =
  process.env.TEST_DB_PORT ?? process.env.DB_HOST_PORT ?? '5432';
process.env.DB_NAME = `${process.env.DB_NAME ?? 'demo'}_test`;
// LiteLLM of the stack, seen from the host
process.env.LITELLM_URL ??= `http://localhost:${process.env.LITELLM_HOST_PORT ?? '4002'}`;
