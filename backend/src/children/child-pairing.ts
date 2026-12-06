import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { z } from 'zod';
import { Audited, AuditedRead } from '../audit/audited.js';
import { CHILDREN_ROUTE } from '../configure-http.js';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { ChildGeofences } from '../geofences/child-geofences.js';
import {
  digestPairingCode,
  pairingBody,
  unpairingBody,
} from './pairing-codes.js';

type OwnedProfile = { parentId: string; profileId: string };

type ChildPairing = {
  deviceId: string;
  thingId: string;
  pairedAt: string;
};

type PairingRow =
  | { device_id: null; thing_id: null; paired_at: null }
  | { device_id: string; thing_id: string; paired_at: number };

const redeemableCodePredicate = `
  code_digest = $digest AND child_profile_id = $profileId
  AND issued_at <= $now AND expires_at > $now
  AND consumed_at IS NULL AND superseded_at IS NULL
`;

@Injectable()
export class ChildPairings {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly geofences: ChildGeofences,
  ) {}

  get(owner: OwnedProfile): ChildPairing | null {
    const row = this.database.connection
      .prepare(
        `
      SELECT device.device_id, device.thing_id, pairing.paired_at
      FROM child_profiles AS profile
      LEFT JOIN child_device_pairings AS pairing ON pairing.child_profile_id = profile.id
      LEFT JOIN arduino_devices AS device ON device.device_id = pairing.device_id
      WHERE profile.id = $profileId AND profile.parent_id = $parentId
    `,
      )
      .get(owner) as PairingRow | undefined;
    if (!row) {
      throw new NotFoundException();
    }
    return row.paired_at === null
      ? null
      : {
          deviceId: row.device_id,
          thingId: row.thing_id,
          pairedAt: new Date(row.paired_at).toISOString(),
        };
  }

  pair(owner: OwnedProfile, code: string): ChildPairing {
    return this.database.transaction(() => {
      const currentPairing = this.get(owner);
      const { connection } = this.database;
      const now = Date.now();
      const redeemableCode = {
        digest: digestPairingCode(code),
        profileId: owner.profileId,
        now,
      };
      const device = connection
        .prepare(
          `
        SELECT device.device_id, device.thing_id
        FROM pairing_codes AS code
        JOIN arduino_devices AS device ON device.device_id = code.device_id
        WHERE ${redeemableCodePredicate}
      `,
        )
        .get(redeemableCode) as
        { device_id: string; thing_id: string } | undefined;
      if (!device) {
        throw new BadRequestException();
      }
      const devicePairing = connection
        .prepare('SELECT 1 FROM child_device_pairings WHERE device_id = ?')
        .get(device.device_id);
      if (currentPairing || devicePairing) {
        throw new ConflictException();
      }

      const consumed = connection
        .prepare(
          `
        UPDATE pairing_codes SET consumed_at = $now
        WHERE ${redeemableCodePredicate}
      `,
        )
        .run(redeemableCode);
      if (consumed.changes !== 1) {
        throw new BadRequestException();
      }
      connection
        .prepare(
          `
        INSERT INTO child_device_pairings (child_profile_id, device_id, paired_at)
        VALUES (?, ?, ?)
      `,
        )
        .run(owner.profileId, device.device_id, now);
      return {
        deviceId: device.device_id,
        thingId: device.thing_id,
        pairedAt: new Date(now).toISOString(),
      };
    });
  }

  unpair(owner: OwnedProfile, deviceId: string): void {
    this.database.transaction(() => {
      const current = this.get(owner);
      if (!current) {
        return;
      }
      if (current.deviceId !== deviceId) {
        throw new ConflictException();
      }
      this.database.connection
        .prepare('DELETE FROM child_device_pairings WHERE child_profile_id = ?')
        .run(owner.profileId);
      this.geofences.holdForRemovedPosition(owner.profileId);
    });
  }
}

@Controller(CHILDREN_ROUTE)
export class ChildPairingController {
  constructor(private readonly pairings: ChildPairings) {}

  @Get(':id/pairing')
  @AuditedRead('PAIRING_READ')
  get(
    @CurrentUser('id') parentId: string,
    @Param('id') profileId: string,
  ): { pairing: ChildPairing | null } {
    return { pairing: this.pairings.get({ parentId, profileId }) };
  }

  @Post(':id/pairing')
  @Audited('PAIRING_REDEEM')
  pair(
    @CurrentUser('id') parentId: string,
    @Param('id') profileId: string,
    @Body({ schema: pairingBody }) { code }: z.infer<typeof pairingBody>,
  ): { pairing: ChildPairing } {
    return { pairing: this.pairings.pair({ parentId, profileId }, code) };
  }

  @Delete(':id/pairing')
  @HttpCode(204)
  @Audited('PAIRING_UNPAIR')
  unpair(
    @CurrentUser('id') parentId: string,
    @Param('id') profileId: string,
    @Body({ schema: unpairingBody })
    { deviceId }: z.infer<typeof unpairingBody>,
  ): void {
    this.pairings.unpair({ parentId, profileId }, deviceId);
  }
}
