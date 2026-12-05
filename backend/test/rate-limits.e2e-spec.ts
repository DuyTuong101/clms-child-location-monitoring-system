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

const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };
const unregistered = { ...parentA, email: 'nobody@example.test' };
const wrongPassword = 'A-wrong-fictitious-password';
const tooManyRequests = { statusCode: 429, message: 'Too Many Requests' };
const start = Date.parse('2026-01-01T00:00:00.000Z');
const loginWindow = 15 * 60 * 1_000;

describe('Rate limits (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let dbDirectory: string;

  function client() {
    return request(app!.getHttpServer());
  }

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  async function restartWith(settings: Record<string, string>) {
    await app?.close();
    for (const [name, value] of Object.entries(settings)) {
      vi.stubEnv(name, value);
    }
    await startApp();
  }

  function login(credentials: typeof parentA) {
    return client().post('/auth/login').send(credentials);
  }

  async function failLogins(email: string, count: number) {
    for (let attempt = 0; attempt < count; attempt += 1) {
      await login({ email, password: wrongPassword }).expect(401);
    }
  }

  beforeEach(() => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-rate-limit-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.setSystemTime(start);
  });

  afterEach(async () => {
    try {
      await app?.close();
      app = undefined;
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  describe('sign-in failures', () => {
    beforeEach(async () => {
      await startApp();
      await client().post('/auth/register').send(parentA).expect(201);
      await client().post('/auth/register').send(parentB).expect(201);
    });

    it('refuses an account after five failed sign-ins, even with the correct password', async () => {
      await failLogins(parentA.email, 5);

      const refused = await login(parentA)
        .expect(429, tooManyRequests)
        .expect('Retry-After', String(loginWindow / 1_000));
      expect(refused.headers['set-cookie']).toBeUndefined();
      await login({ ...parentA, password: wrongPassword }).expect(
        429,
        tooManyRequests,
      );
      readSessionCookie(await login(parentB).expect(200));
    });

    it('treats an unregistered email exactly like a registered one', async () => {
      await failLogins(unregistered.email, 5);

      await login(unregistered)
        .expect(429, tooManyRequests)
        .expect('Retry-After', String(loginWindow / 1_000));
    });

    it('allows sign-in once the oldest failure leaves the window', async () => {
      await failLogins(parentA.email, 1);
      vi.setSystemTime(start + 60_000);
      await failLogins(parentA.email, 4);

      vi.setSystemTime(start + loginWindow - 1_000);
      await login(parentA).expect(429).expect('Retry-After', '1');

      vi.setSystemTime(start + loginWindow);
      readSessionCookie(await login(parentA).expect(200));
    });

    it('needs five new failures after a successful sign-in', async () => {
      await failLogins(parentA.email, 4);
      await login(parentA).expect(200);

      await failLogins(parentA.email, 5);
      await login(parentA).expect(429, tooManyRequests);
    });

    it('does not count malformed sign-in bodies', async () => {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await client()
          .post('/auth/login')
          .send({ email: parentA.email })
          .expect(400);
      }

      await login(parentA).expect(200);
    });

    it('refuses every account after the client failure limit', async () => {
      await restartWith({ CLMS_RATE_LIMIT_LOGIN_CLIENT_FAILURES: '3' });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await failLogins(`guess-${attempt}@example.test`, 1);
      }

      await login(parentA)
        .expect(429, tooManyRequests)
        .expect('Retry-After', String(loginWindow / 1_000));
    });
  });

  describe('parent API requests', () => {
    let cookieA: string;
    let cookieB: string;

    async function signIn(parent: typeof parentA): Promise<string> {
      return readSessionCookie(await login(parent).expect(200)).split(';')[0];
    }

    beforeEach(async () => {
      vi.stubEnv('CLMS_RATE_LIMIT_PARENT_REQUESTS', '3');
      await startApp();
      await client().post('/auth/register').send(parentA).expect(201);
      await client().post('/auth/register').send(parentB).expect(201);
      cookieA = await signIn(parentA);
      cookieB = await signIn(parentB);
    });

    it('refuses a signed-in parent over the limit across routes until the window passes', async () => {
      await client().get('/children').set('Cookie', cookieA).expect(200);
      await client().get('/children').set('Cookie', cookieA).expect(200);
      await client()
        .get('/children/unknown-child')
        .set('Cookie', cookieA)
        .expect(404);

      await client()
        .get('/children')
        .set('Cookie', cookieA)
        .expect(429, tooManyRequests)
        .expect('Retry-After', '60')
        .expect('Cache-Control', 'no-store');
      await client().get('/children').set('Cookie', cookieB).expect(200);
      await client().get('/children').expect(401);

      vi.setSystemTime(start + 60_000);
      await client().get('/children').set('Cookie', cookieA).expect(200);
    });
  });

  describe('anonymous requests', () => {
    it('refuses anonymous requests over the limit while signed-in parents continue', async () => {
      vi.stubEnv('CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS', '3');
      await startApp();
      await client().post('/auth/register').send(parentA).expect(201);
      const cookieA = readSessionCookie(await login(parentA).expect(200)).split(
        ';',
      )[0];
      await client().post('/auth/register').send(parentB).expect(201);

      await login(parentB)
        .expect(429, tooManyRequests)
        .expect('Retry-After', '60');
      await client()
        .post('/auth/register')
        .send(unregistered)
        .expect(429, tooManyRequests);
      await client().get('/children').set('Cookie', cookieA).expect(200);

      vi.setSystemTime(start + 60_000);
      await login(parentB).expect(200);
    });
  });
});
