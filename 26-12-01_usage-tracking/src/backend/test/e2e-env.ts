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
// The cost job runs only when a test asks for it (POST /api/admin/usage/process).
process.env.AI_USAGE_PROCESSOR_DISABLED = 'true';
process.env.ADMIN_API_KEY = 'test-admin-key';
process.env.AI_FAKE_PROVIDERS = 'false';
