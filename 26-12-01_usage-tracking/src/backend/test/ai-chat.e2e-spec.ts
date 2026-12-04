import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { Clock, TestClock } from '../src/common/clock/index.js';
import { AppModule } from '../src/app.module.js';
import type { ProviderName } from '../src/ai/entities/index.js';
import {
  CHAT_PROVIDERS,
  type ChatProvider,
  type ChatRequest,
  type ProviderEvent,
} from '../src/ai/providers/chat-provider.js';
import {
  ProviderQuotaExceededError,
  ProviderRateLimitedError,
} from '../src/ai/providers/provider-errors.js';

/** One step of a scripted provider call: an event, a pause, or a failure (a message, or the error to throw). */
type Step =
  ProviderEvent | { wait: number } | { fail: string } | { throw: unknown };

/** A provider that plays back scripts instead of calling OpenAI / Anthropic. */
class ScriptedProvider implements ChatProvider {
  readonly calls: ChatRequest[] = [];
  readonly scripts: Step[][] = [];

  constructor(readonly name: ProviderName) {}

  isConfigured() {
    return true;
  }

  async *stream(
    request: ChatRequest,
    signal: AbortSignal,
  ): AsyncIterable<ProviderEvent> {
    this.calls.push(request);
    const script =
      this.scripts.shift() ??
      reply('Hello!', { inputTokens: 10, outputTokens: 5 });
    for (const step of script) {
      if ('wait' in step) await sleep(step.wait, undefined, { signal });
      else if ('fail' in step) throw new Error(step.fail);
      else if ('throw' in step) throw step.throw;
      else yield step;
    }
  }
}

const reply = (
  text: string,
  usage: Partial<
    Record<
      keyof import('../src/ai/providers/chat-provider.js').TokenUsage,
      number
    >
  >,
): Step[] => [
  { type: 'started', responseId: `resp_${randomUUID()}` },
  { type: 'delta', text },
  { type: 'usage', usage },
  { type: 'done', stopReason: 'end' },
];

const USER = '00000000-0000-4000-8000-000000000001';
const ADMIN = { 'X-Admin-Key': 'test-admin-key' };

