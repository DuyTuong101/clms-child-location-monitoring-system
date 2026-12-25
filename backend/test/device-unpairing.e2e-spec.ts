import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { readAuditRecords } from '../src/audit/audit-records.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { WatchdogModule } from '../src/watchdog/watchdog.module.js';
import { readSessionCookie } from './parent-session-cookie.js';
import {
  removeFallbackEmails,
  removeWarningPositions,
} from './schema-downgrades.js';

const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };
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
const oldDevice = { deviceId: fixture.device_id, thingId: fixture.thing_id };
const newDevice = {
  deviceId: '00000000-0000-4000-8000-0000000000a3',
  thingId: '00000000-0000-4000-8000-0000000000a2',
};
const token = Buffer.alloc(32, 1).toString('base64url');
const webhookPath = `/webhooks/arduino/gps/${token}`;
const home = { lat: 0, lon: 0 };
const away = { lat: 0.02, lon: 0 };
const circle = { type: 'CIRCLE', center: home, radiusMeters: 1_000 };

type Device = typeof oldDevice;
type Point = typeof home;

function gpsReport(
  device: Device,
  eventId: string,
  offset: number,
  point: Point = home,
) {
  return {
    ...fixture,
    event_id: eventId,
    device_id: device.deviceId,
    thing_id: device.thingId,
    values: fixture.values.map((entry) =>
      entry.name === 'Gps'
        ? {
            ...entry,
            value: point,
            updated_at: new Date(start + offset).toISOString(),
          }
        : entry,
    ),
  };
}

