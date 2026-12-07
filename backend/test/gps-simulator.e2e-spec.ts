import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import {
  describeSimulatedReport,
  GpsSimulatorError,
  simulateGps,
  type SimulatedReport,
  type SimulatorSettings,
} from '../src/location/gps-simulator.js';
import { readSessionCookie } from './parent-session-cookie.js';

const token = Buffer.alloc(32, 7).toString('base64url');
const device = { deviceId: 'simulated-device', thingId: 'simulated-thing' };
const parent = {
  email: 'simulator-parent@example.test',
  password: 'A-fictitious-demo-password',
};
const center = { lat: 10.77, lon: 106.66 };
const circle = { type: 'CIRCLE', center, radiusMeters: 100 };
const dart = {
  type: 'POLYGON',
  points: [
    { lat: 10.77, lon: 106.66 },
    { lat: 10.78, lon: 106.665 },
    { lat: 10.77, lon: 106.67 },
    { lat: 10.777, lon: 106.665 },
  ],
};
const metersPerDegreeLat = (6_371_008.8 * Math.PI) / 180;
const fastIntervalMs = 100;
const testTimeoutMs = 20_000;

function distanceMeters(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const haversine =
    Math.sin(radians(to.lat - from.lat) / 2) ** 2 +
    Math.cos(radians(from.lat)) *
      Math.cos(radians(to.lat)) *
      Math.sin(radians(to.lon - from.lon) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(haversine));
}

