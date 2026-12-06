import { SqliteDatabase } from '../database/sqlite-database.js';
import {
  auditRetentionDays,
  deleteExpiredAuditRecords,
} from './audit-records.js';

if (process.argv.length > 2) {
  console.error(
    `Usage: npm run demo:audit-prune (deletes audit records older than ${auditRetentionDays} days)`,
  );
  process.exitCode = 1;
} else {
  const database = new SqliteDatabase();
  try {
    console.log(
      JSON.stringify(deleteExpiredAuditRecords(database, Date.now())),
    );
  } finally {
    database.onModuleDestroy();
  }
}
