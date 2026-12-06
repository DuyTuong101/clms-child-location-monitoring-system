import { createECDH, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { globalAgent, request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { generateVAPIDKeys } from 'web-push';
import { AppModule } from '../src/app.module.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import {
  prepareAbuseLoad,
  runAbuseLoad,
  type AbuseSettings,
} from '../src/load/abuse-load.js';
import {
  loadDeviceIds,
  type LatencySummary,
} from '../src/load/gps-latency-load.js';
import { startLocalPushService } from '../src/load/local-push-service.js';
import { createLoopbackCertificate } from '../src/load/loopback-certificate.js';
import { WebPushSender } from '../src/notifications/web-push-sender.js';
import { WebPushSettings } from '../src/notifications/web-push-settings.js';

const vapid = generateVAPIDKeys();
const token = Buffer.alloc(32, 9).toString('base64url');
const loadTestTimeoutMs = 60_000;
const quietLoad: AbuseSettings = {
  devices: 10,
  warmupSeconds: 1,
  durationSeconds: 5,
  attackRate: 0,
};
const certificate = createLoopbackCertificate();

function browserKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
}

function post(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    request(url, { method: 'POST' }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    })
      .on('error', reject)
      .end();
  });
}

function expectOrdered(summary: LatencySummary) {
  expect(summary.samples).toBeGreaterThan(0);
  expect(summary.p50).toBeGreaterThan(0);
  expect(summary.p50).toBeLessThanOrEqual(summary.p95);
  expect(summary.p95).toBeLessThanOrEqual(summary.p99);
  expect(summary.p99).toBeLessThanOrEqual(summary.max);
}

