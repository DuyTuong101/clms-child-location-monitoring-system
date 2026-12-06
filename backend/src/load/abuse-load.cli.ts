import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { generateVAPIDKeys } from 'web-push';
import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';
import {
  attackStreams,
  prepareAbuseLoad,
  runAbuseLoad,
  type AbuseReport,
  type AbuseSettings,
} from './abuse-load.js';
import {
  latencyTargetMs,
  loadDeviceIds,
  pollIntervalMs,
  reportIntervalMs,
} from './gps-latency-load.js';
import {
  errorLine,
  latencyLine,
  loadHost,
  machineLine,
  portIsTaken,
  positiveInteger,
  rateLimitLines,
  rateLimitPrefix,
  setupAnonymousRequestLimit,
  startBackend,
  stopBackend,
  withoutRateLimits,
} from './load-backend.js';
import { startLocalPushService } from './local-push-service.js';
import { createLoopbackCertificate } from './loopback-certificate.js';

const defaultPort = 3116;
const loadSize = positiveInteger(100_000);
const options = z.strictObject({
  devices: loadSize.default(100),
  warmup: loadSize.default(10),
  duration: loadSize.default(60),
  'attack-rate': loadSize.default(100),
  port: positiveInteger(65_535).default(defaultPort),
});

const streamNames: Record<(typeof attackStreams)[number], string> = {
  signInGuessing: 'Sign-in guessing',
  webhookSpamValidToken: 'Webhook spam, valid token',
  webhookSpamWrongToken: 'Webhook spam, wrong token',
};

interface AbuseRun {
  port: number;
  settings: AbuseSettings;
}

function parseOptions(): AbuseRun | undefined {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        devices: { type: 'string' },
        warmup: { type: 'string' },
        duration: { type: 'string' },
        'attack-rate': { type: 'string' },
        port: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    });
    const parsed = options.safeParse(values);
    return parsed.success
      ? {
          port: parsed.data.port,
          settings: {
            devices: parsed.data.devices,
            warmupSeconds: parsed.data.warmup,
            durationSeconds: parsed.data.duration,
            attackRate: parsed.data['attack-rate'],
          },
        }
      : undefined;
  } catch {
    return undefined;
  }
}

function counts(values: Record<string, number>): string {
  const entries = Object.entries(values);
  return entries.length === 0
    ? 'none'
    : entries.map(([name, count]) => `${name}: ${count}`).join(', ');
}

function print(report: AbuseReport): void {
  const { settings, legitimate, alerts } = report;
  console.log(
    [
      'Alerts under a request flood during GPS load (SCRUM-39)',
      `Load: ${settings.devices} devices, one report every ${reportIntervalMs / 1_000} s each, ${settings.warmupSeconds} s warm-up, ${settings.durationSeconds} s measured, parent polling every ${pollIntervalMs / 1_000} s`,
      `Attack: ${attackStreams.length} streams at ${settings.attackRate} requests per second each, from the start of the warm-up`,
      machineLine(),
      'Rate limits of the measured backend:',
      ...rateLimitLines(),
      latencyLine('GPS-to-result latency', legitimate.gpsToResult),
      latencyLine('Parent read latency', legitimate.parentReads),
      latencyLine('Alert-to-push latency', report.alertToPush),
      errorLine('Legitimate errors', legitimate.errors),
      `Verified devices: ${legitimate.verifiedDevices}/${settings.devices}`,
      ...attackStreams.map((stream) => {
        const attack = report.attacks[stream];
        return `${streamNames[stream]}: sent ${attack.sent}, answers ${counts(attack.status)}, network failures ${attack.network}, errors ${attack.errors}${attack.mustBeLimited ? `, rate limited ${attack.limited ? 'yes' : 'no'}` : ''}`;
      }),
      `Alerts: ${alerts.expected} out-of-area crossings, ${alerts.recorded} alert notifications, deliveries ${counts(alerts.deliveries)}, ${alerts.pushesReceived} pushes received`,
      `Alert errors: ${counts(alerts.errors)}`,
      `Result: ${report.passed ? 'PASS' : 'FAIL'} (GPS-to-result, parent read, and alert-to-push p95 under ${latencyTargetMs} ms, no legitimate, abuse, or alert errors, and every rate-limited stream refused with 429)`,
    ].join('\n'),
  );
}

