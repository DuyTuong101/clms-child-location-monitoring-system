import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { INestApplication } from '@nestjs/common';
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
import { readSessionCookie } from './parent-session-cookie.js';

const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };
const vapid = generateVAPIDKeys();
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
const outside = { lat: 0, lon: 0.02 };
const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString(
  'base64url',
);
const auth = Buffer.alloc(16, 9).toString('base64url');

function subscription(endpoint: string) {
  return { endpoint, expirationTime: null, keys: { p256dh, auth } };
}

function fcmEndpoint(name: string) {
  return `https://fcm.googleapis.com/fcm/send/${name}`;
}

function cloudTime(offset: number) {
  return new Date(start + offset).toISOString();
}

function gpsReport(eventId: string, offset: number, point = outside) {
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

class StubPushSender extends PushSender {
  readonly sent: PushMessage[] = [];
  status = 201;

  send(message: PushMessage): Promise<number> {
    this.sent.push(message);
    return Promise.resolve(this.status);
  }
}

describe('Out-of-area browser notifications (e2e)', () => {
  let app: INestApplication<App> | undefined;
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

  function configurePush() {
    vi.stubEnv('CLMS_WEB_PUSH_PUBLIC_KEY', vapid.publicKey);
    vi.stubEnv('CLMS_WEB_PUSH_PRIVATE_KEY', vapid.privateKey);
    vi.stubEnv('CLMS_WEB_PUSH_SUBJECT', 'mailto:operator@example.test');
  }

  async function startApp() {
    sender = new StubPushSender();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PushSender)
      .useValue(sender)
      .compile();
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

  async function startWithParents() {
    await startApp();
    await client().post('/auth/register').send(parentA).expect(201);
    await client().post('/auth/register').send(parentB).expect(201);
    [childA] = seedDemoChildren(database(), [parentA.email, parentB.email]);
    cookieA = await signIn(parentA);
    cookieB = await signIn(parentB);
  }

  function database() {
    if (!app) {
      throw new Error('The app is not running.');
    }
    return app.get(SqliteDatabase);
  }

  function subscribe(body: unknown, cookie = cookieA) {
    return client()
      .put('/notifications/subscriptions')
      .set('Cookie', cookie)
      .send(body as object);
  }

  function unsubscribe(endpoint: string, cookie = cookieA) {
    return client()
      .delete('/notifications/subscriptions')
      .set('Cookie', cookie)
      .send({ endpoint });
  }

  async function pair(childId = childA, cookie = cookieA) {
    const code = issuePairingCode(database(), {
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

  function sendPosition(eventId: string, offset: number, point = outside) {
    vi.setSystemTime(start + offset);
    return client()
      .post(webhookPath)
      .send(gpsReport(eventId, offset, point));
  }

  function saveGeofence(body: object = circle, childId = childA) {
    return client()
      .put(`/children/${childId}/geofence`)
      .set('Cookie', cookieA)
      .send(body);
  }

  function setMonitoring(enabled: boolean, childId = childA) {
    return client()
      .put(`/children/${childId}/geofence/monitoring`)
      .set('Cookie', cookieA)
      .send({ enabled });
  }

  async function monitorChildA() {
    await pair();
    await saveGeofence().expect(200);
    await setMonitoring(true).expect(200);
  }

  function notifications() {
    return database()
      .connection.prepare(
        'SELECT alert_id AS alertId, child_profile_id AS childId FROM alert_notifications ORDER BY created_at, rowid',
      )
      .all() as Array<{ alertId: string; childId: string }>;
  }

  function deliveries() {
    return database()
      .connection.prepare(
        'SELECT alert_id AS alertId, endpoint, status FROM notification_deliveries ORDER BY rowid',
      )
      .all() as Array<{ alertId: string; endpoint: string; status: string }>;
  }

  async function settled() {
    await vi.waitFor(() => {
      expect(deliveries().every(({ status }) => status !== 'PENDING')).toBe(
        true,
      );
    });
  }

  beforeEach(() => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-push-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', fixture.device_id);
    vi.stubEnv('CLMS_WEB_PUSH_PUBLIC_KEY', '');
    vi.stubEnv('CLMS_WEB_PUSH_PRIVATE_KEY', '');
    vi.stubEnv('CLMS_WEB_PUSH_SUBJECT', '');
    vi.setSystemTime(start);
  });

  afterEach(async () => {
    try {
      await app?.close();
      app = undefined;
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  describe('push key', () => {
    it('reports push as unavailable without configuration', async () => {
      await startWithParents();
      await client()
        .get('/notifications/push-key')
        .set('Cookie', cookieA)
        .expect('Cache-Control', 'no-store')
        .expect(200, { publicKey: null });
    });

    it('returns only the public key when push is configured', async () => {
      configurePush();
      await startWithParents();
      const response = await client()
        .get('/notifications/push-key')
        .set('Cookie', cookieA)
        .expect(200, { publicKey: vapid.publicKey });
      expect(response.text).not.toContain(vapid.privateKey);
    });

    it('requires a signed-in parent', async () => {
      await startWithParents();
      await client()
        .get('/notifications/push-key')
        .expect(401, { statusCode: 401, message: 'Unauthorized' });
    });

    it.each([
      ['a missing private key', { CLMS_WEB_PUSH_PRIVATE_KEY: '' }],
      ['an invalid public key', { CLMS_WEB_PUSH_PUBLIC_KEY: 'not-a-key' }],
      ['an invalid subject', { CLMS_WEB_PUSH_SUBJECT: 'operator' }],
    ])(
      'refuses to start with %s and never prints key values',
      async (_label, overrides) => {
        configurePush();
        vi.stubEnv('CLMS_DB_PATH', ':memory:');
        for (const [name, value] of Object.entries(overrides)) {
          vi.stubEnv(name, value);
        }
        const failure = await startApp().then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(failure).toBeInstanceOf(Error);
        const message = (failure as Error).message;
        expect(message).toMatch(/CLMS_WEB_PUSH_[A-Z_]+/);
        expect(message).not.toContain(vapid.privateKey);
        expect(message).not.toContain(vapid.publicKey);
        app = undefined;
      },
    );
  });

  describe('push subscriptions', () => {
    function subscriptions() {
      return database()
        .connection.prepare(
          `SELECT parent.email, subscription.endpoint
           FROM push_subscriptions AS subscription
           JOIN parents AS parent ON parent.id = subscription.parent_id
           ORDER BY subscription.endpoint`,
        )
        .all() as Array<{ email: string; endpoint: string }>;
    }

    it('stores one subscription per browser for the signed-in parent', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('a-chrome')))
        .expect('Cache-Control', 'no-store')
        .expect(204);
      await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
      await subscribe(
        subscription('https://wns2-sg2p.notify.windows.com/w/?token=a-edge'),
      ).expect(204);
      await subscribe(subscription(fcmEndpoint('b-chrome')), cookieB).expect(
        204,
      );
      expect(subscriptions()).toEqual([
        { email: parentA.email, endpoint: fcmEndpoint('a-chrome') },
        { email: parentB.email, endpoint: fcmEndpoint('b-chrome') },
        {
          email: parentA.email,
          endpoint: 'https://wns2-sg2p.notify.windows.com/w/?token=a-edge',
        },
      ]);
    });

    it.each([
      [
        'a host outside the known push services',
        subscription('https://push.example.test/send/a'),
      ],
      [
        'a look-alike push host',
        subscription('https://fcm.googleapis.com.example.test/send/a'),
      ],
      ['plain http', subscription('http://fcm.googleapis.com/fcm/send/a')],
      [
        'an endpoint with credentials',
        subscription('https://user@fcm.googleapis.com/fcm/send/a'),
      ],
      [
        'an endpoint on another port',
        subscription('https://fcm.googleapis.com:8443/fcm/send/a'),
      ],
      ['an overlong endpoint', subscription(fcmEndpoint('a'.repeat(2048)))],
      [
        'a short p256dh key',
        { ...subscription(fcmEndpoint('a')), keys: { p256dh: auth, auth } },
      ],
      [
        'a long auth secret',
        { ...subscription(fcmEndpoint('a')), keys: { p256dh, auth: p256dh } },
      ],
      [
        'an extra field',
        { ...subscription(fcmEndpoint('a')), parentId: 'someone-else' },
      ],
      ['a missing key set', { endpoint: fcmEndpoint('a') }],
    ])('rejects %s', async (_label, body) => {
      configurePush();
      await startWithParents();
      await subscribe(body).expect(400, {
        statusCode: 400,
        message: 'Bad Request',
      });
      expect(subscriptions()).toEqual([]);
    });

    it('rejects anonymous and cross-origin changes', async () => {
      configurePush();
      await startWithParents();
      await client()
        .put('/notifications/subscriptions')
        .send(subscription(fcmEndpoint('a')))
        .expect(401);
      await subscribe(subscription(fcmEndpoint('a')))
        .set('Origin', 'https://other.example.test')
        .expect(403);
      await client()
        .delete('/notifications/subscriptions')
        .send({ endpoint: fcmEndpoint('a') })
        .expect(401);
      expect(subscriptions()).toEqual([]);
    });

    it('rejects subscriptions while push is unavailable', async () => {
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('a'))).expect(409);
      expect(subscriptions()).toEqual([]);
    });

    it('moves a browser to the parent who registers it last', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('shared'))).expect(204);
      await subscribe(subscription(fcmEndpoint('shared')), cookieB).expect(204);
      expect(subscriptions()).toEqual([
        { email: parentB.email, endpoint: fcmEndpoint('shared') },
      ]);
    });

    it('keeps the ten most recently registered browsers per parent', async () => {
      configurePush();
      await startWithParents();
      for (let index = 0; index < 11; index++) {
        vi.setSystemTime(start + index * 1000);
        await subscribe(subscription(fcmEndpoint(`browser-${index}`))).expect(
          204,
        );
      }
      vi.setSystemTime(start + 20_000);
      await subscribe(subscription(fcmEndpoint('browser-1'))).expect(204);
      vi.setSystemTime(start + 21_000);
      await subscribe(subscription(fcmEndpoint('browser-11'))).expect(204);
      expect(subscriptions().map(({ endpoint }) => endpoint)).toEqual(
        [1, 11, 4, 5, 6, 7, 8, 9, 10, 3]
          .map((index) => fcmEndpoint(`browser-${index}`))
          .sort(),
      );
    });

    it('deletes a subscription only for the parent who holds it', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('a'))).expect(204);
      await subscribe(subscription(fcmEndpoint('b')), cookieB).expect(204);
      await unsubscribe(fcmEndpoint('b')).expect(204);
      await unsubscribe(fcmEndpoint('unknown')).expect(204);
      await unsubscribe(fcmEndpoint('a'))
        .expect('Cache-Control', 'no-store')
        .expect(204);
      await client()
        .delete('/notifications/subscriptions')
        .set('Cookie', cookieA)
        .send({ endpoint: 42 })
        .expect(400);
      expect(subscriptions()).toEqual([
        { email: parentB.email, endpoint: fcmEndpoint('b') },
      ]);
    });
  });
  describe('alert notifications', () => {
    async function activeAlertId(): Promise<string | null> {
      const response = await client()
        .get(`/children/${childA}/geofence`)
        .set('Cookie', cookieA)
        .expect(200);
      return (
        (response.body as { activeAlert: { id: string } | null }).activeAlert
          ?.id ?? null
      );
    }

    function sentTo() {
      return sender.sent.map(({ target }) => target.endpoint).sort();
    }

    function payloads() {
      return sender.sent.map(({ payload }) => JSON.parse(payload) as unknown);
    }

    it('records one notification per alert and sends it to the owner browsers', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
      await subscribe(
        subscription('https://wns2-sg2p.notify.windows.com/w/?token=a-edge'),
      ).expect(204);
      await subscribe(subscription(fcmEndpoint('b-chrome')), cookieB).expect(
        204,
      );
      await monitorChildA();
      await sendPosition('inside', 0, inside).expect(204);
      expect(notifications()).toEqual([]);

      await sendPosition('exit', 1000).expect(204);
      const alertId = await activeAlertId();
      await sendPosition('still-outside', 2000).expect(204);
      await sendPosition('after-expiry', 12_000).expect(204);
      expect(await activeAlertId()).toBe(alertId);
      await settled();

      expect(notifications()).toEqual([{ alertId, childId: childA }]);
      expect(deliveries().map(({ status }) => status)).toEqual([
        'SENT',
        'SENT',
      ]);
      expect(sentTo()).toEqual([
        fcmEndpoint('a-chrome'),
        'https://wns2-sg2p.notify.windows.com/w/?token=a-edge',
      ]);
      expect(sender.sent[0].target).toEqual({
        endpoint: expect.any(String) as unknown,
        p256dh,
        auth,
      });
      const expected = {
        alertId,
        childId: childA,
        childName: 'Demo Child A',
        lat: outside.lat,
        lon: outside.lon,
        updatedAt: cloudTime(1000),
      };
      expect(payloads()).toEqual([expected, expected]);
    });

    it('sends a new notification for each new episode', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
      await monitorChildA();
      await sendPosition('exit-1', 0).expect(204);
      const first = await activeAlertId();
      await sendPosition('return', 1000, inside).expect(204);
      await sendPosition('exit-2', 2000).expect(204);
      const second = await activeAlertId();
      await settled();

      expect(second).not.toBe(first);
      expect(notifications()).toEqual([
        { alertId: first, childId: childA },
        { alertId: second, childId: childA },
      ]);
      expect(payloads()).toEqual([
        expect.objectContaining({ alertId: first, updatedAt: cloudTime(0) }),
        expect.objectContaining({
          alertId: second,
          updatedAt: cloudTime(2000),
        }),
      ]);
    });

    it('notifies when turning monitoring on or saving an area finds the child outside', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
      await pair();
      await saveGeofence().expect(200);
      await sendPosition('outside-while-off', 0).expect(204);
      expect(notifications()).toEqual([]);

      await setMonitoring(true).expect(200);
      const onActivation = await activeAlertId();
      await setMonitoring(false).expect(200);
      await saveGeofence({ ...circle, center: outside }).expect(200);
      await setMonitoring(true).expect(200);
      expect(await activeAlertId()).toBeNull();
      await saveGeofence().expect(200);
      const onSave = await activeAlertId();
      await settled();

      expect(notifications().map(({ alertId }) => alertId)).toEqual([
        onActivation,
        onSave,
      ]);
      expect(sender.sent).toHaveLength(2);
    });

    it('records the notification without sending when push is unavailable', async () => {
      await startWithParents();
      await monitorChildA();
      await sendPosition('exit', 0).expect(204);
      const alertId = await activeAlertId();

      expect(notifications()).toEqual([{ alertId, childId: childA }]);
      expect(deliveries()).toEqual([]);
      expect(sender.sent).toEqual([]);
    });

    it('sends only the deliveries of the alert that just opened', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
      await monitorChildA();
      await sendPosition('exit-1', 0).expect(204);
      const first = await activeAlertId();
      await settled();
      database()
        .connection.prepare(
          "UPDATE notification_deliveries SET status = 'PENDING'",
        )
        .run();
      await sendPosition('return', 1000, inside).expect(204);
      await sendPosition('exit-2', 2000).expect(204);
      const second = await activeAlertId();
      await vi.waitFor(() => {
        expect(
          deliveries().find(({ alertId }) => alertId === second)?.status,
        ).toBe('SENT');
      });
      await new Promise((resolve) => setImmediate(resolve));

      expect(payloads()).toEqual([
        expect.objectContaining({ alertId: first }),
        expect.objectContaining({ alertId: second }),
      ]);
      expect(
        deliveries().find(({ alertId }) => alertId === first)?.status,
      ).toBe('PENDING');
    });

    it('keeps sent deliveries and drops unsent ones when a browser moves to another parent', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('shared'))).expect(204);
      await monitorChildA();
      await sendPosition('exit-1', 0).expect(204);
      const first = await activeAlertId();
      await settled();
      vi.spyOn(sender, 'send').mockReturnValue(new Promise(() => undefined));
      await sendPosition('return', 1000, inside).expect(204);
      await sendPosition('exit-2', 2000).expect(204);
      await vi.waitFor(() => {
        expect(deliveries()).toHaveLength(2);
      });

      await subscribe(subscription(fcmEndpoint('shared')), cookieB).expect(204);

      expect(deliveries()).toEqual([
        { alertId: first, endpoint: fcmEndpoint('shared'), status: 'SENT' },
      ]);
    });

    it('marks a refused delivery as failed without affecting the report', async () => {
      configurePush();
      await startWithParents();
      sender.status = 500;
      await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
      await monitorChildA();
      await sendPosition('exit', 0).expect(204);
      await settled();

      expect(deliveries()).toEqual([
        {
          alertId: await activeAlertId(),
          endpoint: fcmEndpoint('a-chrome'),
          status: 'FAILED',
        },
      ]);
      expect(sender.sent).toHaveLength(1);
    });

    it('marks a delivery as failed when sending throws', async () => {
      configurePush();
      await startWithParents();
      vi.spyOn(sender, 'send').mockRejectedValue(new Error('network down'));
      await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
      await monitorChildA();
      await sendPosition('exit', 0).expect(204);
      await settled();

      expect(deliveries().map(({ status }) => status)).toEqual(['FAILED']);
    });
  });
  describe('open alerts', () => {
    function readAlerts(cookie = cookieA) {
      return client().get('/notifications/alerts').set('Cookie', cookie);
    }

    it('lists open alerts of the signed-in parent while they are current', async () => {
      await startWithParents();
      await readAlerts().expect('Cache-Control', 'no-store').expect(200, []);
      await monitorChildA();
      await sendPosition('exit', 1000).expect(204);
      const snapshot = await client()
        .get(`/children/${childA}/geofence`)
        .set('Cookie', cookieA)
        .expect(200);
      const { activeAlert } = snapshot.body as {
        activeAlert: { id: string };
      };

      const openAlert = {
        id: activeAlert.id,
        childId: childA,
        childName: 'Demo Child A',
        location: { ...outside, updatedAt: cloudTime(1000) },
      };
      await readAlerts().expect(200, [openAlert]);
      await readAlerts(cookieB).expect(200, []);

      vi.setSystemTime(start + 7000);
      await readAlerts().expect(200, []);
      await sendPosition('still-outside', 8000).expect(204);
      await readAlerts().expect(200, [openAlert]);

      await setMonitoring(false).expect(200);
      await readAlerts().expect(200, []);
      await client().get('/notifications/alerts').expect(401);
    });
  });
  it('upgrades a schema version 8 database and keeps notifications working', async () => {
    configurePush();
    await startWithParents();
    await app?.close();
    app = undefined;
    const downgraded = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    try {
      downgraded.exec(`DROP TABLE parent_second_factor_failures;
                       DROP TABLE parent_recovery_codes;
                       DROP TABLE parent_authenticators;
                       ALTER TABLE parent_sessions DROP COLUMN mfa;
                       ALTER TABLE parent_sessions DROP COLUMN metadata;
                       DROP TABLE notification_deliveries;
                       DROP TABLE alert_notifications;
                       DROP TABLE push_subscriptions;
                       PRAGMA user_version = 8;`);
    } finally {
      downgraded.close();
    }

    await startApp();
    expect(database().connection.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 10,
    });
    await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
    await monitorChildA();
    await sendPosition('exit', 0).expect(204);
    await settled();
    expect(deliveries().map(({ status }) => status)).toEqual(['SENT']);
  });
});
