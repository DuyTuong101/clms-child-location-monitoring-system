import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
const circle = {
  type: 'CIRCLE',
  center: { lat: 0, lon: 0 },
  radiusMeters: 1_000,
};
const notFound = { statusCode: 404, message: 'Not Found' };
const start = Date.parse('2026-01-01T00:00:00.000Z');
const fixture = JSON.parse(
  readFileSync(
    join(import.meta.dirname, 'fixtures', 'arduino-gps-webhook.json'),
    'utf8',
  ),
) as {
  device_id: string;
  thing_id: string;
  values: Array<{ name: string; value?: unknown; updated_at?: string }>;
};
const token = Buffer.alloc(32, 1).toString('base64url');
const webhookPath = `/webhooks/arduino/gps/${token}`;
const inside = { lat: 0, lon: 0 };
const outside = { lat: 0, lon: 0.02 };

function cloudTime(offset: number) {
  return new Date(start + offset).toISOString();
}

function gpsReport(event_id: string, offset: number, point = outside) {
  return {
    ...fixture,
    event_id,
    values: fixture.values.map((entry) =>
      entry.name === 'Gps'
        ? { ...entry, value: point, updated_at: cloudTime(offset) }
        : entry,
    ),
  };
}

describe('Circular geofence (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let childA: string;
  let childB: string;
  let cookieA: string;
  let cookieB: string;

  function client() {
    return request(app.getHttpServer());
  }

  function geofencePath(childId = childA) {
    return `/children/${childId}/geofence`;
  }

  function readGeofence(childId = childA, cookie = cookieA) {
    return client().get(geofencePath(childId)).set('Cookie', cookie);
  }

  function readLocation() {
    return client().get(`/children/${childA}/location`).set('Cookie', cookieA);
  }

  function saveCircle(
    body: object = circle,
    childId = childA,
    cookie = cookieA,
  ) {
    return client().put(geofencePath(childId)).set('Cookie', cookie).send(body);
  }

  function setMonitoring(enabled: boolean, childId = childA, cookie = cookieA) {
    return client()
      .put(`${geofencePath(childId)}/monitoring`)
      .set('Cookie', cookie)
      .send({ enabled });
  }

  function emptyState(childId = childA) {
    return {
      childId,
      geofence: null,
      monitoringEnabled: false,
      result: null,
      activeAlert: null,
    };
  }

  function monitored(
    result: 'INSIDE' | 'OUTSIDE' | 'UNKNOWN',
    geofence = circle,
  ) {
    return { ...emptyState(), geofence, monitoringEnabled: true, result };
  }

  function expectAlert(
    body: unknown,
    offset: number,
    point = outside,
    geofence = circle,
  ) {
    const { activeAlert } = body as { activeAlert: { id: string } | null };
    expect(activeAlert?.id).toEqual(expect.any(String));
    expect(activeAlert?.id).not.toBe('');
    const alert = {
      id: activeAlert?.id,
      childId: childA,
      location: { ...point, updatedAt: cloudTime(offset) },
    };
    expect(body).toEqual({
      ...monitored('OUTSIDE', geofence),
      activeAlert: alert,
    });
    return alert;
  }

  async function pair() {
    const code = issuePairingCode(app.get(SqliteDatabase), {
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

  function sendPosition(eventId: string, offset: number, point = outside) {
    vi.setSystemTime(start + offset);
    return client()
      .post(webhookPath)
      .send(gpsReport(eventId, offset, point));
  }

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  async function signIn(parent: typeof parentA) {
    const response = await client()
      .post('/auth/login')
      .send(parent)
      .expect(200);
    return readSessionCookie(response).split(';')[0];
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-geofence-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', fixture.device_id);
    vi.setSystemTime(start);
    await startApp();
    await client().post('/auth/register').send(parentA).expect(201);
    await client().post('/auth/register').send(parentB).expect(201);
    [childA, childB] = seedDemoChildren(app.get(SqliteDatabase), [
      parentA.email,
      parentB.email,
    ]);
    cookieA = await signIn(parentA);
    cookieB = await signIn(parentB);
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

  it('lets the owner save and replace a disabled circle before pairing', async () => {
    await readGeofence()
      .expect('Cache-Control', 'no-store')
      .expect(200, emptyState());
    await saveCircle()
      .expect('Cache-Control', 'no-store')
      .expect(200, {
        ...emptyState(),
        geofence: circle,
      });

    const edited = {
      ...circle,
      center: { lat: -90, lon: 180 },
      radiusMeters: 5.5,
    };
    const expected = { ...emptyState(), geofence: edited };
    await saveCircle(edited).expect(200, expected);
    await readGeofence().expect(200, expected);
    await readGeofence(childB, cookieB).expect(200, emptyState(childB));
  });

  it('rejects invalid circles and keeps the saved area', async () => {
    const saved = { ...emptyState(), geofence: circle };
    await saveCircle().expect(200, saved);
    const invalid = [
      { ...circle, center: { lat: -91, lon: 0 } },
      { ...circle, center: { lat: 0, lon: 181 } },
      { ...circle, center: { lat: '0', lon: 0 } },
      { ...circle, center: { lat: 0, lon: 0, accuracy: 1 } },
      { ...circle, radiusMeters: 0 },
      { ...circle, radiusMeters: -1 },
      { ...circle, type: 'POLYGON' },
      { ...circle, enabled: true },
    ];
    for (const body of invalid) {
      await saveCircle(body).expect(400, {
        statusCode: 400,
        message: 'Bad Request',
      });
      await readGeofence().expect(200, saved);
    }
    const json = JSON.stringify(circle);
    for (const payload of [
      json.replace('1000', '1e309'),
      json.replace('"lat":0', '"lat":1e309'),
    ]) {
      await client()
        .put(geofencePath())
        .set('Cookie', cookieA)
        .type('json')
        .send(payload)
        .expect(400);
      await readGeofence().expect(200, saved);
    }
  });

  it('hides and protects a saved circle from other parents and unusable sessions', async () => {
    const saved = { ...emptyState(), geofence: circle };
    const edit = { ...circle, radiusMeters: 400 };
    await saveCircle().expect(200, saved);

    await readGeofence('unknown-profile', cookieB).expect(404, notFound);
    await readGeofence(childA, cookieB).expect(404, notFound);
    await saveCircle(edit, 'unknown-profile', cookieB).expect(404, notFound);
    await saveCircle(edit, childA, cookieB).expect(404, notFound);
    await readGeofence().expect(200, saved);

    await client().get(geofencePath()).expect(401);
    await client().put(geofencePath()).send(edit).expect(401);
    const revoked = await signIn(parentA);
    await client().post('/auth/logout').set('Cookie', revoked).expect(204);
    await readGeofence(childA, revoked).expect(401);
    await saveCircle(edit, childA, revoked).expect(401);
    await saveCircle(edit)
      .set('Origin', 'https://other.example.test')
      .expect(403);
    await readGeofence().expect(200, saved);

    vi.setSystemTime(start + 8 * 60 * 60 * 1_000);
    await readGeofence().expect(401);
    await saveCircle(edit).expect(401);
    cookieA = await signIn(parentA);
    await readGeofence().expect(200, saved);
  });

  it('requires a saved circle to enable and returns UNKNOWN without usable GPS', async () => {
    await setMonitoring(false).expect(200, emptyState());
    await setMonitoring(true).expect(409, {
      statusCode: 409,
      message: 'Conflict',
    });
    await readGeofence().expect(200, emptyState());
    await saveCircle().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    await readGeofence().expect(200, monitored('UNKNOWN'));
    await setMonitoring(false).expect(200, {
      ...emptyState(),
      geofence: circle,
    });
    await pair();
    await sendPosition('outside-before-enable', 0).expect(204);
    vi.setSystemTime(start + 5_001);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    await readGeofence().expect(200, monitored('UNKNOWN'));
  });

  it('alerts immediately at the inclusive GPS freshness boundary and starts a fresh episode after disabling', async () => {
    const disabled = { ...emptyState(), geofence: circle };
    await pair();
    await saveCircle().expect(200, disabled);
    await sendPosition('outside-while-disabled', 0).expect(204);
    await readGeofence().expect(200, disabled);

    vi.setSystemTime(start + 5_000);
    const enabled = await setMonitoring(true)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    const alert = expectAlert(enabled.body, 0);
    vi.setSystemTime(start + 5_001);
    await setMonitoring(true).expect(200, {
      ...monitored('OUTSIDE'),
      activeAlert: alert,
    });
    await setMonitoring(false).expect(200, disabled);
    await setMonitoring(false).expect(200, disabled);

    await sendPosition('next-outside-while-disabled', 6_000).expect(204);
    await readLocation().expect(200, {
      childId: childA,
      location: { ...outside, updatedAt: cloudTime(6_000) },
    });
    await readGeofence().expect(200, disabled);
    const reenabled = await setMonitoring(true).expect(200);
    const next = expectAlert(reenabled.body, 6_000);
    expect(next.id).not.toBe(alert.id);
  });

  it('classifies an interior point and a point on the circle boundary on activation', async () => {
    const equatorialCircle = { ...circle, radiusMeters: 111_195.0802335329 };
    await pair();
    await saveCircle(equatorialCircle).expect(200);
    await sendPosition('inside-before-enable', 0, inside).expect(204);
    await setMonitoring(true).expect(
      200,
      monitored('INSIDE', equatorialCircle),
    );
    await setMonitoring(false).expect(200);
    await sendPosition('boundary-before-enable', 1_000, {
      lat: 0,
      lon: 1,
    }).expect(204);
    await setMonitoring(true).expect(
      200,
      monitored('INSIDE', equatorialCircle),
    );
  });

  it('preserves the separation between neighboring longitudes across the antimeridian', async () => {
    const point = { lat: 0, lon: -180 };
    const nearAntimeridian = {
      ...circle,
      center: { lat: 0, lon: 179.99999999999997 },
      radiusMeters: 1e-9,
    };
    await pair();
    await saveCircle(nearAntimeridian).expect(200);
    await sendPosition('across-antimeridian', 0, point).expect(204);
    const enabled = await setMonitoring(true).expect(200);
    expectAlert(enabled.body, 0, point, nearAntimeridian);
  });

  it('protects monitoring writes with the owner session and strict JSON validation', async () => {
    const disabled = { ...emptyState(), geofence: circle };
    const route = `${geofencePath()}/monitoring`;
    await saveCircle().expect(200, disabled);
    await client().put(route).send({ enabled: true }).expect(401);
    await setMonitoring(true, childA, cookieB).expect(404, notFound);
    await setMonitoring(true, 'unknown-profile', cookieB).expect(404, notFound);
    await setMonitoring(true)
      .set('Origin', 'https://other.example.test')
      .expect(403);
    await client()
      .put(route)
      .set('Cookie', cookieA)
      .send({ enabled: 'true' })
      .expect(400);
    await client()
      .put(route)
      .set('Cookie', cookieA)
      .send({ enabled: true, childId: childB })
      .expect(400);
    await readGeofence().expect(200, disabled);
  });

  it('keeps one alert through repeat outside reports and issues a new ID after reentry', async () => {
    await pair();
    await saveCircle().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));

    await sendPosition('first-exit', 1_000).expect(204, '');
    const first = await readGeofence().expect(200);
    const alert = expectAlert(first.body, 1_000);
    await readGeofence(childA, cookieB).expect(404, notFound);

    const nextOutside = { lat: 0, lon: 0.03 };
    await sendPosition('still-outside', 2_000, nextOutside).expect(204, '');
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE'),
      activeAlert: alert,
    });
    await readLocation().expect(200, {
      childId: childA,
      location: { ...nextOutside, updatedAt: cloudTime(2_000) },
    });

    await sendPosition('reentry', 3_000, inside).expect(204, '');
    await readGeofence().expect(200, monitored('INSIDE'));
    await sendPosition('next-exit', 4_000, nextOutside).expect(204, '');
    const second = await readGeofence().expect(200);
    const next = expectAlert(second.body, 4_000, nextOutside);
    expect(next.id).not.toBe(alert.id);
  });

  it('preserves the alert when a report fails admission or does not advance GPS', async () => {
    await pair();
    await saveCircle().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    await sendPosition('accepted-exit', 2_000).expect(204);
    const first = await readGeofence().expect(200);
    const state = {
      ...monitored('OUTSIDE'),
      activeAlert: expectAlert(first.body, 2_000),
    };

    vi.setSystemTime(start + 3_000);
    const newerInside = gpsReport('newer-inside', 3_000, inside);
    await client().post(`${webhookPath}wrong`).send(newerInside).expect(404);
    await readGeofence().expect(200, state);
    await client()
      .post(webhookPath)
      .send({ ...newerInside, thing_id: 'different-thing' })
      .expect(403);
    await readGeofence().expect(200, state);
    await client()
      .post(webhookPath)
      .send(gpsReport('invalid-coordinates', 3_000, { lat: 92, lon: 0 }))
      .expect(400);
    await readGeofence().expect(200, state);

    for (const report of [
      gpsReport('accepted-exit', 3_000, inside),
      gpsReport('equal-time-inside', 2_000, inside),
      gpsReport('older-inside', 1_000, inside),
    ]) {
      await client().post(webhookPath).send(report).expect(204, '');
      await readGeofence().expect(200, state);
    }
    vi.setSystemTime(start + 9_000);
    await client().post(webhookPath).send(newerInside).expect(400);
    await readGeofence().expect(200, state);
    await sendPosition('fresh-reentry', 9_000, inside).expect(204);
    await readGeofence().expect(200, monitored('INSIDE'));
  });

  it('evaluates changed active geometry immediately and leaves an identical save alone', async () => {
    await pair();
    await saveCircle().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    await sendPosition('exit-before-edit', 0).expect(204);
    const first = await readGeofence().expect(200);
    const alert = expectAlert(first.body, 0);
    const narrowed = { ...circle, radiusMeters: 600 };

    vi.setSystemTime(start + 5_000);
    const narrowedState = {
      ...monitored('OUTSIDE', narrowed),
      activeAlert: alert,
    };
    await saveCircle(narrowed).expect(200, narrowedState);
    await readGeofence().expect(200, narrowedState);
    vi.setSystemTime(start + 5_001);
    await saveCircle(narrowed).expect(200, narrowedState);

    await sendPosition('still-outside-before-edit', 6_000).expect(204);
    const moved = { ...narrowed, center: outside };
    await saveCircle(moved).expect(200, monitored('INSIDE', moved));
    const movedBack = await saveCircle(narrowed).expect(200);
    const next = expectAlert(movedBack.body, 6_000, outside, narrowed);
    expect(next.id).not.toBe(alert.id);
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE', narrowed),
      activeAlert: next,
    });
  });

  it.each([
    ['the antimeridian', { lat: 0, lon: 180 }, { lat: 0, lon: -180 }],
    ['a pole', { lat: 90, lon: 0 }, { lat: 90, lon: 90 }],
  ] as const)(
    'preserves the alert when equivalent coordinates describe the center at %s',
    async (_place, originalCenter, equivalentCenter) => {
      const original = { ...circle, center: originalCenter };
      await pair();
      await saveCircle(original).expect(200);
      await sendPosition('outside-before-equivalent-edit', 0).expect(204);
      const enabled = await setMonitoring(true).expect(200);
      const alert = expectAlert(enabled.body, 0, outside, original);

      vi.setSystemTime(start + 5_001);
      const equivalent = { ...circle, center: equivalentCenter };
      const state = { ...monitored('OUTSIDE', equivalent), activeAlert: alert };
      await saveCircle(equivalent).expect(200, state);
      await readGeofence().expect(200, state);
    },
  );

  it.each(['OUTSIDE', 'INSIDE'] as const)(
    'hides the banner on an active edit with old GPS and handles a new %s report',
    async (recovery) => {
      await pair();
      await saveCircle().expect(200);
      await setMonitoring(true).expect(200, monitored('UNKNOWN'));
      await sendPosition('exit-before-stale-edit', 0).expect(204);
      const first = await readGeofence().expect(200);
      const alert = expectAlert(first.body, 0);

      vi.setSystemTime(start + 5_001);
      const edited = { ...circle, radiusMeters: 500 };
      await saveCircle(edited).expect(200, monitored('UNKNOWN', edited));
      await readGeofence().expect(200, monitored('UNKNOWN', edited));

      if (recovery === 'OUTSIDE') {
        await sendPosition('outside-after-stale-edit', 6_000, {
          lat: 0,
          lon: 0.03,
        }).expect(204);
        await readGeofence().expect(200, {
          ...monitored('OUTSIDE', edited),
          activeAlert: alert,
        });
      } else {
        await sendPosition('inside-after-stale-edit', 6_000, inside).expect(
          204,
        );
        await readGeofence().expect(200, monitored('INSIDE', edited));
        await sendPosition('outside-after-reentry', 7_000).expect(204);
        const next = await readGeofence().expect(200);
        expect(expectAlert(next.body, 7_000, outside, edited).id).not.toBe(
          alert.id,
        );
      }
    },
  );

  it('keeps monitoring UNKNOWN when editing before the first accepted position', async () => {
    await saveCircle().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    const edited = { ...circle, radiusMeters: 500 };
    await saveCircle(edited).expect(200, monitored('UNKNOWN', edited));
    await readGeofence().expect(200, monitored('UNKNOWN', edited));
  });

  it('upgrades v5 data and preserves the open episode across restart', async () => {
    await pair();
    await sendPosition('outside-in-v5', 0).expect(204);
    await app.close();
    const database = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    try {
      database.exec(`DROP TABLE child_open_geofence_alerts;
                     DROP TABLE child_geofences;
                     PRAGMA user_version = 5;`);
    } finally {
      database.close();
    }

    await startApp();
    await readLocation().expect(200, {
      childId: childA,
      location: { ...outside, updatedAt: cloudTime(0) },
    });
    await readGeofence().expect(200, emptyState());
    await saveCircle().expect(200, { ...emptyState(), geofence: circle });
    const enabled = await setMonitoring(true).expect(200);
    const alert = expectAlert(enabled.body, 0);

    await app.close();
    await startApp();
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE'),
      activeAlert: alert,
    });
    vi.setSystemTime(start + 5_001);
    const edited = { ...circle, radiusMeters: 500 };
    await saveCircle(edited).expect(200, monitored('UNKNOWN', edited));

    await app.close();
    await startApp();
    await readGeofence().expect(200, monitored('UNKNOWN', edited));
    await sendPosition('outside-after-restart', 6_000).expect(204);
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE', edited),
      activeAlert: alert,
    });
  });

  it('keeps the newest GPS and one opening alert when outside deliveries race', async () => {
    await app.listen(0, '127.0.0.1');
    await pair();
    await saveCircle().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    const newerPoint = { lat: 0, lon: 0.03 };
    vi.setSystemTime(start + 2_000);
    await Promise.all([
      client()
        .post(webhookPath)
        .send(gpsReport('race-older', 1_000))
        .expect(204, ''),
      client()
        .post(webhookPath)
        .send(gpsReport('race-newer', 2_000, newerPoint))
        .expect(204, ''),
    ]);

    await readLocation().expect(200, {
      childId: childA,
      location: { ...newerPoint, updatedAt: cloudTime(2_000) },
    });
    const state = await readGeofence().expect(200);
    const { activeAlert } = state.body as {
      activeAlert: { location: { updatedAt: string } };
    };
    expect([cloudTime(1_000), cloudTime(2_000)]).toContain(
      activeAlert.location.updatedAt,
    );
    const alert =
      activeAlert.location.updatedAt === cloudTime(1_000)
        ? expectAlert(state.body, 1_000)
        : expectAlert(state.body, 2_000, newerPoint);
    await sendPosition('race-follow-up', 3_000).expect(204);
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE'),
      activeAlert: alert,
    });
  });

  it('rolls back the position and event reservation when the alert write fails', async () => {
    await pair();
    await sendPosition('starting-inside', 0, inside).expect(204);
    await saveCircle().expect(200);
    await setMonitoring(true).expect(200, monitored('INSIDE'));
    const { connection } = app.get(SqliteDatabase);
    connection.exec(`CREATE TEMP TRIGGER block_alert BEFORE INSERT ON child_open_geofence_alerts
                     BEGIN SELECT RAISE(ABORT, 'test alert write failure'); END;`);
    try {
      await sendPosition('exit-to-retry', 1_000).expect(500, {
        statusCode: 500,
        message: 'Internal Server Error',
      });
      await readLocation().expect(200, {
        childId: childA,
        location: { ...inside, updatedAt: cloudTime(0) },
      });
      await readGeofence().expect(200, monitored('INSIDE'));
    } finally {
      connection.exec('DROP TRIGGER block_alert');
    }

    await sendPosition('exit-to-retry', 1_000).expect(204, '');
    await readLocation().expect(200, {
      childId: childA,
      location: { ...outside, updatedAt: cloudTime(1_000) },
    });
    const recovered = await readGeofence().expect(200);
    expectAlert(recovered.body, 1_000);
  });
});
