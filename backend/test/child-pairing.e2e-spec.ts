import { mkdtempSync, rmSync } from 'node:fs';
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

const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };
const demoDevice = { deviceId: 'demo-device-a', thingId: 'demo-thing-a' };
const otherDevice = { deviceId: 'demo-device-b', thingId: 'demo-thing-b' };

describe('Child device pairing (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let childA: string;
  let childB: string;
  let cookieA: string;

  function client() {
    return request(app.getHttpServer());
  }

  function pairingPath(profileId: string): string {
    return `/children/${profileId}/pairing`;
  }

  function readPairing(profileId = childA, cookie = cookieA) {
    return client().get(pairingPath(profileId)).set('Cookie', cookie);
  }

  function sendCode(code: string, profileId = childA, cookie = cookieA) {
    return client()
      .post(pairingPath(profileId))
      .set('Cookie', cookie)
      .send({ code });
  }

  function issueCode(profileId = childA, device = demoDevice): string {
    return issuePairingCode(app.get(SqliteDatabase), { profileId, ...device });
  }

  async function signIn(parent: typeof parentA): Promise<string> {
    const login = await client().post('/auth/login').send(parent).expect(200);
    const cookies: unknown = login.headers['set-cookie'];
    if (
      !Array.isArray(cookies) ||
      typeof cookies[0] !== 'string' ||
      !cookies[0].startsWith('__Host-clms-session=')
    ) {
      throw new Error('Expected a parent session cookie.');
    }
    return cookies[0].split(';')[0];
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-pairing-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();

    await client().post('/auth/register').send(parentA).expect(201);
    await client().post('/auth/register').send(parentB).expect(201);
    [childA, childB] = seedDemoChildren(app.get(SqliteDatabase), [
      parentA.email,
      parentB.email,
    ]);
    cookieA = await signIn(parentA);
  });

  afterEach(async () => {
    try {
      await app?.close();
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('returns an empty pairing for an owned, unpaired child profile', async () => {
    await readPairing()
      .expect('Cache-Control', 'no-store')
      .expect(200, { pairing: null });
  });

  it('pairs the intended Arduino device and reads it back through HTTP', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(now);
    const code = issueCode();
    const expected = {
      pairing: { ...demoDevice, pairedAt: now.toISOString() },
    };
    await client()
      .post(pairingPath(childA))
      .set('Cookie', cookieA)
      .send({ code, deviceId: otherDevice.deviceId })
      .expect(400);
    await readPairing().expect(200, { pairing: null });
    await sendCode(` ${code.toLowerCase()} `)
      .expect('Cache-Control', 'no-store')
      .expect(201, expected);
    await readPairing().expect(200, expected);
  });

  it('only accepts the latest code issued for the same device and child', async () => {
    const oldCode = issueCode();
    const newCode = issueCode();
    const before = await readPairing().expect(200, { pairing: null });
    await sendCode(oldCode).expect(400);
    await readPairing().expect(200, before.body);
    const paired = await sendCode(newCode).expect(201);
    await readPairing().expect(200, paired.body);
  });

  it('rejects anonymous reads and writes and a cross-origin write', async () => {
    const code = issueCode();
    const before = await readPairing().expect(200, { pairing: null });
    await client().get(pairingPath(childA)).expect(401);
    await client().post(pairingPath(childA)).send({ code }).expect(401);
    await readPairing().expect(200, before.body);
    await sendCode(code)
      .set('Origin', 'https://other.example.test')
      .expect(403);
    await readPairing().expect(200, before.body);
    await sendCode(code).expect(201);
  });

  it('hides another parent’s pairing and rejects their write', async () => {
    const cookieB = await signIn(parentB);
    const spareCode = issueCode(childA, otherDevice);
    const paired = await sendCode(issueCode()).expect(201);
    const missingProfile = 'unknown-profile';
    const missing = await readPairing(missingProfile, cookieB).expect(404);
    await readPairing(childA, cookieB).expect(404, missing.body);
    await sendCode(spareCode, missingProfile, cookieB).expect(
      404,
      missing.body,
    );
    await readPairing().expect(200, paired.body);
    await sendCode(spareCode, childA, cookieB).expect(404, missing.body);
    await readPairing().expect(200, paired.body);
    await readPairing(childB, cookieB).expect(200, { pairing: null });
  });

  it('rejects a valid code for a different child without consuming it', async () => {
    const cookieB = await signIn(parentB);
    const code = issueCode();
    const beforeA = await readPairing().expect(200, { pairing: null });
    const beforeB = await readPairing(childB, cookieB).expect(200, {
      pairing: null,
    });
    await sendCode(code, childB, cookieB).expect(400);
    await readPairing().expect(200, beforeA.body);
    await readPairing(childB, cookieB).expect(200, beforeB.body);
    const paired = await sendCode(code).expect(201);
    await readPairing().expect(200, paired.body);
  });

  it('rejects unknown and consumed codes', async () => {
    const code = issueCode();
    const paired = await sendCode(code).expect(201);
    const unknownCode = (code[0] === '0' ? '1' : '0') + code.slice(1);
    const rejected = await sendCode(unknownCode).expect(400);
    await readPairing().expect(200, paired.body);
    await sendCode(code).expect(400, rejected.body);
    await readPairing().expect(200, paired.body);
  });

  it('accepts a code just before its expiry and rejects one at the expiry', async () => {
    const cookieB = await signIn(parentB);
    const issuedAt = Date.now();
    const expiresAt = issuedAt + 30 * 60 * 1000;
    vi.setSystemTime(issuedAt);
    const codeA = issueCode();
    const codeB = issueCode(childB, otherDevice);
    const beforeB = await readPairing(childB, cookieB).expect(200, {
      pairing: null,
    });
    vi.setSystemTime(expiresAt - 1);
    const paired = await sendCode(codeA).expect(201);
    vi.setSystemTime(expiresAt);
    await sendCode(codeB, childB, cookieB).expect(400);
    await readPairing(childB, cookieB).expect(200, beforeB.body);
    await readPairing().expect(200, paired.body);
  });

  it('preserves a child’s existing pairing and leaves the unused code unconsumed', async () => {
    const competingCode = issueCode(childA, otherDevice);
    const paired = await sendCode(issueCode()).expect(201);
    await sendCode(competingCode).expect(409);
    await readPairing().expect(200, paired.body);
    await sendCode(competingCode).expect(409);
    await readPairing().expect(200, paired.body);
  });

  it('preserves the existing owner’s pairing if the device is already linked', async () => {
    const cookieB = await signIn(parentB);
    const competingCode = issueCode(childB);
    const paired = await sendCode(issueCode()).expect(201);
    const beforeB = await readPairing(childB, cookieB).expect(200, {
      pairing: null,
    });
    await sendCode(competingCode, childB, cookieB).expect(409);
    await readPairing().expect(200, paired.body);
    await readPairing(childB, cookieB).expect(200, beforeB.body);
  });

  it('commits one pairing when two writes race with the same code', async () => {
    await app.listen(0, '127.0.0.1');
    const code = issueCode();
    const results = await Promise.all([sendCode(code), sendCode(code)]);
    expect(
      results
        .map(({ status }) => status)
        .sort((first, second) => first - second),
    ).toEqual([201, 400]);
    const winner = results.find(({ status }) => status === 201);
    expect(winner?.body).toEqual({
      pairing: { ...demoDevice, pairedAt: expect.any(String) },
    });
    await readPairing().expect(200, winner?.body);
  });
});
