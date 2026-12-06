import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { readSessionCookie } from './parent-session-cookie.js';

type Point = { lat: number; lon: number };

const parent = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const otherParent = { ...parent, email: 'parent-b@example.test' };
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
const metersPerDegreeLatitude = 111_195;
const center: Point = { lat: 10.77, lon: 106.66 };
const circle = { type: 'CIRCLE', center, radiusMeters: 100 };

function north(meters: number): Point {
  return {
    lat: Number((center.lat + meters / metersPerDegreeLatitude).toFixed(7)),
    lon: center.lon,
  };
}

function cloudTime(offset: number) {
  return new Date(start + offset).toISOString();
}

describe('GPS jump rejection (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let childId: string;
  let cookie: string;
  let events = 0;

  function client() {
    return request(app.getHttpServer());
  }

  function readGeofence() {
    return client().get(`/children/${childId}/geofence`).set('Cookie', cookie);
  }

  function readLocation() {
    return client().get(`/children/${childId}/location`).set('Cookie', cookie);
  }

  function saveGeofence(body: object = circle) {
    return client()
      .put(`/children/${childId}/geofence`)
      .set('Cookie', cookie)
      .send(body);
  }

  function setMonitoring(enabled: boolean) {
    return client()
      .put(`/children/${childId}/geofence/monitoring`)
      .set('Cookie', cookie)
      .send({ enabled });
  }

  function sendPosition(
    offset: number,
    point: Point,
    eventId = `report-${(events += 1)}`,
  ) {
    vi.setSystemTime(start + offset);
    return client()
      .post(webhookPath)
      .send({
        ...fixture,
        event_id: eventId,
        values: fixture.values.map((entry) =>
          entry.name === 'Gps'
            ? { ...entry, value: point, updated_at: cloudTime(offset) }
            : entry,
        ),
      });
  }

  async function expectLocation(
    point: Point,
    offset: number,
    locationStatus: 'FRESH' | 'LAST_KNOWN',
  ) {
    const { body } = await readLocation().expect(200);
    expect(body).toEqual({
      childId,
      location: { ...point, updatedAt: cloudTime(offset) },
      locationStatus,
      freshForMs: locationStatus === 'FRESH' ? expect.any(Number) : null,
    });
  }

  async function expectResult(result: 'INSIDE' | 'OUTSIDE' | 'UNKNOWN') {
    const { body } = await readGeofence().expect(200);
    expect(body).toMatchObject({ monitoringEnabled: true, result });
    return body as {
      activeAlert: {
        id: string;
        location: Point & { updatedAt: string };
      } | null;
    };
  }

  async function pair() {
    const code = issuePairingCode(app.get(SqliteDatabase), {
      profileId: childId,
      deviceId: fixture.device_id,
      thingId: fixture.thing_id,
    });
    await client()
      .post(`/children/${childId}/pairing`)
      .set('Cookie', cookie)
      .send({ code })
      .expect(201);
  }

  async function monitorFrom(point: Point) {
    await pair();
    await saveGeofence().expect(200);
    await sendPosition(0, point).expect(204);
    await setMonitoring(true).expect(200);
  }

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: ['error'] });
    configureHttp(app);
    await app.init();
  }

  beforeEach(async () => {
    events = 0;
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-gps-jump-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', fixture.device_id);
    vi.setSystemTime(start);
    await startApp();
    await client().post('/auth/register').send(parent).expect(201);
    await client().post('/auth/register').send(otherParent).expect(201);
    [childId] = seedDemoChildren(app.get(SqliteDatabase), [
      parent.email,
      otherParent.email,
    ]);
    const login = await client().post('/auth/login').send(parent).expect(200);
    cookie = readSessionCookie(login).split(';')[0];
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

  it('keeps the previous position as last known and publishes UNKNOWN without an out-of-area alert after a GPS jump', async () => {
    await monitorFrom(north(10));
    await expectResult('INSIDE');

    await sendPosition(1_000, north(2_000)).expect(204, '');

    await expectLocation(north(10), 0, 'LAST_KNOWN');
    const snapshot = await expectResult('UNKNOWN');
    expect(snapshot.activeAlert).toBeNull();
    await client()
      .get('/notifications/alerts')
      .set('Cookie', cookie)
      .expect(200)
      .expect(({ body }) => expect(body).toEqual([]));
  });

  it('rejects a GPS jump that lands inside and keeps the open out-of-area alert for the next plausible outside GPS report', async () => {
    await monitorFrom(north(150));
    const opened = await expectResult('OUTSIDE');
    expect(opened.activeAlert).not.toBeNull();

    await sendPosition(1_000, north(0)).expect(204);
    const held = await expectResult('UNKNOWN');
    expect(held.activeAlert).toBeNull();
    await expectLocation(north(150), 0, 'LAST_KNOWN');

    await sendPosition(2_000, north(160)).expect(204);
    const restored = await expectResult('OUTSIDE');
    expect(restored.activeAlert?.id).toBe(opened.activeAlert?.id);
    await expectLocation(north(160), 2_000, 'FRESH');
  });

  it('accepts the first GPS report after pairing, walking, highway driving and short noisy moves unchanged', async () => {
    await pair();
    await sendPosition(0, north(-5_000)).expect(204);
    await expectLocation(north(-5_000), 0, 'FRESH');

    const route: Array<[offset: number, meters: number]> = [
      [1_000, -4_998.6],
      [2_000, -4_997.2],
      [3_000, -4_964],
      [4_000, -4_931],
      [4_200, -4_885],
      [6_200, -4_787],
    ];
    for (const [offset, meters] of route) {
      await sendPosition(offset, north(meters)).expect(204);
      await expectLocation(north(meters), offset, 'FRESH');
    }
  });

  it('rejects a GPS jump while monitoring is off and still accepts the next plausible GPS report', async () => {
    await pair();
    await sendPosition(0, north(0)).expect(204);
    await sendPosition(2_000, north(104)).expect(204);
    await expectLocation(north(0), 0, 'LAST_KNOWN');
    await sendPosition(2_500, north(60)).expect(204);
    await expectLocation(north(60), 2_500, 'FRESH');
  });

  it('accepts a GPS report unchecked once the last accepted position is older than the freshness window', async () => {
    await monitorFrom(north(10));
    await sendPosition(1_000, north(2_000)).expect(204);
    await sendPosition(5_000, north(2_000)).expect(204);
    await expectResult('UNKNOWN');

    await sendPosition(5_001, north(2_000)).expect(204);
    const outside = await expectResult('OUTSIDE');
    expect(outside.activeAlert?.location).toEqual({
      ...north(2_000),
      updatedAt: cloudTime(5_001),
    });
    await expectLocation(north(2_000), 5_001, 'FRESH');
  });

  it('finds no usable position when monitoring starts or the geofence changes after a GPS jump', async () => {
    await pair();
    await saveGeofence().expect(200);
    await sendPosition(0, north(10)).expect(204);
    await sendPosition(1_000, north(2_000)).expect(204);
    await setMonitoring(true).expect(200);
    await expectResult('UNKNOWN');

    await sendPosition(1_500, north(20)).expect(204);
    await expectResult('INSIDE');
    await sendPosition(2_500, north(3_000)).expect(204);
    await saveGeofence({ ...circle, radiusMeters: 200 }).expect(200);
    await expectResult('UNKNOWN');
  });

  it('logs a GPS jump, ignores its replay and keeps it across restart', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    await monitorFrom(north(10));
    await sendPosition(1_000, north(2_000), 'rejected-jump').expect(204);
    expect(warn.mock.calls.flat()).toContainEqual(
      expect.stringMatching(
        new RegExp(
          `^GPS jump rejected for child ${childId}: implied speed 199\\d m/s\\.$`,
        ),
      ),
    );

    await sendPosition(1_500, north(15), 'rejected-jump').expect(204);
    await expectLocation(north(10), 0, 'LAST_KNOWN');

    await app.close();
    await startApp();
    await expectLocation(north(10), 0, 'LAST_KNOWN');
    await expectResult('UNKNOWN');

    await sendPosition(2_000, north(20)).expect(204);
    await expectLocation(north(20), 2_000, 'FRESH');
    await expectResult('INSIDE');
  });
});
