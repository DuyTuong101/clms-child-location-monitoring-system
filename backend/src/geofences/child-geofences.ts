import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { SqliteDatabase } from '../database/sqlite-database.js';
import {
  freshForMs,
  type GpsPosition,
  isUsableGpsTime,
  reportedPosition,
} from '../location/gps-position.js';
import { AlertNotifications } from '../notifications/alert-notifications.js';
import { DeliveryStatuses } from '../notifications/delivery-statuses.js';
import { sameCircle } from './circle.js';
import type { Geofence, GeofenceChecker } from './geofence-checker.js';
import { samePolygon } from './polygon.js';
import { PrimaryGeofenceChecker } from './primary-geofence-checker.js';
import { SecondaryGeofenceChecker } from './secondary-geofence-checker.js';

type OwnedChild = { parentId: string; childId: string };
type CheckerFault = 'EXCEPTION' | 'TIMEOUT';
type GeofenceResult = 'INSIDE' | 'OUTSIDE' | 'UNKNOWN';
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

type WarningRow =
  | {
      warningId: string;
      warningOpenedAt: number;
      warningLastPositionAt: number | null;
    }
  | { warningId: null; warningOpenedAt: null; warningLastPositionAt: null };

const checkerBudgetMs = 100;

const shapeColumns = [
  'type',
  'center_lat',
  'center_lon',
  'radius_meters',
  'point_a_lat',
  'point_a_lon',
  'point_b_lat',
  'point_b_lon',
  'point_c_lat',
  'point_c_lon',
  'point_d_lat',
  'point_d_lon',
] as const;
type ShapeColumn = (typeof shapeColumns)[number];

const replaceGeofenceSql = `
  INSERT INTO child_geofences (child_profile_id, ${shapeColumns.join(', ')})
  VALUES ($childId, ${shapeColumns.map((column) => `$${column}`).join(', ')})
  ON CONFLICT (child_profile_id) DO UPDATE SET
    ${shapeColumns.map((column) => `${column} = excluded.${column}`).join(', ')}
  WHERE (${shapeColumns.join(', ')})
    IS NOT (${shapeColumns.map((column) => `excluded.${column}`).join(', ')})
`;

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

function geofenceBindings(
  geofence: Geofence,
): Record<ShapeColumn, Geofence['type'] | number | null> {
  const circle = geofence.type === 'CIRCLE' ? geofence : undefined;
  const [a, b, c, d] = geofence.type === 'POLYGON' ? geofence.points : [];
  return {
    type: geofence.type,
    center_lat: circle?.center.lat ?? null,
    center_lon: circle?.center.lon ?? null,
    radius_meters: circle?.radiusMeters ?? null,
    point_a_lat: a?.lat ?? null,
    point_a_lon: a?.lon ?? null,
    point_b_lat: b?.lat ?? null,
    point_b_lon: b?.lon ?? null,
    point_c_lat: c?.lat ?? null,
    point_c_lon: c?.lon ?? null,
    point_d_lat: d?.lat ?? null,
    point_d_lon: d?.lon ?? null,
  };
}

function sameGeometry(left: Geofence, right: Geofence): boolean {
  if (left.type === 'CIRCLE') {
    return right.type === 'CIRCLE' && sameCircle(left, right);
  }
  return right.type === 'POLYGON' && samePolygon(left, right);
}

function classification(inside: boolean): GeofenceResult {
  return inside ? 'INSIDE' : 'OUTSIDE';
}

function currentResult(
  stored: GeofenceResult | null,
  positionUpdatedAt: number | null,
): { result: GeofenceResult | null; freshForMs: number | null } {
  if (stored === null) {
    return { result: null, freshForMs: null };
  }
  const remaining =
    positionUpdatedAt === null
      ? null
      : freshForMs(positionUpdatedAt, Date.now());
  if (remaining === null) {
    return { result: 'UNKNOWN', freshForMs: null };
  }
  return {
    result: stored,
    freshForMs: stored === 'UNKNOWN' ? null : remaining,
  };
}

function timedCheck(
  checker: GeofenceChecker,
  geofence: Geofence,
  position: GpsPosition,
): boolean | CheckerFault {
  const startedAt = Date.now();
  let answer: unknown;
  try {
    answer = checker.contains(geofence, position);
  } catch {
    return 'EXCEPTION';
  }
  if (Date.now() - startedAt > checkerBudgetMs) {
    return 'TIMEOUT';
  }
  return typeof answer === 'boolean' ? answer : 'EXCEPTION';
}

