import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
  type AuditReadAction,
  deleteExpiredAuditRecords,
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
} from './schema-downgrades.js';

type Report = {
  device_id: string;
  thing_id: string;
  values: Array<{ name: string; value?: { lat: number; lon: number } }>;
};

const report = JSON.parse(
  readFileSync(
    join(import.meta.dirname, 'fixtures', 'arduino-gps-webhook.json'),
    'utf8',
  ),
) as Report;
const device = { deviceId: report.device_id, thingId: report.thing_id };
const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };
const start = Date.parse('2026-01-01T00:00:00.125Z');
const webhookToken = Buffer.alloc(32, 9).toString('base64url');
const position = report.values.find(({ name }) => name === 'Gps')!.value!;
const circle = {
  type: 'CIRCLE',
  center: { lat: 10.762622, lon: 106.660172 },
  radiusMeters: 250,
};
const notFound = { message: 'Not Found', statusCode: 404 };
const childReads: Array<[AuditReadAction, string]> = [
  ['PROFILE_READ', ''],
  ['PAIRING_READ', '/pairing'],
  ['LOCATION_READ', '/location'],
  ['GEOFENCE_READ', '/geofence'],
];

describe('Denied-read audit records and retention (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let childA: string;
  let parentAId: string;
  let parentBId: string;
  let cookieA: string;
  let cookieB: string;

  function client() {
    return request(app.getHttpServer());
  }

  function records() {
    return readAuditRecords(app.get(SqliteDatabase));
  }

  function read(path: string, cookie: string) {
    return client().get(path).set('Cookie', cookie);
  }

  async function prepareMonitoredChild() {
    const code = issuePairingCode(app.get(SqliteDatabase), {
      profileId: childA,
      ...device,
    });
    await client()
      .post(`/children/${childA}/pairing`)
      .set('Cookie', cookieA)
      .send({ code })
      .expect(201);
    await client()
      .post(`/webhooks/arduino/gps/${webhookToken}`)
      .send(report)
      .expect(204);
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
    return code;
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
    actorParentId = parentBId,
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
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-audit-retention-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', webhookToken);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', device.deviceId);
    vi.setSystemTime(start);
    await startApp();
    parentAId = await register(parentA);
    parentBId = await register(parentB);
    [childA] = seedDemoChildren(app.get(SqliteDatabase), [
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

  it("records another parent's rejected reads of a child without changing the response", async () => {
    for (const [, suffix] of childReads) {
      await read(`/children/${childA}${suffix}`, cookieB).expect(404, notFound);
    }
    await read('/children/unknown-child/location', cookieB).expect(
      404,
      notFound,
    );

    expect(records()).toEqual([
      ...childReads.map(([action]) => record(action, 'REJECTED', 404)),
      record('LOCATION_READ', 'REJECTED', 404, 'unknown-child'),
    ]);
  });

  it("records nothing for the owner's successful reads or for anonymous reads", async () => {
    await prepareMonitoredChild();
    const changes = records();

    for (const [, suffix] of childReads) {
      await read(`/children/${childA}${suffix}`, cookieA).expect(200);
    }
    const alerts = await read('/notifications/alerts', cookieA).expect(200);
    expect(alerts.body).toHaveLength(1);
    await client().get(`/children/${childA}/location`).expect(401);

    expect(changes).toEqual([
      record('PAIRING_REDEEM', 'SUCCEEDED', 201, childA, parentAId),
      record('GEOFENCE_SAVE', 'SUCCEEDED', 200, childA, parentAId),
      record('MONITORING_ENABLE', 'SUCCEEDED', 200, childA, parentAId),
    ]);
    expect(records()).toEqual(changes);
  });

  it('keeps coordinates, credentials, codes and device identity out of read records', async () => {
    const code = await prepareMonitoredChild();
    for (const [, suffix] of childReads) {
      await read(`/children/${childA}${suffix}`, cookieB).expect(404);
    }

    const readRecords = records().filter(({ action }) =>
      action.endsWith('_READ'),
    );
    expect(readRecords).toHaveLength(4);
    const serialized = JSON.stringify(readRecords);
    for (const secret of [
      String(position.lat),
      String(position.lon),
      String(circle.center.lat),
      String(circle.center.lon),
      parentB.password,
      parentB.email,
      cookieB.split('=')[1],
      code,
      device.deviceId,
      device.thingId,
      webhookToken,
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('fails a rejected read when its record cannot be written', async () => {
    app.get(SqliteDatabase).connection.exec(
      `CREATE TRIGGER reject_rejected BEFORE INSERT ON audit_records
         WHEN NEW.outcome = 'REJECTED' BEGIN SELECT RAISE(ABORT, 'unavailable'); END`,
    );

    const response = await read(`/children/${childA}/location`, cookieB).expect(
      500,
    );

    expect(JSON.stringify(response.body)).not.toContain(childA);
    expect(records()).toEqual([]);
  });

  it('deletes only records older than 90 days and reports the count', async () => {
    const day = 24 * 60 * 60 * 1000;
    for (const offset of [0, 1, 2]) {
      vi.setSystemTime(start + offset);
      await read(`/children/${childA}/location`, cookieB).expect(404);
    }
    const database = app.get(SqliteDatabase);

    expect(deleteExpiredAuditRecords(database, start + 90 * day + 1)).toEqual({
      removed: 1,
      cutoff: new Date(start + 1).toISOString(),
    });
    expect(records().map(({ occurredAt }) => occurredAt)).toEqual([
      new Date(start + 1).toISOString(),
      new Date(start + 2).toISOString(),
    ]);
    expect(deleteExpiredAuditRecords(database, start + 90 * day + 1)).toEqual({
      removed: 0,
      cutoff: new Date(start + 1).toISOString(),
    });
  });

  it('keeps earlier records through the upgrade that allows read records', async () => {
    await client()
      .put(`/children/${childA}/geofence`)
      .set('Cookie', cookieA)
      .send(circle)
      .expect(200);
    await app.close();
    const database = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    try {
      database.exec(`${removeWarningPositions}${removeFallbackEmails}
        CREATE TABLE audit_records_v13 (
          id TEXT PRIMARY KEY NOT NULL,
          occurred_at INTEGER NOT NULL,
          actor_parent_id TEXT NOT NULL,
          child_id TEXT NOT NULL CHECK (length(child_id) <= 200),
          action TEXT NOT NULL CHECK (action IN ('GEOFENCE_SAVE', 'PAIRING_REDEEM', 'MONITORING_ENABLE', 'MONITORING_DISABLE', 'MONITORING_UPDATE')),
          outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED', 'REJECTED', 'FAILED')),
          status INTEGER NOT NULL CHECK (status BETWEEN 100 AND 599)
        ) STRICT;
        INSERT INTO audit_records_v13 SELECT * FROM audit_records;
        DROP TABLE audit_records;
        ALTER TABLE audit_records_v13 RENAME TO audit_records;
        CREATE INDEX audit_records_by_time ON audit_records (occurred_at);
        CREATE INDEX audit_records_by_child ON audit_records (child_id, occurred_at);
        PRAGMA user_version = 13;`);
    } finally {
      database.close();
    }

    await startApp();
    const connection = app.get(SqliteDatabase).connection;
    expect(connection.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 17,
    });
    expect(
      connection
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'audit_records' AND sql IS NOT NULL ORDER BY name",
        )
        .all(),
    ).toEqual([
      { name: 'audit_records_by_child' },
      { name: 'audit_records_by_time' },
    ]);
    await read(`/children/${childA}/geofence`, cookieB).expect(404);

    expect(records()).toEqual([
      record('GEOFENCE_SAVE', 'SUCCEEDED', 200, childA, parentAId),
      record('GEOFENCE_READ', 'REJECTED', 404),
    ]);
  });
});
