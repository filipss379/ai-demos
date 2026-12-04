import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { IdentityGuard } from './identity.guard.js';
import { MeController } from './me.controller.js';

@Module({
  controllers: [MeController],
  providers: [{ provide: APP_GUARD, useClass: IdentityGuard }],
})
export class IdentityModule {}