describe('AI chat usage tracking (e2e)', () => {
  const clock = new TestClock();
  let app: INestApplication<App>;
  let db: DataSource;
  const openai = new ScriptedProvider('openai');
  const anthropic = new ScriptedProvider('anthropic');
  let models: { id: string; provider: ProviderName; name: string }[];

  const model = (name: string) => models.find((m) => m.name === name)!;
  const as = (teamId: string, userId = USER) => ({
    'X-User-Id': userId,
    'X-Tenant-Id': teamId,
  });

  /** A fresh team (so tests don't share limits or spend) with a budget and the given models. */
  async function team(
    limits: Record<string, number | null> = { monthlyLimitUsd: 10 },
    modelNames?: string[],
  ) {
    const teamId = randomUUID();
    await request(app.getHttpServer())
      .put(`/api/admin/teams/${teamId}/limits`)
      .set(ADMIN)
      .send(limits)
      .expect(200);
    const modelIds = (modelNames ?? models.map((m) => m.name)).map(
      (name) => model(name).id,
    );
    await request(app.getHttpServer())
      .put(`/api/admin/teams/${teamId}/models`)
      .set(ADMIN)
      .send({ modelIds })
      .expect(200);
    return teamId;
  }

  /** Sends a message and returns the parsed server-sent events. */
  async function send(teamId: string, body: object, userId = USER) {
    const response = await request(app.getHttpServer())
      .post('/api/chat/messages')
      .set(as(teamId, userId))
      .send(body)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString()));
        res.on('end', () => done(null, text));
      });
    const events =
      response.status === 200
        ? (response.body as string)
            .split('\n\n')
            .filter(Boolean)
            .map((raw) => ({
              event: /^event: (.*)$/m.exec(raw)![1],
              data: JSON.parse(/^data: (.*)$/m.exec(raw)![1]),
            }))
        : [];
    // Rejections come back as JSON, read as text by the parser above.
    const error =
      response.status === 200 ? undefined : JSON.parse(response.body as string);
    return {
      response,
      error,
      events,
      done: events.find((e) => e.event === 'done')?.data,
    };
  }

  const processUsage = () =>
    request(app.getHttpServer())
      .post('/api/admin/usage/process')
      .set(ADMIN)
      .expect(201);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CHAT_PROVIDERS)
      .useValue([openai, anthropic])
      .overrideProvider(Clock)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    db = app.get(DataSource);
    models = (
      await request(app.getHttpServer())
        .get('/api/admin/models')
        .set(ADMIN)
        .expect(200)
    ).body;
  });

  afterEach(async () => {
    clock.reset();
    await db.query('DELETE FROM ai_model_cooldowns'); // a cooldown pauses a model for every team
  });

  afterAll(async () => {
    await app.close();
  });

  it('streams a reply, keeps the conversation and prices the usage once (Anthropic cache tokens included)', async () => {
    const teamId = await team();
    // Mapped by the Anthropic provider: 1000 uncached + 3000 cache reads + 500 cache writes = 4500 input tokens.
    anthropic.scripts.push([
      { type: 'started', responseId: 'msg_1' },
      {
        type: 'usage',
        usage: {
          inputTokens: 4500,
          cachedInputTokens: 3000,
          cacheWriteInputTokens: 500,
          outputTokens: 1,
        },
      },
      { type: 'delta', text: 'Hi ' },
      { type: 'delta', text: 'there!' },
      {
        type: 'usage',
        usage: {
          inputTokens: 4500,
          cachedInputTokens: 3000,
          cacheWriteInputTokens: 500,
          outputTokens: 200,
        },
      },
      { type: 'done', stopReason: 'end' },
    ]);

    const { response, events, done } = await send(teamId, {
      content: 'Hello',
      modelId: model('claude-sonnet-5-5').id,
    });
    expect(response.status).toBe(200);
    expect(events.map((e) => e.event)).toEqual([
      'conversation',
      'delta',
      'delta',
      'done',
    ]);
    expect(done).toMatchObject({
      status: 'completed',
      content: 'Hi there!',
      tokens: {
        input: 4500,
        cachedInput: 3000,
        cacheWriteInput: 500,
        output: 200,
        total: 4700,
        estimated: false,
      },
    });

    // The next message continues the conversation with its history.
    const conversationId = events[0].data.conversation.id;
    await send(teamId, {
      conversationId,
      content: 'And again',
      modelId: model('claude-sonnet-5-5').id,
    });
    expect(anthropic.calls.at(-1)!.messages).toEqual([
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there!' },
      { role: 'user', content: 'And again' },
    ]);
    const conversation = await request(app.getHttpServer())
      .get(`/api/chat/conversations/${conversationId}`)
      .set(as(teamId))
      .expect(200);
    expect(conversation.body.messages).toHaveLength(4);
    expect(conversation.body.title).toBe('Hello');

    await processUsage();
    await processUsage(); // idempotent: nothing is priced twice
    const [record] = await db.query(
      `SELECT * FROM ai_usage_records WHERE message_id = $1`,
      [done.id],
    );
    // Sonnet 5.5: 1000 x $2 + 3000 x $0.10 + 500 x $2.50 input, 200 x $10 output, per 1M tokens.
    expect(Number(record.cost_usd)).toBeCloseTo(
      (1000 * 2 + 3000 * 0.1 + 500 * 2.5 + 200 * 10) / 1e6,
      6,
    );

    const admin = await request(app.getHttpServer())
      .get(`/api/admin/teams/${teamId}`)
      .set(ADMIN)
      .expect(200);
    expect(admin.body.users).toHaveLength(1);
    expect(admin.body.users[0]).toMatchObject({
      userId: USER,
      requests: 2,
      totalTokens: 4700 + 15,
    });
    expect(admin.body.spentUsd).toBeCloseTo(
      Number(record.cost_usd) + (10 * 2 + 5 * 10) / 1e6,
      6,
    );
  });

  it('records the partial usage of a reply that fails mid-stream and of one the user cancels', async () => {
    const teamId = await team();

    // OpenAI reports usage only at the end: a stream cut before that gets its tokens estimated.
    openai.scripts.push([
      { type: 'started', responseId: 'resp_cut' },
      { type: 'delta', text: 'x'.repeat(400) },
      { fail: 'connection reset' },
    ]);
    const failed = await send(teamId, {
      content: 'Tell me a story',
      modelId: model('gpt-6-luna').id,
    });
    expect(failed.done).toMatchObject({
      status: 'failed',
      content: 'x'.repeat(400),
    });
    expect(failed.done.tokens.output).toBe(100);
    expect(failed.done.tokens.input).toBeGreaterThan(0);
    expect(failed.done.tokens.estimated).toBe(true);

    // Anthropic reports input at the start; the output of a cancelled reply is estimated from what was streamed.
    anthropic.scripts.push([
      { type: 'started', responseId: 'msg_cancel' },
      { type: 'usage', usage: { inputTokens: 800, outputTokens: 1 } },
      { type: 'delta', text: 'y'.repeat(200) },
      { wait: 10_000 },
      ...reply('never sent', { inputTokens: 800, outputTokens: 999 }),
    ]);
    const sending = send(teamId, {
      content: 'Something long',
      modelId: model('claude-haiku-5-5').id,
    });
    let replyId: string | undefined;
    while (!replyId) {
      await sleep(50);
      const rows: { id: string }[] = await db.query(
        `SELECT id FROM ai_messages WHERE team_id = $1 AND status = 'in_progress'`,
        [teamId],
      );
      replyId = rows[0]?.id;
    }
    await sleep(100); // let the first delta through
    await request(app.getHttpServer())
      .post(`/api/chat/messages/${replyId}/cancel`)
      .set(as(teamId))
      .expect(204);
    const cancelled = await sending;
    expect(cancelled.done).toMatchObject({
      status: 'cancelled',
      tokens: { input: 800, output: 50, estimated: true },
    });

    await processUsage();
    const records = await db.query(
      `SELECT status, total_tokens FROM ai_usage_records WHERE team_id = $1 ORDER BY status`,
      [teamId],
    );
    expect(records).toEqual([
      { status: 'cancelled', total_tokens: 850 },
      { status: 'failed', total_tokens: failed.done.tokens.total },
    ]);
  });

  it('blocks a team without a budget, and one whose spend (priced or not yet priced) reached it', async () => {
    const noBudget = await team({ monthlyLimitUsd: null });
    const blocked = await send(noBudget, { content: 'Hi' });
    expect(blocked.response.status).toBe(403);
    expect(blocked.error.code).toBe('spending_limit_missing');

    // GPT-6.2 Sol: 100k output tokens x $10 / 1M = $1, over a $0.50 budget. The reply is not priced by the job yet.
    // TPM is raised so the budget, not the rate limit, is what stops the second message.
    const small = await team({
      monthlyLimitUsd: 0.5,
      userTpm: 1_000_000,
      teamTpm: 1_000_000,
    });
    openai.scripts.push(
      reply('Expensive', { inputTokens: 1000, outputTokens: 100_000 }),
    );
    expect(
      (await send(small, { content: 'Hi', modelId: model('gpt-6.2-sol').id }))
        .done.status,
    ).toBe('completed');
    const over = await send(small, { content: 'Again' });
    expect(over.response.status).toBe(403);
    expect(over.error.code).toBe('spending_limit_exceeded');

    const usage = await request(app.getHttpServer())
      .get('/api/chat/usage')
      .set(as(small))
      .expect(200);
    expect(usage.body).toMatchObject({ usedPercent: 100, limitReached: true });
    expect(JSON.stringify(usage.body)).not.toMatch(/usd|cost/i); // users never see amounts

    // Raising the limit unblocks the team.
    await request(app.getHttpServer())
      .put(`/api/admin/teams/${small}/limits`)
      .set(ADMIN)
      .send({ monthlyLimitUsd: 5 })
      .expect(200);
    expect((await send(small, { content: 'Now?' })).response.status).toBe(200);
  });

  it('enforces RPM and TPM per user and per team', async () => {
    const rpm = await team({ monthlyLimitUsd: 10, userRpm: 2, teamRpm: 3 });
    expect((await send(rpm, { content: '1' })).response.status).toBe(200);
    expect((await send(rpm, { content: '2' })).response.status).toBe(200);
    const userLimited = await send(rpm, { content: '3' });
    expect(userLimited.response.status).toBe(429);
    expect(userLimited.error.limit).toBe('userRpm');
    expect(Number(userLimited.response.headers['retry-after'])).toBeGreaterThan(
      0,
    );
    // Another user of the team still has their own budget of requests, until the team's runs out.
    const colleague = randomUUID();
    expect((await send(rpm, { content: '4' }, colleague)).response.status).toBe(
      200,
    );
    const teamLimited = await send(rpm, { content: '5' }, randomUUID());
    expect(teamLimited.response.status).toBe(429);
    expect(teamLimited.error.limit).toBe('teamRpm');
    // The window slides: a minute later the requests have left it.
    clock.advance(61_000);
    expect((await send(rpm, { content: '6' })).response.status).toBe(200);

    // TPM counts the tokens of replies finished in the last minute.
    const tpm = await team({ monthlyLimitUsd: 10, userTpm: 1000 });
    openai.scripts.push(reply('Long', { inputTokens: 900, outputTokens: 200 }));
    expect((await send(tpm, { content: 'Big one' })).done.tokens.total).toBe(
      1100,
    );
    const tokenLimited = await send(tpm, { content: 'Next' });
    expect(tokenLimited.response.status).toBe(429);
    expect(tokenLimited.error.limit).toBe('userTpm');
    clock.advance(61_000);
    expect((await send(tpm, { content: 'Next' })).response.status).toBe(200);
  });

  it('starts a new budget at the UTC month boundary', async () => {
    const teamId = await team({
      monthlyLimitUsd: 0.5,
      userTpm: 1_000_000,
      teamTpm: 1_000_000,
    });
    clock.set('2026-12-31T23:59:00Z');
    openai.scripts.push(
      reply('Expensive', { inputTokens: 1000, outputTokens: 100_000 }),
    ); // $1 on GPT-6.2 Sol
    await send(teamId, { content: 'Hi', modelId: model('gpt-6.2-sol').id });
    expect((await send(teamId, { content: 'Again' })).error.code).toBe(
      'spending_limit_exceeded',
    );

    clock.advance(2 * 60_000); // 2027-01-01T00:01Z
    const usage = await request(app.getHttpServer())
      .get('/api/chat/usage')
      .set(as(teamId))
      .expect(200);
    expect(usage.body).toMatchObject({
      month: '2027-01',
      usedPercent: 0,
      limitReached: false,
    });
    expect(
      (await send(teamId, { content: 'Happy new year' })).response.status,
    ).toBe(200);

    // The December reply is priced into December, whenever the job runs.
    await processUsage();
    const [december] = await db.query(
      `SELECT month::text AS month, cost_usd FROM ai_team_monthly_usage WHERE team_id = $1 ORDER BY month`,
      [teamId],
    );
    expect(december).toMatchObject({ month: '2026-12-01' });
    expect(Number(december.cost_usd)).toBeGreaterThanOrEqual(1);
  });

  it('pauses a model the provider rate-limited, for every request, until its Retry-After', async () => {
    const teamId = await team({ monthlyLimitUsd: 10 });
    const luna = model('gpt-6-luna').id;
    // What the provider throws once the SDK's retries gave up (or skipped a long Retry-After).
    openai.scripts.push([{ throw: new ProviderRateLimitedError(30) }]);
    const limited = await send(teamId, { content: 'Hi', modelId: luna });
    expect(limited.done).toMatchObject({
      status: 'failed',
      tokens: { total: 0 },
    });
    expect(limited.done.error).toMatch(/busy at the provider.*30s/);

    // Refused before the provider is called, with the time left.
    const callsBefore = openai.calls.length;
    const paused = await send(
      teamId,
      { content: 'Again', modelId: luna },
      randomUUID(),
    );
    expect(paused.response.status).toBe(503);
    expect(paused.error.code).toBe('provider_busy');
    expect(
      Number(paused.response.headers['retry-after']),
    ).toBeGreaterThanOrEqual(29);
    expect(openai.calls.length).toBe(callsBefore);

    // Other models are not affected, and the pause ends with the Retry-After.
    expect(
      (
        await send(teamId, {
          content: 'Other',
          modelId: model('gpt-6.2-sol').id,
        })
      ).response.status,
    ).toBe(200);
    clock.advance(31_000);
    expect(
      (await send(teamId, { content: 'Later', modelId: luna })).done.status,
    ).toBe('completed');
  });

  it('reports an exhausted provider quota without pausing the model', async () => {
    const teamId = await team({ monthlyLimitUsd: 10 });
    const luna = model('gpt-6-luna').id;
    openai.scripts.push([{ throw: new ProviderQuotaExceededError() }]);
    const failed = await send(teamId, { content: 'Hi', modelId: luna });
    expect(failed.done).toMatchObject({ status: 'failed' });
    expect(failed.done.error).toMatch(/no quota left/);
    expect(
      (await send(teamId, { content: 'Again', modelId: luna })).response.status,
    ).toBe(200);
  });

  it('offers and calls only the models configured for the team', async () => {
    const teamId = await team({ monthlyLimitUsd: 10 }, ['claude-haiku-5-5']);
    const offered = await request(app.getHttpServer())
      .get('/api/chat/models')
      .set(as(teamId))
      .expect(200);
    expect(offered.body.map((m: { name: string }) => m.name)).toEqual([
      'claude-haiku-5-5',
    ]);

    const other = await send(teamId, {
      content: 'Hi',
      modelId: model('gpt-6.2-sol').id,
    });
    expect(other.response.status).toBe(400);
    expect(other.error.code).toBe('model_unavailable');

    // The default is the team's first model.
    anthropic.scripts.push(
      reply('From Haiku', { inputTokens: 5, outputTokens: 5 }),
    );
    const sent = await send(teamId, { content: 'Hi' });
    expect(sent.done.modelId).toBe(model('claude-haiku-5-5').id);
    expect(anthropic.calls.at(-1)!.model).toBe('claude-haiku-5-5');

    // A model without a price is never offered.
    const haiku = model('claude-haiku-5-5').id;
    const [price] = await db.query(
      `SELECT * FROM ai_model_prices WHERE model_id = $1`,
      [haiku],
    );
    await db.query(`DELETE FROM ai_model_prices WHERE model_id = $1`, [haiku]);
    const unpriced = await request(app.getHttpServer())
      .get('/api/chat/models')
      .set(as(teamId))
      .expect(200);
    expect(unpriced.body).toEqual([]);
    await request(app.getHttpServer())
      .put(`/api/admin/models/${haiku}/price`)
      .set(ADMIN)
      .send({
        inputPerMillionUsd: Number(price.input_per_million_usd),
        cachedInputPerMillionUsd: Number(price.cached_input_per_million_usd),
        cacheWritePerMillionUsd: Number(price.cache_write_per_million_usd),
        outputPerMillionUsd: Number(price.output_per_million_usd),
      })
      .expect(200);
  });
});
