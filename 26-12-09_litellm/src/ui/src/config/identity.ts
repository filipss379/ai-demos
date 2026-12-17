/**
 * Demo identity. There is no login in demo apps: every request carries a fixed
 * user and tenant, sent as X-User-Id / X-Tenant-Id headers (see lib/api-client.ts).
 * Override per demo with VITE_DEMO_USER_ID / VITE_DEMO_TENANT_ID.
 */
export const DEMO_IDENTITY = {
  userId: import.meta.env.VITE_DEMO_USER_ID || "00000000-0000-4000-8000-000000000001",
  tenantId: import.meta.env.VITE_DEMO_TENANT_ID || "00000000-0000-4000-8000-0000000000a1",
} as const;

export const IDENTITY_HEADERS = {
  userId: "X-User-Id",
  tenantId: "X-Tenant-Id",
} as const;
