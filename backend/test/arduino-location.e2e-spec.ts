import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as sendHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import { SqliteDatabase } from '../src/database/sqlite-database.js';
import { readSessionCookie } from './parent-session-cookie.js';

type Report = {
  event_id: string;
  device_id: string;
  thing_id: string;
  values: Array<{ name: string; value?: unknown; updated_at?: string }>;
};

const fixture = JSON.parse(
  readFileSync(
    join(import.meta.dirname, 'fixtures', 'arduino-gps-webhook.json'),
    'utf8',
  ),
) as Report;
const demoDevice = { deviceId: fixture.device_id, thingId: fixture.thing_id };
const token = Buffer.alloc(32, 1).toString('base64url');
const webhookPath = '/webhooks/arduino/gps';
const firstPosition = {
  lat: 12.345678,
  lon: 98.765432,
  updatedAt: '2026-01-01T00:00:00.125Z',
};
const secondPosition = {
  lat: 12.34595,
  lon: 98.765432,
  updatedAt: '2026-01-01T00:00:01.125Z',
};
const parentA = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const parentB = { ...parentA, email: 'parent-b@example.test' };

describe('Arduino GPS and paired location (e2e)', () => {
  let app: INestApplication<App>;
  let dbDirectory: string;
  let childA: string;
  let childB: string;
  let cookieA: string;

  function client() {
    return request(app.getHttpServer());
  }

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  async function signIn(parent: typeof parentA): Promise<string> {
    const login = await client().post('/auth/login').send(parent).expect(200);
    return readSessionCookie(login).split(';')[0];
  }

  async function pair(
    profileId = childA,
    cookie = cookieA,
    device = demoDevice,
  ) {
    const code = issuePairingCode(app.get(SqliteDatabase), {
      profileId,
      ...device,
    });
    await client()
      .post(`/children/${profileId}/pairing`)
      .set('Cookie', cookie)
      .send({ code })
      .expect(201);
  }

  function readLocation(profileId = childA, cookie = cookieA) {
    return client()
      .get(`/children/${profileId}/location`)
      .set('Cookie', cookie);
  }

  function freshLocation(location: typeof firstPosition, freshForMs = 5001) {
    return { childId: childA, location, locationStatus: 'FRESH', freshForMs };
  }

  function sendReport(report: object = fixture) {
    return client().post(`${webhookPath}/${token}`).send(report);
  }

  beforeEach(async () => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-arduino-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', demoDevice.deviceId);
    vi.setSystemTime(new Date(firstPosition.updatedAt));
    await startApp();
    await client().post('/auth/register').send(parentA).expect(201);
    await client().post('/auth/register').send(parentB).expect(201);
    [childA, childB] = seedDemoChildren(app.get(SqliteDatabase), [
      parentA.email,
      parentB.email,
    ]);
    cookieA = await signIn(parentA);
  });

  afterEach(async () => {
    try {
      await app?.close();
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('returns the captured GPS and Cloud update time to the parent of the paired child', async () => {
    await readLocation().expect(200, {
      childId: childA,
      location: null,
      locationStatus: 'UNAVAILABLE',
      freshForMs: null,
    });
    await pair();
    await sendReport().expect(204, '');
    await readLocation()
      .expect('Cache-Control', 'no-store')
      .expect(200, freshLocation(firstPosition));
  });

  it('labels the last known location after expiry until a fresh position is accepted', async () => {
    await pair();
    await sendReport().expect(204, '');

    const recoveredAt = '2026-01-01T00:00:05.126Z';
    vi.setSystemTime(new Date(recoveredAt));
    const lastKnown = {
      childId: childA,
      location: firstPosition,
      locationStatus: 'LAST_KNOWN',
      freshForMs: null,
    };
    await readLocation().expect(200, lastKnown);

    await sendReport(reportAt(fixture.event_id, recoveredAt)).expect(204, '');
    await readLocation().expect(200, lastKnown);
    await sendReport({
      ...reportAt('invalid', recoveredAt),
      values: [],
    }).expect(400);
    await readLocation().expect(200, lastKnown);

    await sendReport(reportAt('new-position', recoveredAt)).expect(204, '');
    await readLocation().expect(
      200,
      freshLocation({ ...secondPosition, updatedAt: recoveredAt }),
    );
  });

  it('reports how long a fresh position stays current', async () => {
    await pair();
    await sendReport().expect(204);
    const freshFor = async (at: string) => {
      vi.setSystemTime(new Date(at));
      const { body } = await readLocation().expect(200);
      return [body.locationStatus, body.freshForMs];
    };
    expect(await freshFor(firstPosition.updatedAt)).toEqual(['FRESH', 5001]);
    expect(await freshFor('2026-01-01T00:00:05.124Z')).toEqual(['FRESH', 2]);
    expect(await freshFor('2026-01-01T00:00:05.125Z')).toEqual(['FRESH', 1]);
    expect(await freshFor('2026-01-01T00:00:05.126Z')).toEqual([
      'LAST_KNOWN',
      null,
    ]);
  });

  it('accepts the five-second boundary and rejects delayed and future GPS', async () => {
    await pair();
    await sendReport().expect(204);
    vi.setSystemTime(new Date('2026-01-01T00:00:06.125Z'));
    await sendReport(
      reportAt('exact-boundary', secondPosition.updatedAt),
    ).expect(204);
    const latest = { childId: childA, location: secondPosition };
    await readLocation().expect(200, freshLocation(secondPosition, 1));

    vi.setSystemTime(new Date('2026-01-01T00:00:07.125Z'));
    await sendReport(reportAt('too-old', '2026-01-01T00:00:02.124Z')).expect(
      400,
    );
    await readLocation().expect(200, {
      ...latest,
      locationStatus: 'LAST_KNOWN',
      freshForMs: null,
    });
    await sendReport(reportAt('future', '2026-01-01T00:00:07.126Z')).expect(
      400,
    );
    await readLocation().expect(200, {
      ...latest,
      locationStatus: 'LAST_KNOWN',
      freshForMs: null,
    });
  });

  it('measures GPS age when the request arrives before the JSON body is parsed', async () => {
    await app.listen(0, '127.0.0.1');
    await pair();
    vi.setSystemTime(new Date('2026-01-01T00:00:06.125Z'));
    const body = JSON.stringify(
      reportAt('delayed-body', secondPosition.updatedAt),
    );
    const path = new URL(`${webhookPath}/${token}`, await app.getUrl());
    const outgoing = sendHttp(path, {
      method: 'POST',
      headers: {
        Expect: '100-continue',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    });
    const responseStatus = new Promise<number | undefined>(
      (resolve, reject) => {
        outgoing.once('error', reject);
        outgoing.once('response', (response) => {
          response.resume();
          resolve(response.statusCode);
        });
      },
    );
    const readyForBody = once(outgoing, 'continue');
    outgoing.flushHeaders();
    await readyForBody;
    vi.setSystemTime(new Date('2026-01-01T00:00:06.126Z'));
    outgoing.end(body);

    expect(await responseStatus).toBe(204);
    await readLocation().expect(200, {
      childId: childA,
      location: secondPosition,
      locationStatus: 'LAST_KNOWN',
      freshForMs: null,
    });
  });

  it('remembers accepted and ignored event IDs across restart', async () => {
    await pair();
    await sendReport().expect(204);
    const latest = freshLocation(firstPosition);
    await sendReport().expect(204, '');
    await readLocation().expect(200, latest);

    vi.setSystemTime(new Date(secondPosition.updatedAt));
    await sendReport(reportAt('same-gps-time', firstPosition.updatedAt)).expect(
      204,
    );
    const later = freshLocation(firstPosition, 4001);
    await readLocation().expect(200, later);
    await sendReport(
      reportAt('older-gps-time', '2026-01-01T00:00:00.124Z'),
    ).expect(204);
    await readLocation().expect(200, later);
    await sendReport(
      reportAt('future-gps-time', '2026-01-01T00:00:02.125Z'),
    ).expect(400);
    await readLocation().expect(200, later);

    await app.close();
    await startApp();
    await readLocation().expect(200, later);
    for (const id of [
      fixture.event_id,
      'same-gps-time',
      'older-gps-time',
      'future-gps-time',
    ]) {
      await sendReport(reportAt(id, secondPosition.updatedAt)).expect(204);
      await readLocation().expect(200, later);
    }
    await sendReport(reportAt('new-report', secondPosition.updatedAt)).expect(
      204,
    );
    await readLocation().expect(200, freshLocation(secondPosition));
  });

  it('hides the location from anonymous callers and the other parent', async () => {
    await pair();
    await sendReport().expect(204);
    const cookieB = await signIn(parentB);
    const childAPath = `/children/${childA}/location`;
    await client().get(childAPath).expect(401);
    await client()
      .get(childAPath)
      .set('Cookie', '__Host-clms-session=unknown')
      .expect(401);
    const notFound = { statusCode: 404, message: 'Not Found' };
    await readLocation(childA, cookieB)
      .expect('Cache-Control', 'no-store')
      .expect(404, notFound);
    await readLocation('unknown-profile', cookieB).expect(404, notFound);
    await readLocation(childB, cookieB).expect(200, {
      childId: childB,
      location: null,
      locationStatus: 'UNAVAILABLE',
      freshForMs: null,
    });
    await readLocation().expect(200, freshLocation(firstPosition));
  });

  it('rejects the wrong URL before parsing JSON and omits its token from errors', async () => {
    await pair();
    await sendReport().expect(204);
    const notFound = { statusCode: 404, message: 'Not Found' };
    const wrongToken = Buffer.alloc(32, 2).toString('base64url');
    for (const path of [
      webhookPath,
      `${webhookPath}/${wrongToken}`,
      `${webhookPath}/${token}?extra=1`,
    ]) {
      await client().post(path).type('json').send('{').expect(404, notFound);
      await readLocation().expect(200, freshLocation(firstPosition));
    }
    await client().get(`${webhookPath}/${token}`).expect(404, notFound);
    await client()
      .post(`${webhookPath}/${token}`)
      .type('json')
      .send('{')
      .expect(400, { statusCode: 400, message: 'Bad Request' });
    await readLocation().expect(200, freshLocation(firstPosition));
  });

  it('keeps the receiver closed when its access configuration is incomplete or invalid', async () => {
    await pair();
    const notFound = { statusCode: 404, message: 'Not Found' };
    const empty = {
      childId: childA,
      location: null,
      locationStatus: 'UNAVAILABLE',
      freshForMs: null,
    };

    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', undefined);
    await app.close();
    await startApp();
    await sendReport().expect(404, notFound);
    await readLocation().expect(200, empty);

    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', demoDevice.deviceId);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', 'bad-token');
    await app.close();
    await startApp();
    await client()
      .post(`${webhookPath}/bad-token`)
      .send(fixture)
      .expect(404, notFound);
    await readLocation().expect(200, empty);
  });

  it('accepts reports from every listed device and refuses unlisted devices', async () => {
    const otherDevice = { deviceId: 'other-device', thingId: 'other-thing' };
    const otherReport = (eventId: string, updatedAt: string) => ({
      ...reportAt(eventId, updatedAt),
      device_id: otherDevice.deviceId,
      thing_id: otherDevice.thingId,
    });
    vi.stubEnv(
      'CLMS_ARDUINO_WEBHOOK_DEVICE_ID',
      ` ${demoDevice.deviceId} ,, ${otherDevice.deviceId} ,`,
    );
    await app.close();
    await startApp();
    const cookieB = await signIn(parentB);
    await pair();
    await pair(childB, cookieB, otherDevice);

    await sendReport().expect(204, '');
    await sendReport(
      otherReport('other-first', firstPosition.updatedAt),
    ).expect(204, '');
    await readLocation().expect(200, freshLocation(firstPosition));
    const otherLocation = {
      childId: childB,
      location: { ...secondPosition, updatedAt: firstPosition.updatedAt },
      locationStatus: 'FRESH',
      freshForMs: 5001,
    };
    await readLocation(childB, cookieB).expect(200, otherLocation);

    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', `${demoDevice.deviceId}, `);
    await app.close();
    await startApp();
    cookieA = await signIn(parentA);
    const otherCookie = await signIn(parentB);
    vi.setSystemTime(new Date(secondPosition.updatedAt));
    await sendReport(
      otherReport('other-unlisted', secondPosition.updatedAt),
    ).expect(403, { statusCode: 403, message: 'Forbidden' });
    await readLocation(childB, otherCookie).expect(200, {
      ...otherLocation,
      freshForMs: 4001,
    });
    await sendReport(reportAt('demo-listed', secondPosition.updatedAt)).expect(
      204,
      '',
    );

    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', ' , ,');
    await app.close();
    await startApp();
    await sendReport(reportAt('no-devices', '2026-01-01T00:00:01.500Z')).expect(
      404,
      { statusCode: 404, message: 'Not Found' },
    );
  });

  it('accepts GPS while another connection is reading the database', async () => {
    await pair();
    const reader = new DatabaseSync(process.env.CLMS_DB_PATH!);
    try {
      reader.exec('BEGIN');
      reader.prepare('SELECT count(*) FROM child_latest_locations').get();
      await sendReport().expect(204, '');
      reader.exec('COMMIT');
    } finally {
      reader.close();
    }
    await readLocation().expect(200, freshLocation(firstPosition));
  });

  it('requires a redeemed pairing with the approved device and Thing', async () => {
    const forbidden = { statusCode: 403, message: 'Forbidden' };
    const empty = {
      childId: childA,
      location: null,
      locationStatus: 'UNAVAILABLE',
      freshForMs: null,
    };
    await sendReport().expect(403, forbidden);
    await readLocation().expect(200, empty);
    const code = issuePairingCode(app.get(SqliteDatabase), {
      profileId: childA,
      ...demoDevice,
    });
    await sendReport().expect(403, forbidden);
    await readLocation().expect(200, empty);
    await client()
      .post(`/children/${childA}/pairing`)
      .set('Cookie', cookieA)
      .send({ code })
      .expect(201);
    await sendReport({ ...fixture, thing_id: 'wrong-thing' }).expect(
      403,
      forbidden,
    );
    await readLocation().expect(200, empty);
    await sendReport().expect(204);

    const cookieB = await signIn(parentB);
    await pair(childB, cookieB, {
      deviceId: 'other-device',
      thingId: 'other-thing',
    });
    await sendReport({
      ...fixture,
      device_id: 'other-device',
      thing_id: 'other-thing',
    }).expect(403, forbidden);
    await readLocation(childB, cookieB).expect(200, {
      childId: childB,
      location: null,
      locationStatus: 'UNAVAILABLE',
      freshForMs: null,
    });
    await readLocation().expect(200, freshLocation(firstPosition));
  });

  it('rejects missing, ambiguous, or invalid GPS without reserving the event ID', async () => {
    await pair();
    await sendReport().expect(204);
    vi.setSystemTime(new Date(secondPosition.updatedAt));
    const report = reportAt('second-report', secondPosition.updatedAt);
    const gps = {
      name: 'Gps',
      value: { lat: 21, lon: 98.765432 },
      updated_at: secondPosition.updatedAt,
    };
    const invalidReports = [
      { ...report, event_id: ' ' },
      { ...report, device_id: '' },
      { ...report, thing_id: 2 },
      { ...report, values: report.values.filter(({ name }) => name !== 'Gps') },
      { ...report, values: [...report.values, gps] },
      { ...report, values: [{ ...gps, name: 'gps' }] },
      { ...report, values: [{ ...gps, value: { lat: '21', lon: 98 } }] },
      { ...report, values: [{ ...gps, value: { lat: 91, lon: 98 } }] },
      { ...report, values: [{ ...gps, value: { lat: 21, lon: -181 } }] },
      { ...report, values: [{ name: 'Gps', value: gps.value }] },
      {
        ...report,
        values: [{ ...gps, updated_at: '2026-02-30T00:00:01.125Z' }],
      },
      {
        ...report,
        values: [{ ...gps, updated_at: '2026-01-01T00:00:01.125+01:00' }],
      },
      {
        ...report,
        values: [{ ...gps, updated_at: '2026-01-01T00:00:01.1251Z' }],
      },
    ];
    for (const invalid of invalidReports) {
      await sendReport(invalid).expect(400, {
        statusCode: 400,
        message: 'Bad Request',
      });
      await readLocation().expect(200, freshLocation(firstPosition, 4001));
    }
    await client()
      .post(`${webhookPath}/${token}`)
      .type('json')
      .send(
        JSON.stringify({ ...report, values: [gps] }).replace(
          '"lat":21',
          '"lat":1e309',
        ),
      )
      .expect(400);
    await readLocation().expect(200, freshLocation(firstPosition, 4001));

    await sendReport({
      ...report,
      values: [...report.values].reverse(),
    }).expect(204);
    await readLocation().expect(200, freshLocation(secondPosition));
  });

  it('preserves the newest GPS when valid reports arrive concurrently', async () => {
    await app.listen(0, '127.0.0.1');
    await pair();
    vi.setSystemTime(new Date(secondPosition.updatedAt));
    await Promise.all([
      sendReport(reportAt('newer-report', secondPosition.updatedAt)).expect(
        204,
      ),
      sendReport().expect(204),
    ]);
    await readLocation().expect(200, freshLocation(secondPosition));
  });
});

function reportAt(
  eventId: string,
  updatedAt: string,
  lat = secondPosition.lat,
): Report {
  return {
    ...fixture,
    event_id: eventId,
    values: fixture.values.map((entry) =>
      entry.name === 'Gps'
        ? {
            ...entry,
            value: { lat, lon: firstPosition.lon },
            updated_at: updatedAt,
          }
        : entry,
    ),
  };
}
