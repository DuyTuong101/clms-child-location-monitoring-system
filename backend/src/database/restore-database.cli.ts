import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { DatabaseBackupError, restoreDatabase } from './database-backup.js';
import { configuredDatabasePath } from './sqlite-database.js';

const options = z.strictObject({ from: z.string().min(1) });

function parseOptions() {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: { from: { type: 'string' } },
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
  console.error('Usage: npm run demo:restore-database -- --from <path>');
  process.exitCode = 1;
} else {
  const databasePath = configuredDatabasePath();
  const backupPath = resolve(parsed.data.from);
  try {
    const { replacedPath } = restoreDatabase({
      databasePath,
      backupPath,
      now: new Date(),
    });
    console.log(`Restored ${backupPath} to ${databasePath}`);
    console.log(
      replacedPath
        ? `Kept the replaced database at ${replacedPath}`
        : 'No database existed before the restore.',
    );
    console.log('Start the API and the watchdog. Every parent signs in again.');
  } catch (error) {
    if (!(error instanceof DatabaseBackupError)) {
      throw error;
    }
    console.error(error.message);
    process.exitCode = 1;
  }
}