async function cleanUp(steps: Array<() => unknown>): Promise<void> {
  let failure: unknown;
  for (const step of steps.reverse()) {
    try {
      await step();
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== undefined) {
    throw failure;
  }
}

async function run({ port, settings }: AbuseRun): Promise<boolean> {
  if (await portIsTaken(port)) {
    throw new Error(`Port ${port} is already in use. Stop that process first.`);
  }
  const baseUrl = `http://${loadHost}:${port}`;
  const directory = mkdtempSync(join(tmpdir(), 'clms-abuse-load-'));
  const cleanups: Array<() => unknown> = [
    () => rmSync(directory, { force: true, recursive: true, maxRetries: 5 }),
  ];
  try {
    const certificate = createLoopbackCertificate();
    const certificatePath = join(directory, 'push-service.pem');
    writeFileSync(certificatePath, certificate.certificatePem);
    const webhookToken = randomBytes(32).toString('base64url');
    const pushKeys = generateVAPIDKeys();
    for (const name of Object.keys(process.env)) {
      if (name.startsWith(rateLimitPrefix)) {
        delete process.env[name];
      }
    }
    Object.assign(process.env, {
      CLMS_DB_PATH: join(directory, 'load.sqlite'),
      CLMS_ARDUINO_WEBHOOK_TOKEN: webhookToken,
      CLMS_MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
      CLMS_ARDUINO_WEBHOOK_DEVICE_ID: loadDeviceIds(settings.devices).join(','),
      CLMS_WEB_PUSH_PUBLIC_KEY: pushKeys.publicKey,
      CLMS_WEB_PUSH_PRIVATE_KEY: pushKeys.privateKey,
      CLMS_WEB_PUSH_SUBJECT: 'mailto:load-test@example.test',
      NODE_EXTRA_CA_CERTS: certificatePath,
      PORT: String(port),
    });
    const measuredEnvironment = withoutRateLimits(process.env);
    const setupEnvironment = {
      ...measuredEnvironment,
      [`${rateLimitPrefix}ANONYMOUS_REQUESTS`]: String(
        setupAnonymousRequestLimit(settings.devices),
      ),
    };
    const pushService = await startLocalPushService(certificate);
    cleanups.push(() => pushService.stop());
    let backend = await startBackend(baseUrl, setupEnvironment);
    cleanups.push(() => stopBackend(backend));
    const database = new SqliteDatabase();
    cleanups.push(() => database.onModuleDestroy());
    const prepared = await prepareAbuseLoad({
      baseUrl,
      database,
      webhookToken,
      devices: settings.devices,
      pushService,
    });
    await stopBackend(backend);
    backend = await startBackend(baseUrl, measuredEnvironment);
    const report = await runAbuseLoad({
      baseUrl,
      database,
      webhookToken,
      prepared,
      pushService,
      warmupSeconds: settings.warmupSeconds,
      durationSeconds: settings.durationSeconds,
      attackRate: settings.attackRate,
    });
    print(report);
    return report.passed;
  } finally {
    await cleanUp(cleanups);
  }
}

const abuseRun = parseOptions();
if (!abuseRun) {
  console.error(
    `Usage: npm run load:abuse -- [--devices <n>] [--warmup <seconds>] [--duration <seconds>] [--attack-rate <requests per second per stream>] [--port <port>] (defaults 100, 10, 60, 100, ${defaultPort})`,
  );
  process.exitCode = 1;
} else {
  try {
    process.exitCode = (await run(abuseRun)) ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