describe('Device unpairing and replacement (e2e)', () => {
  let app: INestApplication<App>;
  let watchdog: INestApplicationContext | undefined;
  let dbDirectory: string;
  let childA: string;
  let childB: string;
  let cookieA: string;

  function client() {
    return request(app.getHttpServer());
  }

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  async function signIn(parent: typeof parentA): Promise<string> {
    const login = await client().post('/auth/login').send(parent).expect(200);
    return readSessionCookie(login).split(';')[0];
  }

  async function pair(device: Device = oldDevice, childId = childA) {
    const code = issuePairingCode(app.get(SqliteDatabase), {
      profileId: childId,
      ...device,
    });
    await client()
      .post(`/children/${childId}/pairing`)
      .set('Cookie', cookieA)
      .send({ code })
      .expect(201);
  }

  function unpair(deviceId: string, childId = childA, cookie = cookieA) {
    return client()
      .delete(`/children/${childId}/pairing`)
      .set('Cookie', cookie)
      .send({ deviceId });
  }

  function report(
    device: Device,
    eventId: string,
    offset: number,
    point?: Point,
  ) {
    return client()
      .post(webhookPath)
      .send(gpsReport(device, eventId, offset, point));
  }

  function readPairing(childId = childA) {
    return client()
      .get(`/children/${childId}/pairing`)
      .set('Cookie', cookieA)
      .expect(200);
  }

  function readLocation(childId = childA) {
    return client()
      .get(`/children/${childId}/location`)
      .set('Cookie', cookieA)
      .expect(200);
  }

  function readGeofence(childId = childA) {
    return client()
      .get(`/children/${childId}/geofence`)
      .set('Cookie', cookieA)
      .expect(200);
  }

  function openAlerts() {
    return client()
      .get('/notifications/alerts')
      .set('Cookie', cookieA)
      .expect(200);
  }

  async function startWatchdog() {
    const module = await Test.createTestingModule({
      imports: [WatchdogModule],
    }).compile();
    watchdog = await module.init();
  }

  async function monitoringWarning() {
    let warning: { id: string; lastUpdatedAt: string | null } | undefined;
    await vi.waitFor(
      async () => {
        warning = (await readGeofence()).body.monitoringWarning;
        expect(warning).not.toBeNull();
      },
      { timeout: 1_000, interval: 25 },
    );
    return warning;
  }

  async function monitor() {
    await client()
      .put(`/children/${childA}/geofence`)
      .set('Cookie', cookieA)
      .send(circle)
      .expect(200);
    await client()
      .put(`/children/${childA}/geofence/monitoring`)
      .set('Cookie', cookieA)
      .send({ enabled: true })
      .expect(200);
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-unpairing-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv(
      'CLMS_ARDUINO_WEBHOOK_DEVICE_ID',
      `${oldDevice.deviceId},${newDevice.deviceId}`,
    );
    vi.setSystemTime(start);
    await startApp();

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
      await watchdog?.close();
      watchdog = undefined;
      await app?.close();
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('removes the pairing and the old device position, then rejects the old device', async () => {
    await pair();
    await report(oldDevice, 'old-1', 0).expect(204);
    const paired = await readLocation();
    expect(paired.body.locationStatus).toBe('FRESH');

    await unpair(oldDevice.deviceId)
      .expect('Cache-Control', 'no-store')
      .expect(204);

    await readPairing().expect(200, { pairing: null });
    await readLocation().expect(200, {
      childId: childA,
      location: null,
      locationStatus: 'UNAVAILABLE',
      freshForMs: null,
    });
    await report(oldDevice, 'old-2', 100).expect(403);
    await readLocation().expect(200, {
      childId: childA,
      location: null,
      locationStatus: 'UNAVAILABLE',
      freshForMs: null,
    });
  });

  it('keeps monitoring on as UNKNOWN and closes the open alert', async () => {
    await pair();
    await report(oldDevice, 'old-1', 0, away).expect(204);
    await monitor();
    const outside = await readGeofence();
    expect(outside.body.result).toBe('OUTSIDE');
    const oldAlertId = outside.body.activeAlert.id;
    expect((await openAlerts()).body).toHaveLength(1);

    await unpair(oldDevice.deviceId).expect(204);

    const unknown = await readGeofence();
    expect(unknown.body).toMatchObject({
      monitoringEnabled: true,
      result: 'UNKNOWN',
      activeAlert: null,
    });
    await openAlerts().expect(200, []);

    await pair(newDevice);
    vi.setSystemTime(start + 1_000);
    await report(newDevice, 'new-1', 1_000, away).expect(204);
    const reopened = await readGeofence();
    expect(reopened.body.result).toBe('OUTSIDE');
    expect(reopened.body.activeAlert.id).not.toBe(oldAlertId);
  });

  it('replaces a GPS-loss warning that names the old device with one that names no position', async () => {
    await pair();
    await report(oldDevice, 'old-1', 0).expect(204);
    await monitor();
    await startWatchdog();
    vi.setSystemTime(start + 5_001);
    const stale = await monitoringWarning();
    expect(stale?.lastUpdatedAt).toBe(new Date(start).toISOString());

    await unpair(oldDevice.deviceId).expect(204);

    await vi.waitFor(
      async () => {
        const warning = (await readGeofence()).body.monitoringWarning;
        expect(warning).toMatchObject({ lastUpdatedAt: null });
        expect(warning.id).not.toBe(stale?.id);
      },
      { timeout: 1_000, interval: 25 },
    );
  });

  it('lets only the replacement device set the position, even far from the old fix', async () => {
    const farAway = { lat: 1, lon: 0 };
    await pair();
    await report(oldDevice, 'old-1', 0).expect(204);
    await unpair(oldDevice.deviceId).expect(204);
    await pair(newDevice);
    await readPairing().expect(200, {
      pairing: { ...newDevice, pairedAt: new Date(start).toISOString() },
    });

    vi.setSystemTime(start + 1_000);
    await report(newDevice, 'new-1', 1_000, farAway).expect(204);
    const newFix = {
      childId: childA,
      location: {
        ...farAway,
        updatedAt: new Date(start + 1_000).toISOString(),
      },
      locationStatus: 'FRESH',
      freshForMs: 5001,
    };
    await readLocation().expect(200, newFix);

    vi.setSystemTime(start + 2_000);
    await report(oldDevice, 'old-2', 2_000).expect(403);
    await readLocation().expect(200, { ...newFix, freshForMs: 4001 });
  });

  it('lets the operator pair an unpaired device again with a new code', async () => {
    await pair();
    await unpair(oldDevice.deviceId).expect(204);
    await pair(newDevice);
    await unpair(newDevice.deviceId).expect(204);

    await pair(oldDevice);
    await readPairing().expect(200, {
      pairing: { ...oldDevice, pairedAt: new Date(start).toISOString() },
    });
    await report(oldDevice, 'old-1', 0).expect(204);
    expect((await readLocation()).body.locationStatus).toBe('FRESH');
  });

  describe('rejections', () => {
    async function snapshot() {
      return {
        pairing: (await readPairing()).body,
        location: (await readLocation()).body,
        geofence: (await readGeofence()).body,
      };
    }

    beforeEach(async () => {
      await pair();
      await report(oldDevice, 'old-1', 0, away).expect(204);
      await monitor();
    });

    it('refuses to unpair a device other than the paired one', async () => {
      const before = await snapshot();
      await unpair(newDevice.deviceId).expect(409);
      expect(await snapshot()).toEqual(before);
    });

    it('rejects an invalid body', async () => {
      const before = await snapshot();
      for (const body of [
        {},
        { deviceId: '' },
        { deviceId: 7 },
        { deviceId: oldDevice.deviceId, thingId: oldDevice.thingId },
      ]) {
        await client()
          .delete(`/children/${childA}/pairing`)
          .set('Cookie', cookieA)
          .send(body)
          .expect(400);
      }
      expect(await snapshot()).toEqual(before);
    });

    it('answers another parent as for an unknown child', async () => {
      const before = await snapshot();
      const cookieB = await signIn(parentB);
      const foreign = await unpair(oldDevice.deviceId, childA, cookieB).expect(
        404,
      );
      const unknown = await unpair(
        oldDevice.deviceId,
        'unknown-profile',
        cookieB,
      ).expect(404);
      expect(foreign.body).toEqual(unknown.body);
      await unpair(oldDevice.deviceId, childB).expect(404);
      expect(await snapshot()).toEqual(before);
    });

    it('rejects anonymous and cross-origin unpairing', async () => {
      const before = await snapshot();
      await client()
        .delete(`/children/${childA}/pairing`)
        .send({ deviceId: oldDevice.deviceId })
        .expect(401);
      await unpair(oldDevice.deviceId)
        .set('Origin', 'https://other.example.test')
        .expect(403);
      expect(await snapshot()).toEqual(before);
    });

    it('succeeds without changes when the child is already unpaired', async () => {
      await unpair(oldDevice.deviceId).expect(204);
      const after = await snapshot();
      await unpair(oldDevice.deviceId).expect(204);
      await unpair(newDevice.deviceId).expect(204);
      expect(await snapshot()).toEqual(after);
    });
  });

  describe('audit records', () => {
    let parentAId: string;

    function unpairRecords() {
      return readAuditRecords(app.get(SqliteDatabase)).filter(
        ({ action }) => action === 'PAIRING_UNPAIR',
      );
    }

    function record(status: number, childId = childA, actor = parentAId) {
      return {
        id: expect.any(String),
        occurredAt: new Date(start).toISOString(),
        actorParentId: actor,
        childId,
        action: 'PAIRING_UNPAIR',
        outcome:
          status >= 500 ? 'FAILED' : status >= 400 ? 'REJECTED' : 'SUCCEEDED',
        status,
      };
    }

    beforeEach(() => {
      parentAId = (
        app
          .get(SqliteDatabase)
          .connection.prepare('SELECT id FROM parents WHERE email = ?')
          .get(parentA.email) as { id: string }
      ).id;
    });

    it('records each authenticated unpair attempt with its outcome', async () => {
      const cookieB = await signIn(parentB);
      const parentBId = (
        app
          .get(SqliteDatabase)
          .connection.prepare('SELECT id FROM parents WHERE email = ?')
          .get(parentB.email) as { id: string }
      ).id;
      await pair();
      await unpair(newDevice.deviceId).expect(409);
      await unpair(oldDevice.deviceId, childA, cookieB).expect(404);
      await unpair(oldDevice.deviceId).expect(204);
      await unpair(oldDevice.deviceId).expect(204);
      await client()
        .delete(`/children/${childA}/pairing`)
        .send({ deviceId: oldDevice.deviceId })
        .expect(401);

      expect(unpairRecords()).toEqual([
        record(409),
        record(404, childA, parentBId),
        record(204),
        record(204),
      ]);
      const serialized = JSON.stringify(unpairRecords());
      expect(serialized).not.toContain(oldDevice.deviceId);
      expect(serialized).not.toContain(newDevice.deviceId);
    });

    it('keeps earlier audit records when upgrading from the previous schema', async () => {
      await pair();
      const before = readAuditRecords(app.get(SqliteDatabase));
      expect(before).toHaveLength(1);
      await app.close();
      const downgraded = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
      try {
        downgraded.exec(`${removeWarningPositions}${removeFallbackEmails}
          CREATE TABLE audit_records_previous (
            id TEXT PRIMARY KEY NOT NULL,
            occurred_at INTEGER NOT NULL,
            actor_parent_id TEXT NOT NULL,
            child_id TEXT NOT NULL CHECK (length(child_id) <= 200),
            action TEXT NOT NULL CHECK (action IN ('GEOFENCE_SAVE', 'PAIRING_REDEEM', 'MONITORING_ENABLE', 'MONITORING_DISABLE', 'MONITORING_UPDATE', 'PROFILE_READ', 'PAIRING_READ', 'LOCATION_READ', 'GEOFENCE_READ')),
            outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED', 'REJECTED', 'FAILED')),
            status INTEGER NOT NULL CHECK (status BETWEEN 100 AND 599)
          ) STRICT;
          INSERT INTO audit_records_previous SELECT * FROM audit_records;
          DROP TABLE audit_records;
          ALTER TABLE audit_records_previous RENAME TO audit_records;
          CREATE INDEX audit_records_by_time ON audit_records (occurred_at);
          CREATE INDEX audit_records_by_child ON audit_records (child_id, occurred_at);
          PRAGMA user_version = 14;`);
      } finally {
        downgraded.close();
      }
      await startApp();
      cookieA = await signIn(parentA);

      await unpair(oldDevice.deviceId).expect(204);

      expect(readAuditRecords(app.get(SqliteDatabase))).toEqual([
        ...before,
        record(204),
      ]);
    });
  });
});
