import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { issuePairingCode, PairingCodeIssuanceError } from './pairing-codes.js';

const identifier = z
  .string()
  .min(1)
  .refine((value) => value === value.trim());
const args = z
  .tuple([identifier, identifier, identifier])
  .safeParse(process.argv.slice(2));

if (!args.success) {
  console.error(
    'Usage: npm run demo:issue-pairing-code -- <child-profile-id> <device-id> <thing-id>',
  );
  process.exitCode = 1;
} else {
  const [profileId, deviceId, thingId] = args.data;
  const database = new SqliteDatabase();
  try {
    console.log(issuePairingCode(database, { profileId, deviceId, thingId }));
  } catch (error) {
    if (!(error instanceof PairingCodeIssuanceError)) {
      throw error;
    }
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    database.onModuleDestroy();
  }
}
