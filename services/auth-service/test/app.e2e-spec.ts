import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

describe('App (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    // Mirror main.ts: all routes live behind the `api` global prefix.
    app.setGlobalPrefix('api');
    await app.init();
  });

  it('has no route outside the api prefix (GET / -> 404)', () => {
    return request(app.getHttpServer()).get('/').expect(404);
  });

  it('/api/auth/profile (GET) requires a session', () => {
    return request(app.getHttpServer()).get('/api/auth/profile').expect(401);
  });

  afterEach(async () => {
    await app.close();
  });
});
