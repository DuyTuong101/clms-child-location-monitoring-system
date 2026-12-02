import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import {
  type GpsPosition,
  isUsableGpsTime,
  reportedPosition,
} from '../location/gps-position.js';
import { type Circle, contains, sameCircle } from './circle.js';

type OwnedChild = { parentId: string; childId: string };
type GeofenceResult = 'INSIDE' | 'OUTSIDE' | 'UNKNOWN';
type CircleRow = { lat: number; lon: number; radiusMeters: number };
type GeofenceRow =
  | (CircleRow & { result: GeofenceResult | null })
  | { lat: null; lon: null; radiusMeters: null; result: null };
type AlertRow =
  | {
      alertId: string;
      alertLat: number;
      alertLon: number;
      alertUpdatedAt: number;
    }
  | { alertId: null; alertLat: null; alertLon: null; alertUpdatedAt: null };

function toCircle({ lat, lon, radiusMeters }: CircleRow): Circle {
  return { type: 'CIRCLE', center: { lat, lon }, radiusMeters };
}

@Injectable()
export class ChildGeofences {
  constructor(private readonly database: SqliteDatabase) {}

  get(owner: OwnedChild) {
    const row = this.database.connection
      .prepare(
        `SELECT geofence.center_lat AS lat, geofence.center_lon AS lon,
                geofence.radius_meters AS radiusMeters, geofence.result,
                alert.id AS alertId, alert.lat AS alertLat, alert.lon AS alertLon,
                alert.updated_at AS alertUpdatedAt
         FROM child_profiles AS profile
         LEFT JOIN child_geofences AS geofence ON geofence.child_profile_id = profile.id
         LEFT JOIN child_open_geofence_alerts AS alert ON alert.child_profile_id = geofence.child_profile_id
         WHERE profile.id = $childId AND profile.parent_id = $parentId`,
      )
      .get(owner) as (GeofenceRow & AlertRow) | undefined;
    if (!row) {
      throw new NotFoundException();
    }

    const geofence = row.radiusMeters === null ? null : toCircle(row);
    const activeAlert =
      row.result === 'OUTSIDE' && row.alertId !== null
        ? {
            id: row.alertId,
            childId: owner.childId,
            location: reportedPosition({
              lat: row.alertLat,
              lon: row.alertLon,
              updatedAt: row.alertUpdatedAt,
            }),
          }
        : null;
    return {
      childId: owner.childId,
      geofence,
      monitoringEnabled: row.result !== null,
      result: row.result,
      activeAlert,
    };
  }

  save(owner: OwnedChild, circle: Circle) {
    return this.database.transaction(() => {
      const current = this.get(owner);
      const update = this.database.connection
        .prepare(
          `INSERT INTO child_geofences (child_profile_id, center_lat, center_lon, radius_meters)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (child_profile_id) DO UPDATE SET
             center_lat = excluded.center_lat, center_lon = excluded.center_lon,
             radius_meters = excluded.radius_meters
           WHERE child_geofences.center_lat <> excluded.center_lat
              OR child_geofences.center_lon <> excluded.center_lon
              OR child_geofences.radius_meters <> excluded.radius_meters`,
        )
        .run(
          owner.childId,
          circle.center.lat,
          circle.center.lon,
          circle.radiusMeters,
        );
      if (update.changes === 0) {
        return current;
      }
      if (
        current.monitoringEnabled &&
        current.geofence &&
        !sameCircle(current.geofence, circle)
      ) {
        this.evaluate(
          owner.childId,
          circle,
          this.usablePosition(owner.childId),
        );
      }
      return this.get(owner);
    });
  }

  setMonitoring(owner: OwnedChild, enabled: boolean) {
    return this.database.transaction(() => {
      const current = this.get(owner);
      if (enabled === current.monitoringEnabled) {
        return current;
      }
      if (!current.geofence) {
        throw new ConflictException();
      }

      if (enabled) {
        this.evaluate(
          owner.childId,
          current.geofence,
          this.usablePosition(owner.childId),
        );
      } else {
        this.setResult(owner.childId, null);
        this.closeAlert(owner.childId);
      }
      return this.get(owner);
    });
  }

  evaluateAcceptedPosition(childId: string, position: GpsPosition): void {
    const { connection } = this.database;
    if (!connection.isTransaction) {
      throw new Error(
        'Accepted GPS must be evaluated in the ingestion transaction.',
      );
    }
    const row = connection
      .prepare(
        `SELECT center_lat AS lat, center_lon AS lon, radius_meters AS radiusMeters
         FROM child_geofences WHERE child_profile_id = ? AND result IS NOT NULL`,
      )
      .get(childId) as CircleRow | undefined;
    if (row) {
      this.evaluate(childId, toCircle(row), position);
    }
  }

  private usablePosition(childId: string): GpsPosition | undefined {
    const position = this.database.connection
      .prepare(
        `SELECT lat, lon, updated_at AS updatedAt FROM child_latest_locations WHERE child_profile_id = ?`,
      )
      .get(childId) as GpsPosition | undefined;
    return position && isUsableGpsTime(position.updatedAt, Date.now())
      ? position
      : undefined;
  }

  private evaluate(
    childId: string,
    circle: Circle,
    position: GpsPosition | undefined,
  ): void {
    if (!position) {
      this.setResult(childId, 'UNKNOWN');
      return;
    }
    if (contains(circle, position)) {
      this.setResult(childId, 'INSIDE');
      this.closeAlert(childId);
      return;
    }
    this.setResult(childId, 'OUTSIDE');
    this.database.connection
      .prepare(
        `INSERT INTO child_open_geofence_alerts (child_profile_id, id, lat, lon, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (child_profile_id) DO NOTHING`,
      )
      .run(
        childId,
        randomUUID(),
        position.lat,
        position.lon,
        position.updatedAt,
      );
  }

  private setResult(childId: string, result: GeofenceResult | null): void {
    this.database.connection
      .prepare(
        `UPDATE child_geofences SET result = ? WHERE child_profile_id = ?`,
      )
      .run(result, childId);
  }

  private closeAlert(childId: string): void {
    this.database.connection
      .prepare(
        `DELETE FROM child_open_geofence_alerts WHERE child_profile_id = ?`,
      )
      .run(childId);
  }
}
