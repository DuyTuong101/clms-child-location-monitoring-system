import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { issuePairingCode } from '../children/pairing-codes.js';
import type { SqliteDatabase } from '../database/sqlite-database.js';

export type LoadSettings = {
  devices: number;
  warmupSeconds: number;
  durationSeconds: number;
};

export type LoadEndpoint = {
  baseUrl: string;
  webhookToken: string;
};

export type LoadTarget = LoadSettings &
  LoadEndpoint & {
    database: SqliteDatabase;
  };

export type LoadTiming = Pick<
  LoadSettings,
  'warmupSeconds' | 'durationSeconds'
>;

export type AcceptedReport = {
  updatedAt: number;
  inside: boolean;
  sentAt: number;
  scheduledAt: number;
};

export type LoadStream = {
  intervalMs: number;
  send(scheduledAt: number): Promise<void>;
};

export type LoadOptions = {
  streams?: LoadStream[];
  onAccepted?: (device: LoadDevice, report: AcceptedReport) => void;
};

export type MeasuredLoad = LoadReport & { measureFrom: number };

export type LatencySummary = {
  samples: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
};

export type LoadErrors = {
  status: Record<string, number>;
  network: number;
  mismatches: number;
};

export type LoadReport = {
  settings: LoadSettings;
  gpsToResult: LatencySummary;
  parentReads: LatencySummary;
  errors: LoadErrors;
  verifiedDevices: number;
  geofenceShapes: { CIRCLE: number; POLYGON: number };
  passed: boolean;
};

type Method = 'GET' | 'POST' | 'PUT';
type RequestOptions = { body?: unknown; cookie?: string };
export type Reply = {
  response?: Response;
  body?: unknown;
  sentAt: number;
  elapsedMs: number;
};
type Point = { lat: number; lon: number };
type Shape = 'CIRCLE' | 'POLYGON';
type GeofenceBody =
  | { type: 'CIRCLE'; center: Point; radiusMeters: number }
  | { type: 'POLYGON'; points: Point[] };
type ChildResource = 'location' | 'geofence';
export type LoadDevice = {
  index: number;
  parentId: string;
  email: string;
  deviceId: string;
  thingId: string;
  childId: string;
  cookie: string;
  shape: Shape;
  reportsSent: number;
  newestAccepted?: { updatedAt: number; inside: boolean };
};

export const latencyTargetMs = 1_000;
export const reportIntervalMs = 1_000;
export const pollIntervalMs = 2_000;
const childResources: ChildResource[] = ['location', 'geofence'];
const insideStreak = 10;
const requestTimeoutMs = 10_000;
export const cloudUpdateLeadMs = 100;
const setupConcurrency = 10;
const parentPassword = 'Load-test-fictitious-password';
export const loadParentEmail = (index: number) =>
  `load-parent-${index + 1}@example.test`;
const center: Point = { lat: 10.77, lon: 106.66 };
const insidePoint: Point = { lat: center.lat + 0.00085, lon: center.lon };
const outsidePoint: Point = { lat: center.lat + 0.00115, lon: center.lon };
const halfSide = 0.001;
const geofences: Record<Shape, GeofenceBody> = {
  CIRCLE: { type: 'CIRCLE', center, radiusMeters: 100 },
  POLYGON: {
    type: 'POLYGON',
    points: [
      { lat: center.lat - halfSide, lon: center.lon - halfSide },
      { lat: center.lat - halfSide, lon: center.lon + halfSide },
      { lat: center.lat + halfSide, lon: center.lon + halfSide },
      { lat: center.lat + halfSide, lon: center.lon - halfSide },
    ],
  },
};

export function loadDeviceIds(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `load-device-${index + 1}`,
  );
}

export function gpsReport(
  device: Pick<LoadDevice, 'deviceId' | 'thingId'>,
  position: Point,
  updatedAt: number,
) {
  return {
    event_id: randomUUID(),
    webhook_id: 'load-webhook',
    device_id: device.deviceId,
    thing_id: device.thingId,
    values: [
      {
        id: 'load-gps',
        name: 'Gps',
        value: position,
        updated_at: new Date(updatedAt).toISOString(),
      },
    ],
  };
}

export function summarize(latencies: number[]): LatencySummary {
  const sorted = [...latencies].sort((left, right) => left - right);
  const rank = (percentile: number) =>
    sorted.length === 0
      ? 0
      : sorted[Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1)];
  return {
    samples: sorted.length,
    p50: rank(50),
    p95: rank(95),
    p99: rank(99),
    max: sorted.at(-1) ?? 0,
  };
}

