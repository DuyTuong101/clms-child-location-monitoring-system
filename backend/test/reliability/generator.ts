import {
  type OraclePosition,
  type OracleShape,
  centralDistanceMeters,
  expectedResult,
  isSimpleFourPoint,
  meanEarthRadiusMeters,
} from './oracle.js';

export type Category = 'NEAR' | 'INSIDE' | 'OUTSIDE' | 'BOUNDARY';

export type ReliabilityCase = {
  index: number;
  shape: OracleShape;
  category: Category;
  antimeridian: boolean;
  position: OraclePosition;
  expected: 'INSIDE' | 'OUTSIDE';
};

type Random = () => number;
type FourPoint = Extract<OracleShape, { type: 'POLYGON' }>;
type Circle = Extract<OracleShape, { type: 'CIRCLE' }>;
type Local = { x: number; y: number };

const metersPerDegree = (meanEarthRadiusMeters * Math.PI) / 180;
const constructionToleranceMeters = 1e-6;
const nearestBoundaryMeters = 0.001;
const patternLength = 20;
const concaveShare = 0.3;
const circlePattern: Category[] = [
  ...Array<Category>(10).fill('NEAR'),
  ...Array<Category>(5).fill('INSIDE'),
  ...Array<Category>(5).fill('OUTSIDE'),
];
const fourPointPattern: Category[] = [
  ...Array<Category>(8).fill('NEAR'),
  ...Array<Category>(5).fill('INSIDE'),
  ...Array<Category>(5).fill('OUTSIDE'),
  ...Array<Category>(2).fill('BOUNDARY'),
];

export function generateCases(seed: number, count: number): ReliabilityCase[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, offset) => {
    const isCircle = offset % 2 === 0;
    const ordinal = Math.floor(offset / 2);
    const slot = ordinal % patternLength;
    const antimeridian =
      slot === Math.floor(ordinal / patternLength) % patternLength;
    const category = (isCircle ? circlePattern : fourPointPattern)[slot];
    const generated = isCircle
      ? circleCase(random, category, antimeridian)
      : fourPointCase(random, category, antimeridian);
    return { index: offset + 1, category, antimeridian, ...generated };
  });
}

function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function between(random: Random, low: number, high: number): number {
  return low + random() * (high - low);
}

function logBetween(random: Random, low: number, high: number): number {
  return Math.exp(between(random, Math.log(low), Math.log(high)));
}

function roundTo(value: number, digits: number): number {
  const rounded = Number(value.toFixed(digits));
  return rounded === 0 ? 0 : rounded;
}

function wrapLongitude(lon: number): number {
  if (lon > 180) {
    return lon - 360;
  }
  if (lon < -180) {
    return lon + 360;
  }
  return lon;
}

function metersPerLongitudeDegree(lat: number): number {
  return metersPerDegree * Math.cos((lat * Math.PI) / 180);
}

function randomCenter(
  random: Random,
  antimeridian: boolean,
  spanMeters: number,
): OraclePosition {
  const lat = roundTo(between(random, -80, 80), 7);
  if (!antimeridian) {
    return { lat, lon: roundTo(between(random, -179.5, 179.5), 7) };
  }
  const offset =
    (between(random, 0.05, 0.8) * spanMeters) / metersPerLongitudeDegree(lat);
  const lon = random() < 0.5 ? 180 - offset : -180 + offset;
  return { lat, lon: roundTo(lon, 7) };
}

function destination(
  from: OraclePosition,
  distanceMeters: number,
  bearingDegrees: number,
): OraclePosition {
  const phi = (from.lat * Math.PI) / 180;
  const lambda = (from.lon * Math.PI) / 180;
  const theta = (bearingDegrees * Math.PI) / 180;
  const delta = distanceMeters / meanEarthRadiusMeters;
  const lat = Math.asin(
    Math.sin(phi) * Math.cos(delta) +
      Math.cos(phi) * Math.sin(delta) * Math.cos(theta),
  );
  const lon =
    lambda +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi),
      Math.cos(delta) - Math.sin(phi) * Math.sin(lat),
    );
  return {
    lat: (lat * 180) / Math.PI,
    lon: wrapLongitude((lon * 180) / Math.PI),
  };
}

