import type { Circle } from './circle.js';
import type { Polygon } from './polygon.js';

export type Geofence = Circle | Polygon;

export type CheckedPosition = { lat: number; lon: number };

export interface GeofenceChecker {
  contains(geofence: Geofence, position: CheckedPosition): boolean;
}
