import { timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';

const webhookValue = z.object({
  name: z.string().min(1),
  value: z.unknown(),
  updated_at: z.string().optional(),
});

export const arduinoWebhookBody = z.object({
  event_id: z.string().min(1),
  webhook_id: z.string().min(1),
  device_id: z.string().min(1),
  thing_id: z.string().min(1),
  values: z.array(webhookValue).max(1000),
});

const gpsValue = z.object({
  lat: z.number().finite().min(-90).max(90),
  lon: z.number().finite().min(-180).max(180),
});

type ArduinoWebhook = z.infer<typeof arduinoWebhookBody>;

type GpsReport = {
  eventId: string;
  webhookId: string;
  deviceId: string;
  thingId: string;
  latitude: number;
  longitude: number;
  gpsUpdatedAt: number;
};

type ArduinoWebhookResult =
  | { accepted: true; updated: boolean }
  | { accepted: true; updated: false; paired: false };

function isHexWebhookToken(value: string): boolean {
  return /^[a-fA-F0-9]{64}$/.test(value);
}

@Injectable()
export class ArduinoGpsWebhook {
  constructor(private readonly database: SqliteDatabase) {}

  receive(token: string, webhook: ArduinoWebhook): ArduinoWebhookResult {
    this.verifyToken(token);

    const gpsValues = webhook.values.filter(({ name }) => name === 'Gps');
    if (gpsValues.length === 0) {
      return { accepted: true, updated: false };
    }
    if (gpsValues.length !== 1) {
      throw new BadRequestException();
    }

    const gps = gpsValue.safeParse(gpsValues[0].value);
    const updatedAt = gpsValues[0].updated_at;
    if (!gps.success || !updatedAt || !z.iso.datetime().safeParse(updatedAt).success) {
      throw new BadRequestException();
    }

    const report: GpsReport = {
      eventId: webhook.event_id,
      webhookId: webhook.webhook_id,
      deviceId: webhook.device_id,
      thingId: webhook.thing_id,
      latitude: gps.data.lat,
      longitude: gps.data.lon,
      gpsUpdatedAt: Date.parse(updatedAt),
    };

    return this.database.transaction(() => this.store(report));
  }

  private verifyToken(token: string): void {
    const configuredToken = process.env.CLMS_ARDUINO_WEBHOOK_TOKEN;
    if (!configuredToken || !isHexWebhookToken(configuredToken)) {
      throw new ServiceUnavailableException();
    }
    if (
      !isHexWebhookToken(token) ||
      !timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(configuredToken, 'hex'))
    ) {
      throw new UnauthorizedException();
    }
  }

  private store(report: GpsReport): ArduinoWebhookResult {
    const { connection } = this.database;
    const pairing = connection
      .prepare(
        `
      SELECT pairing.child_profile_id
      FROM child_device_pairings AS pairing
      JOIN arduino_devices AS device ON device.device_id = pairing.device_id
      WHERE device.device_id = $deviceId AND device.thing_id = $thingId
    `,
      )
      .get({ deviceId: report.deviceId, thingId: report.thingId }) as
      | { child_profile_id: string }
      | undefined;
    if (!pairing) {
      if (process.env.CLMS_ARDUINO_TEST_UNPAIRED_GPS !== 'true') {
        throw new BadRequestException();
      }

      connection
        .prepare(
          `
        INSERT INTO arduino_unpaired_gps_reports (
          device_id, thing_id, latitude, longitude, gps_updated_at, received_at, event_id, webhook_id
        ) VALUES (
          $deviceId, $thingId, $latitude, $longitude, $gpsUpdatedAt, $receivedAt, $eventId, $webhookId
        )
        ON CONFLICT (device_id, thing_id) DO UPDATE SET
          latitude = excluded.latitude,
          longitude = excluded.longitude,
          gps_updated_at = excluded.gps_updated_at,
          received_at = excluded.received_at,
          event_id = excluded.event_id,
          webhook_id = excluded.webhook_id
        WHERE excluded.gps_updated_at > arduino_unpaired_gps_reports.gps_updated_at
      `,
        )
        .run({
          deviceId: report.deviceId,
          thingId: report.thingId,
          latitude: report.latitude,
          longitude: report.longitude,
          gpsUpdatedAt: report.gpsUpdatedAt,
          receivedAt: Date.now(),
          eventId: report.eventId,
          webhookId: report.webhookId,
        });

      return { accepted: true, updated: false, paired: false };
    }

    const event = connection
      .prepare(
        `
      INSERT INTO arduino_webhook_events (webhook_id, event_id, received_at)
      VALUES ($webhookId, $eventId, $receivedAt)
      ON CONFLICT (webhook_id, event_id) DO NOTHING
    `,
      )
      .run({
        webhookId: report.webhookId,
        eventId: report.eventId,
        receivedAt: Date.now(),
      });
    if (!event.changes) {
      return { accepted: true, updated: false };
    }

    const location = connection
      .prepare(
        `
      INSERT INTO child_locations (
        child_profile_id, latitude, longitude, gps_updated_at, received_at, event_id, webhook_id
      ) VALUES (
        $childProfileId, $latitude, $longitude, $gpsUpdatedAt, $receivedAt, $eventId, $webhookId
      )
      ON CONFLICT (child_profile_id) DO UPDATE SET
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        gps_updated_at = excluded.gps_updated_at,
        received_at = excluded.received_at,
        event_id = excluded.event_id,
        webhook_id = excluded.webhook_id
      WHERE excluded.gps_updated_at > child_locations.gps_updated_at
    `,
      )
      .run({
        childProfileId: pairing.child_profile_id,
        latitude: report.latitude,
        longitude: report.longitude,
        gpsUpdatedAt: report.gpsUpdatedAt,
        receivedAt: Date.now(),
        eventId: report.eventId,
        webhookId: report.webhookId,
      });

    return { accepted: true, updated: Boolean(location.changes) };
  }
}
