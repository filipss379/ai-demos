/** Caller identity. Demo apps have no login: the UI sends fixed ids in headers. */
export interface RequestIdentity {
  userId: string;
  tenantId: string;
}

export const USER_ID_HEADER = 'x-user-id';
export const TENANT_ID_HEADER = 'x-tenant-id';

declare module 'express' {
  interface Request {
    identity?: RequestIdentity;
  }
}