function parseJson(text: string): unknown {
  try {
    return text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

export class LoadClient {
  readonly failures: Omit<LoadErrors, 'mismatches'> = {
    status: {},
    network: 0,
  };

  constructor(private readonly baseUrl: string) {}

  async send(
    method: Method,
    path: string,
    options: RequestOptions = {},
  ): Promise<Reply> {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.cookie) {
      headers.Cookie = options.cookie;
    }
    const startedAt = performance.now();
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      const text = await response.text();
      return {
        response,
        body: parseJson(text),
        sentAt: startedAt,
        elapsedMs: performance.now() - startedAt,
      };
    } catch {
      return { sentAt: startedAt, elapsedMs: performance.now() - startedAt };
    }
  }

  async require(
    step: string,
    expectedStatus: number,
    method: Method,
    path: string,
    options: RequestOptions = {},
  ): Promise<Required<Reply>> {
    const reply = await this.send(method, path, options);
    if (reply.response?.status !== expectedStatus) {
      throw new Error(
        `Load setup failed at ${step}: expected ${expectedStatus}, received ${reply.response?.status ?? 'no response'}.`,
      );
    }
    return reply as Required<Reply>;
  }

  readChild(device: LoadDevice, resource: ChildResource): Promise<Reply> {
    return this.send('GET', `/children/${device.childId}/${resource}`, {
      cookie: device.cookie,
    });
  }

  succeeded(response: Response | undefined, expectedStatus: number): boolean {
    if (!response) {
      this.failures.network += 1;
      return false;
    }
    if (response.status !== expectedStatus) {
      const key = String(response.status);
      this.failures.status[key] = (this.failures.status[key] ?? 0) + 1;
      return false;
    }
    return true;
  }
}

function sessionCookie(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('__Host-clms-session='));
  if (!cookie) {
    throw new Error('Load setup failed at sign-in: no session cookie.');
  }
  return cookie.split(';')[0];
}

async function inBatches<T>(
  items: T[],
  operation: (item: T) => Promise<void>,
): Promise<void> {
  for (let start = 0; start < items.length; start += setupConcurrency) {
    await Promise.all(
      items.slice(start, start + setupConcurrency).map(operation),
    );
  }
}

async function prepareDevice(
  client: LoadClient,
  database: SqliteDatabase,
  index: number,
  deviceId: string,
): Promise<LoadDevice> {
  const number = index + 1;
  const email = loadParentEmail(index);
  const credentials = { email, password: parentPassword };
  const registration = await client.require(
    'registration',
    201,
    'POST',
    '/auth/register',
    { body: credentials },
  );
  const { id: parentId } = registration.body as { id: string };
  const childId = randomUUID();
  const thingId = `load-thing-${number}`;
  database.connection
    .prepare(
      'INSERT INTO child_profiles (id, parent_id, display_name) VALUES (?, ?, ?)',
    )
    .run(childId, parentId, `Load Child ${number}`);
  const code = issuePairingCode(database, {
    profileId: childId,
    deviceId,
    thingId,
  });
  const login = await client.require('sign-in', 200, 'POST', '/auth/login', {
    body: credentials,
  });
  const cookie = sessionCookie(login.response);
  const shape: Shape = index % 2 === 0 ? 'CIRCLE' : 'POLYGON';
  await client.require('pairing', 201, 'POST', `/children/${childId}/pairing`, {
    body: { code },
    cookie,
  });
  await client.require(
    'geofence',
    200,
    'PUT',
    `/children/${childId}/geofence`,
    { body: geofences[shape], cookie },
  );
  await client.require(
    'monitoring',
    200,
    'PUT',
    `/children/${childId}/geofence/monitoring`,
    { body: { enabled: true }, cookie },
  );
  return {
    index,
    parentId,
    email,
    deviceId,
    thingId,
    childId,
    cookie,
    shape,
    reportsSent: 0,
  };
}

function isInside(device: LoadDevice): boolean {
  const position = device.reportsSent + (device.index % insideStreak);
  return Math.floor(position / insideStreak) % 2 === 0;
}

async function verify(
  client: LoadClient,
  device: LoadDevice,
): Promise<boolean> {
  const [location, geofence] = await Promise.all(
    childResources.map(async (resource) => {
      const { response, body } = await client.readChild(device, resource);
      return response?.status === 200 ? body : null;
    }),
  );
  const expected = device.newestAccepted;
  if (!expected || !location || !geofence) {
    return false;
  }
  const { location: position } = location as {
    location: { updatedAt: string } | null;
  };
  const { result, activeAlert } = geofence as {
    result: string;
    activeAlert: object | null;
  };
  return (
    position?.updatedAt === new Date(expected.updatedAt).toISOString() &&
    result === (expected.inside ? 'INSIDE' : 'OUTSIDE') &&
    (activeAlert !== null) === !expected.inside
  );
}

