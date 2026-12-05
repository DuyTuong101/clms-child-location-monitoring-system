import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { type App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { readSessionCookie } from './parent-session-cookie.js';

const password = 'A-fictitious-demo-password';
const parentA = { email: 'parent-a@example.test', password };
const parentB = { email: 'parent-b@example.test', password };

describe('Child profile creation (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let dbPath: string;

  async function registerAndSignIn(
    credentials: typeof parentA,
  ): Promise<string> {
    const http = request(app.getHttpServer());
    await http.post('/auth/register').send(credentials).expect(201);
    const response = await http
      .post('/auth/login')
      .send(credentials)
      .expect(200);
    return readSessionCookie(response).split(';')[0];
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-children-e2e-'));
    dbPath = join(dbDirectory, 'demo.sqlite');
    vi.stubEnv('CLMS_DB_PATH', dbPath);
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useLogger(false);
    configureHttp(app);
    await app.init();
  });

  afterEach(async () => {
    try {
      await app?.close();
      rmSync(dbPath, { force: true });
      rmdirSync(dbDirectory);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('creates a profile with a trimmed name for the signed-in parent', async () => {
    const http = request(app.getHttpServer());
    const cookie = await registerAndSignIn(parentA);

    const created = await http
      .post('/children')
      .set('Cookie', cookie)
      .send({ displayName: '  Minh Anh  ' })
      .expect(201);

    expect(created.body).toEqual({
      id: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
      displayName: 'Minh Anh',
    });
    expect(created.headers['cache-control']).toBe('no-store');
    await http
      .get(`/children/${created.body.id}`)
      .set('Cookie', cookie)
      .expect(200, created.body);
    await http
      .get('/children')
      .set('Cookie', cookie)
      .expect(200, [created.body]);
  });

  it('rejects anonymous, invalid, and cross-origin requests without creating a profile', async () => {
    const http = request(app.getHttpServer());
    const cookie = await registerAndSignIn(parentA);
    const listIsEmpty = () =>
      http.get('/children').set('Cookie', cookie).expect(200, []);

    await http.post('/children').send({ displayName: 'Minh Anh' }).expect(401);
    await listIsEmpty();

    for (const body of [
      {},
      { displayName: '' },
      { displayName: '   ' },
      { displayName: 'x'.repeat(101) },
      { displayName: 42 },
      { displayName: null },
      { displayName: 'Minh Anh', parentId: 'another-parent' },
      { displayName: 'Minh Anh', id: '19247ae4-d9ba-41af-8220-ab6e868b04bb' },
    ]) {
      await http
        .post('/children')
        .set('Cookie', cookie)
        .send(body)
        .expect(400, { statusCode: 400, message: 'Bad Request' });
      await listIsEmpty();
    }

    await http
      .post('/children')
      .set('Cookie', cookie)
      .set('Origin', 'https://other.example.test')
      .send({ displayName: 'Minh Anh' })
      .expect(403);
    await listIsEmpty();
  });

  it('hides a created profile from another parent on every child route', async () => {
    const http = request(app.getHttpServer());
    const cookieA = await registerAndSignIn(parentA);
    const cookieB = await registerAndSignIn(parentB);
    const created = await http
      .post('/children')
      .set('Cookie', cookieA)
      .send({ displayName: 'Minh Anh' })
      .expect(201);
    const route = `/children/${created.body.id}`;
    const unknown = await http
      .get('/children/unknown')
      .set('Cookie', cookieB)
      .expect(404);

    await http.get('/children').set('Cookie', cookieB).expect(200, []);
    for (const attempt of [
      http.get(route),
      http.patch(route).send({ displayName: 'Taken Over' }),
      http.get(`${route}/pairing`),
      http.post(`${route}/pairing`).send({ code: '0123456789AB' }),
      http.get(`${route}/location`),
      http.get(`${route}/geofence`),
      http.put(`${route}/geofence`).send({
        type: 'CIRCLE',
        center: { lat: 10.77, lon: 106.66 },
        radiusMeters: 100,
      }),
      http.put(`${route}/geofence/monitoring`).send({ enabled: true }),
    ]) {
      await attempt.set('Cookie', cookieB).expect(404, unknown.body);
    }

    await http.get(route).set('Cookie', cookieA).expect(200, created.body);
    await http
      .get(`${route}/geofence`)
      .set('Cookie', cookieA)
      .expect(200)
      .expect(({ body }) => expect(body.geofence).toBeNull());
    await http
      .get(`${route}/pairing`)
      .set('Cookie', cookieA)
      .expect(200, { pairing: null });
  });

  it('lists profiles by case-insensitive name and keeps duplicate names', async () => {
    const http = request(app.getHttpServer());
    const cookie = await registerAndSignIn(parentA);
    const create = async (displayName: string) =>
      (
        await http
          .post('/children')
          .set('Cookie', cookie)
          .send({ displayName })
          .expect(201)
      ).body as { id: string; displayName: string };

    const zoe = await create('zoe');
    const bao = await create('Bao');
    const anFirst = await create('An');
    const anSecond = await create('An');
    const [firstAn, secondAn] = [anFirst, anSecond].sort((left, right) =>
      left.id < right.id ? -1 : 1,
    );

    expect(anFirst.id).not.toBe(anSecond.id);
    await http
      .get('/children')
      .set('Cookie', cookie)
      .expect(200, [firstAn, secondAn, bao, zoe]);
  });

  it('keeps the seeded profiles and their order beside created ones', async () => {
    const http = request(app.getHttpServer());
    const cookieA = await registerAndSignIn(parentA);
    await registerAndSignIn(parentB);
    const [childA] = seedDemoChildren(app.get(SqliteDatabase), [
      parentA.email,
      parentB.email,
    ]);
    const created = await http
      .post('/children')
      .set('Cookie', cookieA)
      .send({ displayName: 'Anh' })
      .expect(201);

    await http
      .get('/children')
      .set('Cookie', cookieA)
      .expect(200, [
        created.body,
        { id: childA, displayName: 'Demo Child A' },
      ]);
    expect(
      seedDemoChildren(app.get(SqliteDatabase), [parentA.email, parentB.email]),
    ).toEqual([childA, expect.any(String)]);
  });

  it('accepts a name of exactly 100 characters after trimming', async () => {
    const http = request(app.getHttpServer());
    const cookie = await registerAndSignIn(parentA);
    const displayName = 'x'.repeat(100);

    await http
      .post('/children')
      .set('Cookie', cookie)
      .send({ displayName: ` ${displayName} ` })
      .expect(201)
      .expect(({ body }) => expect(body.displayName).toBe(displayName));
  });
});
