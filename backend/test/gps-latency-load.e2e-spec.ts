import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { waitForBackend } from '../src/load/backend-readiness.js';
import {
  latencyTargetMs,
  loadDeviceIds,
  runGpsLatencyLoad,
  type LatencySummary,
} from '../src/load/gps-latency-load.js';

const token = Buffer.alloc(32, 3).toString('base64url');
const load = { devices: 4, warmupSeconds: 1, durationSeconds: 3 };
const loadTestTimeoutMs = 30_000;
const readinessTimeoutMs = 2_000;

function expectOrdered(summary: LatencySummary) {
  expect(summary.p50).toBeGreaterThan(0);
  expect(summary.p50).toBeLessThanOrEqual(summary.p95);
  expect(summary.p95).toBeLessThanOrEqual(summary.p99);
  expect(summary.p99).toBeLessThanOrEqual(summary.max);
}

describe('GPS-to-result latency load (e2e)', () => {
  let app: INestApplication | undefined;
  let dbDirectory: string;

  async function startApp(listedDevices: string[]): Promise<string> {
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', listedDevices.join(','));
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.listen(0, '127.0.0.1');
    return (await app.getUrl()).replace('[::1]', '127.0.0.1');
  }

  beforeEach(() => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-load-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'load.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
  });

  afterEach(async () => {
    try {
      await app?.close();
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('finds the started backend ready through its public health check', async () => {
    const baseUrl = await startApp(loadDeviceIds(1));

    await expect(
      waitForBackend(baseUrl, { exitCode: null }, readinessTimeoutMs),
    ).resolves.toBeUndefined();
  });

  it(
    'measures every report of every device and verifies each result through the parent API',
    async () => {
      const baseUrl = await startApp(loadDeviceIds(load.devices));

      const report = await runGpsLatencyLoad({
        baseUrl,
        database: app!.get(SqliteDatabase),
        webhookToken: token,
        ...load,
      });

      const expectedSamples = load.devices * load.durationSeconds;
      expect(report.gpsToResult.samples).toBe(expectedSamples);
      expectOrdered(report.gpsToResult);
      expect(report.parentReads.samples).toBeGreaterThan(0);
      expectOrdered(report.parentReads);
      expect(report.errors).toEqual({ status: {}, network: 0, mismatches: 0 });
      expect(report.verifiedDevices).toBe(load.devices);
      expect(report.geofenceShapes).toEqual({ CIRCLE: 2, POLYGON: 2 });
      expect(report.passed).toBe(true);
    },
    loadTestTimeoutMs,
  );

  it(
    'counts refused reports and the stale result of an unlisted device as errors that fail the run',
    async () => {
      const baseUrl = await startApp(loadDeviceIds(load.devices - 1));

      const report = await runGpsLatencyLoad({
        baseUrl,
        database: app!.get(SqliteDatabase),
        webhookToken: token,
        ...load,
      });

      const reportsPerDevice = load.warmupSeconds + load.durationSeconds;
      expect(report.errors.status).toEqual({ '403': reportsPerDevice });
      expect(report.errors.network).toBe(0);
      expect(report.errors.mismatches).toBe(1);
      expect(report.verifiedDevices).toBe(load.devices - 1);
      expect(report.gpsToResult.p95).toBeLessThan(latencyTargetMs);
      expect(report.passed).toBe(false);
    },
    loadTestTimeoutMs,
  );
});
