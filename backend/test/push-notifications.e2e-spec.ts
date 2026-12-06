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
const inside = { lat: 0, lon: 0.0088 };
const outside = { lat: 0, lon: 0.0092 };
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
  readonly answers: Array<number | Error> = [];
  status = 201;

  send(message: PushMessage): Promise<number> {
    this.sent.push(message);
    const answer = this.answers.shift() ?? this.status;
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer);
  }
}

function pause(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const workerRun = { timeout: 3000 };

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

  function deliveryStates() {
    return database()
      .connection.prepare(
        `SELECT endpoint, status, attempts, next_attempt_at AS nextAttemptAt
         FROM notification_deliveries ORDER BY rowid`,
      )
      .all() as Array<{
      endpoint: string;
      status: string;
      attempts: number;
      nextAttemptAt: number;
    }>;
  }

  function holdSends() {
    let finishSending: (status: number) => void = () => undefined;
    const send = vi.spyOn(sender, 'send').mockReturnValue(
      new Promise((resolve) => {
        finishSending = resolve;
      }),
    );
    return { send, finishSending: (status: number) => finishSending(status) };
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
        kind: 'OUT_OF_AREA',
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

    it('keeps sent deliveries and drops unsent ones when a browser moves to another parent', async () => {
      configurePush();
      await startWithParents();
      await subscribe(subscription(fcmEndpoint('shared'))).expect(204);
      await monitorChildA();
      await sendPosition('exit-1', 0).expect(204);
      const first = await activeAlertId();
      await settled();
      const { finishSending } = holdSends();
      await sendPosition('return', 1000, inside).expect(204);
      await sendPosition('exit-2', 2000).expect(204);
      await vi.waitFor(() => {
        expect(deliveries()).toHaveLength(2);
      });

      await subscribe(subscription(fcmEndpoint('shared')), cookieB).expect(204);

      expect(deliveries()).toEqual([
        { alertId: first, endpoint: fcmEndpoint('shared'), status: 'SENT' },
      ]);
      finishSending(201);
    });

    describe('retries', { timeout: 20_000 }, () => {
      async function openAlertWithFailingSender(
        ...answers: Array<number | Error>
      ) {
        configurePush();
        await startWithParents();
        sender.answers.push(...answers);
        await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
        await monitorChildA();
        await sendPosition('exit', 0).expect(204);
        const alertId = await activeAlertId();
        await vi.waitFor(() => {
          expect(sender.sent).toHaveLength(1);
        });
        return alertId;
      }

      it.each([
        ['a send answered 503', 503],
        ['a send answered 500', 500],
        ['a send answered 429', 429],
        ['a send answered 408', 408],
        ['a thrown send', new Error('network down')],
      ])(
        'retries %s five seconds later with the same message',
        async (_label, answer) => {
          const alertId = await openAlertWithFailingSender(answer);
          await vi.waitFor(() => {
            expect(deliveryStates()).toEqual([
              {
                endpoint: fcmEndpoint('a-chrome'),
                status: 'PENDING',
                attempts: 1,
                nextAttemptAt: start + 5000,
              },
            ]);
          });

          vi.setSystemTime(start + 4999);
          await pause(1200);
          expect(sender.sent).toHaveLength(1);

          vi.setSystemTime(start + 5000);
          await vi.waitFor(() => {
            expect(deliveryStates()).toEqual([
              expect.objectContaining({ status: 'SENT', attempts: 2 }),
            ]);
          }, workerRun);
          expect(sender.sent).toHaveLength(2);
          expect(sender.sent[1]).toEqual(sender.sent[0]);
          expect(sender.sent[0].topic).toBe(alertId?.replaceAll('-', ''));
          expect(notifications()).toHaveLength(1);
        },
      );

      it('doubles the delay after each failure up to five minutes', async () => {
        await openAlertWithFailingSender(...Array<number>(8).fill(503));
        const delays: number[] = [];
        let now = start;
        for (let attempt = 1; attempt <= 8; attempt++) {
          await vi.waitFor(() => {
            expect(deliveryStates()[0].attempts).toBe(attempt);
          }, workerRun);
          const [{ nextAttemptAt }] = deliveryStates();
          delays.push(nextAttemptAt - now);
          now = nextAttemptAt;
          vi.setSystemTime(now);
        }

        expect(delays).toEqual([
          5000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000,
        ]);
        expect(deliveryStates()[0].status).toBe('PENDING');
      });

      it.each([400, 401, 403, 413])(
        'stops after a permanent %i answer',
        async (status) => {
          await openAlertWithFailingSender(status);
          await vi.waitFor(() => {
            expect(deliveryStates()).toEqual([
              expect.objectContaining({ status: 'FAILED', attempts: 1 }),
            ]);
          });

          vi.setSystemTime(start + 60_000);
          await pause(1200);
          expect(sender.sent).toHaveLength(1);
        },
      );

      it.each([404, 410])(
        'removes the subscription of a browser the push service answers %i for',
        async (status) => {
          configurePush();
          await startWithParents();
          const gone = fcmEndpoint('a-gone');
          vi.spyOn(sender, 'send').mockImplementation((message) => {
            sender.sent.push(message);
            return Promise.resolve(
              message.target.endpoint === gone ? status : 201,
            );
          });
          await subscribe(subscription(gone)).expect(204);
          await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
          await monitorChildA();
          await sendPosition('exit-1', 0).expect(204);
          await vi.waitFor(() => {
            expect(deliveryStates()).toEqual([
              expect.objectContaining({
                endpoint: fcmEndpoint('a-chrome'),
                status: 'SENT',
              }),
            ]);
          });

          await sendPosition('return', 1000, inside).expect(204);
          await sendPosition('exit-2', 2000).expect(204);
          await vi.waitFor(() => {
            expect(deliveryStates()).toHaveLength(2);
          });
          vi.setSystemTime(start + 60_000);
          await pause(1200);

          expect(
            sender.sent.filter(({ target }) => target.endpoint === gone),
          ).toHaveLength(1);
          expect(
            deliveryStates().map(({ endpoint, status }) => [endpoint, status]),
          ).toEqual([
            [fcmEndpoint('a-chrome'), 'SENT'],
            [fcmEndpoint('a-chrome'), 'SENT'],
          ]);
          expect(
            database()
              .connection.prepare('SELECT endpoint FROM push_subscriptions')
              .all(),
          ).toEqual([{ endpoint: fcmEndpoint('a-chrome') }]);
        },
      );

      it.each([
        [
          'the child returns inside',
          () => sendPosition('return', 1000, inside),
        ],
        ['monitoring is turned off', () => setMonitoring(false)],
        [
          'a saved area puts the child inside',
          () => saveGeofence({ ...circle, center: outside }),
        ],
      ])('expires a waiting delivery when %s', async (_label, closeAlert) => {
        await openAlertWithFailingSender(503);
        await vi.waitFor(() => {
          expect(deliveryStates()[0]?.attempts).toBe(1);
        });

        await closeAlert().expect((response) => {
          expect(response.status).toBeLessThan(300);
        });
        await vi.waitFor(() => {
          expect(deliveryStates()).toEqual([
            expect.objectContaining({ status: 'EXPIRED', attempts: 1 }),
          ]);
        }, workerRun);
        vi.setSystemTime(start + 60_000);
        await pause(1200);
        expect(sender.sent).toHaveLength(1);
      });

      it('keeps retrying while the position is unknown', async () => {
        await openAlertWithFailingSender(503);
        vi.setSystemTime(start + 60_000);
        expect(await activeAlertId()).toBeNull();

        await vi.waitFor(() => {
          expect(deliveryStates()).toEqual([
            expect.objectContaining({ status: 'SENT', attempts: 2 }),
          ]);
        }, workerRun);
      });

      it('expires a delivery one hour after the alert notification', async () => {
        await openAlertWithFailingSender(503, 503);
        vi.setSystemTime(start + 3_599_000);
        await vi.waitFor(() => {
          expect(deliveryStates()).toEqual([
            expect.objectContaining({ status: 'PENDING', attempts: 2 }),
          ]);
        }, workerRun);

        vi.setSystemTime(start + 3_600_000);
        await vi.waitFor(() => {
          expect(deliveryStates()).toEqual([
            expect.objectContaining({ status: 'EXPIRED', attempts: 2 }),
          ]);
        }, workerRun);
        vi.setSystemTime(start + 4_000_000);
        await pause(1200);
        expect(sender.sent).toHaveLength(2);
      });

      it('records a send that finishes after its alert closed as sent', async () => {
        configurePush();
        await startWithParents();
        const { send, finishSending } = holdSends();
        await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
        await monitorChildA();
        await sendPosition('exit', 0).expect(204);
        await vi.waitFor(() => {
          expect(send).toHaveBeenCalledOnce();
        });
        await sendPosition('return', 1000, inside).expect(204);
        await vi.waitFor(() => {
          expect(deliveryStates()[0].status).toBe('EXPIRED');
        }, workerRun);

        finishSending(201);
        await vi.waitFor(() => {
          expect(deliveryStates()).toEqual([
            expect.objectContaining({ status: 'SENT', attempts: 1 }),
          ]);
        });
      });

      it('resumes a waiting delivery after a restart without new records', async () => {
        const alertId = await openAlertWithFailingSender(503);
        await vi.waitFor(() => {
          expect(deliveryStates()[0]?.attempts).toBe(1);
        });
        const first = sender.sent[0];
        await app?.close();
        app = undefined;

        vi.setSystemTime(start + 5000);
        await startApp();
        await vi.waitFor(() => {
          expect(deliveryStates()).toEqual([
            expect.objectContaining({ status: 'SENT', attempts: 2 }),
          ]);
        }, workerRun);

        expect(sender.sent).toEqual([first]);
        expect(sender.sent[0].topic).toBe(alertId?.replaceAll('-', ''));
        expect(notifications()).toEqual([{ alertId, childId: childA }]);
      });

      it('sends a delivery left due before a restart on the first run', async () => {
        await openAlertWithFailingSender(503);
        await vi.waitFor(() => {
          expect(deliveryStates()[0]?.attempts).toBe(1);
        });
        await app?.close();
        app = undefined;

        vi.setSystemTime(start + 30_000);
        await startApp();
        await vi.waitFor(() => {
          expect(deliveryStates()[0].status).toBe('SENT');
        });
        expect(sender.sent).toHaveLength(1);
      });

      it('answers the report before a slow push service finishes', async () => {
        configurePush();
        await startWithParents();
        const { send, finishSending } = holdSends();
        await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
        await monitorChildA();
        await sendPosition('exit', 0).expect(204);
        await vi.waitFor(() => {
          expect(send).toHaveBeenCalledOnce();
        });
        expect(deliveryStates()[0].status).toBe('PENDING');
        finishSending(201);
      });

      it('records a send still in progress when the backend shuts down', async () => {
        configurePush();
        await startWithParents();
        const { send, finishSending } = holdSends();
        await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
        await monitorChildA();
        await sendPosition('exit', 0).expect(204);
        await vi.waitFor(() => {
          expect(send).toHaveBeenCalledOnce();
        });

        const closing = app?.close();
        app = undefined;
        await pause(200);
        finishSending(201);
        await closing;

        const closed = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
        try {
          expect(
            closed
              .prepare('SELECT status, attempts FROM notification_deliveries')
              .all(),
          ).toEqual([{ status: 'SENT', attempts: 1 }]);
        } finally {
          closed.close();
        }
      });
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
        delivery: { push: 'FAILED', email: null },
      };
      await readAlerts().expect(200, [{ ...openAlert, freshForMs: 5001 }]);
      await readAlerts(cookieB).expect(200, []);

      vi.setSystemTime(start + 5999);
      await readAlerts().expect(200, [{ ...openAlert, freshForMs: 2 }]);
      vi.setSystemTime(start + 6000);
      await readAlerts().expect(200, [{ ...openAlert, freshForMs: 1 }]);
      vi.setSystemTime(start + 7000);
      await readAlerts().expect(200, []);
      await sendPosition('still-outside', 8000).expect(204);
      vi.setSystemTime(start + 9000);
      await readAlerts().expect(200, [{ ...openAlert, freshForMs: 4001 }]);

      await setMonitoring(false).expect(200);
      await readAlerts().expect(200, []);
      await client().get('/notifications/alerts').expect(401);
    });
  });
  it('upgrades a schema version 10 database and resumes its pending deliveries', async () => {
    configurePush();
    await startWithParents();
    for (const name of ['sent', 'failed', 'pending']) {
      await subscribe(subscription(fcmEndpoint(name))).expect(204);
    }
    await monitorChildA();
    await sendPosition('exit', 0).expect(204);
    await settled();
    await app?.close();
    app = undefined;
    const downgraded = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    try {
      downgraded.exec(`${removeWarningPositions}${removeFallbackEmails}${removeTwoStepVerification}
                       CREATE TABLE deliveries_v9 AS
                         SELECT alert_id, endpoint, status, attempted_at FROM notification_deliveries;
                       DROP TABLE notification_deliveries;
                       DROP TABLE watchdog_heartbeats;
                       DROP TABLE monitoring_warnings;
                       CREATE TABLE notification_deliveries (
                         alert_id TEXT NOT NULL REFERENCES alert_notifications (alert_id) ON DELETE CASCADE,
                         endpoint TEXT NOT NULL REFERENCES push_subscriptions (endpoint) ON DELETE CASCADE,
                         status TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
                         attempted_at INTEGER,
                         PRIMARY KEY (alert_id, endpoint)
                       ) STRICT;
                       INSERT INTO notification_deliveries
                         SELECT alert_id, endpoint,
                                CASE WHEN endpoint LIKE '%/failed' THEN 'FAILED'
                                     WHEN endpoint LIKE '%/pending' THEN 'PENDING'
                                     ELSE 'SENT' END,
                                CASE WHEN endpoint LIKE '%/pending' THEN NULL ELSE attempted_at END
                         FROM deliveries_v9;
                       DROP TABLE deliveries_v9;
                       PRAGMA user_version = 10;`);
    } finally {
      downgraded.close();
    }

    vi.setSystemTime(start + 1000);
    await startApp();
    expect(database().connection.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 17,
    });
    await vi.waitFor(() => {
      expect(
        deliveryStates()
          .map(({ endpoint, status, attempts }) => ({
            endpoint,
            status,
            attempts,
          }))
          .sort((a, b) => a.endpoint.localeCompare(b.endpoint)),
      ).toEqual([
        { endpoint: fcmEndpoint('failed'), status: 'FAILED', attempts: 1 },
        { endpoint: fcmEndpoint('pending'), status: 'SENT', attempts: 1 },
        { endpoint: fcmEndpoint('sent'), status: 'SENT', attempts: 1 },
      ]);
    });
    expect(sender.sent.map(({ target }) => target.endpoint)).toEqual([
      fcmEndpoint('pending'),
    ]);
  });

  it('upgrades a schema version 8 database and keeps notifications working', async () => {
    configurePush();
    await startWithParents();
    await app?.close();
    app = undefined;
    const downgraded = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    try {
      downgraded.exec(`${removeWarningPositions}${removeFallbackEmails}${removeTwoStepVerification}
                       ALTER TABLE child_latest_locations DROP COLUMN after_gps_jump;
                       DROP TABLE notification_deliveries;
                       DROP TABLE watchdog_heartbeats;
                       DROP TABLE monitoring_warnings;
                       DROP TABLE alert_notifications;
                       DROP TABLE push_subscriptions;
                       PRAGMA user_version = 8;`);
    } finally {
      downgraded.close();
    }

    await startApp();
    expect(database().connection.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 17,
    });
    await subscribe(subscription(fcmEndpoint('a-chrome'))).expect(204);
    await monitorChildA();
    await sendPosition('exit', 0).expect(204);
    await settled();
    expect(deliveries().map(({ status }) => status)).toEqual(['SENT']);
  });
});
