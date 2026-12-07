import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { SqliteDatabase } from '../database/sqlite-database.js';
import { contains } from '../geofences/circle.js';
import type { Geofence } from '../geofences/geofence-checker.js';
import { containsPolygon } from '../geofences/polygon.js';
import { arduinoWebhookPath } from './arduino-webhook-access.js';
import { maxGpsAge } from './gps-position.js';

export type SimulatedPlace = 'inside' | 'outside';

export type SimulatorSettings = {
  baseUrl: string;
  token: string;
  deviceId: string;
  where: SimulatedPlace;
  distanceMeters: number;
  intervalMs: number;
  count?: number;
  signal?: AbortSignal;
};

export type SimulatedReport = {
  sequence: number;
  lat: number;
  lon: number;
  sentAt: string;
  inside: boolean | null;
  status: number;
};

type Point = { lat: number; lon: number };

type PairedDevice = { childId: string; thingId: string };

type GeofenceRow = {
  type: 'CIRCLE' | 'POLYGON';
  center_lat: number;
  center_lon: number;
  radius_meters: number;
  point_a_lat: number;
  point_a_lon: number;
  point_b_lat: number;
  point_b_lon: number;
  point_c_lat: number;
  point_c_lon: number;
  point_d_lat: number;
  point_d_lon: number;
};

type LatestRow = Point & { updatedAt: number };

export class GpsSimulatorError extends Error {}

