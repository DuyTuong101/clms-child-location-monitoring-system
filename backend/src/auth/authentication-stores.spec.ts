import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { SqliteParentSessionStore } from './parent-sessions.js';
import { SqliteTwoStepStore } from './two-step-store.js';

function withParents<T extends object>(
  database: SqliteDatabase,
  store: T,
  parentOf: (args: unknown[]) => unknown,
): T {
  const insert = database.connection.prepare(
    `INSERT OR IGNORE INTO parents (id, email, password_hash) VALUES (?, ?, 'unused')`,
  );
  return new Proxy(store, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') {
        return value;
      }
      return (...args: unknown[]) => {
        const parent = parentOf(args);
        if (typeof parent === 'string') {
          insert.run(parent, `${parent}@example.test`);
        }
        return Reflect.apply(value, target, args);
      };
    },
  });
}

describe('SQLite authentication stores', () => {
  let directory: string;
  const databases: SqliteDatabase[] = [];

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'clms-auth-stores-'));
  });

  afterEach(() => {
    for (const database of databases.splice(0)) {
      database.onModuleDestroy();
    }
    rmSync(directory, { force: true, recursive: true });
    vi.unstubAllEnvs();
  });

  function open(): SqliteDatabase {
    vi.stubEnv('CLMS_DB_PATH', join(directory, `${databases.length}.sqlite`));
    const database = new SqliteDatabase();
    databases.push(database);
    return database;
  }

  const cases = authenticationStoreContract(
    () => {
      const database = open();
      const storage = new AuthenticationStorage();
      return {
        sessions: withParents(
          database,
          new SqliteParentSessionStore(database, storage),
          ([record]) =>
            typeof record === 'object' && record !== null && 'userId' in record
              ? record.userId
              : undefined,
        ),
        mfa: withParents(
          database,
          new SqliteTwoStepStore(database, storage),
          ([userId]) => userId,
        ),
      };
    },
    { contracts: ['sessions', 'mfa'], concurrent: true },
  );

  for (const contractCase of cases) {
    it(contractCase.name, () => contractCase.run());
  }

});
