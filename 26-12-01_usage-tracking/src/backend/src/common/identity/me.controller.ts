import { Controller, Get } from '@nestjs/common';
import { CurrentIdentity } from './current-identity.decorator.js';
import type { RequestIdentity } from './identity.js';

@Controller('me')
export class MeController {
  @Get()
  me(@CurrentIdentity() identity: RequestIdentity): RequestIdentity {
    return identity;
  }
}
