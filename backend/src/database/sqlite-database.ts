import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Injectable, Module, type OnModuleDestroy } from '@nestjs/common';

export type DatabaseHealth = 'usable' | 'unreadable' | 'unexpected-schema';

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
  `CREATE TABLE child_latest_locations (
    child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_device_pairings (child_profile_id) ON DELETE CASCADE,
    lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lon REAL NOT NULL CHECK (lon BETWEEN -180 AND 180),
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE arduino_gps_events (
    child_profile_id TEXT NOT NULL REFERENCES child_device_pairings (child_profile_id) ON DELETE CASCADE,
    event_id TEXT NOT NULL,
    PRIMARY KEY (child_profile_id, event_id)
  ) STRICT;`,
  `CREATE TABLE child_geofences (
    child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_profiles (id) ON DELETE CASCADE,
    center_lat REAL NOT NULL CHECK (center_lat BETWEEN -90 AND 90),
    center_lon REAL NOT NULL CHECK (center_lon BETWEEN -180 AND 180),
    radius_meters REAL NOT NULL CHECK (radius_meters > 0 AND radius_meters <= 1.7976931348623157e308),
    result TEXT CHECK (result IN ('INSIDE', 'OUTSIDE', 'UNKNOWN'))
  ) STRICT;
  CREATE TABLE child_open_geofence_alerts (
    child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_geofences (child_profile_id) ON DELETE CASCADE,
    id TEXT UNIQUE NOT NULL,
    lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lon REAL NOT NULL CHECK (lon BETWEEN -180 AND 180),
    updated_at INTEGER NOT NULL
  ) STRICT;`,
  `CREATE TABLE child_geofences_v7 (
    child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_profiles (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('CIRCLE', 'POLYGON')),
    center_lat REAL CHECK (center_lat BETWEEN -90 AND 90),
    center_lon REAL CHECK (center_lon BETWEEN -180 AND 180),
    radius_meters REAL CHECK (radius_meters > 0 AND radius_meters <= 1.7976931348623157e308),
    point_a_lat REAL CHECK (point_a_lat > -90 AND point_a_lat < 90),
    point_a_lon REAL CHECK (point_a_lon BETWEEN -180 AND 180),
    point_b_lat REAL CHECK (point_b_lat > -90 AND point_b_lat < 90),
    point_b_lon REAL CHECK (point_b_lon BETWEEN -180 AND 180),
    point_c_lat REAL CHECK (point_c_lat > -90 AND point_c_lat < 90),
    point_c_lon REAL CHECK (point_c_lon BETWEEN -180 AND 180),
    point_d_lat REAL CHECK (point_d_lat > -90 AND point_d_lat < 90),
    point_d_lon REAL CHECK (point_d_lon BETWEEN -180 AND 180),
    result TEXT CHECK (result IN ('INSIDE', 'OUTSIDE', 'UNKNOWN')),
    CHECK (
      (type = 'CIRCLE' AND center_lat IS NOT NULL AND center_lon IS NOT NULL AND radius_meters IS NOT NULL
       AND point_a_lat IS NULL AND point_a_lon IS NULL AND point_b_lat IS NULL AND point_b_lon IS NULL
       AND point_c_lat IS NULL AND point_c_lon IS NULL AND point_d_lat IS NULL AND point_d_lon IS NULL)
      OR
      (type = 'POLYGON' AND center_lat IS NULL AND center_lon IS NULL AND radius_meters IS NULL
       AND point_a_lat IS NOT NULL AND point_a_lon IS NOT NULL AND point_b_lat IS NOT NULL AND point_b_lon IS NOT NULL
       AND point_c_lat IS NOT NULL AND point_c_lon IS NOT NULL AND point_d_lat IS NOT NULL AND point_d_lon IS NOT NULL)
    )
  ) STRICT;
  CREATE TABLE child_open_geofence_alerts_v7 (
    child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_geofences_v7 (child_profile_id) ON DELETE CASCADE,
    id TEXT UNIQUE NOT NULL,
    lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lon REAL NOT NULL CHECK (lon BETWEEN -180 AND 180),
    updated_at INTEGER NOT NULL
  ) STRICT;
  INSERT INTO child_geofences_v7 (child_profile_id, type, center_lat, center_lon, radius_meters, result)
    SELECT child_profile_id, 'CIRCLE', center_lat, center_lon, radius_meters, result FROM child_geofences;
  INSERT INTO child_open_geofence_alerts_v7 (child_profile_id, id, lat, lon, updated_at)
    SELECT child_profile_id, id, lat, lon, updated_at FROM child_open_geofence_alerts;
  DROP TABLE child_open_geofence_alerts;
  DROP TABLE child_geofences;
  ALTER TABLE child_geofences_v7 RENAME TO child_geofences;
  ALTER TABLE child_open_geofence_alerts_v7 RENAME TO child_open_geofence_alerts;`,
  `CREATE TABLE audit_records (
    id TEXT PRIMARY KEY NOT NULL,
    occurred_at INTEGER NOT NULL,
    actor_parent_id TEXT NOT NULL,
    child_id TEXT NOT NULL CHECK (length(child_id) <= 200),
    action TEXT NOT NULL CHECK (action IN ('GEOFENCE_SAVE', 'PAIRING_REDEEM', 'MONITORING_ENABLE', 'MONITORING_DISABLE', 'MONITORING_UPDATE')),
    outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED', 'REJECTED', 'FAILED')),
    status INTEGER NOT NULL CHECK (status BETWEEN 100 AND 599)
  ) STRICT;
  CREATE INDEX audit_records_by_time ON audit_records (occurred_at);
  CREATE INDEX audit_records_by_child ON audit_records (child_id, occurred_at);`,
  `CREATE TABLE push_subscriptions (
    endpoint TEXT PRIMARY KEY NOT NULL CHECK (length(endpoint) <= 2048),
    parent_id TEXT NOT NULL REFERENCES parents (id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    registered_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX push_subscriptions_by_parent ON push_subscriptions (parent_id, registered_at);
  CREATE TABLE alert_notifications (
    alert_id TEXT PRIMARY KEY NOT NULL,
    child_profile_id TEXT NOT NULL REFERENCES child_profiles (id) ON DELETE CASCADE,
    lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lon REAL NOT NULL CHECK (lon BETWEEN -180 AND 180),
    reported_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX alert_notifications_by_child ON alert_notifications (child_profile_id);
  CREATE TABLE notification_deliveries (
    alert_id TEXT NOT NULL REFERENCES alert_notifications (alert_id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL REFERENCES push_subscriptions (endpoint) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
    attempted_at INTEGER,
    PRIMARY KEY (alert_id, endpoint)
  ) STRICT;
  CREATE INDEX notification_deliveries_by_endpoint ON notification_deliveries (endpoint);
  CREATE INDEX notification_deliveries_by_status ON notification_deliveries (status);`,
  `ALTER TABLE child_latest_locations
    ADD COLUMN after_gps_jump INTEGER NOT NULL DEFAULT 0 CHECK (after_gps_jump IN (0, 1));`,
  `CREATE TABLE notification_deliveries_v11 (
    alert_id TEXT NOT NULL REFERENCES alert_notifications (alert_id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL REFERENCES push_subscriptions (endpoint) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED')),
    attempts INTEGER NOT NULL CHECK (attempts >= 0),
    next_attempt_at INTEGER NOT NULL,
    attempted_at INTEGER,
    PRIMARY KEY (alert_id, endpoint)
  ) STRICT;
  INSERT INTO notification_deliveries_v11 (alert_id, endpoint, status, attempts, next_attempt_at, attempted_at)
  SELECT alert_id, endpoint, status, CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, 0, attempted_at
  FROM notification_deliveries;
  DROP TABLE notification_deliveries;
  ALTER TABLE notification_deliveries_v11 RENAME TO notification_deliveries;
  CREATE INDEX notification_deliveries_by_endpoint ON notification_deliveries (endpoint);
  CREATE INDEX notification_deliveries_due ON notification_deliveries (status, next_attempt_at);`,
  `CREATE TABLE monitoring_warnings (
    id TEXT PRIMARY KEY NOT NULL,
    child_profile_id TEXT NOT NULL REFERENCES child_profiles (id) ON DELETE CASCADE,
    last_position_at INTEGER,
    opened_at INTEGER NOT NULL,
    resolved_at INTEGER
  ) STRICT;
  CREATE UNIQUE INDEX monitoring_warnings_open_by_child ON monitoring_warnings (child_profile_id) WHERE resolved_at IS NULL;
  CREATE TABLE watchdog_heartbeats (
    id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
    beat_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE notification_deliveries_v12 (
    alert_id TEXT REFERENCES alert_notifications (alert_id) ON DELETE CASCADE,
    warning_id TEXT REFERENCES monitoring_warnings (id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL REFERENCES push_subscriptions (endpoint) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED')),
    attempts INTEGER NOT NULL CHECK (attempts >= 0),
    next_attempt_at INTEGER NOT NULL,
    attempted_at INTEGER,
    claimed_until INTEGER,
    CHECK ((alert_id IS NULL) <> (warning_id IS NULL)),
    UNIQUE (alert_id, endpoint),
    UNIQUE (warning_id, endpoint)
  ) STRICT;
  INSERT INTO notification_deliveries_v12 (alert_id, endpoint, status, attempts, next_attempt_at, attempted_at)
    SELECT alert_id, endpoint, status, attempts, next_attempt_at, attempted_at FROM notification_deliveries;
  DROP TABLE notification_deliveries;
  ALTER TABLE notification_deliveries_v12 RENAME TO notification_deliveries;
  CREATE INDEX notification_deliveries_by_endpoint ON notification_deliveries (endpoint);
  CREATE INDEX notification_deliveries_due ON notification_deliveries (status, next_attempt_at);`,
  `CREATE TABLE parent_authenticators (
    parent_id TEXT PRIMARY KEY NOT NULL REFERENCES parents (id) ON DELETE CASCADE,
    secret TEXT NOT NULL,
    confirmed INTEGER NOT NULL CHECK (confirmed IN (0, 1)),
    pending_secret TEXT,
    last_used_step INTEGER
  ) STRICT;
  CREATE TABLE parent_recovery_codes (
    parent_id TEXT NOT NULL REFERENCES parents (id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    PRIMARY KEY (parent_id, code_hash)
  ) STRICT;
  CREATE TABLE parent_second_factor_failures (
    parent_id TEXT NOT NULL REFERENCES parents (id) ON DELETE CASCADE,
    failed_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX parent_second_factor_failures_by_parent ON parent_second_factor_failures (parent_id, failed_at);
  ALTER TABLE parent_sessions ADD COLUMN mfa TEXT CHECK (mfa IN ('pending', 'verified'));
  ALTER TABLE parent_sessions ADD COLUMN metadata TEXT;`,
  `CREATE TABLE audit_records_v14 (
    id TEXT PRIMARY KEY NOT NULL,
    occurred_at INTEGER NOT NULL,
    actor_parent_id TEXT NOT NULL,
    child_id TEXT NOT NULL CHECK (length(child_id) <= 200),
    action TEXT NOT NULL CHECK (action IN ('GEOFENCE_SAVE', 'PAIRING_REDEEM', 'MONITORING_ENABLE', 'MONITORING_DISABLE', 'MONITORING_UPDATE', 'PROFILE_READ', 'PAIRING_READ', 'LOCATION_READ', 'GEOFENCE_READ')),
    outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED', 'REJECTED', 'FAILED')),
    status INTEGER NOT NULL CHECK (status BETWEEN 100 AND 599)
  ) STRICT;
  INSERT INTO audit_records_v14 (id, occurred_at, actor_parent_id, child_id, action, outcome, status)
    SELECT id, occurred_at, actor_parent_id, child_id, action, outcome, status FROM audit_records ORDER BY rowid;
  DROP TABLE audit_records;
  ALTER TABLE audit_records_v14 RENAME TO audit_records;
  CREATE INDEX audit_records_by_time ON audit_records (occurred_at);
  CREATE INDEX audit_records_by_child ON audit_records (child_id, occurred_at);`,
  `CREATE TABLE audit_records_v15 (
    id TEXT PRIMARY KEY NOT NULL,
    occurred_at INTEGER NOT NULL,
    actor_parent_id TEXT NOT NULL,
    child_id TEXT NOT NULL CHECK (length(child_id) <= 200),
    action TEXT NOT NULL CHECK (action IN ('GEOFENCE_SAVE', 'PAIRING_REDEEM', 'PAIRING_UNPAIR', 'MONITORING_ENABLE', 'MONITORING_DISABLE', 'MONITORING_UPDATE', 'PROFILE_READ', 'PAIRING_READ', 'LOCATION_READ', 'GEOFENCE_READ')),
    outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED', 'REJECTED', 'FAILED')),
    status INTEGER NOT NULL CHECK (status BETWEEN 100 AND 599)
  ) STRICT;
  INSERT INTO audit_records_v15 (id, occurred_at, actor_parent_id, child_id, action, outcome, status)
    SELECT id, occurred_at, actor_parent_id, child_id, action, outcome, status FROM audit_records ORDER BY rowid;
  DROP TABLE audit_records;
  ALTER TABLE audit_records_v15 RENAME TO audit_records;
  CREATE INDEX audit_records_by_time ON audit_records (occurred_at);
  CREATE INDEX audit_records_by_child ON audit_records (child_id, occurred_at);`,
  `CREATE TABLE fallback_emails (
    alert_id TEXT UNIQUE REFERENCES alert_notifications (alert_id) ON DELETE CASCADE,
    warning_id TEXT UNIQUE REFERENCES monitoring_warnings (id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED')),
    attempts INTEGER NOT NULL CHECK (attempts >= 0),
    next_attempt_at INTEGER NOT NULL,
    attempted_at INTEGER,
    claimed_until INTEGER,
    created_at INTEGER NOT NULL,
    CHECK ((alert_id IS NULL) <> (warning_id IS NULL))
  ) STRICT;
  CREATE INDEX fallback_emails_due ON fallback_emails (status, next_attempt_at);
  ALTER TABLE alert_notifications ADD COLUMN pushed_at INTEGER;
  ALTER TABLE monitoring_warnings ADD COLUMN pushed_at INTEGER;
  UPDATE alert_notifications SET pushed_at = (
    SELECT min(attempted_at) FROM notification_deliveries AS delivery
    WHERE delivery.alert_id = alert_notifications.alert_id AND delivery.status = 'SENT'
  );
  UPDATE monitoring_warnings SET pushed_at = (
    SELECT min(attempted_at) FROM notification_deliveries AS delivery
    WHERE delivery.warning_id = monitoring_warnings.id AND delivery.status = 'SENT'
  );`,
  `ALTER TABLE monitoring_warnings ADD COLUMN last_lat REAL;
  ALTER TABLE monitoring_warnings ADD COLUMN last_lon REAL;
  UPDATE monitoring_warnings SET
    last_lat = (
      SELECT position.lat FROM child_latest_locations AS position
      WHERE position.child_profile_id = monitoring_warnings.child_profile_id
        AND position.updated_at = monitoring_warnings.last_position_at
    ),
    last_lon = (
      SELECT position.lon FROM child_latest_locations AS position
      WHERE position.child_profile_id = monitoring_warnings.child_profile_id
        AND position.updated_at = monitoring_warnings.last_position_at
    );`,
];

@Injectable()
export class SqliteDatabase implements OnModuleDestroy {
  readonly connection: DatabaseSync;

  constructor() {
    const path = configuredDatabasePath();
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true });
    }

    this.connection = new DatabaseSync(path, {
      enableForeignKeyConstraints: true,
      timeout: 5000,
    });
    try {
      this.connection.exec('PRAGMA journal_mode = WAL');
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

  health(): DatabaseHealth {
    try {
      return this.schemaVersion() === migrations.length
        ? 'usable'
        : 'unexpected-schema';
    } catch {
      return 'unreadable';
    }
  }

  onModuleDestroy(): void {
    if (this.connection.isOpen) {
      this.connection.close();
    }
  }

  private schemaVersion(): number {
    return Number(
      this.connection.prepare('PRAGMA user_version').get()?.user_version,
    );
  }

  private migrate(): void {
    this.transaction(() => {
      const version = this.schemaVersion();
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

export const currentSchemaVersion = migrations.length;

export function configuredDatabasePath(): string {
  const configuredPath = process.env.CLMS_DB_PATH ?? '.data/clms-demo-1.sqlite';
  return configuredPath === ':memory:'
    ? configuredPath
    : resolve(configuredPath);
}
