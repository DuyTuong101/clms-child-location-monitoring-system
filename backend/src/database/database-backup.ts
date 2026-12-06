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

export class DatabaseBackupError extends Error {}

const busyTimeoutMs = 5000;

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

export function restoreDatabase({
  databasePath,
  backupPath,
}: {
  databasePath: string;
  backupPath: string;
  now: Date;
}): RestoreResult {
  const stagingPath = `${databasePath}.restoring`;
  mkdirSync(dirname(databasePath), { recursive: true });
  try {
    copyFileSync(backupPath, stagingPath);
    const staging = new DatabaseSync(stagingPath);
    try {
      staging.exec('DELETE FROM parent_sessions');
    } finally {
      staging.close();
    }
    syncFile(stagingPath);
    renameSync(stagingPath, databasePath);
    return { replacedPath: null };
  } finally {
    rmSync(stagingPath, { force: true });
  }
}
