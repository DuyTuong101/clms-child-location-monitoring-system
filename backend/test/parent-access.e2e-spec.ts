import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inspect } from 'node:util';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { type App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';

const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};

const parentB = { ...parentA, email: 'parent-b@example.test' };
const sessionName = '__Host-clms-session';

function readSessionCookie(response: Response): string {
  const headers: unknown = response.headers['set-cookie'];
  const header = Array.isArray(headers)
    ? headers.find(
        (value: unknown): value is string =>
          typeof value === 'string' && value.startsWith(`${sessionName}=`),
      )
    : undefined;
  if (!header) {
    throw new Error('The response did not set the session cookie.');
  }
  return header;
}

async function signIn(
  app: INestApplication<App>,
  credentials: typeof parentA,
): Promise<string> {
  const response = await request(app.getHttpServer())
    .post('/auth/login')
    .send(credentials)
    .expect(200);
  return readSessionCookie(response).split(';')[0];
}

describe('Parent access (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let dbPath: string;
  const logger = {
    log: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    verbose: vi.fn(),
  };

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useLogger(logger);
    configureHttp(app);
    await app.init();
  }

  async function seedParents(): Promise<string[]> {
    const http = request(app.getHttpServer());
    await http.post('/auth/register').send(parentA).expect(201);
    await http.post('/auth/register').send(parentB).expect(201);
    return seedDemoChildren(app.get(SqliteDatabase), [
      parentA.email,
      parentB.email,
    ]);
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-parent-e2e-'));
    dbPath = join(dbDirectory, 'demo.sqlite');
    vi.stubEnv('CLMS_DB_PATH', dbPath);
    await startApp();
  });

  afterEach(async () => {
    try {
      await app?.close();
      rmSync(dbPath, { force: true });
      rmdirSync(dbDirectory);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('registers a parent and returns only their public account fields', async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ ...parentA, email: ' Parent-A@Example.test ' })
      .expect(201);

    expect(response.body).toEqual({
      id: expect.any(String),
      email: parentA.email,
    });
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('rejects duplicate normalized email addresses and invalid registration inputs', async () => {
    const http = request(app.getHttpServer());
    await http.post('/auth/register').send(parentA).expect(201);
    await http
      .post('/auth/register')
      .send({ ...parentA, email: ' PARENT-A@EXAMPLE.TEST ' })
      .expect(409);

    for (const input of [
      { ...parentA, email: 'invalid-email' },
      { ...parentA, password: 'short' },
      { ...parentA, role: 'admin' },
    ]) {
      await http.post('/auth/register').send(input).expect(400);
    }
  });

  it('rejects passwords beyond the normalized byte limit and accepts equivalent Unicode forms', async () => {
    const http = request(app.getHttpServer());
    const tooLong = { ...parentA, password: '\uFDFA'.repeat(128) };
    await http.post('/auth/register').send(tooLong).expect(400);
    await http.post('/auth/login').send(tooLong).expect(400);

    await http
      .post('/auth/register')
      .send({ ...parentA, password: 'Ａ-fictitious-demo-password' })
      .expect(201);
    await http.post('/auth/login').send(parentA).expect(200);
  });

  it('signs in with valid credentials and sends the session only in a secure cookie', async () => {
    const http = request(app.getHttpServer());
    const registration = await http
      .post('/auth/register')
      .send(parentA)
      .expect(201);
    const response = await http.post('/auth/login').send(parentA).expect(200);

    expect(response.body).toEqual(registration.body);
    expect(response.headers['cache-control']).toBe('no-store');
    const cookie = readSessionCookie(response);
    expect(cookie).toMatch(/^__Host-clms-session=[\w-]+;/);
    expect(cookie).toContain('; HttpOnly');
    expect(cookie).toContain('; Secure');
    expect(cookie).toContain('; SameSite=Lax');
    expect(cookie).toContain('; Path=/');
    expect(cookie).toContain('; Max-Age=28800');
    expect(cookie).not.toContain('Domain=');
  });

  it('returns the same error for a wrong password and an unknown email', async () => {
    const http = request(app.getHttpServer());
    await http.post('/auth/register').send(parentA).expect(201);
    const wrongPassword = await http
      .post('/auth/login')
      .send({ ...parentA, password: 'wrong' })
      .expect(401);
    const unknown = await http.post('/auth/login').send(parentB).expect(401);

    expect(wrongPassword.body).toEqual(unknown.body);
    expect(wrongPassword.headers['set-cookie']).toBeUndefined();
    expect(unknown.headers['set-cookie']).toBeUndefined();
  });

  it('revokes the current session on sign-out and clears the browser cookie', async () => {
    const http = request(app.getHttpServer());
    await http.post('/auth/register').send(parentA).expect(201);
    const login = await http.post('/auth/login').send(parentA).expect(200);
    const cookie = readSessionCookie(login).split(';')[0];

    const logout = await http
      .post('/auth/logout')
      .set('Cookie', cookie)
      .expect(204);
    expect(readSessionCookie(logout)).toMatch(/^__Host-clms-session=;/);
    expect(readSessionCookie(logout)).toContain('; Max-Age=0');
    await http.post('/auth/logout').set('Cookie', cookie).expect(401);
    await http.post('/auth/logout').expect(401);
  });

  it('lists profiles for a valid session and rejects missing or unknown cookies', async () => {
    const http = request(app.getHttpServer());
    await http.post('/auth/register').send(parentA).expect(201);
    const cookie = await signIn(app, parentA);

    await http
      .get('/children')
      .set('Cookie', cookie)
      .expect('Cache-Control', 'no-store')
      .expect(200, []);
    await http.get('/children').expect('Cache-Control', 'no-store').expect(401);
    await http
      .get('/children')
      .set('Cookie', `${sessionName}=unknown`)
      .expect(401);
  });

  it('lets each parent list, read, and edit their own profile and keeps edits when reseeding', async () => {
    const [childA, childB] = await seedParents();
    expect(childA).not.toBe(childB);

    const http = request(app.getHttpServer());
    const cookieA = await signIn(app, parentA);
    const cookieB = await signIn(app, parentB);
    const originalA = { id: childA, displayName: 'Demo Child A' };
    const originalB = { id: childB, displayName: 'Demo Child B' };
    for (const [cookie, profile] of [
      [cookieA, originalA],
      [cookieB, originalB],
    ] as const) {
      await http.get('/children').set('Cookie', cookie).expect(200, [profile]);
      await http
        .get(`/children/${profile.id}`)
        .set('Cookie', cookie)
        .expect(200, profile);
    }

    const changedA = { id: childA, displayName: 'Child A Updated' };
    const changedB = { id: childB, displayName: 'Child B Updated' };
    await http
      .patch(`/children/${childA}`)
      .set('Cookie', cookieA)
      .send({ displayName: ` ${changedA.displayName} ` })
      .expect(200, changedA);
    await http
      .patch(`/children/${childB}`)
      .set('Cookie', cookieB)
      .send({ displayName: changedB.displayName })
      .expect(200, changedB);

    const database = app.get(SqliteDatabase);
    expect(seedDemoChildren(database, [parentA.email, parentB.email])).toEqual([
      childA,
      childB,
    ]);
    expect(() =>
      seedDemoChildren(database, [parentB.email, parentA.email]),
    ).toThrow('already assigned');
    await http
      .get(`/children/${childA}`)
      .set('Cookie', cookieA)
      .expect(200, changedA);
    await http
      .get(`/children/${childB}`)
      .set('Cookie', cookieB)
      .expect(200, changedB);
  });

  it('rejects cross-parent and anonymous reads and edits without modifying the stored profile', async () => {
    const [childA] = await seedParents();
    const http = request(app.getHttpServer());
    const cookieA = await signIn(app, parentA);
    const cookieB = await signIn(app, parentB);
    const route = `/children/${childA}`;
    const original = { id: childA, displayName: 'Demo Child A' };
    const edit = { displayName: 'Rejected Edit' };

    const missing = await http
      .get('/children/unknown')
      .set('Cookie', cookieB)
      .expect(404);
    await http.get(route).set('Cookie', cookieB).expect(404, missing.body);
    await http
      .patch(route)
      .set('Cookie', cookieB)
      .send(edit)
      .expect(404, missing.body);
    await http.get(route).set('Cookie', cookieA).expect(200, original);

    await http.get(route).expect(401);
    await http.patch(route).send(edit).expect(401);
    await http.get(route).set('Cookie', cookieA).expect(200, original);

    await http
      .patch(route)
      .set('Cookie', cookieA)
      .send({ ...edit, parentId: 'another-parent' })
      .expect(400);
    await http.get(route).set('Cookie', cookieA).expect(200, original);
    await http
      .patch(route)
      .set('Cookie', cookieA)
      .send({ displayName: ' ' })
      .expect(400);
    await http.get(route).set('Cookie', cookieA).expect(200, original);
    await http
      .patch(route)
      .set('Cookie', cookieA)
      .set('Origin', 'https://other.example.test')
      .send(edit)
      .expect(403);
    await http.get(route).set('Cookie', cookieA).expect(200, original);
  });

  it('preserves an independent session over restart and rejects replay before and after restart', async () => {
    const [childA] = await seedParents();
    const route = `/children/${childA}`;
    const cookie = await signIn(app, parentA);
    const independent = await signIn(app, parentA);
    expect(cookie === independent).toBe(false);
    const http = request(app.getHttpServer());
    const original = { id: childA, displayName: 'Demo Child A' };
    await http.get(route).set('Cookie', cookie).expect(200, original);
    await http.post('/auth/logout').set('Cookie', cookie).expect(204);

    async function expectRejectedReplay(): Promise<void> {
      const client = request(app.getHttpServer());
      await client.get(route).set('Cookie', cookie).expect(401);
      await client
        .patch(route)
        .set('Cookie', cookie)
        .send({ displayName: 'Rejected Replay' })
        .expect(401);
      await client.get(route).set('Cookie', independent).expect(200, original);
    }

    await expectRejectedReplay();
    await app.close();
    await startApp();
    await expectRejectedReplay();
  });

  it('expires the session at eight hours even when used immediately before expiry', async () => {
    const [childA] = await seedParents();
    const route = `/children/${childA}`;
    const http = request(app.getHttpServer());
    const startedAt = Date.now();
    vi.setSystemTime(startedAt);
    const cookie = await signIn(app, parentA);

    const expiresAt = startedAt + 8 * 60 * 60 * 1000;
    vi.setSystemTime(expiresAt - 1);
    await http.get(route).set('Cookie', cookie).expect(200);
    vi.setSystemTime(expiresAt);
    await http.get(route).set('Cookie', cookie).expect(401);
    await http
      .patch(route)
      .set('Cookie', cookie)
      .send({ displayName: 'Expired Edit' })
      .expect(401);
    const renewed = await signIn(app, parentA);
    await http
      .get(route)
      .set('Cookie', renewed)
      .expect(200, { id: childA, displayName: 'Demo Child A' });
  });

  it('leaves the database unseeded when the second parent is missing', async () => {
    const http = request(app.getHttpServer());
    await http.post('/auth/register').send(parentA).expect(201);
    const cookie = await signIn(app, parentA);
    const database = app.get(SqliteDatabase);

    expect(() =>
      seedDemoChildren(database, [parentA.email, parentB.email]),
    ).toThrow('Register parent B');
    expect(() =>
      seedDemoChildren(database, [parentA.email, ' PARENT-A@EXAMPLE.TEST ']),
    ).toThrow('distinct');
    await http.get('/children').set('Cookie', cookie).expect(200, []);
  });

  it('keeps passwords and session tokens out of JSON, logs, and plaintext storage', async () => {
    const http = request(app.getHttpServer());
    const a = await http.post('/auth/register').send(parentA).expect(201);
    const b = await http.post('/auth/register').send(parentB).expect(201);
    const login = await http.post('/auth/login').send(parentA).expect(200);
    const token = readSessionCookie(login)
      .split(';')[0]
      .slice(sessionName.length + 1);
    const parserMarker = 'probe7A';
    const parseBodies: unknown[] = [];
    for (const path of ['/auth/login', '/signin']) {
      const malformed = await http
        .post(path)
        .type('json')
        .send(`!${parserMarker}`)
        .expect(400);
      expect(malformed.body).toEqual({
        statusCode: 400,
        message: 'Bad Request',
      });
      parseBodies.push(malformed.body);
    }

    const storage = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const hashes = storage
        .prepare('SELECT password_hash FROM parents ORDER BY email')
        .all()
        .map((row) => String(row.password_hash));
      expect(hashes.length).toBe(2);
      expect(
        hashes.every(
          (hash) =>
            hash.startsWith('$scrypt$') && !hash.includes(parentA.password),
        ),
      ).toBe(true);
      expect(hashes[0].split('$')[3] !== hashes[1].split('$')[3]).toBe(true);
      const storedSession = storage
        .prepare('SELECT id FROM parent_sessions')
        .get()?.id;
      expect(
        storedSession ===
          createHash('sha256').update(token).digest('base64url'),
      ).toBe(true);

      const responses = JSON.stringify([
        a.body,
        b.body,
        login.body,
        parseBodies,
      ]);
      const logged = Object.values(logger)
        .flatMap((level) => level.mock.calls)
        .map((args) => inspect(args, { depth: null }))
        .join('\n');
      expect(
        [parentA.password, parserMarker, token, ...hashes].some(
          (secret) => responses.includes(secret) || logged.includes(secret),
        ),
      ).toBe(false);
    } finally {
      storage.close();
    }
  });
});
