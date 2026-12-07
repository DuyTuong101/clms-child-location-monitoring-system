import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import type {
  CheckedPosition,
  Geofence,
  GeofenceChecker,
} from '../src/geofences/geofence-checker.js';
import { PrimaryGeofenceChecker } from '../src/geofences/primary-geofence-checker.js';
import { SecondaryGeofenceChecker } from '../src/geofences/secondary-geofence-checker.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { readSessionCookie } from './parent-session-cookie.js';
import {
  removeFallbackEmails,
  removeWarningPositions,
  removeTwoStepVerification,
} from './schema-downgrades.js';

const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };
const circle = {
  type: 'CIRCLE',
  center: { lat: 0, lon: 0 },
  radiusMeters: 10,
};
const polygon = {
  type: 'POLYGON',
  points: [
    { lat: -0.0001, lon: -0.0001 },
    { lat: -0.0001, lon: 0.0001 },
    { lat: 0.0001, lon: 0.0001 },
    { lat: 0.0001, lon: -0.0001 },
  ],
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
const outside = { lat: 0, lon: 0.0002 };

function polygonAt(...points: [lon: number, lat: number][]) {
  return {
    type: 'POLYGON',
    points: points.map(([lon, lat]) => ({ lat, lon })),
  };
}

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

describe('Geofence monitoring (e2e)', () => {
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

  function saveGeofence(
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
      freshForMs: null,
      activeAlert: null,
      monitoringWarning: null,
    };
  }

  function monitored(
    result: 'INSIDE' | 'OUTSIDE' | 'UNKNOWN',
    geofence: typeof circle | typeof polygon = circle,
    freshForMs: number | null = result === 'UNKNOWN' ? null : 5001,
  ) {
    return {
      ...emptyState(),
      geofence,
      monitoringEnabled: true,
      result,
      freshForMs,
    };
  }

  function expectAlert(
    body: unknown,
    offset: number,
    point = outside,
    geofence: typeof circle | typeof polygon = circle,
    freshForMs = 5001,
  ) {
    const { activeAlert } = body as { activeAlert: { id: string } | null };
    expect(activeAlert?.id).toEqual(expect.any(String));
    expect(activeAlert?.id).not.toBe('');
    const alert = {
      id: activeAlert?.id,
      childId: childA,
      location: { ...point, updatedAt: cloudTime(offset) },
      delivery: { push: 'FAILED', email: null },
    };
    expect(body).toEqual({
      ...monitored('OUTSIDE', geofence, freshForMs),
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
    await saveGeofence()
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
    await saveGeofence(edited).expect(200, expected);
    await readGeofence().expect(200, expected);
    await readGeofence(childB, cookieB).expect(200, emptyState(childB));
  });

  it('saves and replaces an ordered four-point geofence before pairing', async () => {
    const disabled = { ...emptyState(), geofence: polygon };
    await saveGeofence(polygon)
      .expect('Cache-Control', 'no-store')
      .expect(200, disabled);
    await readGeofence().expect(200, disabled);
    await saveGeofence(circle).expect(200, {
      ...emptyState(),
      geofence: circle,
    });
    const reversed = { ...polygon, points: [...polygon.points].reverse() };
    await saveGeofence(reversed).expect(200, {
      ...emptyState(),
      geofence: reversed,
    });
    await readGeofence().expect(200, { ...emptyState(), geofence: reversed });
    await readGeofence(childB, cookieB).expect(200, emptyState(childB));
    const count = app
      .get(SqliteDatabase)
      .connection.prepare(
        'SELECT COUNT(*) AS count FROM child_geofences WHERE child_profile_id = ?',
      )
      .get(childA);
    expect(count).toEqual({ count: 1 });
  });

  it('rejects invalid four-point geometry and preserves the monitored shape and alert', async () => {
    await pair();
    await saveGeofence().expect(200);
    await sendPosition('outside-before-invalid-edit', 0).expect(204);
    const enabled = await setMonitoring(true).expect(200);
    const saved = {
      ...monitored('OUTSIDE'),
      activeAlert: expectAlert(enabled.body, 0),
    };
    const invalid: [string, object][] = [
      [
        'crossing with nonzero signed area',
        polygonAt([0, 0], [4, 4], [0, 4], [2, 0]),
      ],
      [
        'touching and overlapping edges',
        polygonAt([0, 0], [4, 0], [4, 4], [2, 0]),
      ],
      ['zero area', polygonAt([0, 0], [1, 0], [2, 0], [3, 0])],
      ['repeated point', polygonAt([0, 0], [4, 0], [4, 4], [0, 0])],
      [
        'repeated antimeridian point',
        polygonAt([180, 0], [-179, 0], [-179, 4], [-180, 0]),
      ],
      ['ambiguous edge', polygonAt([0, 0], [180, 0], [170, 4], [0, 4])],
      ['full winding', polygonAt([0, 0], [100, 0], [-160, 4], [-60, 4])],
      ['polar vertex', polygonAt([0, 90], [4, 0], [4, 4], [0, 4])],
      ['out-of-range longitude', polygonAt([0, 0], [181, 0], [4, 4], [0, 4])],
      ['missing point', { ...polygon, points: polygon.points.slice(1) }],
      [
        'explicit closing point',
        { ...polygon, points: [...polygon.points, polygon.points[0]] },
      ],
      ['extra shape field', { ...polygon, radiusMeters: 100 }],
      [
        'extra coordinate field',
        {
          ...polygon,
          points: polygon.points.map((point) => ({ ...point, alt: 10 })),
        },
      ],
      [
        'numeric string',
        {
          ...polygon,
          points: polygon.points.map((point) => ({
            ...point,
            lat: String(point.lat),
          })),
        },
      ],
    ];
    for (const [label, body] of invalid) {
      const rejected = await saveGeofence(body);
      expect(rejected.status, label).toBe(400);
      expect(rejected.body).toEqual({
        statusCode: 400,
        message: 'Bad Request',
      });
      await readGeofence().expect(200, saved);
    }
    await client()
      .put(geofencePath())
      .set('Cookie', cookieA)
      .type('json')
      .send(JSON.stringify(polygon).replace('"lat":-0.0001', '"lat":1e309'))
      .expect(400);
    await readGeofence().expect(200, saved);
  });

  it.each([
    {
      name: 'decimal diagonal, vertices, and both sides of an edge',
      shape: polygonAt(
        [106.6, 10.7],
        [106.7, 10.8],
        [106.7, 10.9],
        [106.6, 10.9],
      ),
      cases: [
        [106.65, 10.8, 'INSIDE'],
        [106.65, 10.75, 'INSIDE'],
        [106.7, 10.8, 'INSIDE'],
        [106.65, 10.749999999999998, 'OUTSIDE'],
        [106.65, 10.750000000000002, 'INSIDE'],
      ],
    },
    {
      name: 'concave boundary',
      shape: polygonAt([0, 0], [6, 0], [2, 2], [0, 6]),
      cases: [
        [3, 1, 'INSIDE'],
        [3, 3, 'OUTSIDE'],
        [2, 2, 'INSIDE'],
      ],
    },
    {
      name: 'straight-through middle vertex',
      shape: polygonAt([0, 0], [2, 0], [4, 0], [0, 4]),
      cases: [
        [1, 1, 'INSIDE'],
        [2, 0, 'INSIDE'],
        [-1, 0, 'OUTSIDE'],
      ],
    },
    {
      name: 'antimeridian boundary',
      shape: polygonAt([179.9, 10], [-179.9, 10], [-179.9, 11], [179.9, 11]),
      cases: [
        [179.95, 10.5, 'INSIDE'],
        [-179.95, 10.5, 'INSIDE'],
        [180, 10, 'INSIDE'],
        [-180, 10, 'INSIDE'],
        [0, 10.5, 'OUTSIDE'],
        [-179.89999999999998, 10.5, 'OUTSIDE'],
      ],
    },
    {
      name: 'unwrapped interval wider than half a turn',
      shape: polygonAt([0, 0], [120, 1], [-120, 0], [120, -1]),
      cases: [
        [-170, 0, 'INSIDE'],
        [-60, 0, 'OUTSIDE'],
      ],
    },
    {
      name: 'positive area at the smallest decimal scale',
      shape: polygonAt([0, 0], [1e-323, 0], [1e-323, 1e-323], [0, 1e-323]),
      cases: [
        [5e-324, 5e-324, 'INSIDE'],
        [1.5e-323, 5e-324, 'OUTSIDE'],
      ],
    },
  ] as const)('classifies GPS against a $name', async ({ shape, cases }) => {
    await pair();
    await saveGeofence(shape).expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN', shape));

    for (const [index, [lon, lat, result]] of cases.entries()) {
      await sendPosition(`classification-${index}`, index * 6_000, {
        lat,
        lon,
      }).expect(204);
      const state = await readGeofence().expect(200);
      expect(state.body.result, `at ${lat}, ${lon}`).toBe(result);
      expect(state.body.geofence).toEqual(shape);
      if (result === 'INSIDE') expect(state.body.activeAlert).toBeNull();
    }
  });

  it('reevaluates both directions of an active shape replacement using the latest position', async () => {
    await pair();
    await saveGeofence(circle).expect(200);
    await sendPosition('active-replacement-outside', 0).expect(204);
    const enabled = await setMonitoring(true).expect(200);
    const alert = expectAlert(enabled.body, 0);
    vi.setSystemTime(start + 5_000);
    await saveGeofence(polygon).expect(200, {
      ...monitored('OUTSIDE', polygon, 1),
      activeAlert: alert,
    });
    const expanded = polygonAt(
      [-0.0001, -0.0001],
      [0.0003, -0.0001],
      [0.0003, 0.0001],
      [-0.0001, 0.0001],
    );
    await saveGeofence(expanded).expect(200, monitored('INSIDE', expanded, 1));
    const replaced = await saveGeofence(circle).expect(200);
    const next = expectAlert(replaced.body, 0, outside, circle, 1);
    expect(next.id).not.toBe(alert.id);
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE', circle, 1),
      activeAlert: next,
    });
  });

  it('keeps monitoring enabled during a shape replacement without a GPS position', async () => {
    await saveGeofence(circle).expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    await saveGeofence(polygon).expect(200, monitored('UNKNOWN', polygon));
    await saveGeofence(circle).expect(200, monitored('UNKNOWN'));
  });

  it.each(['OUTSIDE', 'INSIDE'] as const)(
    'holds an outside episode when replacing with stale GPS and recovers on %s',
    async (recovery) => {
      await pair();
      await saveGeofence(circle).expect(200);
      await sendPosition('last-circle-position', 0).expect(204);
      const enabled = await setMonitoring(true).expect(200);
      const previous = expectAlert(enabled.body, 0);
      vi.setSystemTime(start + 5_001);
      await readGeofence().expect(200, monitored('UNKNOWN'));
      await saveGeofence(polygon).expect(200, monitored('UNKNOWN', polygon));
      await readGeofence().expect(200, monitored('UNKNOWN', polygon));

      if (recovery === 'OUTSIDE') {
        await sendPosition('replacement-still-outside', 6_000, {
          lat: 0,
          lon: 0.0003,
        }).expect(204);
        await readGeofence().expect(200, {
          ...monitored('OUTSIDE', polygon),
          activeAlert: previous,
        });
      } else {
        await sendPosition('replacement-inside', 6_000, inside).expect(204);
        await readGeofence().expect(200, monitored('INSIDE', polygon));
        await sendPosition('exit-after-recovery', 7_000).expect(204);
        const later = await readGeofence().expect(200);
        expect(expectAlert(later.body, 7_000, outside, polygon).id).not.toBe(
          previous.id,
        );
      }
    },
  );

  it('reports UNKNOWN on equivalent polygon saves after GPS expires', async () => {
    const original = polygonAt([179, 0], [180, 0], [-179, 0], [179, 2]);
    await pair();
    await saveGeofence(original).expect(200);
    await sendPosition('outside-before-equivalent-save', 0).expect(204);
    const enabled = await setMonitoring(true).expect(200);
    expectAlert(enabled.body, 0, outside, original);
    vi.setSystemTime(start + 5_001);

    for (const equivalent of [
      original,
      polygonAt([180, 0], [-179, 0], [179, 2], [179, 0]),
      polygonAt([-179, 0], [180, 0], [179, 0], [179, 2]),
      polygonAt([-179, 0], [-180, 0], [179, 0], [179, 2]),
      polygonAt([179, 2], [-179, 0], [-179.5, 0], [179, 0]),
    ]) {
      const state = monitored('UNKNOWN', equivalent);
      await saveGeofence(equivalent).expect(200, state);
      await readGeofence().expect(200, state);
    }
  });

  it('reevaluates when the same corners bound different unwrapped polygons', async () => {
    const original = polygonAt([0, 0], [-120, 0], [120, 0], [-120, 1]);
    const changed = polygonAt([0, 0], [120, 0], [0, 0.5], [-120, 1]);
    await pair();
    await saveGeofence(original).expect(200);
    await sendPosition('before-different-unwrapped-boundary', 0, {
      lon: -120,
      lat: 0.5,
    }).expect(204);
    await setMonitoring(true).expect(200, monitored('INSIDE', original));
    vi.setSystemTime(start + 5_001);
    await saveGeofence(changed).expect(200, monitored('UNKNOWN', changed));
  });

  it('tracks separate polygon outside episodes through boundary reentry and disabling', async () => {
    await pair();
    await saveGeofence(polygon).expect(200);
    await sendPosition('outside-before-polygon-enable', 0).expect(204);
    const enabled = await setMonitoring(true).expect(200);
    const first = expectAlert(enabled.body, 0, outside, polygon);

    const laterOutside = { lat: 0, lon: 0.0003 };
    await sendPosition('still-outside-polygon', 1_000, laterOutside).expect(
      204,
    );
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE', polygon),
      activeAlert: first,
    });
    await readLocation().expect(200, {
      childId: childA,
      location: { ...laterOutside, updatedAt: cloudTime(1_000) },
      locationStatus: 'FRESH',
      freshForMs: 5001,
    });
    await sendPosition('returns-at-polygon-edge', 2_000, {
      lat: 0,
      lon: 0.0001,
    }).expect(204);
    await readGeofence().expect(200, monitored('INSIDE', polygon));

    await sendPosition('exits-polygon-again', 3_000).expect(204);
    const exited = await readGeofence().expect(200);
    const second = expectAlert(exited.body, 3_000, outside, polygon);
    expect(second.id).not.toBe(first.id);
    const disabled = { ...emptyState(), geofence: polygon };
    await setMonitoring(false).expect(200, disabled);
    await sendPosition('outside-disabled-polygon', 4_000, laterOutside).expect(
      204,
    );
    await readGeofence().expect(200, disabled);
    const reenabled = await setMonitoring(true).expect(200);
    const third = expectAlert(reenabled.body, 4_000, laterOutside, polygon);
    expect(third.id).not.toBe(second.id);
  });

  it('rolls back an active polygon replacement if its alert cannot be written', async () => {
    await pair();
    await sendPosition(
      'inside-before-failed-shape-replacement',
      0,
      inside,
    ).expect(204);
    await saveGeofence(circle).expect(200);
    await setMonitoring(true).expect(200, monitored('INSIDE'));

    const replacement = polygonAt([1, 1], [2, 1], [2, 2], [1, 2]);
    const { connection } = app.get(SqliteDatabase);
    connection.exec(`CREATE TEMP TRIGGER block_alert BEFORE INSERT ON child_open_geofence_alerts
                     BEGIN SELECT RAISE(ABORT, 'test alert write failure'); END;`);
    try {
      await saveGeofence(replacement).expect(500, {
        statusCode: 500,
        message: 'Internal Server Error',
      });
      await readGeofence().expect(200, monitored('INSIDE'));
    } finally {
      connection.exec('DROP TRIGGER block_alert');
    }

    const saved = await saveGeofence(replacement).expect(200);
    const alert = expectAlert(saved.body, 0, inside, replacement);
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE', replacement),
      activeAlert: alert,
    });
  });

  it('rejects invalid circles and keeps the saved area', async () => {
    const saved = { ...emptyState(), geofence: circle };
    await saveGeofence().expect(200, saved);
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
      await saveGeofence(body).expect(400, {
        statusCode: 400,
        message: 'Bad Request',
      });
      await readGeofence().expect(200, saved);
    }
    const json = JSON.stringify(circle);
    for (const payload of [
      json.replace('"radiusMeters":10', '"radiusMeters":1e309'),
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

  it.each([
    { shape: circle, edit: { ...circle, radiusMeters: 4 } },
    {
      shape: polygon,
      edit: { ...polygon, points: [...polygon.points].reverse() },
    },
  ])(
    'protects a saved $shape.type from other parents and unusable sessions',
    async ({ shape, edit }) => {
      const saved = { ...emptyState(), geofence: shape };
      await saveGeofence(shape).expect(200, saved);

      for (const childId of [childA, 'unknown-profile']) {
        await readGeofence(childId, cookieB).expect(404, notFound);
        await saveGeofence(edit, childId, cookieB).expect(404, notFound);
        await setMonitoring(true, childId, cookieB).expect(404, notFound);
        await readGeofence().expect(200, saved);
      }
      await client().get(geofencePath()).expect(401);
      await client().put(geofencePath()).send(edit).expect(401);
      await client()
        .put(`${geofencePath()}/monitoring`)
        .send({ enabled: true })
        .expect(401);
      await readGeofence().expect(200, saved);

      await saveGeofence(edit)
        .set('Origin', 'https://other.example.test')
        .expect(403);
      await setMonitoring(true)
        .set('Origin', 'https://other.example.test')
        .expect(403);
      await readGeofence().expect(200, saved);

      const revoked = await signIn(parentA);
      await client().post('/auth/logout').set('Cookie', revoked).expect(204);
      await readGeofence(childA, revoked).expect(401);
      await saveGeofence(edit, childA, revoked).expect(401);
      await setMonitoring(true, childA, revoked).expect(401);
      await readGeofence().expect(200, saved);

      vi.setSystemTime(start + 8 * 60 * 60 * 1_000);
      await readGeofence().expect(401);
      await saveGeofence(edit).expect(401);
      await setMonitoring(true).expect(401);
      cookieA = await signIn(parentA);
      await readGeofence().expect(200, saved);
    },
  );

  it('requires a saved circle to enable and returns UNKNOWN without usable GPS', async () => {
    await setMonitoring(false).expect(200, emptyState());
    await setMonitoring(true).expect(409, {
      statusCode: 409,
      message: 'Conflict',
    });
    await readGeofence().expect(200, emptyState());
    await saveGeofence().expect(200);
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
    await saveGeofence().expect(200, disabled);
    await sendPosition('outside-while-disabled', 0).expect(204);
    await readGeofence().expect(200, disabled);

    vi.setSystemTime(start + 5_000);
    const enabled = await setMonitoring(true)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    const alert = expectAlert(enabled.body, 0, outside, circle, 1);
    vi.setSystemTime(start + 5_001);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    await setMonitoring(false).expect(200, disabled);
    await setMonitoring(false).expect(200, disabled);

    await sendPosition('next-outside-while-disabled', 6_000).expect(204);
    await readLocation().expect(200, {
      childId: childA,
      location: { ...outside, updatedAt: cloudTime(6_000) },
      locationStatus: 'FRESH',
      freshForMs: 5001,
    });
    await readGeofence().expect(200, disabled);
    const reenabled = await setMonitoring(true).expect(200);
    const next = expectAlert(reenabled.body, 6_000);
    expect(next.id).not.toBe(alert.id);
  });

  it('reports how long a current INSIDE or OUTSIDE result stays current on every snapshot route', async () => {
    const freshFor = (response: {
      body: { result: unknown; freshForMs: unknown };
    }) => [response.body.result, response.body.freshForMs];
    await pair();
    expect(freshFor(await saveGeofence().expect(200))).toEqual([null, null]);
    await sendPosition('inside', 0, inside).expect(204);
    expect(freshFor(await setMonitoring(true).expect(200))).toEqual([
      'INSIDE',
      5001,
    ]);
    vi.setSystemTime(start + 4_999);
    expect(freshFor(await readGeofence().expect(200))).toEqual(['INSIDE', 2]);
    vi.setSystemTime(start + 5_000);
    expect(freshFor(await saveGeofence(polygon).expect(200))).toEqual([
      'INSIDE',
      1,
    ]);
    vi.setSystemTime(start + 5_001);
    expect(freshFor(await readGeofence().expect(200))).toEqual([
      'UNKNOWN',
      null,
    ]);

    await sendPosition('outside', 6_000).expect(204);
    vi.setSystemTime(start + 8_000);
    expect(freshFor(await readGeofence().expect(200))).toEqual([
      'OUTSIDE',
      3001,
    ]);
    expect(freshFor(await setMonitoring(true).expect(200))).toEqual([
      'OUTSIDE',
      3001,
    ]);
    expect(freshFor(await setMonitoring(false).expect(200))).toEqual([
      null,
      null,
    ]);
  });

  it('classifies an interior point and a point on the circle boundary on activation', async () => {
    const equatorialCircle = { ...circle, radiusMeters: 111_195.0802335329 };
    await pair();
    await saveGeofence(equatorialCircle).expect(200);
    await sendPosition('inside-before-enable', 0, inside).expect(204);
    await setMonitoring(true).expect(
      200,
      monitored('INSIDE', equatorialCircle),
    );
    await setMonitoring(false).expect(200);
    await sendPosition('boundary-before-enable', 6_000, {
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
    await saveGeofence(nearAntimeridian).expect(200);
    await sendPosition('across-antimeridian', 0, point).expect(204);
    const enabled = await setMonitoring(true).expect(200);
    expectAlert(enabled.body, 0, point, nearAntimeridian);
  });

  it('protects monitoring writes with the owner session and strict JSON validation', async () => {
    const disabled = { ...emptyState(), geofence: circle };
    const route = `${geofencePath()}/monitoring`;
    await saveGeofence().expect(200, disabled);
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
    await saveGeofence().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));

    await sendPosition('first-exit', 1_000).expect(204, '');
    const first = await readGeofence().expect(200);
    const alert = expectAlert(first.body, 1_000);
    await readGeofence(childA, cookieB).expect(404, notFound);

    const nextOutside = { lat: 0, lon: 0.0003 };
    await sendPosition('still-outside', 2_000, nextOutside).expect(204, '');
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE'),
      activeAlert: alert,
    });
    await readLocation().expect(200, {
      childId: childA,
      location: { ...nextOutside, updatedAt: cloudTime(2_000) },
      locationStatus: 'FRESH',
      freshForMs: 5001,
    });

    await sendPosition('reentry', 3_000, inside).expect(204, '');
    await readGeofence().expect(200, monitored('INSIDE'));
    await sendPosition('next-exit', 4_000, nextOutside).expect(204, '');
    const second = await readGeofence().expect(200);
    const next = expectAlert(second.body, 4_000, nextOutside);
    expect(next.id).not.toBe(alert.id);
  });

  it.each([circle, polygon])(
    'expires $type monitoring by Cloud update time and recovers the outside episode',
    async (shape) => {
      await pair();
      await saveGeofence(shape).expect(200);
      await setMonitoring(true).expect(200, monitored('UNKNOWN', shape));

      vi.setSystemTime(start + 2_000);
      await client()
        .post(webhookPath)
        .send(gpsReport('initial-exit', 0))
        .expect(204);
      const first = await readGeofence().expect(200);
      const alert = expectAlert(first.body, 0, outside, shape, 3001);

      vi.setSystemTime(start + 5_000);
      await readGeofence().expect(200, {
        ...monitored('OUTSIDE', shape, 1),
        activeAlert: alert,
      });

      vi.setSystemTime(start + 5_001);
      await readGeofence().expect(200, monitored('UNKNOWN', shape));
      await setMonitoring(true).expect(200, monitored('UNKNOWN', shape));
      await saveGeofence(shape).expect(200, monitored('UNKNOWN', shape));

      await app.close();
      await startApp();
      await readGeofence().expect(200, monitored('UNKNOWN', shape));

      await sendPosition('back-outside', 6_000, { lat: 0, lon: 0.0003 }).expect(
        204,
      );
      await readGeofence().expect(200, {
        ...monitored('OUTSIDE', shape),
        activeAlert: alert,
      });
      await sendPosition('back-inside', 7_000, inside).expect(204);
      await readGeofence().expect(200, monitored('INSIDE', shape));

      vi.setSystemTime(start + 12_001);
      await readGeofence().expect(200, monitored('UNKNOWN', shape));
      await sendPosition('next-exit', 13_000).expect(204);
      const next = await readGeofence().expect(200);
      expect(expectAlert(next.body, 13_000, outside, shape).id).not.toBe(
        alert.id,
      );
    },
  );

  it.each([circle, polygon])(
    'preserves a $type alert when a report fails admission or does not advance GPS',
    async (shape) => {
      await pair();
      await saveGeofence(shape).expect(200);
      await setMonitoring(true).expect(200, monitored('UNKNOWN', shape));
      await sendPosition('accepted-exit', 2_000).expect(204);
      const first = await readGeofence().expect(200);
      const activeAlert = expectAlert(first.body, 2_000, outside, shape);
      const state = (freshForMs: number) => ({
        ...monitored('OUTSIDE', shape, freshForMs),
        activeAlert,
      });

      vi.setSystemTime(start + 3_000);
      const newerInside = gpsReport('newer-inside', 3_000, inside);
      await client().post(`${webhookPath}wrong`).send(newerInside).expect(404);
      await readGeofence().expect(200, state(4001));
      await client()
        .post(webhookPath)
        .send({ ...newerInside, thing_id: 'different-thing' })
        .expect(403);
      await readGeofence().expect(200, state(4001));
      await client()
        .post(webhookPath)
        .send(gpsReport('invalid-coordinates', 3_000, { lat: 92, lon: 0 }))
        .expect(400);
      await readGeofence().expect(200, state(4001));

      for (const report of [
        gpsReport('accepted-exit', 3_000, inside),
        gpsReport('equal-time-inside', 2_000, inside),
        gpsReport('older-inside', 1_000, inside),
      ]) {
        await client().post(webhookPath).send(report).expect(204, '');
        await readGeofence().expect(200, state(4001));
      }
      vi.setSystemTime(start + 7_000);
      await readGeofence().expect(200, state(1));
      vi.setSystemTime(start + 7_001);
      await readGeofence().expect(200, monitored('UNKNOWN', shape));

      await client()
        .post(webhookPath)
        .send(gpsReport('accepted-exit', 7_001, inside))
        .expect(204, '');
      await readGeofence().expect(200, monitored('UNKNOWN', shape));
      await client()
        .post(webhookPath)
        .send(
          gpsReport('bad-position-after-expiry', 7_001, { lat: 92, lon: 0 }),
        )
        .expect(400);
      await readGeofence().expect(200, monitored('UNKNOWN', shape));

      vi.setSystemTime(start + 9_000);
      await client().post(webhookPath).send(newerInside).expect(400);
      await readGeofence().expect(200, monitored('UNKNOWN', shape));
      await sendPosition('fresh-reentry', 9_000, inside).expect(204);
      await readGeofence().expect(200, monitored('INSIDE', shape));
    },
  );

  it('evaluates changed active geometry immediately and leaves an identical save alone', async () => {
    await pair();
    await saveGeofence().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    await sendPosition('exit-before-edit', 0).expect(204);
    const first = await readGeofence().expect(200);
    const alert = expectAlert(first.body, 0);
    const narrowed = { ...circle, radiusMeters: 6 };

    vi.setSystemTime(start + 5_000);
    const narrowedState = {
      ...monitored('OUTSIDE', narrowed, 1),
      activeAlert: alert,
    };
    await saveGeofence(narrowed).expect(200, narrowedState);
    await readGeofence().expect(200, narrowedState);
    vi.setSystemTime(start + 5_001);
    await saveGeofence(narrowed).expect(200, monitored('UNKNOWN', narrowed));

    await sendPosition('still-outside-before-edit', 6_000).expect(204);
    const moved = { ...narrowed, center: outside };
    await saveGeofence(moved).expect(200, monitored('INSIDE', moved));
    const movedBack = await saveGeofence(narrowed).expect(200);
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
      await saveGeofence(original).expect(200);
      await sendPosition('outside-before-equivalent-edit', 0).expect(204);
      const enabled = await setMonitoring(true).expect(200);
      const alert = expectAlert(enabled.body, 0, outside, original);

      const equivalent = { ...circle, center: equivalentCenter };
      const state = { ...monitored('OUTSIDE', equivalent), activeAlert: alert };
      await saveGeofence(equivalent).expect(200, state);
      await readGeofence().expect(200, state);

      vi.setSystemTime(start + 5_001);
      await saveGeofence(equivalent).expect(
        200,
        monitored('UNKNOWN', equivalent),
      );
    },
  );

  it.each(['OUTSIDE', 'INSIDE'] as const)(
    'hides the banner on an active edit with old GPS and handles a new %s report',
    async (recovery) => {
      await pair();
      await saveGeofence().expect(200);
      await setMonitoring(true).expect(200, monitored('UNKNOWN'));
      await sendPosition('exit-before-stale-edit', 0).expect(204);
      const first = await readGeofence().expect(200);
      const alert = expectAlert(first.body, 0);

      vi.setSystemTime(start + 5_001);
      const edited = { ...circle, radiusMeters: 5 };
      await saveGeofence(edited).expect(200, monitored('UNKNOWN', edited));
      await readGeofence().expect(200, monitored('UNKNOWN', edited));

      if (recovery === 'OUTSIDE') {
        await sendPosition('outside-after-stale-edit', 6_000, {
          lat: 0,
          lon: 0.0003,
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
    await saveGeofence().expect(200);
    await setMonitoring(true).expect(200, monitored('UNKNOWN'));
    const edited = { ...circle, radiusMeters: 5 };
    await saveGeofence(edited).expect(200, monitored('UNKNOWN', edited));
    await readGeofence().expect(200, monitored('UNKNOWN', edited));
  });

  it('upgrades v5 data and preserves the open episode across restart', async () => {
    await pair();
    await sendPosition('outside-in-v5', 0).expect(204);
    await app.close();
    const database = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    try {
      database.exec(`${removeWarningPositions}${removeFallbackEmails}${removeTwoStepVerification}
                     ALTER TABLE child_latest_locations DROP COLUMN after_gps_jump;
                     DROP TABLE notification_deliveries;
                     DROP TABLE watchdog_heartbeats;
                     DROP TABLE monitoring_warnings;
                     DROP TABLE alert_notifications;
                     DROP TABLE push_subscriptions;
                     DROP TABLE audit_records;
                     DROP TABLE child_open_geofence_alerts;
                     DROP TABLE child_geofences;
                     PRAGMA user_version = 5;`);
    } finally {
      database.close();
    }

    await startApp();
    await readLocation().expect(200, {
      childId: childA,
      location: { ...outside, updatedAt: cloudTime(0) },
      locationStatus: 'FRESH',
      freshForMs: 5001,
    });
    await readGeofence().expect(200, emptyState());
    await saveGeofence().expect(200, { ...emptyState(), geofence: circle });
    const enabled = await setMonitoring(true).expect(200);
    const alert = expectAlert(enabled.body, 0);

    await app.close();
    await startApp();
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE'),
      activeAlert: alert,
    });
    vi.setSystemTime(start + 5_001);
    const edited = { ...circle, radiusMeters: 5 };
    await saveGeofence(edited).expect(200, monitored('UNKNOWN', edited));

    await app.close();
    await startApp();
    await readGeofence().expect(200, monitored('UNKNOWN', edited));
    await sendPosition('outside-after-restart', 6_000).expect(204);
    await readGeofence().expect(200, {
      ...monitored('OUTSIDE', edited),
      activeAlert: alert,
    });
  });

  it.each([null, 'INSIDE', 'OUTSIDE', 'UNKNOWN'] as const)(
    'upgrades a v6 circle with result %s and preserves the saved snapshot',
    async (result) => {
      const wasUnknown = result === 'UNKNOWN';
      await pair();
      await saveGeofence().expect(200);
      const position = result === 'INSIDE' ? inside : outside;
      await sendPosition('before-upgrade', 0, position).expect(204);
      let heldAlert: ReturnType<typeof expectAlert> | null = null;
      if (result !== null) {
        const enabled = await setMonitoring(true).expect(200);
        if (wasUnknown) {
          heldAlert = expectAlert(enabled.body, 0);
          vi.setSystemTime(start + 5_001);
          await saveGeofence({ ...circle, radiusMeters: 6 }).expect(200);
        }
      }
      const before = await readGeofence().expect(200);
      expect(before.body.result).toBe(result);
      await app.close();

      const database = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
      try {
        database.exec(
          readFileSync(
            join(import.meta.dirname, 'fixtures', 'geofence-v6.sql'),
            'utf8',
          ),
        );
      } finally {
        database.close();
      }

      vi.setSystemTime(start + (wasUnknown ? 6_000 : 5_000));
      await startApp();
      await readLocation().expect(200, {
        childId: childA,
        location: { ...position, updatedAt: cloudTime(0) },
        locationStatus: wasUnknown ? 'LAST_KNOWN' : 'FRESH',
        freshForMs: wasUnknown ? null : 1,
      });
      await readGeofence().expect(200, {
        ...before.body,
        freshForMs: before.body.freshForMs === null ? null : 1,
      });
      const { connection } = app.get(SqliteDatabase);
      const upgraded = connection.prepare('PRAGMA user_version').get();
      expect(upgraded).toEqual({ user_version: 17 });
      const migratedGeofence = connection
        .prepare(
          'SELECT result FROM child_geofences WHERE child_profile_id = ?',
        )
        .get(childA);
      expect(migratedGeofence).toEqual({ result });
      await app.close();
      vi.setSystemTime(start + 6_000);
      await startApp();
      await readGeofence().expect(200, {
        ...before.body,
        result: result === null ? null : 'UNKNOWN',
        freshForMs: null,
        activeAlert: null,
      });

      if (heldAlert) {
        await sendPosition('outside-after-upgrade', 7_000).expect(204);
        await readGeofence().expect(200, {
          ...monitored('OUTSIDE', { ...circle, radiusMeters: 6 }),
          activeAlert: heldAlert,
        });
      }
    },
  );

  it.each([circle, polygon])(
    'keeps the newest GPS and one $type alert when outside deliveries race',
    async (shape) => {
      await app.listen(0, '127.0.0.1');
      await pair();
      await saveGeofence(shape).expect(200);
      await setMonitoring(true).expect(200, monitored('UNKNOWN', shape));
      const newerPoint = { lat: 0, lon: 0.0003 };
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
        locationStatus: 'FRESH',
        freshForMs: 5001,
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
          ? expectAlert(state.body, 1_000, outside, shape)
          : expectAlert(state.body, 2_000, newerPoint, shape);
      await sendPosition('race-follow-up', 3_000).expect(204);
      await readGeofence().expect(200, {
        ...monitored('OUTSIDE', shape),
        activeAlert: alert,
      });
    },
  );

  it.each([circle, polygon])(
    'rolls back the position and event reservation when the $type alert write fails',
    async (shape) => {
      await pair();
      await sendPosition('starting-inside', 0, inside).expect(204);
      await saveGeofence(shape).expect(200);
      await setMonitoring(true).expect(200, monitored('INSIDE', shape));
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
          locationStatus: 'FRESH',
          freshForMs: 4001,
        });
        await readGeofence().expect(200, monitored('INSIDE', shape, 4001));
      } finally {
        connection.exec('DROP TRIGGER block_alert');
      }

      await sendPosition('exit-to-retry', 1_000).expect(204, '');
      await readLocation().expect(200, {
        childId: childA,
        location: { ...outside, updatedAt: cloudTime(1_000) },
        locationStatus: 'FRESH',
        freshForMs: 5001,
      });
      const recovered = await readGeofence().expect(200);
      expectAlert(recovered.body, 1_000, outside, shape);
    },
  );
  describe.each([
    ['primary', PrimaryGeofenceChecker],
    ['secondary', SecondaryGeofenceChecker],
  ] as const)('when the %s geofence checker fails', (_name, Checker) => {
    function faultChecker(
      fault: (real: GeofenceChecker['contains']) => GeofenceChecker['contains'],
    ) {
      const checker = app.get(Checker);
      const real = checker.contains.bind(checker);
      return vi.spyOn(checker, 'contains').mockImplementation(fault(real));
    }

    function disagree() {
      return faultChecker(
        (real) => (geofence, position) => !real(geofence, position),
      );
    }

    it('reports UNKNOWN without an alert on activation, GPS, and geometry changes', async () => {
      const laterOutside = { lat: 0, lon: 0.0003 };
      await pair();
      await saveGeofence(circle).expect(200);
      await sendPosition('outside-before-enable', 0).expect(204);
      const warn = vi.spyOn(Logger.prototype, 'warn');
      const fault = disagree();

      await setMonitoring(true).expect(200, monitored('UNKNOWN'));
      expect(warn).toHaveBeenCalledWith(
        `Geofence cross-check DISAGREEMENT between the primary (${
          Checker === PrimaryGeofenceChecker ? 'INSIDE' : 'OUTSIDE'
        }) and secondary (${
          Checker === PrimaryGeofenceChecker ? 'OUTSIDE' : 'INSIDE'
        }) checkers for child ${childA}.`,
      );
      await sendPosition('inside-while-disagreeing', 1_000, inside).expect(204);
      await readGeofence().expect(200, monitored('UNKNOWN'));
      await saveGeofence(polygon).expect(200, monitored('UNKNOWN', polygon));
      await sendPosition('outside-while-disagreeing', 2_000).expect(204);
      await readGeofence().expect(200, monitored('UNKNOWN', polygon));

      fault.mockRestore();
      await sendPosition('agreed-outside', 3_000, laterOutside).expect(204);
      const agreed = await readGeofence().expect(200);
      expectAlert(agreed.body, 3_000, laterOutside, polygon);
    });

    it.each([
      [
        'throws',
        () => () => {
          throw new Error('injected checker fault');
        },
        'EXCEPTION',
      ],
      [
        'returns a non-boolean answer',
        () => () => 'INSIDE' as unknown as boolean,
        'EXCEPTION',
      ],
      [
        'answers after its 100 ms budget',
        (real: GeofenceChecker['contains']) =>
          (geofence: Geofence, position: CheckedPosition) => {
            vi.setSystemTime(Date.now() + 101);
            return real(geofence, position);
          },
        'TIMEOUT',
      ],
    ] as const)(
      'reports UNKNOWN without an alert when the checker %s',
      async (_fault, fault, kind) => {
        const warn = vi.spyOn(Logger.prototype, 'warn');
        await pair();
        await saveGeofence(circle).expect(200);
        await sendPosition('inside-before-enable', 0, inside).expect(204);
        const injected = faultChecker(fault);

        await setMonitoring(true).expect(200, monitored('UNKNOWN'));
        await sendPosition('outside-while-faulty', 1_000).expect(204);
        await readGeofence().expect(200, monitored('UNKNOWN'));
        await saveGeofence(polygon).expect(200, monitored('UNKNOWN', polygon));
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(childA));
        const logged = warn.mock.calls.map(([message]) => String(message));
        expect(logged.some((message) => message.includes(kind))).toBe(true);
        expect(
          logged.some((message) => /0\.0[0-9]|lat|lon/.test(message)),
        ).toBe(false);

        injected.mockRestore();
        await sendPosition('agreed-inside', 2_000, inside).expect(204);
        await readGeofence().expect(200, monitored('INSIDE', polygon));
      },
    );

    it('holds an open outside episode through a disagreement', async () => {
      await pair();
      await saveGeofence(circle).expect(200);
      await sendPosition('first-exit', 0).expect(204);
      const enabled = await setMonitoring(true).expect(200);
      const alert = expectAlert(enabled.body, 0);

      const fault = disagree();
      await sendPosition('outside-while-disagreeing', 1_000).expect(204);
      await readGeofence().expect(200, monitored('UNKNOWN'));
      await sendPosition('inside-while-disagreeing', 2_000, inside).expect(204);
      await readGeofence().expect(200, monitored('UNKNOWN'));

      fault.mockRestore();
      await sendPosition('agreed-outside', 3_000).expect(204);
      await readGeofence().expect(200, {
        ...monitored('OUTSIDE'),
        activeAlert: alert,
      });
      await sendPosition('agreed-inside', 4_000, inside).expect(204);
      await readGeofence().expect(200, monitored('INSIDE'));
      await sendPosition('next-exit', 5_000).expect(204);
      const next = await readGeofence().expect(200);
      expect(expectAlert(next.body, 5_000).id).not.toBe(alert.id);
    });

    it('accepts an answer that arrives exactly at the 100 ms budget', async () => {
      await pair();
      await saveGeofence(circle).expect(200);
      await sendPosition('inside-before-enable', 0, inside).expect(204);
      faultChecker((real) => (geofence, position) => {
        vi.setSystemTime(Date.now() + 100);
        return real(geofence, position);
      });

      await setMonitoring(true).expect(200, monitored('INSIDE', circle, 4901));
    });
  });
});