describe('GPS simulator (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let baseUrl: string;
  let cookie: string;
  let childId: string;

  function client() {
    return request(app.getHttpServer());
  }

  function settings(
    overrides: Partial<SimulatorSettings> = {},
  ): SimulatorSettings {
    return {
      baseUrl,
      token,
      deviceId: device.deviceId,
      where: 'inside',
      distanceMeters: 200,
      intervalMs: fastIntervalMs,
      count: 3,
      ...overrides,
    };
  }

  async function simulate(
    overrides: Partial<SimulatorSettings> = {},
  ): Promise<SimulatedReport[]> {
    const reports: SimulatedReport[] = [];
    await simulateGps(app.get(SqliteDatabase), settings(overrides), (report) =>
      reports.push(report),
    );
    return reports;
  }

  async function pair() {
    const code = issuePairingCode(app.get(SqliteDatabase), {
      profileId: childId,
      ...device,
    });
    await client()
      .post(`/children/${childId}/pairing`)
      .set('Cookie', cookie)
      .send({ code })
      .expect(201);
  }

  async function saveArea(geofence: object) {
    await client()
      .put(`/children/${childId}/geofence`)
      .set('Cookie', cookie)
      .send(geofence)
      .expect(200);
    await client()
      .put(`/children/${childId}/geofence/monitoring`)
      .set('Cookie', cookie)
      .send({ enabled: true })
      .expect(200);
  }

  async function readSnapshot() {
    const { body } = await client()
      .get(`/children/${childId}/geofence`)
      .set('Cookie', cookie)
      .expect(200);
    return body as { result: string; activeAlert: { id: string } | null };
  }

  async function readLocation() {
    const { body } = await client()
      .get(`/children/${childId}/location`)
      .set('Cookie', cookie)
      .expect(200);
    return body as {
      locationStatus: string;
      location: { lat: number; lon: number } | null;
    };
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-simulator-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', device.deviceId);
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.listen(0, '127.0.0.1');
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    await client().post('/auth/register').send(parent).expect(201);
    const login = await client().post('/auth/login').send(parent).expect(200);
    cookie = readSessionCookie(login).split(';')[0];
    const { body } = await client()
      .post('/children')
      .set('Cookie', cookie)
      .send({ displayName: 'Simulated Child' })
      .expect(201);
    childId = (body as { id: string }).id;
  });

  afterEach(async () => {
    try {
      await app?.close();
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it(
    'keeps the paired child at the centre of its circle with fresh, accepted reports',
    async () => {
      await pair();
      await saveArea(circle);

      const reports = await simulate();

      expect(reports.map(({ status }) => status)).toEqual([204, 204, 204]);
      expect(reports.every(({ inside }) => inside === true)).toBe(true);
      expect(await readSnapshot()).toMatchObject({
        result: 'INSIDE',
        activeAlert: null,
      });
      expect(await readLocation()).toMatchObject({
        locationStatus: 'FRESH',
        location: center,
      });
    },
    testTimeoutMs,
  );

  it(
    'walks the child out past the circle edge without a GPS jump and opens an out-of-area alert',
    async () => {
      await pair();
      await saveArea(circle);
      await simulate({ count: 2 });

      const reports = await simulate({ where: 'outside', count: 16 });

      expect(reports.every(({ status }) => status === 204)).toBe(true);
      const path = [center, ...reports];
      for (let index = 1; index < path.length; index += 1) {
        expect(distanceMeters(path[index - 1], path[index])).toBeLessThan(50);
      }
      const last = reports.at(-1)!;
      expect(distanceMeters(center, last)).toBeCloseTo(300, 0);
      expect(last.inside).toBe(false);
      expect(await readLocation()).toMatchObject({
        locationStatus: 'FRESH',
        location: { lat: last.lat, lon: last.lon },
      });
      const snapshot = await readSnapshot();
      expect(snapshot.result).toBe('OUTSIDE');
      expect(snapshot.activeAlert).not.toBeNull();
    },
    testTimeoutMs,
  );

  it(
    'goes straight to the target when no recent report could make the move a GPS jump',
    async () => {
      await pair();
      await saveArea(circle);

      const [first] = await simulate({
        where: 'outside',
        distanceMeters: 1_000,
        count: 1,
      });

      expect(first.status).toBe(204);
      expect(distanceMeters(center, first)).toBeCloseTo(1_100, 0);
      expect((await readSnapshot()).result).toBe('OUTSIDE');
    },
    testTimeoutMs,
  );

  it(
    'finds a point inside a four-point area whose corner average lies outside it, then leaves it',
    async () => {
      await pair();
      await saveArea(dart);

      const inside = await simulate({ count: 1 });
      expect(inside[0]).toMatchObject({ status: 204, inside: true });
      expect((await readSnapshot()).result).toBe('INSIDE');

      const outside = await simulate({
        where: 'outside',
        distanceMeters: 50,
        count: 12,
      });
      const last = outside.at(-1)!;
      expect(last.status).toBe(204);
      expect(last.inside).toBe(false);
      expect((last.lat - 10.78) * metersPerDegreeLat).toBeGreaterThanOrEqual(
        49.9,
      );
      expect((await readSnapshot()).result).toBe('OUTSIDE');
    },
    testTimeoutMs,
  );

  it(
    'sends the latest known point, or a fixed starting point, when no allowed area is saved',
    async () => {
      await pair();

      const reports = await simulate({ count: 2 });

      expect(reports.map(({ status }) => status)).toEqual([204, 204]);
      expect(reports.every(({ inside }) => inside === null)).toBe(true);
      expect(reports[1]).toMatchObject({
        lat: reports[0].lat,
        lon: reports[0].lon,
      });
      expect((await readLocation()).locationStatus).toBe('FRESH');
    },
    testTimeoutMs,
  );

  it('refuses a device that is not paired with a child before sending anything', async () => {
    const sent = simulate();

    await expect(sent).rejects.toThrow(GpsSimulatorError);
    await expect(sent).rejects.toThrow(/not paired/);
    expect((await readLocation()).locationStatus).toBe('UNAVAILABLE');
  });

  it('stops at a token the API rejects and never prints the token', async () => {
    await pair();
    const wrongToken = Buffer.alloc(32, 8).toString('base64url');
    const lines: string[] = [];

    const sent = simulateGps(
      app.get(SqliteDatabase),
      settings({ token: wrongToken }),
      (report) => lines.push(describeSimulatedReport(report)),
    );

    const error = await sent.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(GpsSimulatorError);
    expect((error as Error).message).toMatch(/token/);
    for (const text of [...lines, (error as Error).message]) {
      expect(text).not.toContain(wrongToken);
      expect(text).not.toContain(token);
    }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('404');
    expect((await readLocation()).locationStatus).toBe('UNAVAILABLE');
  });

  it('stops at a device the API does not accept', async () => {
    await pair();
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', 'another-device');
    await app.close();
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.listen(0, '127.0.0.1');
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');

    await expect(simulate()).rejects.toThrow(/CLMS_ARDUINO_WEBHOOK_DEVICE_ID/);
  });

  it('stops when told to and reports what it sent', async () => {
    await pair();
    await saveArea(circle);
    const controller = new AbortController();
    const reports: SimulatedReport[] = [];

    await simulateGps(
      app.get(SqliteDatabase),
      settings({ count: undefined, signal: controller.signal }),
      (report) => {
        reports.push(report);
        if (reports.length === 2) {
          controller.abort();
        }
      },
    );

    expect(reports).toHaveLength(2);
  });
});
