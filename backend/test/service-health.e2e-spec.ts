import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { readSessionCookie } from './parent-session-cookie.js';

const parent = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const healthy = { status: 'ok', watchdog: 'stale' };
const unavailable = { statusCode: 503, message: 'Service Unavailable' };

describe('Service health (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;

  function client() {
    return request(app.getHttpServer());
  }

  async function signIn(): Promise<string> {
    await client().post('/auth/register').send(parent).expect(201);
    return readSessionCookie(
      await client().post('/auth/login').send(parent).expect(200),
    ).split(';')[0];
  }

  async function expectUnavailable() {
    const response = await client().get('/health').expect(503);

    expect(response.body).toEqual(unavailable);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text).not.toContain(dbDirectory);
    expect(response.text).not.toMatch(/sqlite|database|version/i);
  }

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-health-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'clms.sqlite'));
    await startApp();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
    rmSync(dbDirectory, { recursive: true, force: true });
  });

  it('reports a usable service anonymously without caching', async () => {
    const response = await client().get('/health').expect(200);

    expect(response.body).toEqual(healthy);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('reports the same health to a signed-in parent', async () => {
    const cookie = await signIn();

    const response = await client()
      .get('/health')
      .set('Cookie', cookie)
      .expect(200);

    expect(response.body).toEqual(healthy);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('reports an unusable service when the database connection is closed', async () => {
    app.get(SqliteDatabase).connection.close();

    await expectUnavailable();
  });

  it('reports an unusable service when the schema is newer than the backend', async () => {
    app.get(SqliteDatabase).connection.exec('PRAGMA user_version = 999');

    await expectUnavailable();
  });

  it('answers every health check without using the anonymous request limit', async () => {
    await app.close();
    vi.stubEnv('CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS', '2');
    await startApp();

    for (let check = 0; check < 5; check += 1) {
      const response = await client().get('/health').expect(200);
      expect(response.body).toEqual(healthy);
    }
    await client().post('/auth/register').send(parent).expect(201);
    await client().post('/auth/login').send(parent).expect(200);
    await client().post('/auth/login').send(parent).expect(429);
  });

  it('answers every health check without using a signed-in parent request limit', async () => {
    await app.close();
    vi.stubEnv('CLMS_RATE_LIMIT_PARENT_REQUESTS', '2');
    await startApp();
    const cookie = await signIn();

    for (let check = 0; check < 5; check += 1) {
      await client().get('/health').set('Cookie', cookie).expect(200);
    }
    await client().get('/children').set('Cookie', cookie).expect(200);
    await client().get('/children').set('Cookie', cookie).expect(200);
    await client().get('/children').set('Cookie', cookie).expect(429);
  });

  it('no longer serves the placeholder root route', async () => {
    await client().get('/').expect(404);
  });
});
