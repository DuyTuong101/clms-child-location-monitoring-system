import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import { AppModule } from '../src/app.module.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { readSessionCookie } from './parent-session-cookie.js';

const parent = {
  email: 'webhook-owner@example.test',
  password: 'A-fictitious-demo-password',
};
const otherParent = { ...parent, email: 'webhook-other@example.test' };
const device = { deviceId: 'arduino-device-a', thingId: 'arduino-thing-a' };
const webhookToken = 'a'.repeat(64);

describe('Arduino GPS webhook (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let childProfileId: string;
  let parentCookie: string;

  function client() {
    return request(app.getHttpServer());
  }

  function endpoint(token = webhookToken) {
    return `/integrations/arduino/gps/${token}`;
  }

  function gpsPayload(
    eventId: string,
    updatedAt = '2026-01-01T00:00:00.000Z',
    latitude = 12.345678,
    longitude = 98.765432,
  ) {
    return {
      event_id: eventId,
      webhook_id: 'webhook-a',
      device_id: device.deviceId,
      thing_id: device.thingId,
      values: [
        {
          id: 'gps-variable',
          name: 'Gps',
          value: { lat: latitude, lon: longitude },
          persist: true,
          updated_at: updatedAt,
          created_by: device.deviceId,
        },
      ],
    };
  }

  function readLocation() {
    return app
      .get(SqliteDatabase)
      .connection.prepare(
        'SELECT * FROM child_locations WHERE child_profile_id = ?',
      )
      .get(childProfileId) as
      | {
          latitude: number;
          longitude: number;
          gps_updated_at: number;
          event_id: string;
        }
      | undefined;
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-arduino-webhook-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', webhookToken);
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();

    await client().post('/auth/register').send(parent).expect(201);
    await client().post('/auth/register').send(otherParent).expect(201);
    [childProfileId] = seedDemoChildren(app.get(SqliteDatabase), [
      parent.email,
      otherParent.email,
    ]);
    const login = await client().post('/auth/login').send(parent).expect(200);
    parentCookie = readSessionCookie(login).split(';')[0];
    const code = issuePairingCode(app.get(SqliteDatabase), {
      profileId: childProfileId,
      ...device,
    });
    await client()
      .post(`/children/${childProfileId}/pairing`)
      .set('Cookie', parentCookie)
      .send({ code })
      .expect(201);
  });

  afterEach(async () => {
    try {
      await app?.close();
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('accepts a paired GPS webhook without a parent session and stores the latest report', async () => {
    const updatedAt = '2026-01-01T00:00:00.000Z';

    await client()
      .post(endpoint())
      .send(gpsPayload('event-a', updatedAt))
      .expect('Cache-Control', 'no-store')
      .expect(200, { accepted: true, updated: true });

    expect(readLocation()).toMatchObject({
      latitude: 12.345678,
      longitude: 98.765432,
      gps_updated_at: Date.parse(updatedAt),
      event_id: 'event-a',
    });
  });

  it('lets only the profile owner read the latest stored location', async () => {
    await client()
      .get(`/children/${childProfileId}/location`)
      .set('Cookie', parentCookie)
      .expect(200, { location: null });
    await client()
      .get(`/children/${childProfileId}/location`)
      .expect(401);

    await client()
      .post(endpoint())
      .send(gpsPayload('event-a'))
      .expect(200);

    const location = await client()
      .get(`/children/${childProfileId}/location`)
      .set('Cookie', parentCookie)
      .expect(200);
    expect(location.body).toEqual({
      location: {
        latitude: 12.345678,
        longitude: 98.765432,
        updatedAt: '2026-01-01T00:00:00.000Z',
        receivedAt: expect.any(String),
      },
    });

    const otherLogin = await client()
      .post('/auth/login')
      .send(otherParent)
      .expect(200);
    await client()
      .get(`/children/${childProfileId}/location`)
      .set('Cookie', readSessionCookie(otherLogin).split(';')[0])
      .expect(404);
  });

  it('rejects invalid tokens and device or Thing identities without storing a location', async () => {
    await client()
      .post(endpoint('b'.repeat(64)))
      .send(gpsPayload('event-a'))
      .expect(401);
    await client()
      .post(endpoint())
      .send({ ...gpsPayload('event-b'), thing_id: 'another-thing' })
      .expect(400);
    await client()
      .post(endpoint())
      .send({ ...gpsPayload('event-c'), device_id: 'another-device' })
      .expect(400);

    expect(readLocation()).toBeUndefined();
  });

  it('stores the latest unpaired GPS report only when local test mode is enabled', async () => {
    vi.stubEnv('CLMS_ARDUINO_TEST_UNPAIRED_GPS', 'true');
    const report = {
      ...gpsPayload('unpaired-event'),
      device_id: 'unpaired-device',
      thing_id: 'unpaired-thing',
    };

    await client()
      .post(endpoint())
      .send(report)
      .expect(200, { accepted: true, updated: false, paired: false });

    const stored = app
      .get(SqliteDatabase)
      .connection.prepare(
        'SELECT latitude, longitude, event_id FROM arduino_unpaired_gps_reports WHERE device_id = ? AND thing_id = ?',
      )
      .get('unpaired-device', 'unpaired-thing');
    expect(stored).toMatchObject({
      latitude: 12.345678,
      longitude: 98.765432,
      event_id: 'unpaired-event',
    });
    expect(readLocation()).toBeUndefined();
  });

  it('fails closed when the webhook token is not configured', async () => {
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', '');

    await client()
      .post(endpoint())
      .send(gpsPayload('event-a'))
      .expect(503);

    expect(readLocation()).toBeUndefined();
  });

  it('ignores duplicate events and reports that are not strictly newer', async () => {
    const first = gpsPayload('event-a');
    await client().post(endpoint()).send(first).expect(200);
    await client()
      .post(endpoint())
      .send(gpsPayload('event-a', '2026-01-01T00:00:02.000Z', 20, 30))
      .expect(200, { accepted: true, updated: false });
    await client()
      .post(endpoint())
      .send(gpsPayload('event-b', '2026-01-01T00:00:00.000Z', 40, 50))
      .expect(200, { accepted: true, updated: false });
    await client()
      .post(endpoint())
      .send(gpsPayload('event-c', '2026-01-01T00:00:01.000Z', 60, 70))
      .expect(200, { accepted: true, updated: true });

    expect(readLocation()).toMatchObject({
      latitude: 60,
      longitude: 70,
      gps_updated_at: Date.parse('2026-01-01T00:00:01.000Z'),
      event_id: 'event-c',
    });
  });

  it('rejects invalid GPS values and timestamps without changing the last location', async () => {
    await client()
      .post(endpoint())
      .send(gpsPayload('event-a'))
      .expect(200);
    const before = readLocation();

    await client()
      .post(endpoint())
      .send(gpsPayload('event-b', 'not-a-timestamp', 20, 30))
      .expect(400);
    await client()
      .post(endpoint())
      .send(gpsPayload('event-c', '2026-01-01T00:00:02.000Z', 91, 30))
      .expect(400);

    expect(readLocation()).toEqual(before);
  });

  it('acknowledges events without a GPS variable without changing the location', async () => {
    await client()
      .post(endpoint())
      .send({
        ...gpsPayload('event-a'),
        values: [
          {
            name: 'Accelerometer_X',
            value: 0.01,
            updated_at: '2026-01-01T00:00:00.000Z',
          },
        ],
      })
      .expect(200, { accepted: true, updated: false });

    expect(readLocation()).toBeUndefined();
  });
});