function circleCase(random: Random, category: Category, antimeridian: boolean) {
  const radiusMeters = roundTo(between(random, 20, 5_000), 2);
  const shape: Circle = {
    type: 'CIRCLE',
    center: randomCenter(random, antimeridian, radiusMeters),
    radiusMeters,
  };
  for (;;) {
    const distance = circleDistance(random, category, radiusMeters);
    const position = destination(
      shape.center,
      distance,
      between(random, 0, 360),
    );
    const measured = centralDistanceMeters(shape.center, position);
    const expected = expectedResult(shape, position);
    const intended = distance < radiusMeters ? 'INSIDE' : 'OUTSIDE';
    if (
      Math.abs(measured - distance) <= constructionToleranceMeters &&
      Math.abs(measured - radiusMeters) >= nearestBoundaryMeters &&
      expected === intended
    ) {
      return { shape, position, expected };
    }
  }
}

function circleDistance(
  random: Random,
  category: Category,
  radiusMeters: number,
): number {
  if (category === 'INSIDE') {
    return between(random, 0, 0.99 * radiusMeters);
  }
  if (category === 'OUTSIDE') {
    return between(random, 1.01, 3) * radiusMeters;
  }
  const gap = logBetween(random, 0.0011, 0.0099 * radiusMeters);
  return random() < 0.5 ? radiusMeters - gap : radiusMeters + gap;
}

function fourPointCase(
  random: Random,
  category: Category,
  antimeridian: boolean,
) {
  const target = between(random, 50, 5_000);
  const middle = randomCenter(random, antimeridian, target / 2);
  const { shape, spanMeters } = fourPointAround(
    random,
    middle,
    target,
    antimeridian,
  );
  const corners = shape.points.map((point) => toLocal(middle, point));
  for (;;) {
    const position = fourPointPosition(
      random,
      category,
      shape,
      middle,
      corners,
      spanMeters,
    );
    const expected = expectedResult(shape, position);
    if (expected === 'UNDECIDED') {
      continue;
    }
    const clearance = boundaryDistance(corners, toLocal(middle, position));
    const fits =
      category === 'INSIDE' || category === 'OUTSIDE'
        ? expected === category && clearance >= 0.01 * spanMeters
        : category === 'BOUNDARY'
          ? expected === 'INSIDE'
          : clearance >= nearestBoundaryMeters;
    if (fits) {
      return { shape, position, expected };
    }
  }
}

function fourPointAround(
  random: Random,
  middle: OraclePosition,
  target: number,
  antimeridian: boolean,
): { shape: FourPoint; spanMeters: number } {
  const concave = random() < concaveShare;
  for (;;) {
    const weights = [random(), random(), random(), random()];
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let angle = between(random, 0, 360);
    const points = weights.map((weight, index) => {
      angle += 65 + (weight / total) * 100;
      const radius =
        concave && index === 0
          ? between(random, 0.02, 0.15) * target
          : between(random, 0.3, 0.5) * target;
      return fromLocal(middle, {
        x: radius * Math.cos((angle * Math.PI) / 180),
        y: radius * Math.sin((angle * Math.PI) / 180),
      });
    });
    const rounded = points.map(({ lat, lon }) => ({
      lat: roundTo(lat, 7),
      lon: roundTo(wrapLongitude(lon), 7),
    }));
    const crosses =
      rounded.some(({ lon }) => lon > 90) &&
      rounded.some(({ lon }) => lon < -90);
    const spanMeters = Math.max(
      ...rounded.flatMap((from) =>
        rounded.map((to) => centralDistanceMeters(from, to)),
      ),
    );
    if (
      isSimpleFourPoint(rounded) &&
      crosses === antimeridian &&
      isConcave(rounded.map((point) => toLocal(middle, point))) === concave &&
      spanMeters >= 50 &&
      spanMeters <= 5_000
    ) {
      const [a, b, c, d] = rounded;
      return { shape: { type: 'POLYGON', points: [a, b, c, d] }, spanMeters };
    }
  }
}

