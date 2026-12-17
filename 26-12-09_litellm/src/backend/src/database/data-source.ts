// DataSource for the TypeORM CLI (migration:generate / run / revert).
// Run it against the compiled output: see the "migration:*" scripts in package.json.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { databaseOptions } from './database.config.js';

// Same env files as the app: backend-local first, then the template root (.env.local wins).
for (const file of ['.env.local', '.env', '../../.env.local', '../../.env']) {
  if (existsSync(file)) process.loadEnvFile(file);
}

export default new DataSource({
  ...databaseOptions(),
  entities: [join(import.meta.dirname, '..', '**', '*.entity.{js,ts}')],
});