@Injectable()
export class ChildGeofences {
  private readonly logger = new Logger(ChildGeofences.name);

  constructor(
    private readonly database: SqliteDatabase,
    private readonly primaryChecker: PrimaryGeofenceChecker,
    private readonly secondaryChecker: SecondaryGeofenceChecker,
    private readonly notifications: AlertNotifications,
    private readonly deliveries: DeliveryStatuses,
  ) {}

  get(owner: OwnedChild) {
    const row = this.database.connection
      .prepare(
        `SELECT geofence.*, position.updated_at AS positionUpdatedAt,
                alert.id AS alertId, alert.lat AS alertLat, alert.lon AS alertLon,
                alert.updated_at AS alertUpdatedAt, warning.id AS warningId,
                warning.opened_at AS warningOpenedAt, warning.last_position_at AS warningLastPositionAt
         FROM child_profiles AS profile
         LEFT JOIN child_geofences AS geofence ON geofence.child_profile_id = profile.id
         LEFT JOIN child_latest_locations AS position ON position.child_profile_id = profile.id
         LEFT JOIN child_open_geofence_alerts AS alert ON alert.child_profile_id = geofence.child_profile_id
         LEFT JOIN monitoring_warnings AS warning
           ON warning.child_profile_id = profile.id AND warning.resolved_at IS NULL
         WHERE profile.id = $childId AND profile.parent_id = $parentId`,
      )
      .get(owner) as
      | ((GeofenceRow | { type: null }) &
          AlertRow &
          WarningRow & {
            result: GeofenceResult | null;
            positionUpdatedAt: number | null;
          })
      | undefined;
    if (!row) {
      throw new NotFoundException();
    }

    const geofence = row.type === null ? null : toGeofence(row);
    const monitoringEnabled = row.result !== null;
    const { result, freshForMs: resultFreshForMs } = currentResult(
      row.result,
      row.positionUpdatedAt,
    );
    const activeAlert =
      result === 'OUTSIDE' && row.alertId !== null
        ? {
            id: row.alertId,
            childId: owner.childId,
            location: reportedPosition({
              lat: row.alertLat,
              lon: row.alertLon,
              updatedAt: row.alertUpdatedAt,
            }),
            delivery: this.deliveries.of({ alertId: row.alertId }),
          }
        : null;
    const monitoringWarning =
      monitoringEnabled && row.warningId !== null
        ? {
            id: row.warningId,
            startedAt: new Date(row.warningOpenedAt).toISOString(),
            lastUpdatedAt:
              row.warningLastPositionAt === null
                ? null
                : new Date(row.warningLastPositionAt).toISOString(),
            delivery: this.deliveries.of({ warningId: row.warningId }),
          }
        : null;
    return {
      childId: owner.childId,
      geofence,
      monitoringEnabled,
      result,
      freshForMs: resultFreshForMs,
      activeAlert,
      monitoringWarning,
    };
  }

  openAlerts(parentId: string) {
    const rows = this.database.connection
      .prepare(
        `SELECT profile.id AS childId, profile.display_name AS childName,
                geofence.result, position.updated_at AS positionUpdatedAt,
                alert.id AS alertId, alert.lat AS alertLat, alert.lon AS alertLon,
                alert.updated_at AS alertUpdatedAt
         FROM child_profiles AS profile
         JOIN child_geofences AS geofence ON geofence.child_profile_id = profile.id
         JOIN child_open_geofence_alerts AS alert ON alert.child_profile_id = profile.id
         LEFT JOIN child_latest_locations AS position ON position.child_profile_id = profile.id
         WHERE profile.parent_id = ?
         ORDER BY profile.display_name, profile.id`,
      )
      .all(parentId) as Array<
      Extract<AlertRow, { alertId: string }> & {
        childId: string;
        childName: string;
        result: GeofenceResult | null;
        positionUpdatedAt: number | null;
      }
    >;
    return rows.flatMap((row) => {
      const current = currentResult(row.result, row.positionUpdatedAt);
      return current.result === 'OUTSIDE'
        ? [
            {
              id: row.alertId,
              childId: row.childId,
              childName: row.childName,
              location: reportedPosition({
                lat: row.alertLat,
                lon: row.alertLon,
                updatedAt: row.alertUpdatedAt,
              }),
              delivery: this.deliveries.of({ alertId: row.alertId }),
              freshForMs: current.freshForMs,
            },
          ]
        : [];
    });
  }

