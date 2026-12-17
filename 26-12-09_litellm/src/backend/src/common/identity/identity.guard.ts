import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { TENANT_ID_HEADER, USER_ID_HEADER } from './identity.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

/**
 * Reads the demo user and tenant from request headers and attaches them to the request.
 * Registered globally in AppModule; opt out per route with @Public().
 */
@Injectable()
export class IdentityGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const userId = request.header(USER_ID_HEADER);
    const tenantId = request.header(TENANT_ID_HEADER);

    if (!userId || !isUUID(userId)) {
      throw new BadRequestException(
        `Missing or invalid ${USER_ID_HEADER} header`,
      );
    }
    if (!tenantId || !isUUID(tenantId)) {
      throw new BadRequestException(
        `Missing or invalid ${TENANT_ID_HEADER} header`,
      );
    }

    request.identity = { userId, tenantId };
    return true;
  }
}
