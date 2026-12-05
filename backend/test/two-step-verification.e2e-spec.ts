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
import { base32Bytes, totp } from './totp.js';

const keyVariable = 'CLMS_MFA_ENCRYPTION_KEY';
const start = Date.parse('2026-01-01T00:00:00.000Z');
const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };
type Enrollment = { secret: string; uri: string };

describe('Two-step verification (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let dbDirectory: string;

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  function client() {
    return request(app!.getHttpServer());
  }

  function cookieOf(response: request.Response): string {
    return readSessionCookie(response).split(';')[0];
  }

  async function register(parent: typeof parentA) {
    await client().post('/auth/register').send(parent).expect(201);
  }

  async function signIn(parent: typeof parentA): Promise<string> {
    return cookieOf(
      await client().post('/auth/login').send(parent).expect(200),
    );
  }

  function status(cookie: string) {
    return client().get('/auth/two-step').set('Cookie', cookie);
  }

  async function enroll(cookie: string): Promise<Enrollment> {
    const response = await client()
      .post('/auth/two-step/enrollment')
      .set('Cookie', cookie)
      .expect(200);
    return response.body as Enrollment;
  }

  function codeFor({ secret }: Enrollment, at = Date.now()): string {
    return totp(base32Bytes(secret), at);
  }

  function confirm(cookie: string, code: string) {
    return client()
      .post('/auth/two-step/confirmation')
      .set('Cookie', cookie)
      .send({ code });
  }

  async function turnOn(cookie: string) {
    const enrollment = await enroll(cookie);
    const response = await confirm(cookie, codeFor(enrollment)).expect(200);
    vi.setSystemTime(Date.now() + 30_000);
    return {
      enrollment,
      cookie: cookieOf(response),
      recoveryCodes: (response.body as { recoveryCodes: string[] })
        .recoveryCodes,
    };
  }

  beforeEach(() => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-two-step-e2e-'));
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

  describe('encryption key', () => {
    const shortKey = 'a-fictitious-key-that-is-short';

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['shorter than 32 characters', shortKey],
    ])(
      'refuses to start when the key is %s and never prints it',
      async (_label, value) => {
        vi.stubEnv('CLMS_DB_PATH', ':memory:');
        vi.stubEnv(keyVariable, value);
        const failure = await startApp().then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(failure).toBeInstanceOf(Error);
        const message = (failure as Error).message;
        expect(message).toContain(keyVariable);
        expect(message).not.toContain(shortKey);
      },
    );

    it('starts with a generated key', async () => {
      await startApp();
      await request(app!.getHttpServer()).get('/health').expect(200);
    });
  });

  describe('turning on', () => {
    beforeEach(async () => {
      await startApp();
      await register(parentA);
    });

    it('reads off before setup and refuses anonymous requests', async () => {
      const cookie = await signIn(parentA);
      await status(cookie).expect(200, { enabled: false });
      await client().get('/auth/two-step').expect(401);
      await client().post('/auth/two-step/enrollment').expect(401);
      await client()
        .post('/auth/two-step/confirmation')
        .send({ code: '123456' })
        .expect(401);
    });

    it('returns a setup key and an authenticator URI for CLMS', async () => {
      const cookie = await signIn(parentA);
      const { secret, uri } = await enroll(cookie);
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      const parsed = new URL(uri);
      expect(parsed.protocol).toBe('otpauth:');
      expect(parsed.host).toBe('totp');
      expect(decodeURIComponent(parsed.pathname)).toBe(
        `/CLMS:${parentA.email}`,
      );
      expect(parsed.searchParams.get('issuer')).toBe('CLMS');
      expect(parsed.searchParams.get('secret')).toBe(secret);
    });

    it('stays off after a wrong code', async () => {
      const cookie = await signIn(parentA);
      const enrollment = await enroll(cookie);
      const wrong = codeFor(enrollment, Date.now() + 10 * 60_000);
      await confirm(cookie, wrong).expect(400);
      await status(cookie).expect(200, { enabled: false });
    });

    it('refuses confirmation without a setup in progress', async () => {
      const cookie = await signIn(parentA);
      await confirm(cookie, '123456').expect(400);
    });

    it('turns on with a correct code, shows ten recovery codes once, and signs out other browsers', async () => {
      const other = await signIn(parentA);
      const cookie = await signIn(parentA);
      const { cookie: current, recoveryCodes, enrollment } =
        await turnOn(cookie);

      expect(recoveryCodes).toHaveLength(10);
      expect(new Set(recoveryCodes).size).toBe(10);
      const reading = await status(current).expect(200, {
        enabled: true,
        recoveryCodesLeft: 10,
      });
      await client().get('/children').set('Cookie', current).expect(200);
      await client().get('/children').set('Cookie', other).expect(401);
      await client().get('/children').set('Cookie', cookie).expect(401);
      for (const code of recoveryCodes) {
        expect(reading.text).not.toContain(code);
      }
      expect(reading.text).not.toContain(enrollment.secret);
    });

    it('refuses a second setup while on', async () => {
      const { cookie } = await turnOn(await signIn(parentA));
      await client()
        .post('/auth/two-step/enrollment')
        .set('Cookie', cookie)
        .expect(409);
      await confirm(cookie, '123456').expect(409);
    });

    it('replaces an unconfirmed setup key', async () => {
      const cookie = await signIn(parentA);
      const first = await enroll(cookie);
      const second = await enroll(cookie);
      expect(second.secret).not.toBe(first.secret);
      await confirm(cookie, codeFor(second)).expect(200);
    });
  });
});
