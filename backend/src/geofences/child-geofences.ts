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
import {
  type Circle,
  contains as containsCircle,
  sameCircle,
} from './circle.js';
import { containsPolygon, type Polygon, samePolygon } from './polygon.js';

type OwnedChild = { parentId: string; childId: string };
type GeofenceResult = 'INSIDE' | 'OUTSIDE' | 'UNKNOWN';
type Geofence = Circle | Polygon;
type GeofenceRow =
  | {
      type: 'CIRCLE';
      center_lat: number;
      center_lon: number;
      radius_meters: number;
    }
  | {
      type: 'POLYGON';
      point_a_lat: number;
      point_a_lon: number;
      point_b_lat: number;
      point_b_lon: number;
      point_c_lat: number;
      point_c_lon: number;
      point_d_lat: number;
      point_d_lon: number;
    };
type AlertRow =
  | {
      alertId: string;
      alertLat: number;
      alertLon: number;
      alertUpdatedAt: number;
    }
  | { alertId: null; alertLat: null; alertLon: null; alertUpdatedAt: null };

function toGeofence(row: GeofenceRow): Geofence {
  if (row.type === 'CIRCLE') {
    return {
      type: 'CIRCLE',
      center: { lat: row.center_lat, lon: row.center_lon },
      radiusMeters: row.radius_meters,
    };
  }
  return {
    type: 'POLYGON',
    points: [
      { lat: row.point_a_lat, lon: row.point_a_lon },
      { lat: row.point_b_lat, lon: row.point_b_lon },
      { lat: row.point_c_lat, lon: row.point_c_lon },
      { lat: row.point_d_lat, lon: row.point_d_lon },
    ],
  };
}

function sameGeometry(left: Geofence, right: Geofence): boolean {
  if (left.type === 'CIRCLE') {
    return right.type === 'CIRCLE' && sameCircle(left, right);
  }
  return right.type === 'POLYGON' && samePolygon(left, right);
}

@Injectable()
export class ChildGeofences {
  constructor(private readonly database: SqliteDatabase) {}

  get(owner: OwnedChild) {
    const row = this.database.connection
      .prepare(
        `SELECT geofence.*,
                alert.id AS alertId, alert.lat AS alertLat, alert.lon AS alertLon,
                alert.updated_at AS alertUpdatedAt
         FROM child_profiles AS profile
         LEFT JOIN child_geofences AS geofence ON geofence.child_profile_id = profile.id
         LEFT JOIN child_open_geofence_alerts AS alert ON alert.child_profile_id = geofence.child_profile_id
         WHERE profile.id = $childId AND profile.parent_id = $parentId`,
      )
      .get(owner) as
      | ((GeofenceRow | { type: null }) &
          AlertRow & { result: GeofenceResult | null })
      | undefined;
    if (!row) {
      throw new NotFoundException();
    }

    const geofence = row.type === null ? null : toGeofence(row);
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

  save(owner: OwnedChild, geofence: Geofence) {
    return this.database.transaction(() => {
      const current = this.get(owner);
      const circle = geofence.type === 'CIRCLE' ? geofence : undefined;
      const [a, b, c, d] = geofence.type === 'POLYGON' ? geofence.points : [];
      const update = this.database.connection
        .prepare(
          `INSERT INTO child_geofences (
             child_profile_id, type, center_lat, center_lon, radius_meters,
             point_a_lat, point_a_lon, point_b_lat, point_b_lon,
             point_c_lat, point_c_lon, point_d_lat, point_d_lon
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (child_profile_id) DO UPDATE SET
             type = excluded.type, center_lat = excluded.center_lat,
             center_lon = excluded.center_lon, radius_meters = excluded.radius_meters,
             point_a_lat = excluded.point_a_lat, point_a_lon = excluded.point_a_lon,
             point_b_lat = excluded.point_b_lat, point_b_lon = excluded.point_b_lon,
             point_c_lat = excluded.point_c_lat, point_c_lon = excluded.point_c_lon,
             point_d_lat = excluded.point_d_lat, point_d_lon = excluded.point_d_lon
           WHERE (type, center_lat, center_lon, radius_meters,
                  point_a_lat, point_a_lon, point_b_lat, point_b_lon,
                  point_c_lat, point_c_lon, point_d_lat, point_d_lon)
             IS NOT (excluded.type, excluded.center_lat, excluded.center_lon, excluded.radius_meters,
                     excluded.point_a_lat, excluded.point_a_lon, excluded.point_b_lat, excluded.point_b_lon,
                     excluded.point_c_lat, excluded.point_c_lon, excluded.point_d_lat, excluded.point_d_lon)`,
        )
        .run(
          owner.childId,
          geofence.type,
          circle?.center.lat ?? null,
          circle?.center.lon ?? null,
          circle?.radiusMeters ?? null,
          a?.lat ?? null,
          a?.lon ?? null,
          b?.lat ?? null,
          b?.lon ?? null,
          c?.lat ?? null,
          c?.lon ?? null,
          d?.lat ?? null,
          d?.lon ?? null,
        );
      if (update.changes === 0) {
        return current;
      }
      if (
        current.monitoringEnabled &&
        current.geofence &&
        !sameGeometry(current.geofence, geofence)
      ) {
        this.evaluate(
          owner.childId,
          geofence,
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
        `SELECT * FROM child_geofences WHERE child_profile_id = ? AND result IS NOT NULL`,
      )
      .get(childId) as GeofenceRow | undefined;
    if (row) {
      this.evaluate(childId, toGeofence(row), position);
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
    geofence: Geofence,
    position: GpsPosition | undefined,
  ): void {
    if (!position) {
      this.setResult(childId, 'UNKNOWN');
      return;
    }
    const inside =
      geofence.type === 'CIRCLE'
        ? containsCircle(geofence, position)
        : containsPolygon(geofence, position);
    if (inside) {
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