const earthRadiusMeters = 6_371_008.8;
const metersPerDegree = (earthRadiusMeters * Math.PI) / 180;
const walkingSpeedMetersPerSecond = 25;
const startingPoint: Point = { lat: 10.7769, lon: 106.7009 };
const requestTimeoutMs = 10_000;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function distanceMeters(from: Point, to: Point): number {
  const haversine =
    Math.sin(radians(to.lat - from.lat) / 2) ** 2 +
    Math.cos(radians(from.lat)) *
      Math.cos(radians(to.lat)) *
      Math.sin(radians(to.lon - from.lon) / 2) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

function northOf(point: Point, meters: number): Point {
  return {
    lat: Math.min(89.999, point.lat + meters / metersPerDegree),
    lon: point.lon,
  };
}

function midpoint(from: Point, to: Point): Point {
  return { lat: (from.lat + to.lat) / 2, lon: (from.lon + to.lon) / 2 };
}

function toGeofence(row: GeofenceRow): Geofence {
  if (row.type === 'CIRCLE') {
    return {
      type: 'CIRCLE',
      center: { lat: row.center_lat, lon: row.center_lon },
      radiusMeters: row.radius_meters,
    };
  }
  return {
    type: 'POLYGON',
    points: [
      { lat: row.point_a_lat, lon: row.point_a_lon },
      { lat: row.point_b_lat, lon: row.point_b_lon },
      { lat: row.point_c_lat, lon: row.point_c_lon },
      { lat: row.point_d_lat, lon: row.point_d_lon },
    ],
  };
}

function isInside(geofence: Geofence, point: Point): boolean {
  return geofence.type === 'CIRCLE'
    ? contains(geofence, point)
    : containsPolygon(geofence, point);
}

function insidePoint(geofence: Geofence): Point {
  if (geofence.type === 'CIRCLE') {
    return geofence.center;
  }
  const [a, b, c, d] = geofence.points;
  const candidates = [
    {
      lat: (a.lat + b.lat + c.lat + d.lat) / 4,
      lon: (a.lon + b.lon + c.lon + d.lon) / 4,
    },
    midpoint(a, c),
    midpoint(b, d),
  ];
  return (
    candidates.find((candidate) => isInside(geofence, candidate)) ??
    candidates[0]
  );
}

function outsidePoint(geofence: Geofence, meters: number): Point {
  if (geofence.type === 'CIRCLE') {
    return northOf(geofence.center, geofence.radiusMeters + meters);
  }
  const northernmost = Math.max(...geofence.points.map(({ lat }) => lat));
  const lon =
    geofence.points.reduce((sum, point) => sum + point.lon, 0) /
    geofence.points.length;
  return northOf({ lat: northernmost, lon }, meters);
}

function stepToward(from: Point, to: Point, maxMeters: number): Point {
  const remaining = distanceMeters(from, to);
  if (remaining <= maxMeters) {
    return to;
  }
  const fraction = maxMeters / remaining;
  return {
    lat: from.lat + (to.lat - from.lat) * fraction,
    lon: from.lon + (to.lon - from.lon) * fraction,
  };
}

function rounded(point: Point): Point {
  return {
    lat: Math.round(point.lat * 1e7) / 1e7,
    lon: Math.round(point.lon * 1e7) / 1e7,
  };
}

function readPairing(
  database: SqliteDatabase,
  deviceId: string,
): PairedDevice | undefined {
  return database.connection
    .prepare(
      `SELECT pairing.child_profile_id AS childId, device.thing_id AS thingId
       FROM child_device_pairings AS pairing
       JOIN arduino_devices AS device ON device.device_id = pairing.device_id
       WHERE pairing.device_id = ?`,
    )
    .get(deviceId) as PairedDevice | undefined;
}

function readGeofence(
  database: SqliteDatabase,
  childId: string,
): Geofence | undefined {
  const row = database.connection
    .prepare(`SELECT * FROM child_geofences WHERE child_profile_id = ?`)
    .get(childId) as GeofenceRow | undefined;
  return row && toGeofence(row);
}

function readLatest(
  database: SqliteDatabase,
  childId: string,
): LatestRow | undefined {
  return database.connection
    .prepare(
      `SELECT lat, lon, updated_at AS updatedAt FROM child_latest_locations WHERE child_profile_id = ?`,
    )
    .get(childId) as LatestRow | undefined;
}

function nextPoint(
  database: SqliteDatabase,
  child: PairedDevice,
  settings: SimulatorSettings,
  now: number,
): { point: Point; inside: boolean | null } {
  const geofence = readGeofence(database, child.childId);
  const latest = readLatest(database, child.childId);
  if (!geofence) {
    return { point: latest ?? startingPoint, inside: null };
  }
  const target =
    settings.where === 'inside'
      ? insidePoint(geofence)
      : outsidePoint(geofence, settings.distanceMeters);
  const comparable = latest && now - latest.updatedAt <= 2 * maxGpsAge;
  const maxStep =
    walkingSpeedMetersPerSecond * Math.max(settings.intervalMs / 1_000, 1);
  const point = rounded(
    comparable ? stepToward(latest, target, maxStep) : target,
  );
  return { point, inside: isInside(geofence, point) };
}

function webhookReport(
  deviceId: string,
  thingId: string,
  point: Point,
  updatedAt: string,
) {
  const variableId = randomUUID();
  return {
    event_id: randomUUID(),
    webhook_id: 'clms-gps-simulator',
    device_id: deviceId,
    thing_id: thingId,
    values: [
      {
        id: variableId,
        name: 'Gps',
        value: point,
        persist: true,
        updated_at: updatedAt,
        created_by: deviceId,
      },
    ],
  };
}

function refusal(status: number): string | undefined {
  switch (status) {
    case 404:
      return 'The API rejected the webhook token. Start the API with the same CLMS_ARDUINO_WEBHOOK_TOKEN, from backend/.env, and check PORT.';
    case 403:
      return "The API refused this device. List it in the API's CLMS_ARDUINO_WEBHOOK_DEVICE_ID, restart the API, and check that the pairing still exists.";
    case 400:
      return "The API rejected the report as invalid or too old. Run the simulator on the API's machine so both use the same clock.";
    default:
      return status >= 500 ? `The API answered ${status}.` : undefined;
  }
}

async function post(
  settings: SimulatorSettings,
  body: unknown,
): Promise<Response> {
  try {
    return await fetch(
      `${settings.baseUrl}${arduinoWebhookPath}/${settings.token}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(requestTimeoutMs),
      },
    );
  } catch {
    throw new GpsSimulatorError(
      `Cannot reach the API at ${settings.baseUrl}. Start it first.`,
    );
  }
}

export function describeSimulatedReport(report: SimulatedReport): string {
  const place =
    report.inside === null
      ? 'no allowed area saved'
      : report.inside
        ? 'inside the allowed area'
        : 'outside the allowed area';
  const outcome = report.status === 204 ? 'accepted' : 'refused';
  return `#${report.sequence} ${report.sentAt} ${report.lat.toFixed(6)}, ${report.lon.toFixed(6)} (${place}): ${report.status} ${outcome}`;
}

export async function simulateGps(
  database: SqliteDatabase,
  settings: SimulatorSettings,
  onReport: (report: SimulatedReport) => void,
): Promise<number> {
  const child = readPairing(database, settings.deviceId);
  if (!child) {
    throw new GpsSimulatorError(
      `Device ${settings.deviceId} is not paired with a child. Issue a pairing code with npm run demo:issue-pairing-code and redeem it on the website first.`,
    );
  }
  const startedAt = Date.now();
  let sequence = 0;
  while (
    !settings.signal?.aborted &&
    (settings.count === undefined || sequence < settings.count)
  ) {
    const dueAt = startedAt + sequence * settings.intervalMs;
    const wait = dueAt - Date.now();
    if (wait > 0) {
      try {
        await delay(wait, undefined, { signal: settings.signal });
      } catch {
        break;
      }
    }
    sequence += 1;
    const now = Date.now();
    const { point, inside } = nextPoint(database, child, settings, now);
    const sentAt = new Date(now).toISOString();
    const response = await post(
      settings,
      webhookReport(settings.deviceId, child.thingId, point, sentAt),
    );
    await response.body?.cancel();
    onReport({ sequence, ...point, sentAt, inside, status: response.status });
    const problem = refusal(response.status);
    if (problem) {
      throw new GpsSimulatorError(problem);
    }
  }
  return sequence;
}
