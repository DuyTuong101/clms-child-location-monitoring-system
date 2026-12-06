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
const sqliteCorrupt = 11;
const sqliteNotADatabase = 26;

export function fileTimestamp(now: Date): string {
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

function errorCode(error: unknown): unknown {
  return (error as { errcode?: unknown }).errcode;
}

function refuseIfInUse(databasePath: string): void {
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(databasePath, { timeout: 0 });
    database.exec('PRAGMA locking_mode = EXCLUSIVE');
    database.exec('BEGIN EXCLUSIVE');
    database.exec('COMMIT');
  } catch (error) {
    const code = errorCode(error);
    if (code === sqliteBusy || code === sqliteLocked) {
      throw new DatabaseBackupError(
        'The database is in use. Stop the API and the watchdog, then restore again.',
      );
    }
    if (code !== sqliteCorrupt && code !== sqliteNotADatabase) {
      throw new DatabaseBackupError(
        `${databasePath} cannot be opened to check that it is unused.`,
      );
    }
  } finally {
    database?.close();
  }
}

function moveAside(databasePath: string, replacedPath: string): () => void {
  const moved: Array<[string, string]> = [];
  const undo = () => {
    for (const [from, to] of moved.reverse()) {
      renameSync(to, from);
    }
  };
  try {
    for (const suffix of databaseCompanions) {
      if (existsSync(`${databasePath}${suffix}`)) {
        renameSync(`${databasePath}${suffix}`, `${replacedPath}${suffix}`);
        moved.push([`${databasePath}${suffix}`, `${replacedPath}${suffix}`]);
      }
    }
  } catch (error) {
    undo();
    throw error;
  }
  return undo;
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
    let undoMove: () => void = () => undefined;
    if (existsSync(databasePath)) {
      refuseIfInUse(databasePath);
      replacedPath = `${databasePath}.replaced-${fileTimestamp(now)}`;
      undoMove = moveAside(databasePath, replacedPath);
    }
    try {
      renameSync(stagingPath, databasePath);
    } catch (error) {
      undoMove();
      throw error;
    }
    return { replacedPath };
  } finally {
    rmSync(stagingPath, { force: true });
  }
}
