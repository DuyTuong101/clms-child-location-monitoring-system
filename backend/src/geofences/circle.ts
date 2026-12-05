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

function longitudeSeparation(left: number, right: number): number {
  const difference = Math.abs(left - right);
  return difference <= 180
    ? difference
    : 180 - Math.abs(left) + (180 - Math.abs(right));
}

export function sameCircle(left: Circle, right: Circle): boolean {
  return (
    left.radiusMeters === right.radiusMeters &&
    left.center.lat === right.center.lat &&
    (Math.abs(left.center.lat) === 90 ||
      longitudeSeparation(left.center.lon, right.center.lon) === 0)
  );
}

export function contains(
  { center, radiusMeters }: Circle,
  { lat, lon }: Pick<GpsPosition, 'lat' | 'lon'>,
): boolean {
  const longitudeDifference = longitudeSeparation(lon, center.lon);
  const latitudeScale = latitudeCosine(lat) * latitudeCosine(center.lat);
  const distanceHaversine =
    haversine(lat - center.lat) +
    latitudeScale * haversine(longitudeDifference);
  const antipodalHaversine =
    haversine(lat + center.lat) +
    latitudeScale * haversine(180 - longitudeDifference);
  const distanceMeters =
    2 *
    earthRadiusMeters *
    Math.atan2(Math.sqrt(distanceHaversine), Math.sqrt(antipodalHaversine));
  const roundingTolerance = 8 * Number.EPSILON * radiusMeters;
  return distanceMeters - radiusMeters <= roundingTolerance;
}
