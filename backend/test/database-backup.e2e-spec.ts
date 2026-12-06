import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { generateVAPIDKeys } from 'web-push';
import { AppModule } from '../src/app.module.js';
import { issuePairingCode } from '../src/children/pairing-codes.js';
import { seedDemoChildren } from '../src/children/seed-demo-children.js';
import { configureHttp } from '../src/configure-http.js';
import {
  backupDatabase,
  DatabaseBackupError,
  restoreDatabase,
} from '../src/database/database-backup.js';
import {
  currentSchemaVersion,
  SqliteDatabase,
} from '../src/database/sqlite-database.js';
import {
  PushSender,
  type PushMessage,
} from '../src/notifications/push-sender.js';
import { readSessionCookie } from './parent-session-cookie.js';

const parent = {
  email: 'parent-a@example.test',
  password: 'A-fictitious-demo-password',
};
const otherParent = { ...parent, email: 'parent-b@example.test' };
const vapid = generateVAPIDKeys();
const start = Date.parse('2026-01-01T00:00:00.000Z');
const fixture = JSON.parse(
  readFileSync(
    join(import.meta.dirname, 'fixtures', 'arduino-gps-webhook.json'),
    'utf8',
  ),
) as {
  device_id: string;
  thing_id: string;
  values: Array<{ name: string; value?: unknown; updated_at?: string }>;
};
const token = Buffer.alloc(32, 3).toString('base64url');
const webhookPath = `/webhooks/arduino/gps/${token}`;
const circle = {
  type: 'CIRCLE',
  center: { lat: 0, lon: 0 },
  radiusMeters: 1_000,
};
const outside = { lat: 0, lon: 0.0092 };
const fartherOutside = { lat: 0, lon: 0.0095 };
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/a-chrome',
  expirationTime: null,
  keys: {
    p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString(
      'base64url',
    ),
    auth: Buffer.alloc(16, 9).toString('base64url'),
  },
};

function gpsReport(eventId: string, offset: number, point: object) {
  return {
    ...fixture,
    event_id: eventId,
    values: fixture.values.map((entry) =>
      entry.name === 'Gps'
        ? {
            ...entry,
            value: point,
            updated_at: new Date(start + offset).toISOString(),
          }
        : entry,
    ),
  };
}

class StubPushSender extends PushSender {
  readonly sent: PushMessage[] = [];
  status = 503;

  send(message: PushMessage): Promise<number> {
    this.sent.push(message);
    return Promise.resolve(this.status);
  }
}

