import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClockModule } from './common/clock/index.js';
import { HttpErrorFilter } from './common/http-error.filter.js';
import { IdentityModule } from './common/identity/identity.module.js';
import { databaseOptions } from './database/database.config.js';
import { GreetingsModule } from './greetings/greetings.module.js';
import { HealthController } from './health/health.controller.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // In docker compose the env comes from the container; these cover running outside it.
      // Earlier files win: .env.local overrides .env.
      envFilePath: ['.env.local', '.env', '../../.env.local', '../../.env'],
    }),
    TypeOrmModule.forRootAsync({
      useFactory: () => ({
        ...databaseOptions(),
        autoLoadEntities: true,
        migrationsRun: true, // apply pending migrations on startup
      }),
    }),
    ClockModule,
    IdentityModule,
    GreetingsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: HttpErrorFilter }],
})
export class AppModule {}
