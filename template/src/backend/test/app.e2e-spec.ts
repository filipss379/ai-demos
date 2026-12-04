import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

// Needs a running Postgres (e.g. `make up` from the template root, with DB_PORT pointing at it).
describe('App (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  it('GET /api/health', () => {
    return request(app.getHttpServer()).get('/api/health').expect(200);
  });

  it('GET /api/greetings rejects requests without identity headers', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/greetings')
      .expect(400);
    expect(response.body).toEqual({
      code: 'bad_request',
      message: expect.any(String),
    });
  });

  afterAll(async () => {
    await app.close();
  });
});
