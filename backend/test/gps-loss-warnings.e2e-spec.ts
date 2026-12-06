import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { generateVAPIDKeys } from 'web-push';
import { AppModule } from '../src/app.module.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import {
  PushSender,
  type PushMessage,
} from '../src/notifications/push-sender.js';
import { WatchdogModule } from '../src/watchdog/watchdog.module.js';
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
const circle = {
  type: 'CIRCLE',
  center: { lat: 0, lon: 0 },
  radiusMeters: 1_000,
};
const inside = { lat: 0, lon: 0 };
const sweepsMs = 600;
const warnDeadlineMs = 1_000;
const vapid = generateVAPIDKeys();
const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString(
  'base64url',
);
const auth = Buffer.alloc(16, 9).toString('base64url');

function fcmEndpoint(name: string) {
  return `https://fcm.googleapis.com/fcm/send/${name}`;
}

type WarningRow = {
  id: string;
  childId: string;
  lastPositionAt: number | null;
  openedAt: number;
  resolvedAt: number | null;
};

function cloudTime(offset: number) {
  return new Date(start + offset).toISOString();
}

function gpsReport(eventId: string, offset: number, point = inside) {
  return {
    ...fixture,
    event_id: eventId,
    values: fixture.values.map((entry) =>
      entry.name === 'Gps'
        ? { ...entry, value: point, updated_at: cloudTime(offset) }
        : entry,
    ),
  };
}

