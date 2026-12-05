import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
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
const tooManyRequests = { statusCode: 429, message: 'Too Many Requests' };

describe('Two-step verification (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let dbDirectory: string;

  const logger = {
    log: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    verbose: vi.fn(),
  };

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.useLogger(logger);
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

  function login(parent: typeof parentA) {
    return client().post('/auth/login').send(parent);
  }

  function secondFactor(cookie: string, body: object) {
    return client().post('/auth/second-factor').set('Cookie', cookie).send(body);
  }

  async function startSignIn(parent: typeof parentA): Promise<string> {
    const response = await login(parent).expect(200, {
      secondFactorRequired: true,
    });
    return cookieOf(response);
  }

  async function enabledParent() {
    await startApp();
    await register(parentA);
    await register(parentB);
    return turnOn(await signIn(parentA));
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

  describe('signing in', () => {
    it('asks for a code after the password and keeps the pending sign-in out of the API', async () => {
      await enabledParent();
      const pending = await startSignIn(parentA);
      await client().get('/children').set('Cookie', pending).expect(401);
      await client().get('/auth/two-step').set('Cookie', pending).expect(401);
    });

    it('completes the sign-in with an authenticator code', async () => {
      const { enrollment } = await enabledParent();
      const pending = await startSignIn(parentA);
      const response = await secondFactor(pending, {
        code: codeFor(enrollment),
      }).expect(200);
      expect(response.body).toEqual({
        id: expect.any(String),
        email: parentA.email,
      });
      const signedIn = cookieOf(response);
      expect(signedIn).not.toBe(pending);
      await client().get('/children').set('Cookie', signedIn).expect(200);
      await client().get('/children').set('Cookie', pending).expect(401);
    });

    it('accepts each authenticator code once', async () => {
      const { enrollment } = await enabledParent();
      const code = codeFor(enrollment);
      await secondFactor(await startSignIn(parentA), { code }).expect(200);
      await secondFactor(await startSignIn(parentA), { code }).expect(401);
    });

    it('accepts a code from the previous 30-second step', async () => {
      const { enrollment } = await enabledParent();
      vi.setSystemTime(Date.now() + 60_000);
      const code = codeFor(enrollment, Date.now() - 30_000);
      await secondFactor(await startSignIn(parentA), { code }).expect(200);
    });

    it('refuses a wrong code', async () => {
      const { enrollment } = await enabledParent();
      const code = codeFor(enrollment, Date.now() + 10 * 60_000);
      await secondFactor(await startSignIn(parentA), { code }).expect(401);
    });

    it('expires the pending sign-in after ten minutes', async () => {
      const { enrollment } = await enabledParent();
      const pending = await startSignIn(parentA);
      vi.setSystemTime(Date.now() + 10 * 60_000 + 1_000);
      await secondFactor(pending, { code: codeFor(enrollment) }).expect(401);
    });

    it('refuses a code without a pending sign-in and malformed bodies', async () => {
      const { enrollment, cookie } = await enabledParent();
      await client()
        .post('/auth/second-factor')
        .send({ code: codeFor(enrollment) })
        .expect(401);
      await secondFactor(cookie, { code: codeFor(enrollment) }).expect(401);
      const pending = await startSignIn(parentA);
      await secondFactor(pending, {}).expect(400);
      await secondFactor(pending, { code: '12345' }).expect(400);
      await secondFactor(pending, {
        code: codeFor(enrollment),
        recoveryCode: 'ABCDE-FGHJK',
      }).expect(400);
    });

    it('signs in a parent without two-step verification with the password alone', async () => {
      await enabledParent();
      const response = await login(parentB).expect(200);
      expect(response.body).toEqual({
        id: expect.any(String),
        email: parentB.email,
      });
      await client()
        .get('/children')
        .set('Cookie', cookieOf(response))
        .expect(200);
    });
  });

  it('upgrades a schema version 9 database and keeps its sessions', async () => {
    await startApp();
    await register(parentA);
    const cookie = await signIn(parentA);
    await app!.close();
    app = undefined;
    const downgraded = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    try {
      downgraded.exec(`DROP TABLE parent_second_factor_failures;
                       DROP TABLE parent_recovery_codes;
                       DROP TABLE parent_authenticators;
                       ALTER TABLE parent_sessions DROP COLUMN mfa;
                       ALTER TABLE parent_sessions DROP COLUMN metadata;
                       PRAGMA user_version = 9;`);
    } finally {
      downgraded.close();
    }

    await startApp();
    expect(
      app!.get(SqliteDatabase).connection.prepare('PRAGMA user_version').get(),
    ).toEqual({ user_version: 10 });
    await client().get('/children').set('Cookie', cookie).expect(200);
    await turnOn(cookie);
  });

  describe('recovery codes', () => {
    it('complete a sign-in once each', async () => {
      const { recoveryCodes } = await enabledParent();
      const [recoveryCode] = recoveryCodes;
      const response = await secondFactor(await startSignIn(parentA), {
        recoveryCode,
      }).expect(200);
      const signedIn = cookieOf(response);
      await status(signedIn).expect(200, {
        enabled: true,
        recoveryCodesLeft: 9,
      });
      await secondFactor(await startSignIn(parentA), { recoveryCode }).expect(
        401,
      );
    });
  });

  describe('sign-in limit', { timeout: 20_000 }, () => {
    async function wrongCode(enrollment: Enrollment, pending: string) {
      const code = codeFor(enrollment, Date.now() + 10 * 60_000);
      await secondFactor(pending, { code }).expect(401);
    }

    it('counts the password step and wrong codes toward the account limit', async () => {
      const { enrollment } = await enabledParent();
      const pending = await startSignIn(parentA);
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await wrongCode(enrollment, pending);
      }
      const refused = await secondFactor(pending, {
        code: codeFor(enrollment),
      }).expect(429, tooManyRequests);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      await login(parentA).expect(429, tooManyRequests);
      await login(parentB).expect(200);
    });

    it('keeps counting when the password is entered again', async () => {
      const { enrollment } = await enabledParent();
      await wrongCode(enrollment, await startSignIn(parentA));
      await wrongCode(enrollment, await startSignIn(parentA));
      const pending = await startSignIn(parentA);
      await secondFactor(pending, { code: codeFor(enrollment) }).expect(429);
    });

    it('clears the count after a completed sign-in', async () => {
      const { enrollment } = await enabledParent();
      const first = await startSignIn(parentA);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await wrongCode(enrollment, first);
      }
      await secondFactor(first, { code: codeFor(enrollment) }).expect(200);
      vi.setSystemTime(Date.now() + 30_000);
      const second = await startSignIn(parentA);
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await wrongCode(enrollment, second);
      }
      await secondFactor(second, { code: codeFor(enrollment) }).expect(429);
    });

    it('does not count malformed bodies or requests without a pending sign-in', async () => {
      const { enrollment } = await enabledParent();
      const pending = await startSignIn(parentA);
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await secondFactor(pending, { code: 'abc' }).expect(400);
        await client()
          .post('/auth/second-factor')
          .send({ code: '123456' })
          .expect(401);
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await wrongCode(enrollment, pending);
      }
      await secondFactor(pending, { code: codeFor(enrollment) }).expect(200);
    });
  });

  describe('turning off', { timeout: 20_000 }, () => {
    function turnOff(cookie: string, body: object) {
      return client()
        .delete('/auth/two-step')
        .set('Cookie', cookie)
        .send(body);
    }

    it('needs the password and a current code', async () => {
      const { cookie, enrollment } = await enabledParent();
      await turnOff(cookie, {
        password: 'A-wrong-fictitious-password',
        code: codeFor(enrollment),
      }).expect(400);
      await turnOff(cookie, {
        password: parentA.password,
        code: codeFor(enrollment, Date.now() + 10 * 60_000),
      }).expect(400);
      await status(cookie).expect(200, {
        enabled: true,
        recoveryCodesLeft: 10,
      });

      await turnOff(cookie, {
        password: parentA.password,
        code: codeFor(enrollment),
      }).expect(204);
      await status(cookie).expect(200, { enabled: false });
      const response = await login(parentA).expect(200);
      expect(response.body).toEqual({
        id: expect.any(String),
        email: parentA.email,
      });
      await turnOff(cookie, {
        password: parentA.password,
        code: codeFor(enrollment),
      }).expect(409);
    });

    it('accepts a recovery code instead of an authenticator code', async () => {
      const { cookie, recoveryCodes } = await enabledParent();
      await turnOff(cookie, {
        password: parentA.password,
        recoveryCode: recoveryCodes[3],
      }).expect(204);
      await status(cookie).expect(200, { enabled: false });
    });

    it('counts wrong passwords and codes toward the sign-in limit', async () => {
      const { cookie, enrollment } = await enabledParent();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await turnOff(cookie, {
          password: 'A-wrong-fictitious-password',
          code: codeFor(enrollment),
        }).expect(400);
      }
      await turnOff(cookie, {
        password: parentA.password,
        code: codeFor(enrollment),
      }).expect(429, tooManyRequests);
      await login(parentA).expect(429);
    });

    it('refuses anonymous and malformed requests', async () => {
      const { cookie } = await enabledParent();
      await client()
        .delete('/auth/two-step')
        .send({ password: parentA.password, code: '123456' })
        .expect(401);
      await turnOff(cookie, { password: parentA.password }).expect(400);
      await turnOff(cookie, { code: '123456' }).expect(400);
    });
  });

  it('keeps keys, codes, and passwords out of the logs', async () => {
    const { enrollment, recoveryCodes, cookie } = await enabledParent();
    const pending = await startSignIn(parentA);
    await secondFactor(pending, { code: '000000' });
    await secondFactor(pending, { recoveryCode: recoveryCodes[0] }).expect(200);
    await client()
      .delete('/auth/two-step')
      .set('Cookie', cookie)
      .send({ password: parentA.password, code: codeFor(enrollment) })
      .expect(204);
    const logged = Object.values(logger)
      .flatMap((method) => method.mock.calls.flat())
      .map((value) => String(value))
      .join(' ');
    for (const secret of [
      enrollment.secret,
      parentA.password,
      process.env[keyVariable]!,
      ...recoveryCodes,
    ]) {
      expect(logged).not.toContain(secret);
    }
  });
});
