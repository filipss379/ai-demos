import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Clock } from '../common/clock/index.js';
import type { RequestIdentity } from '../common/identity/index.js';
import { Greeting } from './greeting.entity.js';

@Injectable()
export class GreetingsService {
  constructor(
    @InjectRepository(Greeting)
    private readonly greetings: Repository<Greeting>,
    private readonly clock: Clock,
  ) {}

  /** Always scope by tenant in the WHERE clause. */
  findAll({ tenantId }: RequestIdentity): Promise<Greeting[]> {
    return this.greetings.find({
      where: { tenantId },
      order: { createdAt: 'DESC' },
      take: 100,
    });
  }

  create(
    { tenantId, userId }: RequestIdentity,
    message: string,
  ): Promise<Greeting> {
    return this.greetings.save(
      this.greetings.create({
        tenantId,
        userId,
        message,
        createdAt: this.clock.now(),
      }),
    );
  }
}
