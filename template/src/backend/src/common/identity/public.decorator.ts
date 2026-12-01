import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/** Skip the X-User-Id / X-Tenant-Id requirement (e.g. health checks). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
