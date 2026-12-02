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
  `CREATE TABLE arduino_devices (
    device_id TEXT PRIMARY KEY NOT NULL,
    thing_id TEXT NOT NULL
  ) STRICT;
  CREATE TABLE pairing_codes (
    code_digest TEXT PRIMARY KEY NOT NULL,
    device_id TEXT NOT NULL REFERENCES arduino_devices (device_id),
    child_profile_id TEXT NOT NULL REFERENCES child_profiles (id) ON DELETE CASCADE,
    issued_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL CHECK (expires_at > issued_at),
    consumed_at INTEGER CHECK (consumed_at >= issued_at AND consumed_at < expires_at),
    superseded_at INTEGER CHECK (consumed_at IS NULL OR superseded_at IS NULL)
  ) STRICT;
  CREATE INDEX pairing_codes_by_device_and_child ON pairing_codes (device_id, child_profile_id);
  CREATE TABLE child_device_pairings (
    child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_profiles (id) ON DELETE CASCADE,
    device_id TEXT UNIQUE NOT NULL REFERENCES arduino_devices (device_id),
    paired_at INTEGER NOT NULL
  ) STRICT;`,
  `CREATE TABLE arduino_webhook_events (
    webhook_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    PRIMARY KEY (webhook_id, event_id)
  ) STRICT;
  CREATE TABLE child_locations (
    child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_profiles (id) ON DELETE CASCADE,
    latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    gps_updated_at INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    event_id TEXT NOT NULL,
    webhook_id TEXT NOT NULL
  ) STRICT;`,
  `CREATE TABLE arduino_unpaired_gps_reports (
    device_id TEXT NOT NULL,
    thing_id TEXT NOT NULL,
    latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    gps_updated_at INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    event_id TEXT NOT NULL,
    webhook_id TEXT NOT NULL,
    PRIMARY KEY (device_id, thing_id)
  ) STRICT;`,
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
