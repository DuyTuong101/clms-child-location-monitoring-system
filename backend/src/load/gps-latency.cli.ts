import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';
import {
  latencyTargetMs,
  loadDeviceIds,
  pollIntervalMs,
  reportIntervalMs,
  runGpsLatencyLoad,
  type LoadReport,
  type LoadSettings,
} from './gps-latency-load.js';
import {
  latencyLine,
  loadHost as host,
  machineLine,
  portIsTaken,
  positiveInteger,
  rateLimitLines,
  rateLimitPrefix,
  startBackend,
  stopBackend,
} from './load-backend.js';

const defaultPort = 3106;
const loadSize = positiveInteger(100_000);
const options = z.strictObject({
  devices: loadSize.default(100),
  warmup: loadSize.default(10),
  duration: loadSize.default(60),
  port: positiveInteger(65_535).default(defaultPort),
});

interface LoadRun {
  port: number;
  settings: LoadSettings;
}

function parseOptions(): LoadRun | undefined {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        devices: { type: 'string' },
        warmup: { type: 'string' },
        duration: { type: 'string' },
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
          },
        }
      : undefined;
  } catch {
    return undefined;
  }
}

function anonymousRequestLimit(devices: number): number {
  return Math.max(1_000, devices * 4);
}

function errorLine({ errors }: LoadReport): string {
  const statuses = Object.entries(errors.status).map(
    ([status, count]) => `status ${status}: ${count}`,
  );
  return `Errors: ${[...statuses, `network: ${errors.network}`, `result mismatches: ${errors.mismatches}`].join(', ')}`;
}

function print(report: LoadReport): void {
  const { settings } = report;
  console.log(
    [
      'GPS-to-result latency load (SCRUM-29)',
      `Load: ${settings.devices} devices, one report every ${reportIntervalMs / 1_000} s each, ${settings.warmupSeconds} s warm-up, ${settings.durationSeconds} s measured, parent polling every ${pollIntervalMs / 1_000} s`,
      machineLine(),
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

async function run({ port, settings }: LoadRun): Promise<boolean> {
  if (await portIsTaken(port)) {
    throw new Error(`Port ${port} is already in use. Stop that process first.`);
  }
  const baseUrl = `http://${host}:${port}`;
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
  let backend: ChildProcess | undefined;
  let database: SqliteDatabase | undefined;
  try {
    backend = await startBackend(baseUrl, process.env);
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
      if (backend) {
        await stopBackend(backend);
      }
      rmSync(directory, { force: true, recursive: true, maxRetries: 5 });
    }
  }
}

const loadRun = parseOptions();
if (!loadRun) {
  console.error(
    `Usage: npm run load:gps-latency -- [--devices <n>] [--warmup <seconds>] [--duration <seconds>] [--port <port>] (defaults 100, 10, 60, ${defaultPort})`,
  );
  process.exitCode = 1;
} else {
  try {
    process.exitCode = (await run(loadRun)) ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
