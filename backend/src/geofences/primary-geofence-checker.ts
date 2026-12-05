import { Injectable } from '@nestjs/common';
import { contains as containsCircle } from './circle.js';
import type {
  CheckedPosition,
  Geofence,
  GeofenceChecker,
} from './geofence-checker.js';
import { containsPolygon } from './polygon.js';

@Injectable()
export class PrimaryGeofenceChecker implements GeofenceChecker {
  contains(geofence: Geofence, position: CheckedPosition): boolean {
    return geofence.type === 'CIRCLE'
      ? containsCircle(geofence, position)
      : containsPolygon(geofence, position);
  }
}
