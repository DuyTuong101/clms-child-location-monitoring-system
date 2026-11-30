import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Injectable, Module, type OnModuleDestroy } from '@nestjs/common';

type Synchronous<T> = T extends PromiseLike<unknown> ? never : T;

const migrations = [
  `CREATE TABLE parents (
    id TEXT PRIMARY KEY NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL
  ) STRICT;`,
  `CREATE TABLE parent_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    parent_id TEXT NOT NULL REFERENCES parents (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_active_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX parent_sessions_by_parent ON parent_sessions (parent_id);
  CREATE INDEX parent_sessions_by_expiry ON parent_sessions (expires_at);`,
  `CREATE TABLE child_profiles (
    id TEXT PRIMARY KEY NOT NULL,
    parent_id TEXT NOT NULL REFERENCES parents (id) ON DELETE CASCADE,
    display_name TEXT NOT NULL
  ) STRICT;
  CREATE INDEX child_profiles_by_parent ON child_profiles (parent_id, id);`,
];

@Injectable()
export class SqliteDatabase implements OnModuleDestroy {
  readonly connection: DatabaseSync;

  constructor() {
    const configuredPath =
      process.env.CLMS_DB_PATH ?? '.data/clms-demo-1.sqlite';
    const path =
      configuredPath === ':memory:' ? configuredPath : resolve(configuredPath);
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true });
    }

    this.connection = new DatabaseSync(path, {
      enableForeignKeyConstraints: true,
      timeout: 5000,
    });
    try {
      this.migrate();
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  transaction<T>(operation: () => T & Synchronous<T>): T {
    this.connection.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.connection.exec('COMMIT');
      return result;
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  onModuleDestroy(): void {
    this.connection.close();
  }

  private migrate(): void {
    this.transaction(() => {
      const version = Number(
        this.connection.prepare('PRAGMA user_version').get()?.user_version,
      );
      if (version > migrations.length) {
        throw new Error('The SQLite database uses a newer schema version.');
      }

      for (const [index, migration] of migrations.entries()) {
        if (index >= version) {
          this.connection.exec(migration);
          this.connection.exec(`PRAGMA user_version = ${index + 1}`);
        }
      }
    });
  }
}

@Module({ providers: [SqliteDatabase], exports: [SqliteDatabase] })
export class DatabaseModule {}
