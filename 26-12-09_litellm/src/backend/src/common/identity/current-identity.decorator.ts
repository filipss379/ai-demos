import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { RequestIdentity } from './identity.js';

/** Injects the caller's { userId, tenantId } set by IdentityGuard. */
export const CurrentIdentity = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestIdentity => {
    const request = context.switchToHttp().getRequest<Request>();
    if (!request.identity) {
      throw new Error('CurrentIdentity used on a @Public() route');
    }
    return request.identity;
  },
);
