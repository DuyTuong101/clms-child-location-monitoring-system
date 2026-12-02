import { z } from 'zod';
import {
  gpsCoordinateFields,
  type GpsPosition,
} from '../location/gps-position.js';

export const circleBody = z.strictObject({
  type: z.literal('CIRCLE'),
  center: z.strictObject(gpsCoordinateFields),
  radiusMeters: z.number().positive(),
});

export type Circle = z.infer<typeof circleBody>;

const earthRadiusMeters = 6_371_008.8;
const radiansPerDegree = Math.PI / 180;

function haversine(degrees: number): number {
  return Math.sin((degrees * radiansPerDegree) / 2) ** 2;
}

function latitudeCosine(degrees: number): number {
  return Math.abs(degrees) === 90 ? 0 : Math.cos(degrees * radiansPerDegree);
}

export function contains(
  { center, radiusMeters }: Circle,
  { lat, lon }: GpsPosition,
): boolean {
  const longitudeDifference = Math.abs(lon - center.lon);
  const shortestLongitudeDifference = Math.min(
    longitudeDifference,
    360 - longitudeDifference,
  );
  const latitudeScale = latitudeCosine(lat) * latitudeCosine(center.lat);
  const distanceHaversine =
    haversine(lat - center.lat) +
    latitudeScale * haversine(shortestLongitudeDifference);
  const antipodalHaversine =
    haversine(lat + center.lat) +
    latitudeScale * haversine(180 - shortestLongitudeDifference);
  const distanceMeters =
    2 *
    earthRadiusMeters *
    Math.atan2(Math.sqrt(distanceHaversine), Math.sqrt(antipodalHaversine));
  const roundingTolerance = 8 * Number.EPSILON * radiusMeters;
  return distanceMeters - radiusMeters <= roundingTolerance;
}
