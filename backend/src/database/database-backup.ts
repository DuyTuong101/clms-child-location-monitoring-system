import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { currentSchemaVersion } from './sqlite-database.js';

export class DatabaseBackupError extends Error {}

const busyTimeoutMs = 5000;
const databaseCompanions = ['', '-wal', '-shm'];
const sqliteBusy = 5;
const sqliteLocked = 6;

export function backupTimestamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

function syncFile(path: string): void {
  const descriptor = openSync(path, 'r+');
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

export function backupDatabase({
  databasePath,
  outPath,
}: {
  databasePath: string;
  outPath: string;
}): string {
  if (!existsSync(databasePath)) {
    throw new DatabaseBackupError(`No database exists at ${databasePath}.`);
  }
  if (existsSync(outPath)) {
    throw new DatabaseBackupError(`${outPath} already exists.`);
  }
  mkdirSync(dirname(outPath), { recursive: true });
  const partialPath = `${outPath}.partial`;
  rmSync(partialPath, { force: true });
  const source = new DatabaseSync(databasePath, { timeout: busyTimeoutMs });
  try {
    source.prepare('VACUUM INTO ?').run(partialPath);
    syncFile(partialPath);
    if (existsSync(outPath)) {
      throw new DatabaseBackupError(`${outPath} already exists.`);
    }
    renameSync(partialPath, outPath);
    return outPath;
  } finally {
    source.close();
    rmSync(partialPath, { force: true });
  }
}

export interface RestoreResult {
  replacedPath: string | null;
}

function prepareStaging(backupPath: string, stagingPath: string): void {
  if (!existsSync(backupPath)) {
    throw new DatabaseBackupError(`No backup exists at ${backupPath}.`);
  }
  copyFileSync(backupPath, stagingPath);
  let staging: DatabaseSync | undefined;
  try {
    staging = new DatabaseSync(stagingPath);
    const { integrity_check: integrity } = staging
      .prepare('PRAGMA integrity_check')
      .get() as { integrity_check: string };
    const version = Number(
      staging.prepare('PRAGMA user_version').get()?.user_version,
    );
    if (integrity !== 'ok') {
      throw new DatabaseBackupError(`${backupPath} is damaged.`);
    }
    if (version < 1 || version > currentSchemaVersion) {
      throw new DatabaseBackupError(
        `${backupPath} is not a CLMS database this backend can restore.`,
      );
    }
    if (
      staging
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'parent_sessions'",
        )
        .get()
    ) {
      staging.exec('DELETE FROM parent_sessions');
    }
  } catch (error) {
    if (error instanceof DatabaseBackupError) {
      throw error;
    }
    throw new DatabaseBackupError(
      `${backupPath} is not a readable SQLite database.`,
    );
  } finally {
    staging?.close();
  }
  syncFile(stagingPath);
}

function isBusy(error: unknown): boolean {
  const code = (error as { errcode?: unknown }).errcode;
  return code === sqliteBusy || code === sqliteLocked;
}

function ensureUnused(databasePath: string): void {
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(databasePath, { timeout: 0 });
    database.exec('PRAGMA locking_mode = EXCLUSIVE');
    database.exec('BEGIN EXCLUSIVE');
    database.exec('COMMIT');
  } catch (error) {
    if (isBusy(error)) {
      throw new DatabaseBackupError(
        'The database is in use. Stop the API and the watchdog, then restore again.',
      );
    }
  } finally {
    database?.close();
  }
}

function moveAside(databasePath: string, replacedPath: string): void {
  for (const suffix of databaseCompanions) {
    if (existsSync(`${databasePath}${suffix}`)) {
      renameSync(`${databasePath}${suffix}`, `${replacedPath}${suffix}`);
    }
  }
}

export function restoreDatabase({
  databasePath,
  backupPath,
  now,
}: {
  databasePath: string;
  backupPath: string;
  now: Date;
}): RestoreResult {
  const stagingPath = `${databasePath}.restoring`;
  mkdirSync(dirname(databasePath), { recursive: true });
  try {
    prepareStaging(backupPath, stagingPath);
    let replacedPath: string | null = null;
    if (existsSync(databasePath)) {
      ensureUnused(databasePath);
      replacedPath = `${databasePath}.replaced-${backupTimestamp(now)}`;
      moveAside(databasePath, replacedPath);
    }
    renameSync(stagingPath, databasePath);
    return { replacedPath };
  } finally {
    rmSync(stagingPath, { force: true });
  }
}
