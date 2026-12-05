import { parseArgs } from 'node:util';
import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';
import {
  defaultAuditRecordLimit,
  maxAuditChildIdLength,
  readAuditRecords,
} from './audit-records.js';

const options = z.strictObject({
  child: z
    .string()
    .min(1)
    .max(maxAuditChildIdLength)
    .refine((value) => value === value.trim())
    .optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().max(Number.MAX_SAFE_INTEGER))
    .optional(),
});

function parseOptions() {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: { child: { type: 'string' }, limit: { type: 'string' } },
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
  console.error(
    `Usage: npm run demo:audit-log -- [--child <child-id>] [--limit <n>] (default limit ${defaultAuditRecordLimit})`,
  );
  process.exitCode = 1;
} else {
  const database = new SqliteDatabase();
  try {
    for (const record of readAuditRecords(database, {
      childId: parsed.data.child,
      limit: parsed.data.limit,
    })) {
      console.log(JSON.stringify(record));
    }
  } finally {
    database.onModuleDestroy();
  }
}