describe('Abuse load (e2e)', () => {
  let trustedAuthorities: typeof globalAgent.options.ca;
  let app: INestApplication | undefined;
  let dbDirectory: string;

  async function startApp(): Promise<string> {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.listen(0, '127.0.0.1');
    return (await app.getUrl()).replace('[::1]', '127.0.0.1');
  }

  async function restartApp(limits: Record<string, string>): Promise<string> {
    await app?.close();
    app = undefined;
    vi.stubEnv('CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS', undefined);
    for (const [name, value] of Object.entries(limits)) {
      vi.stubEnv(name, value);
    }
    return startApp();
  }

  async function runLoad(
    settings: AbuseSettings,
    limits: Record<string, string> = {},
    answer?: (endpoint: string) => number,
  ) {
    const pushService = await startLocalPushService(certificate, answer);
    try {
      const setupUrl = await startApp();
      const prepared = await prepareAbuseLoad({
        baseUrl: setupUrl,
        database: app!.get(SqliteDatabase),
        webhookToken: token,
        devices: settings.devices,
        pushService,
      });
      const baseUrl = await restartApp(limits);
      const report = await runAbuseLoad({
        baseUrl,
        database: app!.get(SqliteDatabase),
        webhookToken: token,
        prepared,
        pushService,
        ...settings,
      });
      return { report, pushService };
    } finally {
      await pushService.stop();
    }
  }

  beforeAll(() => {
    trustedAuthorities = globalAgent.options.ca;
    globalAgent.options.ca = certificate.certificatePem;
  });

  afterAll(() => {
    globalAgent.options.ca = trustedAuthorities;
  });

  beforeEach(() => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-abuse-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'load.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv(
      'CLMS_ARDUINO_WEBHOOK_DEVICE_ID',
      loadDeviceIds(quietLoad.devices).join(','),
    );
    vi.stubEnv('CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS', '1000');
    vi.stubEnv('CLMS_WEB_PUSH_PUBLIC_KEY', vapid.publicKey);
    vi.stubEnv('CLMS_WEB_PUSH_PRIVATE_KEY', vapid.privateKey);
    vi.stubEnv('CLMS_WEB_PUSH_SUBJECT', 'mailto:operator@example.test');
  });

  afterEach(async () => {
    try {
      await app?.close();
      app = undefined;
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('receives a verified Web Push send on a known endpoint and refuses unknown paths', async () => {
    const pushService = await startLocalPushService(certificate);
    try {
      const endpoint = pushService.endpointFor('parent-1');
      const sender = new WebPushSender(new WebPushSettings());

      const status = await sender.send({
        target: { endpoint, ...browserKeys() },
        payload: JSON.stringify({ kind: 'OUT_OF_AREA' }),
        topic: 'abc123',
      });
      const unknown = await post(`${endpoint}-unknown`);

      expect(status).toBe(201);
      expect(pushService.receipts()).toEqual([
        { endpoint, topic: 'abc123', receivedAt: expect.any(Number) },
      ]);
      expect(unknown).toBe(404);
      expect(pushService.unknownRequests()).toBe(1);
    } finally {
      await pushService.stop();
    }
  });

  it(
    'records and pushes one alert notification for every out-of-area crossing',
    async () => {
      const { report } = await runLoad(quietLoad);

      const { alerts } = report;
      expect(alerts.expected).toBeGreaterThan(0);
      expect(alerts.recorded).toBe(alerts.expected);
      expect(alerts.deliveries).toEqual({ SENT: alerts.expected });
      expect(alerts.pushesReceived).toBe(alerts.expected);
      expect(alerts.errors).toEqual({});
      expectOrdered(report.alertToPush);
      expect(report.legitimate.errors).toEqual({
        status: {},
        network: 0,
        mismatches: 0,
      });
      expect(report.passed).toBe(true);
    },
    loadTestTimeoutMs,
  );

  it(
    'refuses every attack stream through its rate limit while monitoring and alerts continue',
    async () => {
      const attackRate = 10;
      const { report } = await runLoad(
        { ...quietLoad, attackRate },
        { CLMS_RATE_LIMIT_WEBHOOK_DEVICE_REQUESTS: '20' },
      );

      const { signInGuessing, webhookSpamValidToken, webhookSpamWrongToken } =
        report.attacks;
      expect(Object.keys(signInGuessing.status).sort()).toEqual(['401', '429']);
      expect(Object.keys(webhookSpamValidToken.status).sort()).toEqual([
        '403',
        '429',
      ]);
      expect(Object.keys(webhookSpamWrongToken.status)).toEqual(['404']);
      for (const stream of Object.values(report.attacks)) {
        expect(stream.sent).toBe(
          attackRate * (quietLoad.warmupSeconds + quietLoad.durationSeconds),
        );
        expect(stream.errors).toBe(0);
      }
      expect(report.legitimate.errors).toEqual({
        status: {},
        network: 0,
        mismatches: 0,
      });
      expect(report.alerts.errors).toEqual({});
      expect(report.alerts.recorded).toBe(report.alerts.expected);
      expect(report.passed).toBe(true);
    },
    loadTestTimeoutMs,
  );

  it(
    'fails the run when a rate-limited attack stream is never refused with 429',
    async () => {
      const { report } = await runLoad(
        { ...quietLoad, attackRate: 1 },
        { CLMS_RATE_LIMIT_WEBHOOK_DEVICE_REQUESTS: '20' },
      );

      expect(report.attacks.signInGuessing.limited).toBe(false);
      expect(report.attacks.webhookSpamValidToken.limited).toBe(false);
      expect(report.alerts.errors).toEqual({});
      expect(report.passed).toBe(false);
    },
    loadTestTimeoutMs,
  );

  it(
    'fails the run when the push service refuses the alerts of one parent',
    async () => {
      let refused: string | undefined;
      const { report } = await runLoad(quietLoad, {}, (endpoint) => {
        refused ??= endpoint;
        return endpoint === refused ? 400 : 201;
      });

      expect(report.alerts.errors['delivery not sent']).toBeGreaterThan(0);
      expect(report.alerts.deliveries.FAILED).toBeGreaterThan(0);
      expect(report.passed).toBe(false);
    },
    loadTestTimeoutMs,
  );
});
