import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import {
  backupDatabase,
  fileTimestamp,
  DatabaseBackupError,
} from './database-backup.js';
import { configuredDatabasePath } from './sqlite-database.js';

const options = z.strictObject({ out: z.string().min(1).optional() });

function parseOptions() {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: { out: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    });
    return options.safeParse(values);
  } catch {
    return undefined;
  }
}

const parsed = parseOptions();
if (!parsed?.success) {
  console.error('Usage: npm run demo:backup-database -- [--out <path>]');
  process.exitCode = 1;
} else {
  const databasePath = configuredDatabasePath();
  const outPath = resolve(
    parsed.data.out ??
      join('.data', 'backups', `clms-${fileTimestamp(new Date())}.sqlite`),
  );
  try {
    console.log(
      `Backed up ${databasePath} to ${backupDatabase({ databasePath, outPath })}`,
    );
  } catch (error) {
    if (!(error instanceof DatabaseBackupError)) {
      throw error;
    }
    console.error(error.message);
    process.exitCode = 1;
  }
}
