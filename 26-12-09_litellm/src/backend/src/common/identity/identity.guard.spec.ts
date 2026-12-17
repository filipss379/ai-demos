import { BadRequestException, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { RequestIdentity } from './identity.js';
import { IdentityGuard } from './identity.guard.js';

const USER = '00000000-0000-4000-8000-000000000001';
const TENANT = '00000000-0000-4000-8000-0000000000a1';

function contextWith(headers: Record<string, string>, isPublic = false) {
  const request: {
    header: (name: string) => string | undefined;
    identity?: RequestIdentity;
  } = {
    header: (name: string) => headers[name.toLowerCase()],
  };
  const reflector = {
    getAllAndOverride: vi.fn().mockReturnValue(isPublic),
  } as unknown as Reflector;
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new IdentityGuard(reflector), context, request };
}

describe('IdentityGuard', () => {
  it('attaches identity from headers', () => {
    const { guard, context, request } = contextWith({
      'x-user-id': USER,
      'x-tenant-id': TENANT,
    });
    expect(guard.canActivate(context)).toBe(true);
    expect(request.identity).toEqual({ userId: USER, tenantId: TENANT });
  });

  it('rejects a missing tenant header', () => {
    const { guard, context } = contextWith({ 'x-user-id': USER });
    expect(() => guard.canActivate(context)).toThrow(BadRequestException);
  });

  it('rejects a non-uuid user id', () => {
    const { guard, context } = contextWith({
      'x-user-id': 'bob',
      'x-tenant-id': TENANT,
    });
    expect(() => guard.canActivate(context)).toThrow(BadRequestException);
  });

  it('lets @Public() routes through', () => {
    const { guard, context } = contextWith({}, true);
    expect(guard.canActivate(context)).toBe(true);
  });
});