export async function prepareLoadDevices(
  target: Omit<LoadTarget, 'warmupSeconds' | 'durationSeconds'>,
): Promise<LoadDevice[]> {
  const client = new LoadClient(target.baseUrl);
  const devices: LoadDevice[] = [];
  await inBatches(
    loadDeviceIds(target.devices).map((deviceId, index) => ({
      deviceId,
      index,
    })),
    async ({ deviceId, index }) => {
      devices[index] = await prepareDevice(
        client,
        target.database,
        index,
        deviceId,
      );
    },
  );
  return devices;
}

export function errorCount(errors: LoadErrors): number {
  return (
    Object.values(errors.status).reduce((sum, count) => sum + count, 0) +
    errors.network +
    errors.mismatches
  );
}

export async function measureLoad(
  { baseUrl, webhookToken }: LoadEndpoint,
  devices: LoadDevice[],
  timing: LoadTiming,
  { streams = [], onAccepted }: LoadOptions = {},
): Promise<MeasuredLoad> {
  const client = new LoadClient(baseUrl);
  const gpsLatencies: number[] = [];
  const readLatencies: number[] = [];
  const inFlight = new Set<Promise<void>>();
  const startedAt = performance.now();
  const measureFrom = startedAt + timing.warmupSeconds * 1_000;
  const stopAt = measureFrom + timing.durationSeconds * 1_000;
  const track = (work: Promise<void>) => {
    inFlight.add(work);
    void work.finally(() => inFlight.delete(work));
  };

  const sendReport = (device: LoadDevice, scheduledAt: number) => {
    const inside = isInside(device);
    device.reportsSent += 1;
    const updatedAt = Date.now() - cloudUpdateLeadMs;
    const position = inside ? insidePoint : outsidePoint;
    track(
      client
        .send('POST', `/webhooks/arduino/gps/${webhookToken}`, {
          body: gpsReport(device, position, updatedAt),
        })
        .then(({ response, elapsedMs, sentAt }) => {
          if (!client.succeeded(response, 204)) {
            return;
          }
          if (scheduledAt >= measureFrom) {
            gpsLatencies.push(elapsedMs);
          }
          if (
            !device.newestAccepted ||
            updatedAt > device.newestAccepted.updatedAt
          ) {
            device.newestAccepted = { updatedAt, inside };
          }
          onAccepted?.(device, { updatedAt, inside, sentAt, scheduledAt });
        }),
    );
  };

  const poll = (device: LoadDevice, scheduledAt: number) => {
    for (const resource of childResources) {
      track(
        client.readChild(device, resource).then(({ response, elapsedMs }) => {
          if (client.succeeded(response, 200) && scheduledAt >= measureFrom) {
            readLatencies.push(elapsedMs);
          }
        }),
      );
    }
  };

  const schedule = (
    interval: number,
    offset: number,
    action: (scheduledAt: number) => void,
  ) =>
    (async () => {
      let next = startedAt + offset;
      while (next < stopAt) {
        await delay(Math.max(0, next - performance.now()));
        action(next);
        next += interval;
      }
    })();

  await Promise.all([
    ...devices.flatMap((device) => {
      const share = device.index / devices.length;
      return [
        schedule(reportIntervalMs, share * reportIntervalMs, (at) =>
          sendReport(device, at),
        ),
        schedule(pollIntervalMs, share * pollIntervalMs, (at) =>
          poll(device, at),
        ),
      ];
    }),
    ...streams.map((stream) =>
      schedule(stream.intervalMs, 0, (at) => track(stream.send(at))),
    ),
  ]);
  while (inFlight.size > 0) {
    await Promise.all(inFlight);
  }

  const verified = await Promise.all(
    devices.map((device) => verify(client, device)),
  );
  const verifiedDevices = verified.filter(Boolean).length;

  const gpsToResult = summarize(gpsLatencies);
  const errors: LoadErrors = {
    ...client.failures,
    mismatches: devices.length - verifiedDevices,
  };
  return {
    settings: { devices: devices.length, ...timing },
    gpsToResult,
    parentReads: summarize(readLatencies),
    errors,
    verifiedDevices,
    geofenceShapes: {
      CIRCLE: devices.filter(({ shape }) => shape === 'CIRCLE').length,
      POLYGON: devices.filter(({ shape }) => shape === 'POLYGON').length,
    },
    passed:
      gpsToResult.samples > 0 &&
      gpsToResult.p95 < latencyTargetMs &&
      errorCount(errors) === 0,
    measureFrom,
  };
}

export async function runGpsLatencyLoad(
  target: LoadTarget,
): Promise<LoadReport> {
  const { baseUrl, webhookToken, warmupSeconds, durationSeconds } = target;
  const devices = await prepareLoadDevices(target);
  const { measureFrom: _measureFrom, ...report } = await measureLoad(
    { baseUrl, webhookToken },
    devices,
    { warmupSeconds, durationSeconds },
  );
  return report;
}