function pause(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class StubPushSender extends PushSender {
  readonly sent: PushMessage[] = [];
  status = 201;
  delayMs = 0;

  async send(message: PushMessage): Promise<number> {
    this.sent.push(message);
    const { status } = this;
    await pause(this.delayMs);
    return status;
  }
}

describe('GPS loss warnings (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let watchdog: INestApplicationContext | undefined;
  let dbDirectory: string;
  let sender: StubPushSender;
  let childA: string;
  let cookieA: string;
  let cookieB: string;

  function client() {
    if (!app) {
      throw new Error('The app is not running.');
    }
    return request(app.getHttpServer());
  }

  function database() {
    const context = app ?? watchdog;
    if (!context) {
      throw new Error('Neither the app nor the watchdog is running.');
    }
    return context.get(SqliteDatabase);
  }

  async function startApp() {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PushSender)
      .useValue(sender)
      .compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  async function startWatchdog() {
    const module = await Test.createTestingModule({
      imports: [WatchdogModule],
    })
      .overrideProvider(PushSender)
      .useValue(sender)
      .compile();
    watchdog = await module.init();
  }

  async function signIn(parent: typeof parentA) {
    const response = await client()
      .post('/auth/login')
      .send(parent)
      .expect(200);
    return readSessionCookie(response).split(';')[0];
  }

  async function startWithParents() {
    await startApp();
    await client().post('/auth/register').send(parentA).expect(201);
    await client().post('/auth/register').send(parentB).expect(201);
    [childA] = seedDemoChildren(database(), [parentA.email, parentB.email]);
    cookieA = await signIn(parentA);
    cookieB = await signIn(parentB);
  }

  function configurePush() {
    vi.stubEnv('CLMS_WEB_PUSH_PUBLIC_KEY', vapid.publicKey);
    vi.stubEnv('CLMS_WEB_PUSH_PRIVATE_KEY', vapid.privateKey);
    vi.stubEnv('CLMS_WEB_PUSH_SUBJECT', 'mailto:operator@example.test');
  }

  function subscribe(endpoint: string, cookie: string) {
    return client()
      .put('/notifications/subscriptions')
      .set('Cookie', cookie)
      .send({ endpoint, expirationTime: null, keys: { p256dh, auth } })
      .expect(204);
  }

  function warningDeliveries() {
    return database()
      .connection.prepare(
        `SELECT warning_id AS warningId, endpoint, status, attempts FROM notification_deliveries
         WHERE warning_id IS NOT NULL ORDER BY rowid`,
      )
      .all() as Array<{
      warningId: string;
      endpoint: string;
      status: string;
      attempts: number;
    }>;
  }

  async function settledDeliveries(count: number, timeout = 2_000) {
    await vi.waitFor(
      () => {
        const rows = warningDeliveries();
        expect(rows).toHaveLength(count);
        expect(rows.every(({ status }) => status !== 'PENDING')).toBe(true);
      },
      { timeout },
    );
    return warningDeliveries();
  }

  async function pair() {
    const code = issuePairingCode(database(), {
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

  function sendPosition(eventId: string, offset: number) {
    return client().post(webhookPath).send(gpsReport(eventId, offset));
  }

  function setMonitoring(enabled: boolean) {
    return client()
      .put(`/children/${childA}/geofence/monitoring`)
      .set('Cookie', cookieA)
      .send({ enabled });
  }

  async function monitorWithReportAt(offset: number) {
    await pair();
    await client()
      .put(`/children/${childA}/geofence`)
      .set('Cookie', cookieA)
      .send(circle)
      .expect(200);
    await sendPosition('first', offset).expect(204);
    await setMonitoring(true).expect(200);
  }

  function warnings() {
    return database()
      .connection.prepare(
        `SELECT id, child_profile_id AS childId, last_position_at AS lastPositionAt,
                opened_at AS openedAt, resolved_at AS resolvedAt
         FROM monitoring_warnings ORDER BY opened_at, rowid`,
      )
      .all() as WarningRow[];
  }

  async function expectWarnings(count: number) {
    await vi.waitFor(() => expect(warnings()).toHaveLength(count), {
      timeout: warnDeadlineMs,
      interval: 25,
    });
    return warnings();
  }

  beforeEach(() => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-gps-loss-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', fixture.device_id);
    vi.stubEnv('CLMS_WEB_PUSH_PUBLIC_KEY', '');
    vi.stubEnv('CLMS_WEB_PUSH_PRIVATE_KEY', '');
    vi.stubEnv('CLMS_WEB_PUSH_SUBJECT', '');
    vi.setSystemTime(start);
    sender = new StubPushSender();
  });

  afterEach(async () => {
    try {
      await watchdog?.close();
      watchdog = undefined;
      await app?.close();
      app = undefined;
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  describe('deadline', () => {
    it('opens one warning after the last fix is older than five seconds, without parent reads', async () => {
      await startWithParents();
      await monitorWithReportAt(0);
      await startWatchdog();

      vi.setSystemTime(start + 5_000);
      await pause(sweepsMs);
      expect(warnings()).toEqual([]);

      vi.setSystemTime(start + 5_001);
      const [warning] = await expectWarnings(1);
      expect(warning).toEqual({
        id: expect.any(String),
        childId: childA,
        lastPositionAt: start,
        openedAt: expect.any(Number),
        resolvedAt: null,
      });
      expect(warning.openedAt).toBeLessThanOrEqual(start + 6_000);

      await pause(sweepsMs);
      expect(warnings()).toHaveLength(1);
    });

    it('opens a warning within one second of turning monitoring on without any position', async () => {
      await startWithParents();
      await startWatchdog();
      await client()
        .put(`/children/${childA}/geofence`)
        .set('Cookie', cookieA)
        .send(circle)
        .expect(200);
      await pause(sweepsMs);
      expect(warnings()).toEqual([]);

      await setMonitoring(true).expect(200);
      const [warning] = await expectWarnings(1);
      expect(warning).toMatchObject({ childId: childA, lastPositionAt: null });
      expect(warning.openedAt).toBeLessThanOrEqual(start + 1_000);
    });

    it('opens a warning within one second of turning monitoring on with a stale position', async () => {
      await startWithParents();
      await pair();
      await client()
        .put(`/children/${childA}/geofence`)
        .set('Cookie', cookieA)
        .send(circle)
        .expect(200);
      await sendPosition('first', 0).expect(204);
      await startWatchdog();

      vi.setSystemTime(start + 60_000);
      await setMonitoring(true).expect(200);
      const [warning] = await expectWarnings(1);
      expect(warning).toMatchObject({ childId: childA, lastPositionAt: start });
      expect(warning.openedAt).toBeLessThanOrEqual(start + 61_000);
    });

    it('opens the warning on the first sweep of a watchdog started after reports stopped', async () => {
      await startWithParents();
      await monitorWithReportAt(0);
      vi.setSystemTime(start + 30_000);

      await startWatchdog();
      const [warning] = await expectWarnings(1);
      expect(warning).toMatchObject({ childId: childA, lastPositionAt: start });
    });
  });

  describe('interruptions', () => {
    it('ends the warning on a fresh report and opens a new one for the next interruption', async () => {
      await startWithParents();
      await monitorWithReportAt(0);
      await startWatchdog();
      vi.setSystemTime(start + 8_000);
      const [first] = await expectWarnings(1);

      vi.setSystemTime(start + 9_000);
      await sendPosition('first', 8_500).expect(204);
      await sendPosition('stale', 1_000).expect(400);
      await sendPosition('future', 9_001).expect(400);
      expect(warnings()).toEqual([first]);

      await sendPosition('fresh', 8_800).expect(204);
      expect(warnings()).toEqual([{ ...first, resolvedAt: start + 9_000 }]);
      await pause(sweepsMs);
      expect(warnings()).toHaveLength(1);

      vi.setSystemTime(start + 13_801);
      const [, second] = await expectWarnings(2);
      expect(second).toMatchObject({
        childId: childA,
        lastPositionAt: start + 8_800,
        resolvedAt: null,
      });
      expect(second.id).not.toBe(first.id);
    });

    it('ends the warning when monitoring is turned off and opens none while it stays off', async () => {
      await startWithParents();
      await monitorWithReportAt(0);
      await startWatchdog();
      vi.setSystemTime(start + 8_000);
      const [warning] = await expectWarnings(1);

      vi.setSystemTime(start + 8_500);
      await setMonitoring(false).expect(200);
      expect(warnings()).toEqual([{ ...warning, resolvedAt: start + 8_500 }]);

      vi.setSystemTime(start + 20_000);
      await pause(sweepsMs);
      expect(warnings()).toHaveLength(1);

      await setMonitoring(true).expect(200);
      const [, next] = await expectWarnings(2);
      expect(next).toMatchObject({ lastPositionAt: start, resolvedAt: null });
    });
  });

  describe('geofence snapshot', () => {
    function readSnapshot() {
      return client()
        .get(`/children/${childA}/geofence`)
        .set('Cookie', cookieA)
        .expect(200);
    }

    it('reports the open warning to its owner while monitoring is on', async () => {
      await startWithParents();
      await monitorWithReportAt(0);
      expect((await readSnapshot()).body.monitoringWarning).toBeNull();
      await startWatchdog();

      vi.setSystemTime(start + 5_500);
      const [warning] = await expectWarnings(1);
      const expected = {
        id: warning.id,
        startedAt: new Date(warning.openedAt).toISOString(),
        lastUpdatedAt: cloudTime(0),
        delivery: { push: 'FAILED', email: null },
      };
      expect((await readSnapshot()).body).toMatchObject({
        result: 'UNKNOWN',
        activeAlert: null,
        monitoringWarning: expected,
      });
      const { body: saved } = await client()
        .put(`/children/${childA}/geofence`)
        .set('Cookie', cookieA)
        .send({ ...circle, radiusMeters: 500 })
        .expect(200);
      expect(saved.monitoringWarning).toEqual(expected);
      await client()
        .get(`/children/${childA}/geofence`)
        .set('Cookie', cookieB)
        .expect(404);

      vi.setSystemTime(start + 6_000);
      await sendPosition('fresh', 5_800).expect(204);
      expect((await readSnapshot()).body.monitoringWarning).toBeNull();
    });

    it('reports a warning without a last update and clears it in the monitoring response', async () => {
      await startWithParents();
      await startWatchdog();
      await client()
        .put(`/children/${childA}/geofence`)
        .set('Cookie', cookieA)
        .send(circle)
        .expect(200);
      await setMonitoring(true).expect(200);
      const [warning] = await expectWarnings(1);

      expect((await readSnapshot()).body.monitoringWarning).toEqual({
        id: warning.id,
        startedAt: cloudTime(0),
        lastUpdatedAt: null,
        delivery: { push: 'FAILED', email: null },
      });
      const { body } = await setMonitoring(false).expect(200);
      expect(body).toMatchObject({
        monitoringEnabled: false,
        monitoringWarning: null,
      });
    });
  });

  describe('push', { timeout: 20_000 }, () => {
    async function interruptChildA() {
      await monitorWithReportAt(0);
      await startWatchdog();
      vi.setSystemTime(start + 6_000);
      const [warning] = await expectWarnings(1);
      return warning;
    }

    it('sends one warning push to each browser of the owning parent', async () => {
      configurePush();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'), cookieA);
      await subscribe(fcmEndpoint('a-2'), cookieA);
      await subscribe(fcmEndpoint('b-1'), cookieB);

      const warning = await interruptChildA();
      const rows = await settledDeliveries(2);
      expect(rows).toEqual([
        {
          warningId: warning.id,
          endpoint: fcmEndpoint('a-1'),
          status: 'SENT',
          attempts: 1,
        },
        {
          warningId: warning.id,
          endpoint: fcmEndpoint('a-2'),
          status: 'SENT',
          attempts: 1,
        },
      ]);
      expect(sender.sent.map(({ target }) => target.endpoint).sort()).toEqual([
        fcmEndpoint('a-1'),
        fcmEndpoint('a-2'),
      ]);
      for (const message of sender.sent) {
        expect(JSON.parse(message.payload)).toEqual({
          kind: 'GPS_LOSS',
          warningId: warning.id,
          childId: childA,
          childName: 'Demo Child A',
          lastUpdatedAt: cloudTime(0),
          lat: inside.lat,
          lon: inside.lon,
        });
      }

      await pause(sweepsMs);
      expect(sender.sent).toHaveLength(2);
    });

    it('sends a null last update and position when no position was ever received', async () => {
      configurePush();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'), cookieA);
      await startWatchdog();
      await client()
        .put(`/children/${childA}/geofence`)
        .set('Cookie', cookieA)
        .send(circle)
        .expect(200);
      await setMonitoring(true).expect(200);

      await settledDeliveries(1);
      expect(JSON.parse(sender.sent[0].payload)).toMatchObject({
        kind: 'GPS_LOSS',
        lastUpdatedAt: null,
        lat: null,
        lon: null,
      });
    });

    it('marks a refused warning push as failed', async () => {
      configurePush();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'), cookieA);
      sender.status = 400;

      const warning = await interruptChildA();
      expect(await settledDeliveries(1)).toEqual([
        {
          warningId: warning.id,
          endpoint: fcmEndpoint('a-1'),
          status: 'FAILED',
          attempts: 1,
        },
      ]);
    });

    async function failFirstWarningPush() {
      configurePush();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'), cookieA);
      sender.status = 503;
      const warning = await interruptChildA();
      await vi.waitFor(() => expect(sender.sent).toHaveLength(1), {
        timeout: 2_000,
      });
      await vi.waitFor(() =>
        expect(warningDeliveries()).toEqual([
          {
            warningId: warning.id,
            endpoint: fcmEndpoint('a-1'),
            status: 'PENDING',
            attempts: 1,
          },
        ]),
      );
      sender.status = 201;
      return warning;
    }

    it('retries a refused warning push from the watchdog while the backend is stopped', async () => {
      const warning = await failFirstWarningPush();
      await app?.close();
      app = undefined;

      await pause(1_500);
      expect(sender.sent).toHaveLength(1);

      vi.setSystemTime(warning.openedAt + 5_000);
      expect(await settledDeliveries(1, 3_000)).toEqual([
        {
          warningId: warning.id,
          endpoint: fcmEndpoint('a-1'),
          status: 'SENT',
          attempts: 2,
        },
      ]);
      expect(sender.sent).toHaveLength(2);
      expect(sender.sent[1]).toEqual(sender.sent[0]);
    });

    it('expires a waiting warning push when reporting resumes', async () => {
      const warning = await failFirstWarningPush();

      await sendPosition('fresh', 5_900).expect(204);
      expect(await settledDeliveries(1, 3_000)).toMatchObject([
        { status: 'EXPIRED', attempts: 1 },
      ]);
      vi.setSystemTime(warning.openedAt + 4_900);
      await sendPosition('fresher', 10_800).expect(204);
      vi.setSystemTime(warning.openedAt + 5_000);
      await pause(1_500);
      expect(warnings()).toHaveLength(1);
      expect(sender.sent).toHaveLength(1);
    });

    it('expires a warning push still failing an hour after the warning opened', async () => {
      const warning = await failFirstWarningPush();
      sender.status = 503;

      vi.setSystemTime(warning.openedAt + 3_600_000);
      expect(await settledDeliveries(1, 3_000)).toMatchObject([
        { status: 'EXPIRED' },
      ]);
      await pause(1_500);
      expect(warnings()).toHaveLength(1);
      expect(sender.sent).toHaveLength(1);
    });

    it('sends each warning push once while the backend and the watchdog both deliver', async () => {
      configurePush();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'), cookieA);
      await subscribe(fcmEndpoint('a-2'), cookieA);
      sender.delayMs = 2_500;

      await interruptChildA();
      expect(await settledDeliveries(2, 5_000)).toMatchObject([
        { status: 'SENT', attempts: 1 },
        { status: 'SENT', attempts: 1 },
      ]);
      await pause(1_500);
      expect(sender.sent).toHaveLength(2);
    });

    it('records the warning without sending when push is not configured', async () => {
      await startWithParents();
      await interruptChildA();
      await pause(sweepsMs);
      expect(warningDeliveries()).toEqual([]);
      expect(sender.sent).toEqual([]);
    });
  });

  describe('health', () => {
    it('reports a stale watchdog until it sweeps, then a running one', async () => {
      await startApp();
      await client()
        .get('/health')
        .expect(200, { status: 'ok', watchdog: 'stale' });

      await startWatchdog();
      await vi.waitFor(
        () =>
          client()
            .get('/health')
            .expect(200, { status: 'ok', watchdog: 'running' }),
        { timeout: 2_000 },
      );

      await watchdog?.close();
      watchdog = undefined;
      vi.setSystemTime(start + 2_001);
      await client()
        .get('/health')
        .expect(200, { status: 'ok', watchdog: 'stale' });
    });
  });

  it('upgrades a schema version 16 database and keeps the position of warnings that match the latest location', async () => {
    await startWithParents();
    await monitorWithReportAt(0);
    await startWatchdog();
    vi.setSystemTime(start + 6_000);
    const [open] = await expectWarnings(1);
    await watchdog?.close();
    watchdog = undefined;
    await app?.close();
    app = undefined;

    const downgraded = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    downgraded.exec(`${removeWarningPositions}
                     INSERT INTO monitoring_warnings (id, child_profile_id, last_position_at, opened_at, resolved_at)
                     VALUES ('earlier', '${childA}', ${start - 60_000}, ${start - 50_000}, ${start - 40_000});
                     PRAGMA user_version = 16;`);
    downgraded.close();

    await startApp();
    expect(
      database()
        .connection.prepare(
          `SELECT id, last_lat AS lat, last_lon AS lon FROM monitoring_warnings ORDER BY opened_at`,
        )
        .all(),
    ).toEqual([
      { id: 'earlier', lat: null, lon: null },
      { id: open.id, lat: inside.lat, lon: inside.lon },
    ]);
  });

  it('upgrades a schema version 11 database and keeps its deliveries', async () => {
    configurePush();
    await startWithParents();
    await subscribe(fcmEndpoint('a-1'), cookieA);
    await pair();
    await client()
      .put(`/children/${childA}/geofence`)
      .set('Cookie', cookieA)
      .send(circle)
      .expect(200);
    await client()
      .post(webhookPath)
      .send(gpsReport('outside', 0, { lat: 0, lon: 0.02 }))
      .expect(204);
    await setMonitoring(true).expect(200);
    await vi.waitFor(() => expect(sender.sent).toHaveLength(1));
    await app?.close();
    app = undefined;

    const downgraded = new DatabaseSync(join(dbDirectory, 'demo.sqlite'), {
      enableForeignKeyConstraints: false,
    });
    downgraded.exec(`${removeWarningPositions}${removeFallbackEmails}${removeTwoStepVerification}
                     CREATE TABLE notification_deliveries_v11 (
                       alert_id TEXT NOT NULL REFERENCES alert_notifications (alert_id) ON DELETE CASCADE,
                       endpoint TEXT NOT NULL REFERENCES push_subscriptions (endpoint) ON DELETE CASCADE,
                       status TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED')),
                       attempts INTEGER NOT NULL CHECK (attempts >= 0),
                       next_attempt_at INTEGER NOT NULL,
                       attempted_at INTEGER,
                       PRIMARY KEY (alert_id, endpoint)
                     ) STRICT;
                     INSERT INTO notification_deliveries_v11
                       SELECT alert_id, endpoint, status, attempts, next_attempt_at, attempted_at
                       FROM notification_deliveries;
                     DROP TABLE notification_deliveries;
                     ALTER TABLE notification_deliveries_v11 RENAME TO notification_deliveries;
                     CREATE INDEX notification_deliveries_by_endpoint ON notification_deliveries (endpoint);
                     CREATE INDEX notification_deliveries_due ON notification_deliveries (status, next_attempt_at);
                     DROP TABLE watchdog_heartbeats;
                     DROP TABLE monitoring_warnings;
                     PRAGMA user_version = 11;`);
    downgraded.close();

    await startApp();
    expect(database().connection.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 17,
    });
    expect(
      database()
        .connection.prepare(
          `SELECT warning_id AS warningId, endpoint, status, attempts,
                  next_attempt_at AS nextAttemptAt, claimed_until AS claimedUntil
           FROM notification_deliveries`,
        )
        .all(),
    ).toEqual([
      {
        warningId: null,
        endpoint: fcmEndpoint('a-1'),
        status: 'SENT',
        attempts: 1,
        nextAttemptAt: start,
        claimedUntil: null,
      },
    ]);

    await startWatchdog();
    vi.setSystemTime(start + 6_000);
    await settledDeliveries(1);
  });
});
