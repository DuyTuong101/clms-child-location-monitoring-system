import { createECDH, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { SqliteDatabase } from '../database/sqlite-database.js';
import {
  cloudUpdateLeadMs,
  errorCount,
  gpsReport,
  latencyTargetMs,
  LoadClient,
  loadParentEmail,
  measureLoad,
  prepareLoadDevices,
  summarize,
  type AcceptedReport,
  type LatencySummary,
  type LoadDevice,
  type LoadEndpoint,
  type LoadReport,
  type LoadStream,
} from './gps-latency-load.js';
import type { LocalPushService } from './local-push-service.js';

export type AbuseSettings = {
  devices: number;
  warmupSeconds: number;
  durationSeconds: number;
  attackRate: number;
};

export type PreparedAbuseLoad = {
  devices: LoadDevice[];
  endpoints: string[];
};

export type AbuseSetupTarget = LoadEndpoint & {
  database: SqliteDatabase;
  devices: number;
  pushService: Pick<LocalPushService, 'endpointFor'>;
};

export type AbuseRunTarget = LoadEndpoint &
  Omit<AbuseSettings, 'devices'> & {
    database: SqliteDatabase;
    prepared: PreparedAbuseLoad;
    pushService: Pick<LocalPushService, 'receipts' | 'unknownRequests'>;
  };

export const attackStreams = [
  'signInGuessing',
  'webhookSpamValidToken',
  'webhookSpamWrongToken',
] as const;
export type AttackStream = (typeof attackStreams)[number];

export type AttackStreamReport = {
  sent: number;
  status: Record<string, number>;
  network: number;
  errors: number;
  mustBeLimited: boolean;
  limited: boolean;
};

export type AlertErrorKind =
  | 'missing alert notification'
  | 'unexpected alert notification'
  | 'delivery count other than one'
  | 'delivery to another subscription'
  | 'delivery not sent'
  | 'push not received'
  | 'duplicate push'
  | 'push on another endpoint'
  | 'push to unknown endpoint';

export type AlertCheck = {
  expected: number;
  recorded: number;
  deliveries: Record<string, number>;
  pushesReceived: number;
  errors: Partial<Record<AlertErrorKind, number>>;
};

export type AbuseReport = {
  settings: AbuseSettings;
  legitimate: LoadReport;
  alertToPush: LatencySummary;
  attacks: Record<AttackStream, AttackStreamReport>;
  alerts: AlertCheck;
  passed: boolean;
};

type Crossing = AcceptedReport & { device: LoadDevice };
type NotificationRow = { alertId: string; childId: string; reportedAt: number };
type DeliveryRow = { alertId: string; endpoint: string; status: string };

const limitedStatus = 429;
const attackPosition = { lat: 10.77, lon: 106.66 };
const attackDevice = { deviceId: 'attack-device', thingId: 'attack-thing' };
const deliveryDrainMs = 10_000;
const drainPollMs = 100;

const expectedAnswers: Record<AttackStream, number[]> = {
  signInGuessing: [401, limitedStatus],
  webhookSpamValidToken: [403, limitedStatus],
  webhookSpamWrongToken: [404],
};

export async function prepareAbuseLoad(
  target: AbuseSetupTarget,
): Promise<PreparedAbuseLoad> {
  const devices = await prepareLoadDevices(target);
  const insert = target.database.connection.prepare(
    `INSERT INTO push_subscriptions (endpoint, parent_id, p256dh, auth, registered_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const endpoints = devices.map((device) => {
    const endpoint = target.pushService.endpointFor(device.parentId);
    const browser = createECDH('prime256v1');
    browser.generateKeys();
    insert.run(
      endpoint,
      device.parentId,
      browser.getPublicKey().toString('base64url'),
      randomBytes(16).toString('base64url'),
      Date.now(),
    );
    return endpoint;
  });
  return { devices, endpoints };
}

class AttackStreamCounter {
  readonly report: AttackStreamReport;

  constructor(private readonly expected: number[]) {
    this.report = {
      sent: 0,
      status: {},
      network: 0,
      errors: 0,
      mustBeLimited: expected.includes(limitedStatus),
      limited: false,
    };
  }

  record(response: Response | undefined): void {
    const { report } = this;
    report.sent += 1;
    if (!response) {
      report.network += 1;
      report.errors += 1;
      return;
    }
    const key = String(response.status);
    report.status[key] = (report.status[key] ?? 0) + 1;
    if (!this.expected.includes(response.status)) {
      report.errors += 1;
    }
    if (response.status === limitedStatus) {
      report.limited = true;
    }
  }
}

function attackLoad(
  { baseUrl, webhookToken }: LoadEndpoint,
  devices: number,
  attackRate: number,
) {
  const counters = Object.fromEntries(
    attackStreams.map((stream) => [
      stream,
      new AttackStreamCounter(expectedAnswers[stream]),
    ]),
  ) as Record<AttackStream, AttackStreamCounter>;
  const client = new LoadClient(baseUrl);
  const wrongToken = randomBytes(32).toString('base64url');
  let guesses = 0;
  const spamReport = () =>
    gpsReport(attackDevice, attackPosition, Date.now() - cloudUpdateLeadMs);
  const senders: Record<AttackStream, () => Promise<Response | undefined>> = {
    signInGuessing: async () => {
      const guess = guesses++;
      const target = Math.floor(guess / 2) % devices;
      const email =
        guess % 2 === 0
          ? loadParentEmail(target)
          : `unregistered-${target + 1}@example.test`;
      const { response } = await client.send('POST', '/auth/login', {
        body: { email, password: `Wrong-guess-${guess}` },
      });
      return response;
    },
    webhookSpamValidToken: async () =>
      (
        await client.send('POST', `/webhooks/arduino/gps/${webhookToken}`, {
          body: spamReport(),
        })
      ).response,
    webhookSpamWrongToken: async () =>
      (
        await client.send('POST', `/webhooks/arduino/gps/${wrongToken}`, {
          body: spamReport(),
        })
      ).response,
  };
  const streams: LoadStream[] =
    attackRate > 0
      ? attackStreams.map((stream) => ({
          intervalMs: 1_000 / attackRate,
          send: async () => counters[stream].record(await senders[stream]()),
        }))
      : [];
  return {
    streams,
    reports: () =>
      Object.fromEntries(
        attackStreams.map((stream) => [stream, counters[stream].report]),
      ) as Record<AttackStream, AttackStreamReport>,
  };
}

function crossingsOf(accepted: Crossing[]): Crossing[] {
  const ordered = [...accepted].sort(
    (left, right) => left.updatedAt - right.updatedAt,
  );
  return ordered.filter(
    (report, index) =>
      !report.inside && (index === 0 || ordered[index - 1].inside),
  );
}

async function drainDeliveries(database: SqliteDatabase): Promise<void> {
  const pending = database.connection.prepare(
    `SELECT COUNT(*) AS count FROM notification_deliveries
     WHERE alert_id IS NOT NULL AND status = 'PENDING'`,
  );
  const deadline = Date.now() + deliveryDrainMs;
  while (
    (pending.get() as { count: number }).count > 0 &&
    Date.now() < deadline
  ) {
    await delay(drainPollMs);
  }
}

function checkAlerts(
  database: SqliteDatabase,
  prepared: PreparedAbuseLoad,
  accepted: Map<LoadDevice, Crossing[]>,
  pushService: AbuseRunTarget['pushService'],
  measureFrom: number,
): { alerts: AlertCheck; alertToPush: LatencySummary } {
  const errors: AlertCheck['errors'] = {};
  const fail = (kind: AlertErrorKind) => {
    errors[kind] = (errors[kind] ?? 0) + 1;
  };
  const { connection } = database;
  const notifications = connection
    .prepare(
      `SELECT alert_id AS alertId, child_profile_id AS childId, reported_at AS reportedAt
       FROM alert_notifications`,
    )
    .all() as NotificationRow[];
  const deliveries = connection
    .prepare(
      `SELECT alert_id AS alertId, endpoint, status FROM notification_deliveries
       WHERE alert_id IS NOT NULL`,
    )
    .all() as DeliveryRow[];
  const receipts = pushService.receipts();
  const deviceByChild = new Map(
    prepared.devices.map((device) => [device.childId, device]),
  );
  const deliveryStatus: Record<string, number> = {};
  for (const { status } of deliveries) {
    deliveryStatus[status] = (deliveryStatus[status] ?? 0) + 1;
  }

  const latencies: number[] = [];
  let expected = 0;
  const matched = new Set<string>();
  for (const device of prepared.devices) {
    const endpoint = prepared.endpoints[device.index];
    for (const crossing of crossingsOf(accepted.get(device) ?? [])) {
      expected += 1;
      const notification = notifications.find(
        (row) =>
          row.childId === device.childId &&
          row.reportedAt === crossing.updatedAt,
      );
      if (!notification) {
        fail('missing alert notification');
        continue;
      }
      matched.add(notification.alertId);
      const own = deliveries.filter(
        (row) => row.alertId === notification.alertId,
      );
      if (own.length !== 1) {
        fail('delivery count other than one');
      }
      for (const delivery of own) {
        if (delivery.endpoint !== endpoint) {
          fail('delivery to another subscription');
        }
        if (delivery.status !== 'SENT') {
          fail('delivery not sent');
        }
      }
      const topic = notification.alertId.replaceAll('-', '');
      const pushes = receipts.filter((receipt) => receipt.topic === topic);
      if (pushes.length === 0) {
        fail('push not received');
        continue;
      }
      if (pushes.length > 1) {
        fail('duplicate push');
      }
      if (pushes.some((push) => push.endpoint !== endpoint)) {
        fail('push on another endpoint');
      }
      if (crossing.scheduledAt >= measureFrom) {
        latencies.push(pushes[0].receivedAt - crossing.sentAt);
      }
    }
  }
  for (const notification of notifications) {
    if (
      !matched.has(notification.alertId) &&
      deviceByChild.has(notification.childId)
    ) {
      fail('unexpected alert notification');
    }
  }
  for (let count = pushService.unknownRequests(); count > 0; count -= 1) {
    fail('push to unknown endpoint');
  }
  return {
    alerts: {
      expected,
      recorded: notifications.length,
      deliveries: deliveryStatus,
      pushesReceived: receipts.length,
      errors,
    },
    alertToPush: summarize(latencies),
  };
}

export async function runAbuseLoad(
  target: AbuseRunTarget,
): Promise<AbuseReport> {
  const { prepared, database, pushService, attackRate } = target;
  const { warmupSeconds, durationSeconds } = target;
  const accepted = new Map<LoadDevice, Crossing[]>();
  const attack = attackLoad(target, prepared.devices.length, attackRate);
  const { measureFrom, ...legitimate } = await measureLoad(
    target,
    prepared.devices,
    { warmupSeconds, durationSeconds },
    {
      streams: attack.streams,
      onAccepted: (device, report) => {
        const reports = accepted.get(device) ?? [];
        reports.push({ ...report, device });
        accepted.set(device, reports);
      },
    },
  );
  await drainDeliveries(database);
  const { alerts, alertToPush } = checkAlerts(
    database,
    prepared,
    accepted,
    pushService,
    measureFrom,
  );
  const attacks = attack.reports();
  const attacksRefused = Object.values(attacks).every(
    (stream) =>
      stream.errors === 0 &&
      (attackRate === 0 || !stream.mustBeLimited || stream.limited),
  );
  return {
    settings: {
      devices: prepared.devices.length,
      warmupSeconds,
      durationSeconds,
      attackRate,
    },
    legitimate,
    alertToPush,
    attacks,
    alerts,
    passed:
      legitimate.passed &&
      legitimate.parentReads.p95 < latencyTargetMs &&
      errorCount(legitimate.errors) === 0 &&
      attacksRefused &&
      Object.keys(alerts.errors).length === 0 &&
      alertToPush.samples > 0 &&
      alertToPush.p95 < latencyTargetMs,
  };
}
