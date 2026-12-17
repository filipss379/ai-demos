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

  it('GET /api/chat/models rejects requests without identity headers', () => {
    return request(app.getHttpServer()).get('/api/chat/models').expect(400);
  });

  afterAll(async () => {
    await app.close();
  });
});
