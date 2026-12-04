import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { AiConfig } from '../ai.config.js';

/** The admin API needs `X-Admin-Key` equal to ADMIN_API_KEY; without ADMIN_API_KEY it is off. Stand-in for real roles. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly config: AiConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.adminApiKey;
    const given =
      context.switchToHttp().getRequest<Request>().header('x-admin-key') ?? '';
    if (
      !expected ||
      given.length !== expected.length ||
      !timingSafeEqual(Buffer.from(given), Buffer.from(expected))
    ) {
      throw new ForbiddenException(
        'Admin API key missing or invalid (X-Admin-Key).',
      );
    }
    return true;
  }
}
