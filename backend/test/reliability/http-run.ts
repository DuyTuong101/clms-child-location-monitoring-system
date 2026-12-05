import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { issuePairingCode } from '../../src/children/pairing-codes.js';
import { seedDemoChildren } from '../../src/children/seed-demo-children.js';
import { configureHttp } from '../../src/configure-http.js';
import { SqliteDatabase } from '../../src/database/sqlite-database.js';
import { readSessionCookie } from '../parent-session-cookie.js';
import type { ReliabilityCase } from './generator.js';
import type { CaseOutcome, ObservedAlert } from './report.js';

export type ReliabilityApp = {
  app: INestApplication<App>;
  dbDirectory: string;
  childId: string;
  cookie: string;
};

type Snapshot = {
  result: CaseOutcome['result'];
  activeAlert: { location: ObservedAlert } | null;
};

const start = Date.parse('2026-01-01T00:00:00.000Z');
const caseSpacingMs = 6_000;
const casesPerSignIn = 600;
const token = Buffer.alloc(32, 7).toString('base64url');
const fixture = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '..', 'fixtures', 'arduino-gps-webhook.json'),
    'utf8',
  ),
) as {
  device_id: string;
  thing_id: string;
  values: Array<{ name: string; value?: unknown; updated_at?: string }>;
};
const parents = [
  {
    email: 'reliability-a@example.test',
    password: 'A-fictitious-demo-password',
  },
  {
    email: 'reliability-b@example.test',
    password: 'A-fictitious-demo-password',
  },
];

export async function startReliabilityApp(): Promise<ReliabilityApp> {
  const dbDirectory = mkdtempSync(join(tmpdir(), 'clms-reliability-'));
  vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'reliability.sqlite'));
  vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
  vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', fixture.device_id);
  vi.setSystemTime(start);

  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = module.createNestApplication<INestApplication<App>>({
    logger: ['error'],
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');

  const client = () => request(app.getHttpServer());
  for (const parent of parents) {
    await client().post('/auth/register').send(parent).expect(201);
  }
  const database = app.get(SqliteDatabase);
  const [childId] = seedDemoChildren(
    database,
    parents.map(({ email }) => email),
  );
  const cookie = await signIn(app);
  const code = issuePairingCode(database, {
    profileId: childId,
    deviceId: fixture.device_id,
    thingId: fixture.thing_id,
  });
  await client()
    .post(`/children/${childId}/pairing`)
    .set('Cookie', cookie)
    .send({ code })
    .expect(201);

  return { app, dbDirectory, childId, cookie };
}

async function signIn(app: INestApplication<App>): Promise<string> {
  const login = await request(app.getHttpServer())
    .post('/auth/login')
    .send(parents[0]);
  if (login.status !== 200) {
    throw new Error(`Signing in answered ${login.status}`);
  }
  return readSessionCookie(login).split(';')[0];
}

export async function stopReliabilityApp(context: ReliabilityApp | undefined) {
  try {
    await context?.app.close();
    if (context) {
      rmSync(context.dbDirectory, { force: true, recursive: true });
    }
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
}

export async function runCases(
  context: ReliabilityApp,
  cases: ReliabilityCase[],
  onProgress: (finished: number) => void = () => {},
): Promise<CaseOutcome[]> {
  const outcomes: CaseOutcome[] = [];
  for (const [offset, item] of cases.entries()) {
    outcomes.push(await runCase(context, item, offset + 1));
    onProgress(outcomes.length);
  }
  return outcomes;
}

async function runCase(
  context: ReliabilityApp,
  item: ReliabilityCase,
  step: number,
): Promise<CaseOutcome> {
  const now = start + step * caseSpacingMs;
  vi.setSystemTime(now);
  if (step % casesPerSignIn === 0) {
    context.cookie = await signIn(context.app);
  }
  const { app, childId, cookie } = context;
  const reportedAt = new Date(now).toISOString();
  const geofencePath = `/children/${childId}/geofence`;
  const client = () => request(app.getHttpServer());

  async function expectStatus(
    action: string,
    pending: request.Test,
    status: number,
  ) {
    const response = await pending;
    if (response.status !== status) {
      throw new Error(
        `Case #${item.index}: ${action} answered ${response.status}`,
      );
    }
    return response.body as Snapshot;
  }

  await expectStatus(
    'turning monitoring off',
    client()
      .put(`${geofencePath}/monitoring`)
      .set('Cookie', cookie)
      .send({ enabled: false }),
    200,
  );
  await expectStatus(
    'saving the geofence',
    client().put(geofencePath).set('Cookie', cookie).send(item.shape),
    200,
  );
  const enabled = await expectStatus(
    'turning monitoring on',
    client()
      .put(`${geofencePath}/monitoring`)
      .set('Cookie', cookie)
      .send({ enabled: true }),
    200,
  );
  if (enabled.result !== 'UNKNOWN' || enabled.activeAlert !== null) {
    throw new Error(
      `Case #${item.index}: turning monitoring on reused an earlier position`,
    );
  }
  await expectStatus(
    'sending the GPS report',
    client()
      .post(`/webhooks/arduino/gps/${token}`)
      .send({
        ...fixture,
        event_id: `reliability-${item.index}-${now}`,
        values: fixture.values.map((entry) =>
          entry.name === 'Gps'
            ? { ...entry, value: item.position, updated_at: reportedAt }
            : entry,
        ),
      }),
    204,
  );
  const snapshot = await expectStatus(
    'reading the geofence',
    client().get(geofencePath).set('Cookie', cookie),
    200,
  );
  return {
    item,
    reportedAt,
    result: snapshot.result,
    alert: snapshot.activeAlert?.location ?? null,
  };
}