function isConcave(corners: Local[]): boolean {
  const turns = corners.map((current, index) => {
    const previous = corners[(index + 3) % 4];
    const next = corners[(index + 1) % 4];
    return Math.sign(
      (current.x - previous.x) * (next.y - current.y) -
        (current.y - previous.y) * (next.x - current.x),
    );
  });
  return new Set(turns).size > 1;
}

function fourPointPosition(
  random: Random,
  category: Category,
  shape: FourPoint,
  middle: OraclePosition,
  corners: Local[],
  spanMeters: number,
): OraclePosition {
  if (category === 'INSIDE') {
    return fromLocal(middle, {
      x: between(random, -0.5, 0.5) * spanMeters,
      y: between(random, -0.5, 0.5) * spanMeters,
    });
  }
  if (category === 'OUTSIDE') {
    return fromLocal(middle, {
      x: between(random, -1, 1) * spanMeters,
      y: between(random, -1, 1) * spanMeters,
    });
  }
  const edge = Math.floor(random() * 4);
  if (category === 'BOUNDARY') {
    const step =
      Math.floor(random() * 4) === 0 ? 0 : 1 + Math.floor(random() * 9);
    return decimalEdgePoint(shape, edge, step);
  }
  const from = corners[edge];
  const to = corners[(edge + 1) % 4];
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const along = between(random, 0.05, 0.95);
  const gap = logBetween(random, 0.0011, 0.0099 * spanMeters);
  const side = random() < 0.5 ? 1 : -1;
  return fromLocal(middle, {
    x:
      from.x +
      along * (to.x - from.x) -
      (side * gap * (to.y - from.y)) / length,
    y:
      from.y +
      along * (to.y - from.y) +
      (side * gap * (to.x - from.x)) / length,
  });
}

function decimalEdgePoint(
  shape: FourPoint,
  edge: number,
  tenths: number,
): OraclePosition {
  const from = shape.points[edge];
  const to = shape.points[(edge + 1) % 4];
  const units = (value: number) => BigInt(Math.round(value * 1e7));
  const turn = 360n * 10n ** 7n;
  let lonStep = units(to.lon) - units(from.lon);
  if (lonStep > turn / 2n) {
    lonStep -= turn;
  } else if (lonStep < -turn / 2n) {
    lonStep += turn;
  }
  const latStep = units(to.lat) - units(from.lat);
  let lon = units(from.lon) * 10n + BigInt(tenths) * lonStep;
  const lat = units(from.lat) * 10n + BigInt(tenths) * latStep;
  const halfTurnTenths = (turn / 2n) * 10n;
  if (lon > halfTurnTenths) {
    lon -= turn * 10n;
  } else if (lon < -halfTurnTenths) {
    lon += turn * 10n;
  }
  return { lat: decimalNumber(lat, 8), lon: decimalNumber(lon, 8) };
}

function decimalNumber(units: bigint, places: number): number {
  const negative = units < 0n;
  const digits = (negative ? -units : units)
    .toString()
    .padStart(places + 1, '0');
  const text = `${negative ? '-' : ''}${digits.slice(0, -places)}.${digits.slice(-places)}`;
  const value = Number(text);
  return value === 0 ? 0 : value;
}

function toLocal(middle: OraclePosition, point: OraclePosition): Local {
  return {
    x:
      wrapLongitude(point.lon - middle.lon) *
      metersPerLongitudeDegree(middle.lat),
    y: (point.lat - middle.lat) * metersPerDegree,
  };
}

function fromLocal(middle: OraclePosition, { x, y }: Local): OraclePosition {
  return {
    lat: middle.lat + y / metersPerDegree,
    lon: wrapLongitude(middle.lon + x / metersPerLongitudeDegree(middle.lat)),
  };
}

function boundaryDistance(corners: Local[], point: Local): number {
  return Math.min(
    ...corners.map((from, index) => {
      const to = corners[(index + 1) % 4];
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const along = Math.max(
        0,
        Math.min(
          1,
          ((point.x - from.x) * dx + (point.y - from.y) * dy) /
            (dx * dx + dy * dy),
        ),
      );
      return Math.hypot(
        point.x - from.x - along * dx,
        point.y - from.y - along * dy,
      );
    }),
  );
}
