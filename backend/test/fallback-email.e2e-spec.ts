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
  EmailSender,
  type EmailMessage,
  type EmailOutcome,
} from '../src/notifications/email-sender.js';
import {
  PushSender,
  type PushMessage,
} from '../src/notifications/push-sender.js';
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

function fcmEndpoint(name: string) {
  return `https://fcm.googleapis.com/fcm/send/${name}`;
}

function cloudTime(offset: number) {
  return new Date(start + offset).toISOString();
}

function gpsReport(eventId: string, offset: number, point: object) {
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
  readonly answers: Array<number | Error | Promise<number>> = [];
  status = 201;

  send(message: PushMessage): Promise<number> {
    this.sent.push(message);
    const answer = this.answers.shift() ?? this.status;
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer);
  }
}

class StubEmailSender extends EmailSender {
  readonly sent: EmailMessage[] = [];
  readonly answers: Array<EmailOutcome | Error | Promise<EmailOutcome>> = [];
  outcome: EmailOutcome = 'SENT';

  send(message: EmailMessage): Promise<EmailOutcome> {
    this.sent.push(message);
    const answer = this.answers.shift() ?? this.outcome;
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer);
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type Delivery = { push: string; email: string | null };

const workerRun = { timeout: 3_000 };

describe('Fallback email and delivery status (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let watchdog: INestApplicationContext | undefined;
  let dbDirectory: string;
  let pushSender: StubPushSender;
  let emailSender: StubEmailSender;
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

  function configurePush() {
    vi.stubEnv('CLMS_WEB_PUSH_PUBLIC_KEY', vapid.publicKey);
    vi.stubEnv('CLMS_WEB_PUSH_PRIVATE_KEY', vapid.privateKey);
    vi.stubEnv('CLMS_WEB_PUSH_SUBJECT', 'mailto:operator@example.test');
  }

  function configureEmail() {
    vi.stubEnv('CLMS_SMTP_URL', 'smtp://mailer:secret@smtp.example.test:587');
    vi.stubEnv('CLMS_EMAIL_FROM', 'alerts@example.test');
    vi.stubEnv('CLMS_WEBSITE_URL', 'https://clms.example.test');
  }

  function sentEmails() {
    return emailSender.sent.map(({ to, subject }) => ({ to, subject }));
  }

  async function startApp() {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PushSender)
      .useValue(pushSender)
      .overrideProvider(EmailSender)
      .useValue(emailSender)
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
      .useValue(pushSender)
      .overrideProvider(EmailSender)
      .useValue(emailSender)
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

  function subscribe(endpoint: string, cookie = cookieA) {
    return client()
      .put('/notifications/subscriptions')
      .set('Cookie', cookie)
      .send({ endpoint, expirationTime: null, keys: { p256dh, auth } })
      .expect(204);
  }

  async function monitorChildA() {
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
    await client()
      .put(`/children/${childA}/geofence`)
      .set('Cookie', cookieA)
      .send(circle)
      .expect(200);
    await setMonitoring(true).expect(200);
  }

  function setMonitoring(enabled: boolean) {
    return client()
      .put(`/children/${childA}/geofence/monitoring`)
      .set('Cookie', cookieA)
      .send({ enabled });
  }

  function sendPosition(eventId: string, offset: number, point: object) {
    vi.setSystemTime(start + offset);
    return client()
      .post(webhookPath)
      .send(gpsReport(eventId, offset, point))
      .expect(204);
  }

  async function snapshot(cookie = cookieA) {
    const response = await client()
      .get(`/children/${childA}/geofence`)
      .set('Cookie', cookie)
      .expect(200);
    return response.body as {
      activeAlert: { id: string; delivery: Delivery } | null;
      monitoringWarning: { id: string; delivery: Delivery } | null;
    };
  }

  async function openAlerts(cookie = cookieA) {
    const response = await client()
      .get('/notifications/alerts')
      .set('Cookie', cookie)
      .expect(200);
    return response.body as Array<{ id: string; delivery: Delivery }>;
  }

  async function alertDelivery() {
    const [{ activeAlert }, listed] = await Promise.all([
      snapshot(),
      openAlerts(),
    ]);
    expect(listed.map(({ delivery }) => delivery)).toEqual([
      activeAlert?.delivery,
    ]);
    return activeAlert?.delivery;
  }

  beforeEach(() => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-fallback-email-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', fixture.device_id);
    vi.stubEnv('CLMS_WEB_PUSH_PUBLIC_KEY', '');
    vi.stubEnv('CLMS_WEB_PUSH_PRIVATE_KEY', '');
    vi.stubEnv('CLMS_WEB_PUSH_SUBJECT', '');
    vi.stubEnv('CLMS_SMTP_URL', '');
    vi.stubEnv('CLMS_EMAIL_FROM', '');
    vi.stubEnv('CLMS_WEBSITE_URL', '');
    vi.setSystemTime(start);
    pushSender = new StubPushSender();
    emailSender = new StubEmailSender();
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

  describe('delivery status', () => {
    it('shows an alert push as waiting and then sent, to its owner only', async () => {
      configurePush();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'));
      await subscribe(fcmEndpoint('b-1'), cookieB);
      const send = deferred<number>();
      pushSender.answers.push(send.promise);
      await monitorChildA();
      await sendPosition('outside', 0, outside);

      await vi.waitFor(() => expect(pushSender.sent).toHaveLength(1));
      expect(await alertDelivery()).toEqual({ push: 'WAITING', email: null });
      expect(await openAlerts(cookieB)).toEqual([]);

      send.resolve(201);
      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({ push: 'SENT', email: null }),
        workerRun,
      );
    });

    it('shows an alert push as failed when the parent has no browser subscribed', async () => {
      configurePush();
      await startWithParents();
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      expect(await alertDelivery()).toEqual({ push: 'FAILED', email: null });
    });

    it('shows a refused alert push as failed', async () => {
      configurePush();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'));
      pushSender.status = 403;
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({
            push: 'FAILED',
            email: null,
          }),
        workerRun,
      );
    });

    it('shows the delivery of a monitoring interruption warning on the profile', async () => {
      configurePush();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'));
      await monitorChildA();
      await sendPosition('inside', 0, inside);
      await startWatchdog();
      vi.setSystemTime(start + 6_000);
      await vi.waitFor(
        async () =>
          expect((await snapshot()).monitoringWarning?.delivery).toEqual({
            push: 'SENT',
            email: null,
          }),
        workerRun,
      );
      await client()
        .get(`/children/${childA}/geofence`)
        .set('Cookie', cookieB)
        .expect(404);
    });
  });

