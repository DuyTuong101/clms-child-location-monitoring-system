import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import type { Response } from 'express';
import { AuditedRead } from '../audit/audited.js';
import { CHILDREN_ROUTE } from '../configure-http.js';
import { DatabaseModule, SqliteDatabase } from '../database/sqlite-database.js';
import { ChildGeofences } from '../geofences/child-geofences.js';
import { GeofencesModule } from '../geofences/geofences.module.js';
import {
  ARDUINO_WEBHOOK_ROUTE,
  ArduinoWebhookAccess,
} from './arduino-webhook-access.js';
import { gpsJumpSpeed } from './gps-jump.js';
import {
  type GpsPosition,
  remainingFreshMs,
  isUsableGpsTime,
  reportedPosition,
} from './gps-position.js';
import { gpsReport, type GpsReport } from './gps-report.js';

type ChildLocation = {
  childId: string;
} & (
  | { location: null; locationStatus: 'UNAVAILABLE'; freshForMs: null }
  | {
      location: ReturnType<typeof reportedPosition>;
      locationStatus: 'FRESH';
      freshForMs: number;
    }
  | {
      location: ReturnType<typeof reportedPosition>;
      locationStatus: 'LAST_KNOWN';
      freshForMs: null;
    }
);
type OwnedChild = { parentId: string; childId: string };
type LocationRow =
  | { lat: null; lon: null; updated_at: null; after_gps_jump: null }
  | { lat: number; lon: number; updated_at: number; after_gps_jump: 0 | 1 };

@Injectable()
class ChildLocations {
  private readonly logger = new Logger(ChildLocations.name);

  constructor(
    private readonly database: SqliteDatabase,
    private readonly geofences: ChildGeofences,
  ) {}

  record(
    { eventId, deviceId, thingId, ...position }: GpsReport,
    receivedAt: number,
  ): void {
    const { lat, lon, updatedAt } = position;
    const rejectForAge = this.database.transaction(() => {
      const { connection } = this.database;
      const pairing = connection
        .prepare(
          `
          SELECT pairing.child_profile_id AS childId
          FROM child_device_pairings AS pairing
          JOIN arduino_devices AS device ON device.device_id = pairing.device_id
          WHERE device.device_id = ? AND device.thing_id = ?
        `,
        )
        .get(deviceId, thingId) as { childId: string } | undefined;
      if (!pairing) {
        throw new ForbiddenException();
      }

      const reservation = connection
        .prepare(
          `INSERT INTO arduino_gps_events (child_profile_id, event_id) VALUES (?, ?)
           ON CONFLICT (child_profile_id, event_id) DO NOTHING`,
        )
        .run(pairing.childId, eventId);
      if (reservation.changes === 0) {
        return false;
      }
      if (!isUsableGpsTime(updatedAt, receivedAt)) {
        return true;
      }

      const anchor = connection
        .prepare(
          `SELECT lat, lon, updated_at AS updatedAt FROM child_latest_locations WHERE child_profile_id = ?`,
        )
        .get(pairing.childId) as GpsPosition | undefined;
      if (anchor && updatedAt <= anchor.updatedAt) {
        return false;
      }
      const jumpSpeed = anchor && gpsJumpSpeed(anchor, position);
      if (jumpSpeed !== undefined) {
        connection
          .prepare(
            `UPDATE child_latest_locations SET after_gps_jump = 1 WHERE child_profile_id = ?`,
          )
          .run(pairing.childId);
        this.geofences.holdForGpsJump(pairing.childId);
        this.logger.warn(
          `GPS jump rejected for child ${pairing.childId}: implied speed ${Math.round(jumpSpeed)} m/s.`,
        );
        return false;
      }

      connection
        .prepare(
          `INSERT INTO child_latest_locations (child_profile_id, lat, lon, updated_at, after_gps_jump)
           VALUES (?, ?, ?, ?, 0)
           ON CONFLICT (child_profile_id) DO UPDATE SET
             lat = excluded.lat, lon = excluded.lon, updated_at = excluded.updated_at, after_gps_jump = 0`,
        )
        .run(pairing.childId, lat, lon, updatedAt);
      this.geofences.evaluateAcceptedPosition(pairing.childId, position);
      return false;
    });
    if (rejectForAge) {
      throw new BadRequestException();
    }
  }

  get(owner: OwnedChild): ChildLocation {
    const row = this.database.connection
      .prepare(
        `
        SELECT position.lat, position.lon, position.updated_at, position.after_gps_jump
        FROM child_profiles AS profile
        LEFT JOIN child_latest_locations AS position ON position.child_profile_id = profile.id
        WHERE profile.id = $childId AND profile.parent_id = $parentId
      `,
      )
      .get(owner) as LocationRow | undefined;
    if (!row) {
      throw new NotFoundException();
    }
    const {
      lat,
      lon,
      updated_at: updatedAt,
      after_gps_jump: afterGpsJump,
    } = row;
    if (updatedAt === null) {
      return {
        childId: owner.childId,
        location: null,
        locationStatus: 'UNAVAILABLE',
        freshForMs: null,
      };
    }
    const location = reportedPosition({ lat, lon, updatedAt });
    const remaining =
      afterGpsJump === 0 ? remainingFreshMs(updatedAt, Date.now()) : null;
    return remaining === null
      ? {
          childId: owner.childId,
          location,
          locationStatus: 'LAST_KNOWN',
          freshForMs: null,
        }
      : {
          childId: owner.childId,
          location,
          locationStatus: 'FRESH',
          freshForMs: remaining,
        };
  }
}

@Controller(ARDUINO_WEBHOOK_ROUTE)
class ArduinoWebhookController {
  constructor(
    private readonly access: ArduinoWebhookAccess,
    private readonly locations: ChildLocations,
  ) {}

  @Public()
  @Post(':token')
  @HttpCode(204)
  record(
    @Body({ schema: gpsReport }) report: GpsReport,
    @Res({ passthrough: true })
    response: Response<unknown, { arduinoReceivedAt: number }>,
  ): void {
    if (!this.access.permitsDevice(report.deviceId)) {
      throw new ForbiddenException();
    }
    this.locations.record(report, response.locals.arduinoReceivedAt);
  }
}

@Controller(CHILDREN_ROUTE)
class ChildLocationController {
  constructor(private readonly locations: ChildLocations) {}

  @Get(':id/location')
  @AuditedRead('LOCATION_READ')
  get(
    @CurrentUser('id') parentId: string,
    @Param('id') childId: string,
  ): ChildLocation {
    return this.locations.get({ parentId, childId });
  }
}

@Module({
  imports: [DatabaseModule, GeofencesModule],
  controllers: [ArduinoWebhookController, ChildLocationController],
  providers: [ArduinoWebhookAccess, ChildLocations],
})
export class LocationModule {}
