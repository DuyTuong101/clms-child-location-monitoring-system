import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureHttp } from '../src/configure-http.js';

const keyVariable = 'CLMS_MFA_ENCRYPTION_KEY';
const start = Date.parse('2026-01-01T00:00:00.000Z');

describe('Two-step verification (e2e)', () => {
  let app: INestApplication<App> | undefined;
  let dbDirectory: string;

  async function startApp() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  }

  beforeEach(() => {
    dbDirectory = mkdtempSync(join(tmpdir(), 'clms-two-step-e2e-'));
    vi.stubEnv('CLMS_DB_PATH', join(dbDirectory, 'demo.sqlite'));
    vi.setSystemTime(start);
  });

  afterEach(async () => {
    try {
      await app?.close();
      app = undefined;
      rmSync(dbDirectory, { force: true, recursive: true });
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  describe('encryption key', () => {
    const shortKey = 'a-fictitious-key-that-is-short';

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['shorter than 32 characters', shortKey],
    ])(
      'refuses to start when the key is %s and never prints it',
      async (_label, value) => {
        vi.stubEnv('CLMS_DB_PATH', ':memory:');
        vi.stubEnv(keyVariable, value);
        const failure = await startApp().then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(failure).toBeInstanceOf(Error);
        const message = (failure as Error).message;
        expect(message).toContain(keyVariable);
        expect(message).not.toContain(shortKey);
      },
    );

    it('starts with a generated key', async () => {
      await startApp();
      await request(app!.getHttpServer()).get('/health').expect(200);
    });
  });
});
