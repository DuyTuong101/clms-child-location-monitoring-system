import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { readSessionCookie } from './parent-session-cookie.js';

const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };
const unregistered = { ...parentA, email: 'nobody@example.test' };
const wrongPassword = 'A-wrong-fictitious-password';
const tooManyRequests = { statusCode: 429, message: 'Too Many Requests' };
type Report = {
  event_id: string;
  device_id: string;
  thing_id: string;
  values: Array<{ name: string; value?: unknown; updated_at?: string }>;
};

const fixture = JSON.parse(
  readFileSync(
    join(import.meta.dirname, 'fixtures', 'arduino-gps-webhook.json'),
    'utf8',
  ),
) as Report;
const token = Buffer.alloc(32, 1).toString('base64url');
const wrongToken = Buffer.alloc(32, 2).toString('base64url');
const webhookPath = '/webhooks/arduino/gps';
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

  async function signIn(parent: typeof parentA): Promise<string> {
    return readSessionCookie(await login(parent).expect(200)).split(';')[0];
  }

  async function registerParents() {
    await client().post('/auth/register').send(parentA).expect(201);
    await client().post('/auth/register').send(parentB).expect(201);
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

  describe('sign-in failures', { timeout: 20_000 }, () => {
    beforeEach(async () => {
      await startApp();
      await registerParents();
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

    it('holds the account limit when failed sign-ins arrive concurrently', async () => {
      const responses = await Promise.all(
        Array.from({ length: 12 }, () =>
          login({ ...parentA, password: wrongPassword }),
        ),
      );

      const statuses = responses
        .map(({ status }) => status)
        .sort((left, right) => left - right);
      expect(statuses).toEqual([...Array(5).fill(401), ...Array(7).fill(429)]);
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

    it('needs a full set of new failures after a successful sign-in', async () => {
      await restartWith({ CLMS_RATE_LIMIT_LOGIN_ACCOUNT_FAILURES: '2' });
      await failLogins(parentA.email, 1);
      await login(parentA).expect(200);

      await failLogins(parentA.email, 2);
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
      await login(parentA).expect(200);
      await login(parentB).expect(200);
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

    beforeEach(async () => {
      vi.stubEnv('CLMS_RATE_LIMIT_PARENT_REQUESTS', '3');
      await startApp();
      await registerParents();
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
      await registerParents();
      const cookieA = await signIn(parentA);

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

  describe('GPS webhook', () => {
    let childA: string;
    let cookieA: string;

    function reportAt(at: number, lat: number): Report {
      return {
        ...fixture,
        event_id: `event-${at}`,
        values: fixture.values.map((entry) =>
          entry.name === 'Gps'
            ? {
                ...entry,
                value: { lat, lon: 98.765432 },
                updated_at: new Date(at).toISOString(),
              }
            : entry,
        ),
      };
    }

    function sendReport(report: Report, webhookToken = token) {
      return client().post(`${webhookPath}/${webhookToken}`).send(report);
    }

    async function startPaired() {
      vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
      vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', fixture.device_id);
      await startApp();
      await registerParents();
      [childA] = seedDemoChildren(app!.get(SqliteDatabase), [
        parentA.email,
        parentB.email,
      ]);
      cookieA = await signIn(parentA);
      const code = issuePairingCode(app!.get(SqliteDatabase), {
        profileId: childA,
        deviceId: fixture.device_id,
        thingId: fixture.thing_id,
      });
      await client()
        .post(`/children/${childA}/pairing`)
        .set('Cookie', cookieA)
        .send({ code })
        .expect(201);
    }

    it('accepts one report per second from the paired device without throttling', async () => {
      await startPaired();

      for (let second = 0; second < 120; second += 1) {
        const at = start + second * 1_000;
        vi.setSystemTime(at);
        await sendReport(reportAt(at, 10 + second / 10_000)).expect(204, '');
        const { body } = await client()
          .get(`/children/${childA}/location`)
          .set('Cookie', cookieA)
          .expect(200);
        expect(body).toMatchObject({
          locationStatus: 'FRESH',
          freshForMs: 5001,
          location: { updatedAt: new Date(at).toISOString() },
        });
      }
    });

    it('counts rejected reports, refuses a device over its limit, and ignores wrong tokens', async () => {
      vi.stubEnv('CLMS_RATE_LIMIT_WEBHOOK_DEVICE_REQUESTS', '2');
      await startPaired();

      for (let attempt = 0; attempt < 5; attempt += 1) {
        await sendReport(reportAt(start, 10), wrongToken).expect(404);
      }
      await sendReport({ ...reportAt(start, 10), values: [] }).expect(400);
      vi.setSystemTime(start + 1_000);
      await sendReport(reportAt(start + 1_000, 11)).expect(204);
      vi.setSystemTime(start + 2_000);
      await sendReport(reportAt(start + 2_000, 12))
        .expect(429, tooManyRequests)
        .expect('Retry-After', '58');
    });
  });

  describe('configuration', () => {
    const settings = [
      'CLMS_RATE_LIMIT_LOGIN_ACCOUNT_FAILURES',
      'CLMS_RATE_LIMIT_LOGIN_CLIENT_FAILURES',
      'CLMS_RATE_LIMIT_LOGIN_WINDOW_SECONDS',
      'CLMS_RATE_LIMIT_PARENT_REQUESTS',
      'CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS',
      'CLMS_RATE_LIMIT_API_WINDOW_SECONDS',
      'CLMS_RATE_LIMIT_WEBHOOK_DEVICE_REQUESTS',
      'CLMS_RATE_LIMIT_WEBHOOK_WINDOW_SECONDS',
    ];

    it.each(settings)('refuses to start with a malformed %s', async (name) => {
      vi.stubEnv('CLMS_DB_PATH', ':memory:');
      for (const value of ['0', '-3', '2.5', 'abc', '']) {
        vi.stubEnv(name, value);
        const failure: unknown = await startApp().then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(failure).toEqual(
          new Error(`${name} must be a positive integer.`),
        );
      }
    });
  });
});
