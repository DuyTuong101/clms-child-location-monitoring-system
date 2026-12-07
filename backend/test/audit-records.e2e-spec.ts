import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  type AuditAction,
  type AuditOutcome,
  type AuditRecordFilter,
  readAuditRecords,
} from '../src/audit/audit-records.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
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
  center: { lat: 10.762622, lon: 106.660172 },
  radiusMeters: 250,
};
const device = { deviceId: 'demo-device-a', thingId: 'demo-thing-a' };
const start = Date.parse('2026-01-01T00:00:00.000Z');
const webhookToken = Buffer.alloc(32, 7).toString('base64url');

describe('Audit records (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let childA: string;
  let childB: string;
  let parentAId: string;
  let parentBId: string;
  let cookieA: string;
  let cookieB: string;

  function client() {
    return request(app.getHttpServer());
  }

  function records(filter: AuditRecordFilter = {}) {
    return readAuditRecords(app.get(SqliteDatabase), filter);
  }

  function saveGeofence(
    body: unknown = circle,
    childId = childA,
    cookie = cookieA,
  ) {
    return client()
      .put(`/children/${childId}/geofence`)
      .set('Cookie', cookie)
      .send(body as object);
  }

  function setMonitoring(body: object, childId = childA, cookie = cookieA) {
    return client()
      .put(`/children/${childId}/geofence/monitoring`)
      .set('Cookie', cookie)
      .send(body);
  }

  function sendCode(code: string, childId = childA, cookie = cookieA) {
    return client()
      .post(`/children/${childId}/pairing`)
      .set('Cookie', cookie)
      .send({ code });
  }

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  async function register(parent: typeof parentA): Promise<string> {
    const response = await client()
      .post('/auth/register')
      .send(parent)
      .expect(201);
    return (response.body as { id: string }).id;
  }

  async function signIn(parent: typeof parentA): Promise<string> {
    const response = await client()
      .post('/auth/login')
      .send(parent)
      .expect(200);
    return readSessionCookie(response).split(';')[0];
  }

  function record(
    action: AuditAction,
    outcome: AuditOutcome,
    status: number,
    childId = childA,
    actorParentId = parentAId,
  ) {
    return {
      id: expect.any(String) as unknown,
      occurredAt: new Date(start).toISOString(),
      actorParentId,
      childId,
      action,
      outcome,
      status,
    };
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-audit-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', webhookToken);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', device.deviceId);
    vi.setSystemTime(start);
    await startApp();
    parentAId = await register(parentA);
    parentBId = await register(parentB);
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

  it('records a successful geofence save', async () => {
    await saveGeofence().expect(200);

    expect(records()).toEqual([record('GEOFENCE_SAVE', 'SUCCEEDED', 200)]);
  });

  it('records unchanged, invalid and cross-parent geofence saves', async () => {
    await saveGeofence().expect(200);
    await saveGeofence().expect(200);
    await saveGeofence({ ...circle, radiusMeters: 0 }).expect(400);
    await saveGeofence(circle, childB).expect(404);
    await saveGeofence(circle, 'unknown-child').expect(404);

    expect(records()).toEqual([
      record('GEOFENCE_SAVE', 'SUCCEEDED', 200),
      record('GEOFENCE_SAVE', 'SUCCEEDED', 200),
      record('GEOFENCE_SAVE', 'REJECTED', 400),
      record('GEOFENCE_SAVE', 'REJECTED', 404, childB),
      record('GEOFENCE_SAVE', 'REJECTED', 404, 'unknown-child'),
    ]);
  });

  it('records monitoring changes with the requested direction', async () => {
    await setMonitoring({ enabled: true }).expect(409);
    await saveGeofence().expect(200);
    await setMonitoring({ enabled: true }).expect(200);
    await setMonitoring({ enabled: true }).expect(200);
    await setMonitoring({ enabled: false }).expect(200);
    await setMonitoring({ enabled: 'yes' }).expect(400);
    await setMonitoring({ enabled: true, childId: childB }).expect(400);
    await setMonitoring({ enabled: false }, childA, cookieB).expect(404);

    expect(records()).toEqual([
      record('MONITORING_ENABLE', 'REJECTED', 409),
      record('GEOFENCE_SAVE', 'SUCCEEDED', 200),
      record('MONITORING_ENABLE', 'SUCCEEDED', 200),
      record('MONITORING_ENABLE', 'SUCCEEDED', 200),
      record('MONITORING_DISABLE', 'SUCCEEDED', 200),
      record('MONITORING_UPDATE', 'REJECTED', 400),
      record('MONITORING_UPDATE', 'REJECTED', 400),
      record('MONITORING_DISABLE', 'REJECTED', 404, childA, parentBId),
    ]);
  });

  it('records pairing redemptions, including concurrent and conflicting ones', async () => {
    const database = app.get(SqliteDatabase);
    const codeA = issuePairingCode(database, { profileId: childA, ...device });
    const codeB = issuePairingCode(database, { profileId: childB, ...device });
    const concurrent = await Promise.all([sendCode(codeA), sendCode(codeA)]);
    expect(
      concurrent.map(({ status }) => status).sort((a, b) => a - b),
    ).toEqual([201, 400]);
    expect(records()).toEqual(
      expect.arrayContaining([
        record('PAIRING_REDEEM', 'SUCCEEDED', 201),
        record('PAIRING_REDEEM', 'REJECTED', 400),
      ]),
    );

    await sendCode(codeB, childB, cookieB).expect(409);
    await sendCode('ZZZZZZZZZZZZ').expect(400);
    await sendCode(codeB, childA, cookieB).expect(404);

    expect(records().slice(2)).toEqual([
      record('PAIRING_REDEEM', 'REJECTED', 409, childB, parentBId),
      record('PAIRING_REDEEM', 'REJECTED', 400),
      record('PAIRING_REDEEM', 'REJECTED', 404, childA, parentBId),
    ]);
  });

  it('records nothing for anonymous or cross-origin geofence saves', async () => {
    await client().put(`/children/${childA}/geofence`).send(circle).expect(401);
    await saveGeofence()
      .set('Origin', 'https://other.example.test')
      .expect(403);

    expect(records()).toEqual([]);
  });

  it('keeps a committed change but fails the request when its record cannot be written', async () => {
    app.get(SqliteDatabase).connection.exec(
      `CREATE TRIGGER reject_succeeded BEFORE INSERT ON audit_records
         WHEN NEW.outcome = 'SUCCEEDED' BEGIN SELECT RAISE(ABORT, 'unavailable'); END`,
    );

    await saveGeofence().expect(500);

    const saved = await client()
      .get(`/children/${childA}/geofence`)
      .set('Cookie', cookieA)
      .expect(200);
    expect((saved.body as { geofence: unknown }).geofence).toEqual(circle);
    expect(records()).toEqual([]);
  });

  it('keeps coordinates, credentials, codes and device identity out of records', async () => {
    const code = issuePairingCode(app.get(SqliteDatabase), {
      profileId: childA,
      ...device,
    });
    await sendCode(code).expect(201);
    await sendCode(code).expect(400);
    await saveGeofence().expect(200);
    await saveGeofence({ ...circle, radiusMeters: -1 }).expect(400);
    await setMonitoring({ enabled: true }).expect(200);

    const serialized = JSON.stringify(records());
    expect(records()).toHaveLength(5);
    for (const secret of [
      String(circle.center.lat),
      String(circle.center.lon),
      parentA.password,
      parentA.email,
      cookieA.split('=')[1],
      code,
      device.deviceId,
      device.thingId,
      webhookToken,
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('exposes no audit records through parent routes', async () => {
    await saveGeofence().expect(200);

    for (const path of [
      '/audit',
      '/audit-records',
      `/children/${childA}/audit`,
      `/children/${childA}/audit-records`,
    ]) {
      const response = await client().get(path).set('Cookie', cookieA);
      expect(response.status).toBe(404);
      expect(JSON.stringify(response.body)).not.toContain('GEOFENCE_SAVE');
    }
  });

  it('keeps records across restart and an upgrade from the previous schema', async () => {
    await saveGeofence().expect(200);
    await app.close();
    await startApp();
    expect(records()).toEqual([record('GEOFENCE_SAVE', 'SUCCEEDED', 200)]);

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
                     PRAGMA user_version = 7;`);
    } finally {
      database.close();
    }
    await startApp();
    await saveGeofence({ ...circle, radiusMeters: 500 }).expect(200);

    expect(records()).toEqual([record('GEOFENCE_SAVE', 'SUCCEEDED', 200)]);
  });

  it('reads the newest records for a child, oldest first', async () => {
    await saveGeofence().expect(200);
    vi.setSystemTime(start + 1_000);
    await saveGeofence(circle, childB, cookieB).expect(200);
    vi.setSystemTime(start + 2_000);
    await setMonitoring({ enabled: true }).expect(200);
    vi.setSystemTime(start + 3_000);
    await setMonitoring({ enabled: false }).expect(200);

    const at = (offset: number) => new Date(start + offset).toISOString();
    expect(records({ childId: childA, limit: 2 })).toEqual([
      {
        ...record('MONITORING_ENABLE', 'SUCCEEDED', 200),
        occurredAt: at(2_000),
      },
      {
        ...record('MONITORING_DISABLE', 'SUCCEEDED', 200),
        occurredAt: at(3_000),
      },
    ]);
    expect(records({ childId: childB })).toEqual([
      {
        ...record('GEOFENCE_SAVE', 'SUCCEEDED', 200, childB, parentBId),
        occurredAt: at(1_000),
      },
    ]);
    expect(records({ limit: 1 })).toEqual([
      {
        ...record('MONITORING_DISABLE', 'SUCCEEDED', 200),
        occurredAt: at(3_000),
      },
    ]);
  });
});
