import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';

/**
 * Connection options shared by the Nest app (app.module.ts) and the TypeORM CLI
 * (data-source.ts), so `migration:generate` sees exactly what the app runs.
 */
export function databaseOptions(
  env: NodeJS.ProcessEnv = process.env,
): DataSourceOptions {
  return {
    type: 'postgres',
    host: env.DB_HOST ?? 'localhost',
    port: Number(env.DB_PORT ?? 5432),
    username: env.DB_USER ?? 'demo',
    password: env.DB_PASSWORD ?? 'demo',
    database: env.DB_NAME ?? 'demo',
    synchronize: false,
    // Resolved next to this file: dist/database/migrations/*.js when compiled.
    migrations: [join(import.meta.dirname, 'migrations', '*.{js,ts}')],
    migrationsTableName: 'migrations',
    logging: env.DB_LOGGING === 'true',
  };
}