describe('Database backup and restore (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let directory: string;
  let databasePath: string;
  let sender: StubPushSender;
  let childId: string;
  let cookie: string;

  function client() {
    if (!app) {
      throw new Error('The app is not running.');
    }
    return request(app.getHttpServer());
  }

  async function startApp(pushStatus = 503) {
    sender = new StubPushSender();
    sender.status = pushStatus;
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PushSender)
      .useValue(sender)
      .compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  async function signIn() {
    const response = await client()
      .post('/auth/login')
      .send(parent)
      .expect(200);
    return readSessionCookie(response).split(';')[0];
  }

  function sendPosition(eventId: string, offset: number, point: object) {
    vi.setSystemTime(start + offset);
    return client()
      .post(webhookPath)
      .send(gpsReport(eventId, offset, point));
  }

  function deliveryStates(connection: DatabaseSync) {
    return connection
      .prepare(
        'SELECT status, attempts FROM notification_deliveries ORDER BY rowid',
      )
      .all();
  }

  async function monitorWithOpenAlert() {
    await startApp();
    await client().post('/auth/register').send(parent).expect(201);
    await client().post('/auth/register').send(otherParent).expect(201);
    [childId] = seedDemoChildren(app!.get(SqliteDatabase), [
      parent.email,
      otherParent.email,
    ]);
    cookie = await signIn();
    await client()
      .put('/notifications/subscriptions')
      .set('Cookie', cookie)
      .send(subscription)
      .expect(204);
    const code = issuePairingCode(app!.get(SqliteDatabase), {
      profileId: childId,
      deviceId: fixture.device_id,
      thingId: fixture.thing_id,
    });
    await client()
      .post(`/children/${childId}/pairing`)
      .set('Cookie', cookie)
      .send({ code })
      .expect(201);
    await client()
      .put(`/children/${childId}/geofence`)
      .set('Cookie', cookie)
      .send(circle)
      .expect(200);
    await client()
      .put(`/children/${childId}/geofence/monitoring`)
      .set('Cookie', cookie)
      .send({ enabled: true })
      .expect(200);
    await sendPosition('exit', 0, outside).expect(204);
    await vi.waitFor(() => {
      expect(deliveryStates(app!.get(SqliteDatabase).connection)).toEqual([
        { status: 'PENDING', attempts: 1 },
      ]);
    });
  }

  async function readParentView(sessionCookie: string) {
    const read = async (path: string) =>
      (await client().get(path).set('Cookie', sessionCookie).expect(200))
        .body as unknown;
    return {
      children: await read('/children'),
      pairing: await read(`/children/${childId}/pairing`),
      geofence: await read(`/children/${childId}/geofence`),
      alerts: await read('/notifications/alerts'),
    };
  }

  async function readLatestLon(sessionCookie: string) {
    const response = await client()
      .get(`/children/${childId}/location`)
      .set('Cookie', sessionCookie)
      .expect(200);
    return (response.body as { location: { lon: number } | null }).location
      ?.lon;
  }

  function databaseFiles() {
    return readdirSync(directory)
      .filter((name) => name.startsWith('demo.sqlite'))
      .sort();
  }

  async function stopApp() {
    await app!.close();
    app = undefined;
  }

  function loseDatabase() {
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(`${databasePath}${suffix}`, { force: true });
    }
  }

  function readBackup(path: string) {
    const backup = new DatabaseSync(path, { readOnly: true });
    try {
      return {
        integrity: backup.prepare('PRAGMA integrity_check').get(),
        alerts: backup
          .prepare(
            'SELECT child_profile_id AS childId, lon FROM child_open_geofence_alerts',
          )
          .all(),
        latest: backup.prepare('SELECT lon FROM child_latest_locations').all(),
        deliveries: deliveryStates(backup),
      };
    } finally {
      backup.close();
    }
  }

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'clms-backup-e2e-'));
    databasePath = join(directory, 'demo.sqlite');
    vi.stubEnv('CLMS_DB_PATH', databasePath);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_TOKEN', token);
    vi.stubEnv('CLMS_ARDUINO_WEBHOOK_DEVICE_ID', fixture.device_id);
    vi.stubEnv('CLMS_WEB_PUSH_PUBLIC_KEY', vapid.publicKey);
    vi.stubEnv('CLMS_WEB_PUSH_PRIVATE_KEY', vapid.privateKey);
    vi.stubEnv('CLMS_WEB_PUSH_SUBJECT', 'mailto:operator@example.test');
    vi.setSystemTime(start);
  });

  afterEach(async () => {
    try {
      await app?.close();
      app = undefined;
      rmSync(directory, { force: true, recursive: true, maxRetries: 5 });
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  describe('backup', () => {
    it('writes one consistent snapshot while the API keeps accepting reports', async () => {
      await monitorWithOpenAlert();
      const outPath = join(directory, 'backups', 'first.sqlite');

      expect(backupDatabase({ databasePath, outPath })).toBe(outPath);
      await sendPosition('after-backup', 1_000, fartherOutside).expect(204);

      expect(readBackup(outPath)).toEqual({
        integrity: { integrity_check: 'ok' },
        alerts: [{ childId, lon: outside.lon }],
        latest: [{ lon: outside.lon }],
        deliveries: [{ status: 'PENDING', attempts: 1 }],
      });
      expect(existsSync(`${outPath}-wal`)).toBe(false);
      expect(existsSync(`${outPath}-journal`)).toBe(false);
    });

    it('refuses to overwrite an existing backup', async () => {
      await monitorWithOpenAlert();
      const outPath = join(directory, 'existing.sqlite');
      backupDatabase({ databasePath, outPath });
      await sendPosition('after-backup', 1_000, fartherOutside).expect(204);

      expect(() => backupDatabase({ databasePath, outPath })).toThrow(
        DatabaseBackupError,
      );
      expect(readBackup(outPath).latest).toEqual([{ lon: outside.lon }]);
    });

    it('refuses when there is no database to back up', () => {
      const outPath = join(directory, 'empty.sqlite');

      expect(() => backupDatabase({ databasePath, outPath })).toThrow(
        DatabaseBackupError,
      );
      expect(existsSync(databasePath)).toBe(false);
      expect(existsSync(outPath)).toBe(false);
    });
  });

  describe('restore', () => {
    it('brings back monitoring state after data loss and asks every parent to sign in again', async () => {
      await monitorWithOpenAlert();
      const before = await readParentView(cookie);
      const backupPath = join(directory, 'backups', 'before-loss.sqlite');
      backupDatabase({ databasePath, outPath: backupPath });
      await app!.close();
      app = undefined;
      loseDatabase();

      expect(
        restoreDatabase({ databasePath, backupPath, now: new Date(start) }),
      ).toEqual({ replacedPath: null });
      await startApp(201);

      await client()
        .get('/children')
        .set('Cookie', cookie)
        .expect(401, { statusCode: 401, message: 'Unauthorized' });
      const after = await readParentView(await signIn());
      expect(after).toEqual(before);
      expect(after.alerts).toHaveLength(1);

      vi.setSystemTime(start + 6_000);
      await vi.waitFor(
        () => {
          expect(sender.sent).toHaveLength(1);
        },
        { timeout: 3_000 },
      );
      expect(sender.sent[0].target.endpoint).toBe(subscription.endpoint);
    });

    it('refuses while the API has the database open and leaves it unchanged', async () => {
      await monitorWithOpenAlert();
      const backupPath = join(directory, 'backups', 'running.sqlite');
      backupDatabase({ databasePath, outPath: backupPath });
      await sendPosition('after-backup', 1_000, fartherOutside).expect(204);
      const filesBefore = databaseFiles();

      expect(() =>
        restoreDatabase({ databasePath, backupPath, now: new Date(start) }),
      ).toThrow(/Stop the API and the watchdog/);

      expect(databaseFiles()).toEqual(filesBefore);
      expect(await readLatestLon(cookie)).toBe(fartherOutside.lon);
    });

    describe('with the API stopped', () => {
      let backupPath: string;
      let current: Buffer;

      beforeEach(async () => {
        await monitorWithOpenAlert();
        backupPath = join(directory, 'backups', 'good.sqlite');
        backupDatabase({ databasePath, outPath: backupPath });
        await sendPosition('after-backup', 1_000, fartherOutside).expect(204);
        await stopApp();
        current = readFileSync(databasePath);
      });

      function writeBackup(name: string, prepare: (path: string) => void) {
        const path = join(directory, 'backups', name);
        prepare(path);
        return path;
      }

      function withSchemaVersion(version: number) {
        return (path: string) => {
          copyFileSync(backupPath, path);
          const database = new DatabaseSync(path);
          try {
            database.exec(`PRAGMA user_version = ${version}`);
          } finally {
            database.close();
          }
        };
      }

      it.each([
        [
          'a file that is not a SQLite database',
          (path: string) => writeFileSync(path, 'not a database'),
        ],
        [
          'a damaged database',
          (path: string) => {
            const bytes = readFileSync(backupPath);
            writeFileSync(path, bytes.subarray(0, bytes.length / 2));
          },
        ],
        [
          'a SQLite database that CLMS never created',
          (path: string) => new DatabaseSync(path).close(),
        ],
        [
          'a backup from a newer CLMS version',
          withSchemaVersion(currentSchemaVersion + 1),
        ],
        ['a backup path that does not exist', () => undefined],
      ])('refuses %s and keeps the current database', (_label, prepare) => {
        const untrusted = writeBackup('untrusted.sqlite', prepare);

        expect(() =>
          restoreDatabase({
            databasePath,
            backupPath: untrusted,
            now: new Date(start),
          }),
        ).toThrow(DatabaseBackupError);

        expect(databaseFiles()).toEqual(['demo.sqlite']);
        expect(readFileSync(databasePath).equals(current)).toBe(true);
      });

      it('keeps the replaced database beside the restored one', async () => {
        const now = new Date('2026-12-06T14:30:00.000Z');
        const replacedPath = `${databasePath}.replaced-20261206T143000Z`;

        expect(restoreDatabase({ databasePath, backupPath, now })).toEqual({
          replacedPath,
        });

        expect(databaseFiles()).toEqual([
          'demo.sqlite',
          'demo.sqlite.replaced-20261206T143000Z',
        ]);
        expect(readFileSync(replacedPath).equals(current)).toBe(true);
        await startApp();
        expect(await readLatestLon(await signIn())).toBe(outside.lon);
      });

      it('replaces a database that can no longer be read', async () => {
        writeFileSync(databasePath, 'damaged beyond use');

        expect(
          restoreDatabase({ databasePath, backupPath, now: new Date(start) })
            .replacedPath,
        ).toBe(`${databasePath}.replaced-20260101T000000Z`);

        await startApp();
        expect(await readLatestLon(await signIn())).toBe(outside.lon);
      });

      it('refuses when the current database cannot be opened', () => {
        loseDatabase();
        mkdirSync(databasePath);

        expect(() =>
          restoreDatabase({ databasePath, backupPath, now: new Date(start) }),
        ).toThrow(DatabaseBackupError);

        expect(databaseFiles()).toEqual(['demo.sqlite']);
        expect(
          existsSync(join(databasePath, '..', 'demo.sqlite.restoring')),
        ).toBe(false);
      });

      it('keeps the committed changes of a crashed backend in the replaced database', async () => {
        await startApp();
        await sendPosition('before-crash', 2_000, outside).expect(204);
        const crash = join(directory, 'crash');
        mkdirSync(crash);
        for (const name of databaseFiles()) {
          copyFileSync(join(directory, name), join(crash, name));
        }
        await stopApp();
        for (const name of readdirSync(crash)) {
          copyFileSync(join(crash, name), join(directory, name));
        }

        const { replacedPath } = restoreDatabase({
          databasePath,
          backupPath,
          now: new Date(start),
        });

        expect(databaseFiles()).toEqual([
          'demo.sqlite',
          'demo.sqlite.replaced-20260101T000000Z',
          'demo.sqlite.replaced-20260101T000000Z-shm',
        ]);
        const replaced = new DatabaseSync(replacedPath!, { readOnly: true });
        try {
          expect(
            replaced
              .prepare('SELECT event_id AS eventId FROM arduino_gps_events')
              .all()
              .map(({ eventId }) => eventId),
          ).toContain('before-crash');
        } finally {
          replaced.close();
        }
      });

      it('accepts a backup from an older CLMS version', async () => {
        const older = writeBackup(
          'older.sqlite',
          withSchemaVersion(currentSchemaVersion - 1),
        );

        restoreDatabase({
          databasePath,
          backupPath: older,
          now: new Date(start),
        });

        const restored = new DatabaseSync(databasePath, { readOnly: true });
        try {
          expect(restored.prepare('PRAGMA user_version').get()).toEqual({
            user_version: currentSchemaVersion - 1,
          });
        } finally {
          restored.close();
        }
      });
    });
  });
});
