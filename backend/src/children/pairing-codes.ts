import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { SqliteDatabase } from '../database/sqlite-database.js';

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const codeLength = 12;
const codeTtlMs = 30 * 60 * 1000;

export const pairingBody = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(new RegExp(`^[${alphabet}]{${codeLength}}$`)),
});

export const unpairingBody = z.strictObject({
  deviceId: z.string().min(1).max(200),
});

export function digestPairingCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

type PairingCodeTarget = {
  profileId: string;
  deviceId: string;
  thingId: string;
};

export class PairingCodeIssuanceError extends Error {}

export function issuePairingCode(
  database: SqliteDatabase,
  target: PairingCodeTarget,
): string {
  return database.transaction(() => {
    const { connection } = database;
    const { profileId, deviceId, thingId } = target;
    if (
      !connection
        .prepare('SELECT id FROM child_profiles WHERE id = ?')
        .get(profileId)
    ) {
      throw new PairingCodeIssuanceError('The child profile does not exist.');
    }

    const device = connection
      .prepare('SELECT thing_id FROM arduino_devices WHERE device_id = ?')
      .get(deviceId);
    if (device && device.thing_id !== thingId) {
      throw new PairingCodeIssuanceError(
        'The device is registered to a different Thing.',
      );
    }
    const existingPairing = connection
      .prepare(
        'SELECT 1 FROM child_device_pairings WHERE child_profile_id = ? OR device_id = ?',
      )
      .get(profileId, deviceId);
    if (existingPairing) {
      throw new PairingCodeIssuanceError(
        'The child profile or device is already paired.',
      );
    }
    if (!device) {
      connection
        .prepare(
          'INSERT INTO arduino_devices (device_id, thing_id) VALUES (?, ?)',
        )
        .run(deviceId, thingId);
    }

    const code = Array.from(
      randomBytes(codeLength),
      (byte) => alphabet[byte % alphabet.length],
    ).join('');
    const issuedAt = Date.now();
    connection
      .prepare(
        `
      UPDATE pairing_codes SET superseded_at = ?
      WHERE device_id = ? AND child_profile_id = ?
        AND consumed_at IS NULL AND superseded_at IS NULL
    `,
      )
      .run(issuedAt, deviceId, profileId);
    connection
      .prepare(
        `
      INSERT INTO pairing_codes (code_digest, device_id, child_profile_id, issued_at, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `,
      )
      .run(
        digestPairingCode(code),
        deviceId,
        profileId,
        issuedAt,
        issuedAt + codeTtlMs,
      );
    return code;
  });
}
