import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Clock, TestClock } from '../common/clock/index.js';
import { Greeting } from './greeting.entity.js';
import { GreetingsService } from './greetings.service.js';

describe('GreetingsService', () => {
  it('stamps a greeting with the injected clock', async () => {
    const clock = new TestClock().freeze('2026-12-24T18:00:00Z');
    const repository = {
      create: (fields: Partial<Greeting>) => fields,
      save: vi.fn((greeting: Partial<Greeting>) => Promise.resolve(greeting)),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        GreetingsService,
        { provide: getRepositoryToken(Greeting), useValue: repository },
        { provide: Clock, useValue: clock },
      ],
    }).compile();

    const greeting = await moduleRef
      .get(GreetingsService)
      .create({ tenantId: 't', userId: 'u' }, 'Hi');

    expect(greeting.createdAt).toEqual(new Date('2026-12-24T18:00:00Z'));
  });
});