  save(owner: OwnedChild, geofence: Geofence) {
    return this.database.transaction(() => {
      const current = this.get(owner);
      const update = this.database.connection
        .prepare(replaceGeofenceSql)
        .run({ childId: owner.childId, ...geofenceBindings(geofence) });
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
        this.endInterruption(owner.childId);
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
    this.endInterruption(childId);
    const row = connection
      .prepare(
        `SELECT * FROM child_geofences WHERE child_profile_id = ? AND result IS NOT NULL`,
      )
      .get(childId) as GeofenceRow | undefined;
    if (row) {
      this.evaluate(childId, toGeofence(row), position);
    }
  }

  holdForRemovedPosition(childId: string): void {
    if (!this.database.connection.isTransaction) {
      throw new Error(
        'A removed position must be held in the transaction that removes it.',
      );
    }
    this.holdForGpsJump(childId);
    this.closeAlert(childId);
    this.endInterruption(childId);
  }

  holdForGpsJump(childId: string): void {
    this.database.connection
      .prepare(
        `UPDATE child_geofences SET result = 'UNKNOWN' WHERE child_profile_id = ? AND result IS NOT NULL`,
      )
      .run(childId);
  }

  private usablePosition(childId: string): GpsPosition | undefined {
    const position = this.database.connection
      .prepare(
        `SELECT lat, lon, updated_at AS updatedAt FROM child_latest_locations WHERE child_profile_id = ? AND after_gps_jump = 0`,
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
    const result = this.crossCheck(childId, geofence, position);
    if (result === 'UNKNOWN') {
      this.setResult(childId, 'UNKNOWN');
      return;
    }
    if (result === 'INSIDE') {
      this.setResult(childId, 'INSIDE');
      this.closeAlert(childId);
      return;
    }
    this.setResult(childId, 'OUTSIDE');
    const alertId = randomUUID();
    const opened = this.database.connection
      .prepare(
        `INSERT INTO child_open_geofence_alerts (child_profile_id, id, lat, lon, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (child_profile_id) DO NOTHING`,
      )
      .run(childId, alertId, position.lat, position.lon, position.updatedAt);
    if (opened.changes > 0) {
      this.notifications.record({ alertId, childId, position });
    }
  }

  private crossCheck(
    childId: string,
    geofence: Geofence,
    position: GpsPosition,
  ): GeofenceResult {
    const answers = (
      [
        ['primary', this.primaryChecker],
        ['secondary', this.secondaryChecker],
      ] as const
    ).map(([name, checker]) => {
      const answer = timedCheck(checker, geofence, position);
      if (typeof answer !== 'boolean') {
        this.logger.warn(
          `Geofence cross-check ${answer} from the ${name} checker for child ${childId}.`,
        );
      }
      return answer;
    });
    const [primary, secondary] = answers;
    if (typeof primary !== 'boolean' || typeof secondary !== 'boolean') {
      return 'UNKNOWN';
    }
    if (primary !== secondary) {
      this.logger.warn(
        `Geofence cross-check DISAGREEMENT between the primary (${classification(primary)}) and secondary (${classification(secondary)}) checkers for child ${childId}.`,
      );
      return 'UNKNOWN';
    }
    return classification(primary);
  }

  private setResult(childId: string, result: GeofenceResult | null): void {
    this.database.connection
      .prepare(
        `UPDATE child_geofences SET result = ? WHERE child_profile_id = ?`,
      )
      .run(result, childId);
  }

  private endInterruption(childId: string): void {
    this.database.connection
      .prepare(
        `UPDATE monitoring_warnings SET resolved_at = ?
         WHERE child_profile_id = ? AND resolved_at IS NULL`,
      )
      .run(Date.now(), childId);
  }

  private closeAlert(childId: string): void {
    this.database.connection
      .prepare(
        `DELETE FROM child_open_geofence_alerts WHERE child_profile_id = ?`,
      )
      .run(childId);
  }
}
