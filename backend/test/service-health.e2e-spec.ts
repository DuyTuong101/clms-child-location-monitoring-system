import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureHttp } from '../src/configure-http.js';
import { readSessionCookie } from './parent-session-cookie.js';

const parent = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const healthy = { status: 'ok' };

describe('Service health (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;

  function client() {
    return request(app.getHttpServer());
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-health-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'clms.sqlite'));
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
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
    await client().post('/auth/register').send(parent).expect(201);
    const cookie = readSessionCookie(
      await client().post('/auth/login').send(parent).expect(200),
    ).split(';')[0];

    const response = await client()
      .get('/health')
      .set('Cookie', cookie)
      .expect(200);

    expect(response.body).toEqual(healthy);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('no longer serves the placeholder root route', async () => {
    await client().get('/').expect(404);
  });
});
