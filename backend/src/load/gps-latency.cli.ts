import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { RateLimitSettings } from '../rate-limits/rate-limit-settings.js';
import {
  latencyTargetMs,
  loadDeviceIds,
  pollIntervalMs,
  reportIntervalMs,
  runGpsLatencyLoad,
  type LatencySummary,
  type LoadReport,
  type LoadSettings,
} from './gps-latency-load.js';

const port = 3106;
const host = '127.0.0.1';
const baseUrl = `http://${host}:${port}`;
const rateLimitPrefix = 'CLMS_RATE_LIMIT_';
const startupTimeoutMs = 30_000;

const positiveInteger = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.number().int().max(100_000));
const options = z.strictObject({
  devices: positiveInteger.default(100),
  warmup: positiveInteger.default(10),
  duration: positiveInteger.default(60),
});

function parseOptions(): LoadSettings | undefined {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        devices: { type: 'string' },
        warmup: { type: 'string' },
        duration: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    });
    const parsed = options.safeParse(values);
    return parsed.success
      ? {
          devices: parsed.data.devices,
          warmupSeconds: parsed.data.warmup,
          durationSeconds: parsed.data.duration,
        }
      : undefined;
  } catch {
    return undefined;
  }
}

async function portIsTaken(): Promise<boolean> {
  const socket = connect(port, host);
  try {
    await once(socket, 'connect');
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

async function waitForBackend(backend: ChildProcess): Promise<void> {
  const deadline = Date.now() + startupTimeoutMs;
  while (Date.now() < deadline) {
    if (backend.exitCode !== null) {
      throw new Error(`The backend exited with code ${backend.exitCode}.`);
    }
    try {
      const response = await fetch(`${baseUrl}/`);
      if (response.ok) {
        return;
      }
    } catch {
      await delay(200);
      continue;
    }
    await delay(200);
  }
  throw new Error(`The backend did not answer within ${startupTimeoutMs} ms.`);
}

async function stopBackend(backend: ChildProcess): Promise<void> {
  if (backend.exitCode !== null || backend.signalCode !== null) {
    return;
  }
  const exited = once(backend, 'exit');
  backend.kill();
  await exited;
}

function milliseconds(value: number): string {
  return value.toFixed(1);
}

function latencyLine(name: string, summary: LatencySummary): string {
  return `${name} (ms): samples ${summary.samples}, p50 ${milliseconds(summary.p50)}, p95 ${milliseconds(summary.p95)}, p99 ${milliseconds(summary.p99)}, max ${milliseconds(summary.max)}`;
}

function anonymousRequestLimit(devices: number): number {
  return Math.max(1_000, devices * 4);
}

function rateLimitLines(): string[] {
  const settings = new RateLimitSettings();
  const seconds = (windowMs: number) => windowMs / 1_000;
  const values: Record<string, number> = {
    LOGIN_ACCOUNT_FAILURES: settings.loginAccountFailures.limit,
    LOGIN_CLIENT_FAILURES: settings.loginClientFailures.limit,
    LOGIN_WINDOW_SECONDS: seconds(settings.loginAccountFailures.windowMs),
    PARENT_REQUESTS: settings.parentRequests.limit,
    ANONYMOUS_REQUESTS: settings.anonymousRequests.limit,
    API_WINDOW_SECONDS: seconds(settings.parentRequests.windowMs),
    WEBHOOK_DEVICE_REQUESTS: settings.webhookDeviceRequests.limit,
    WEBHOOK_WINDOW_SECONDS: seconds(settings.webhookDeviceRequests.windowMs),
  };
  return Object.entries(values).map(
    ([name, value]) => `  ${rateLimitPrefix}${name}=${value}`,
  );
}

function errorLine({ errors }: LoadReport): string {
  const statuses = Object.entries(errors.status).map(
    ([status, count]) => `status ${status}: ${count}`,
  );
  return `Errors: ${[...statuses, `network: ${errors.network}`, `result mismatches: ${errors.mismatches}`].join(', ')}`;
}

function print(report: LoadReport): void {
  const { settings } = report;
  const [cpu] = cpus();
  console.log(
    [
      'GPS-to-result latency load (SCRUM-29)',
      `Load: ${settings.devices} devices, one report every ${reportIntervalMs / 1_000} s each, ${settings.warmupSeconds} s warm-up, ${settings.durationSeconds} s measured, parent polling every ${pollIntervalMs / 1_000} s`,
      `Machine: Node.js ${process.version}, ${process.platform} ${process.arch}, ${cpu?.model.trim() ?? 'unknown CPU'} (${cpus().length} logical CPUs)`,
      'Rate limits:',
      ...rateLimitLines(),
      `Geofences: ${report.geofenceShapes.CIRCLE} circular, ${report.geofenceShapes.POLYGON} four-point`,
      latencyLine('GPS-to-result latency', report.gpsToResult),
      latencyLine('Parent read latency', report.parentReads),
      errorLine(report),
      `Verified devices: ${report.verifiedDevices}/${settings.devices}`,
      `Result: ${report.passed ? 'PASS' : 'FAIL'} (target p95 under ${latencyTargetMs} ms with no errors)`,
    ].join('\n'),
  );
}

async function run(settings: LoadSettings): Promise<boolean> {
  if (await portIsTaken()) {
    throw new Error(`Port ${port} is already in use. Stop that process first.`);
  }
  const directory = mkdtempSync(join(tmpdir(), 'clms-gps-latency-'));
  const webhookToken = randomBytes(32).toString('base64url');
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
    [`${rateLimitPrefix}ANONYMOUS_REQUESTS`]: String(
      anonymousRequestLimit(settings.devices),
    ),
    PORT: String(port),
  });
  const backend = spawn(
    process.execPath,
    [join(import.meta.dirname, '..', 'main.js')],
    { env: process.env, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  let database: SqliteDatabase | undefined;
  try {
    await waitForBackend(backend);
    database = new SqliteDatabase();
    const report = await runGpsLatencyLoad({
      baseUrl,
      database,
      webhookToken,
      ...settings,
    });
    print(report);
    return report.passed;
  } finally {
    try {
      database?.onModuleDestroy();
    } finally {
      await stopBackend(backend);
      rmSync(directory, { force: true, recursive: true, maxRetries: 5 });
    }
  }
}

const settings = parseOptions();
if (!settings) {
  console.error(
    'Usage: npm run load:gps-latency -- [--devices <n>] [--warmup <seconds>] [--duration <seconds>] (defaults 100, 10, 60)',
  );
  process.exitCode = 1;
} else {
  try {
    process.exitCode = (await run(settings)) ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