  describe('fallback email', { timeout: 20_000 }, () => {
    it('emails the owner once when the parent has no browser subscribed', async () => {
      configurePush();
      configureEmail();
      await startWithParents();
      await subscribe(fcmEndpoint('b-1'), cookieB);
      await monitorChildA();
      await sendPosition('outside', 0, outside);

      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({
            push: 'FAILED',
            email: 'SENT',
          }),
        workerRun,
      );
      expect(sentEmails()).toEqual([
        {
          to: parentA.email,
          subject: 'CLMS: Demo Child A is outside the allowed area',
        },
      ]);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(1);
      expect(pushSender.sent).toHaveLength(0);
    });

    it('emails a monitoring interruption warning from the watchdog while the backend is stopped', async () => {
      configureEmail();
      await startWithParents();
      await monitorChildA();
      await sendPosition('inside', 0, inside);
      await app?.close();
      app = undefined;
      await startWatchdog();
      vi.setSystemTime(start + 6_000);

      await vi.waitFor(
        () => expect(emailSender.sent).toHaveLength(1),
        workerRun,
      );
      const [message] = emailSender.sent;
      expect(message).toEqual({
        to: parentA.email,
        subject: 'CLMS: location updates stopped for Demo Child A',
        text: [
          'Location updates for Demo Child A stopped. Last update 01 Jan 2026, 07:00:00.',
          'Last known location: 0, 0.0088\nMap: https://www.openstreetmap.org/?mlat=0&mlon=0.0088#map=17/0/0.0088',
          'CLMS cannot tell where Demo Child A is now.',
          'CLMS could not deliver this warning to your browser.',
          `Open Demo Child A's profile: https://clms.example.test/dashboard/children/${childA}`,
        ].join('\n\n'),
      });
    });

    it('emails a warning with no position when no location was ever received', async () => {
      configureEmail();
      await startWithParents();
      await startWatchdog();
      await monitorChildA();

      await vi.waitFor(
        () => expect(emailSender.sent).toHaveLength(1),
        workerRun,
      );
      expect(emailSender.sent[0].text).toBe(
        [
          'Location updates for Demo Child A stopped. No location has been received.',
          'CLMS cannot tell where Demo Child A is now.',
          'CLMS could not deliver this warning to your browser.',
          `Open Demo Child A's profile: https://clms.example.test/dashboard/children/${childA}`,
        ].join('\n\n'),
      );
    });

    it('names the child, the Vietnam time, the position, a map link, and the profile link in an alert email', async () => {
      configureEmail();
      await startWithParents();
      await monitorChildA();
      await sendPosition('outside', 1_000, outside);

      await vi.waitFor(
        () => expect(emailSender.sent).toHaveLength(1),
        workerRun,
      );
      const [message] = emailSender.sent;
      expect(message).toEqual({
        to: parentA.email,
        subject: 'CLMS: Demo Child A is outside the allowed area',
        text: [
          'Demo Child A was outside the allowed area at 01 Jan 2026, 07:00:01.',
          'Location when the alert started: 0, 0.0092\nMap: https://www.openstreetmap.org/?mlat=0&mlon=0.0092#map=17/0/0.0092',
          'CLMS could not deliver this alert to your browser.',
          `Open Demo Child A's profile: https://clms.example.test/dashboard/children/${childA}`,
        ].join('\n\n'),
      });
    });

    it.each([
      ['2026-09-30T16:59:59.000Z', '30 Sep 2026, 23:59:59'],
      ['2026-12-31T17:00:00.000Z', '01 Jan 2027, 00:00:00'],
    ])(
      'writes the report time %s as %s in Vietnam time',
      async (reported, shown) => {
        configureEmail();
        await startWithParents();
        await monitorChildA();
        await sendPosition('outside', Date.parse(reported) - start, outside);

        await vi.waitFor(
          () => expect(emailSender.sent).toHaveLength(1),
          workerRun,
        );
        expect(emailSender.sent[0].text.split('\n')[0]).toBe(
          `Demo Child A was outside the allowed area at ${shown}.`,
        );
      },
    );

    it.each([
      ['a permanent refusal', 403],
      ['a gone subscription', 410],
    ])(
      'emails once as soon as the only push ends with %s',
      async (_label, status) => {
        configurePush();
        configureEmail();
        await startWithParents();
        await subscribe(fcmEndpoint('a-1'));
        pushSender.status = status;
        await monitorChildA();
        await sendPosition('outside', 0, outside);

        await vi.waitFor(
          async () =>
            expect(await alertDelivery()).toEqual({
              push: 'FAILED',
              email: 'SENT',
            }),
          workerRun,
        );
        expect(pushSender.sent).toHaveLength(1);
        expect(emailSender.sent).toHaveLength(1);
      },
    );

    it('emails once when a push is still retrying after the delivery timeout', async () => {
      configurePush();
      configureEmail();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'));
      pushSender.status = 503;
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await vi.waitFor(() => expect(pushSender.sent).toHaveLength(1));

      await sendPosition('still-outside', 59_000, outside);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(0);
      expect(await alertDelivery()).toEqual({ push: 'WAITING', email: null });

      await sendPosition('later-outside', 60_000, outside);
      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({
            push: 'WAITING',
            email: 'SENT',
          }),
        workerRun,
      );
      vi.setSystemTime(start + 120_000);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(1);
    });

