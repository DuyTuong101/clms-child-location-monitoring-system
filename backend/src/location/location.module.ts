import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import type { Response } from 'express';
import { CHILDREN_ROUTE } from '../configure-http.js';
import { DatabaseModule, SqliteDatabase } from '../database/sqlite-database.js';
import {
  ARDUINO_WEBHOOK_ROUTE,
  ArduinoWebhookAccess,
} from './arduino-webhook-access.js';
import { gpsReport, type GpsReport } from './gps-report.js';

const maxReportAge = 5_000;

type Position = { lat: number; lon: number; updatedAt: string };
type ChildLocation = { childId: string; location: Position | null };
type OwnedChild = { parentId: string; childId: string };
type LocationRow =
  | { lat: null; lon: null; updated_at: null }
  | { lat: number; lon: number; updated_at: number };

@Injectable()
class ChildLocations {
  constructor(private readonly database: SqliteDatabase) {}

  record(
    { eventId, deviceId, thingId, lat, lon, updatedAt }: GpsReport,
    receivedAt: number,
  ): void {
    const age = receivedAt - updatedAt;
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
      if (age < 0 || age > maxReportAge) {
        return true;
      }

      connection
        .prepare(
          `INSERT INTO child_latest_locations (child_profile_id, lat, lon, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (child_profile_id) DO UPDATE SET
             lat = excluded.lat, lon = excluded.lon, updated_at = excluded.updated_at
           WHERE excluded.updated_at > child_latest_locations.updated_at`,
        )
        .run(pairing.childId, lat, lon, updatedAt);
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
        SELECT position.lat, position.lon, position.updated_at
        FROM child_profiles AS profile
        LEFT JOIN child_latest_locations AS position ON position.child_profile_id = profile.id
        WHERE profile.id = $childId AND profile.parent_id = $parentId
      `,
      )
      .get(owner) as LocationRow | undefined;
    if (!row) {
      throw new NotFoundException();
    }
    return {
      childId: owner.childId,
      location:
        row.updated_at === null
          ? null
          : {
              lat: row.lat,
              lon: row.lon,
              updatedAt: new Date(row.updated_at).toISOString(),
            },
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
  get(
    @CurrentUser('id') parentId: string,
    @Param('id') childId: string,
  ): ChildLocation {
    return this.locations.get({ parentId, childId });
  }
}

@Module({
  imports: [DatabaseModule],
  controllers: [ArduinoWebhookController, ChildLocationController],
  providers: [ArduinoWebhookAccess, ChildLocations],
})
export class LocationModule {}