    it('sends no email when a push is sent before the delivery timeout', async () => {
      configurePush();
      configureEmail();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'));
      pushSender.answers.push(503);
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await vi.waitFor(() => expect(pushSender.sent).toHaveLength(1));

      await sendPosition('still-outside', 30_000, outside);
      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({ push: 'SENT', email: null }),
        workerRun,
      );
      vi.setSystemTime(start + 120_000);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(0);
    });

    it('keeps a sent push as sent and emails none after that browser is removed', async () => {
      configurePush();
      configureEmail();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'));
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({ push: 'SENT', email: null }),
        workerRun,
      );

      await client()
        .delete('/notifications/subscriptions')
        .set('Cookie', cookieA)
        .send({ endpoint: fcmEndpoint('a-1') })
        .expect(204);
      await sendPosition('still-outside', 61_000, outside);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(await alertDelivery()).toEqual({ push: 'SENT', email: null });
      expect(emailSender.sent).toHaveLength(0);
    });

    it('sends no email for a monitoring interruption that ended before the delivery timeout', async () => {
      configurePush();
      configureEmail();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'));
      pushSender.status = 503;
      await monitorChildA();
      await sendPosition('inside', 0, inside);
      await startWatchdog();
      vi.setSystemTime(start + 6_000);
      await vi.waitFor(
        () => expect(pushSender.sent).toHaveLength(1),
        workerRun,
      );

      await sendPosition('fresh', 30_000, inside);
      vi.setSystemTime(start + 67_000);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(0);
    });

    it('sends no email for an alert that closed before the delivery timeout', async () => {
      configurePush();
      configureEmail();
      await startWithParents();
      await subscribe(fcmEndpoint('a-1'));
      pushSender.status = 503;
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await sendPosition('inside', 30_000, inside);

      vi.setSystemTime(start + 61_000);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(0);
      expect(await openAlerts()).toEqual([]);
    });

    it('stops a waiting email when its alert closes', async () => {
      configureEmail();
      await startWithParents();
      emailSender.outcome = 'RETRY';
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({
            push: 'FAILED',
            email: 'WAITING',
          }),
        workerRun,
      );
      await sendPosition('inside', 1_000, inside);
      vi.setSystemTime(start + 30_000);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(1);
    });

    it('reports an email still refused an hour after the alert as failed and stops retrying', async () => {
      configureEmail();
      await startWithParents();
      emailSender.outcome = 'RETRY';
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await vi.waitFor(
        () => expect(emailSender.sent).toHaveLength(1),
        workerRun,
      );

      await sendPosition('an-hour-later', 3_600_000, outside);
      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({
            push: 'FAILED',
            email: 'FAILED',
          }),
        workerRun,
      );
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(1);
    });

    it('retries a refused email with backoff and reports a permanent refusal as failed', async () => {
      configureEmail();
      await startWithParents();
      emailSender.answers.push('RETRY', new Error('connection reset'));
      emailSender.outcome = 'FAILED';
      await monitorChildA();
      await sendPosition('outside', 0, outside);

      await vi.waitFor(
        () => expect(emailSender.sent).toHaveLength(1),
        workerRun,
      );
      expect(await alertDelivery()).toEqual({
        push: 'FAILED',
        email: 'WAITING',
      });
      vi.setSystemTime(start + 4_000);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(1);

      vi.setSystemTime(start + 5_500);
      await vi.waitFor(
        () => expect(emailSender.sent).toHaveLength(2),
        workerRun,
      );
      await sendPosition('still-outside', 16_000, outside);
      await vi.waitFor(
        async () =>
          expect(await alertDelivery()).toEqual({
            push: 'FAILED',
            email: 'FAILED',
          }),
        workerRun,
      );
      vi.setSystemTime(start + 600_000);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(3);
    });

    it('sends each email once while the backend and the watchdog both run', async () => {
      configureEmail();
      await startWithParents();
      const send = deferred<EmailOutcome>();
      emailSender.answers.push(send.promise);
      await startWatchdog();
      await monitorChildA();
      await sendPosition('outside', 0, outside);

      await vi.waitFor(
        () => expect(emailSender.sent).toHaveLength(1),
        workerRun,
      );
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect(emailSender.sent).toHaveLength(1);
      send.resolve('SENT');
      await vi.waitFor(
        async () => expect((await alertDelivery())?.email).toBe('SENT'),
        workerRun,
      );
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(1);
    });

    it('sends a waiting email after a restart without recording another', async () => {
      configureEmail();
      await startWithParents();
      emailSender.answers.push('RETRY');
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await vi.waitFor(
        () => expect(emailSender.sent).toHaveLength(1),
        workerRun,
      );
      await vi.waitFor(async () =>
        expect((await alertDelivery())?.email).toBe('WAITING'),
      );
      await app?.close();
      app = undefined;

      emailSender = new StubEmailSender();
      vi.setSystemTime(start + 10_000);
      await startApp();
      cookieA = await signIn(parentA);
      await sendPosition('still-outside', 10_000, outside);
      await vi.waitFor(
        async () => expect((await alertDelivery())?.email).toBe('SENT'),
        workerRun,
      );
      expect(emailSender.sent).toHaveLength(1);
      expect(
        database()
          .connection.prepare('SELECT count(*) AS count FROM fallback_emails')
          .get(),
      ).toEqual({ count: 1 });
    });

    it('records nothing without email configuration', async () => {
      await startWithParents();
      await monitorChildA();
      await sendPosition('outside', 0, outside);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(emailSender.sent).toHaveLength(0);
      expect(await alertDelivery()).toEqual({ push: 'FAILED', email: null });
    });

    it.each([
      ['a missing sender address', { CLMS_EMAIL_FROM: '' }],
      [
        'an SMTP URL with another protocol',
        { CLMS_SMTP_URL: 'https://mailer:secret@smtp.example.test' },
      ],
      [
        'a website URL with a path',
        { CLMS_WEBSITE_URL: 'https://clms.example.test/app' },
      ],
    ])(
      'refuses to start with %s and never prints the values',
      async (_label, overrides) => {
        configureEmail();
        vi.stubEnv('CLMS_DB_PATH', ':memory:');
        for (const [name, value] of Object.entries(overrides)) {
          vi.stubEnv(name, value);
        }
        const failure = await startApp().then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(failure).toBeInstanceOf(Error);
        const { message } = failure as Error;
        expect(message).toMatch(/CLMS_(SMTP_URL|EMAIL_FROM|WEBSITE_URL)/);
        expect(message).not.toContain('secret');
        expect(message).not.toContain('example.test');
        app = undefined;
      },
    );
  });

  it('upgrades a schema version 15 database, keeps deliveries, and emails no alert older than an hour', async () => {
    configurePush();
    await startWithParents();
    await subscribe(fcmEndpoint('a-1'));
    pushSender.status = 403;
    await monitorChildA();
    await sendPosition('outside', 0, outside);
    await vi.waitFor(async () =>
      expect((await alertDelivery())?.push).toBe('FAILED'),
    );
    await app?.close();
    app = undefined;
    const downgraded = new DatabaseSync(join(dbDirectory, 'demo.sqlite'));
    downgraded.exec(`${removeWarningPositions}${removeFallbackEmails}
                     PRAGMA user_version = 15;`);
    downgraded.close();

    configureEmail();
    vi.setSystemTime(start + 3_600_000);
    await startApp();
    cookieA = await signIn(parentA);
    expect(database().connection.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 17,
    });
    await sendPosition('an-hour-later', 3_600_000, outside);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await alertDelivery()).toEqual({ push: 'FAILED', email: null });
    expect(emailSender.sent).toHaveLength(0);
  });
});
