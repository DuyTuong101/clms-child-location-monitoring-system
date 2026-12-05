export type OraclePosition = { lat: number; lon: number };

export type OracleShape =
  | { type: 'CIRCLE'; center: OraclePosition; radiusMeters: number }
  | {
      type: 'POLYGON';
      points: [OraclePosition, OraclePosition, OraclePosition, OraclePosition];
    };

export type ExpectedResult = 'INSIDE' | 'OUTSIDE' | 'UNDECIDED';

export const meanEarthRadiusMeters = 6_371_008.8;
export const undecidedBandMeters = 1e-6;

type Decimal = { units: bigint; exponent: number };
type Vertex = { x: bigint; y: bigint };

const decimalPattern = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;

export function expectedResult(
  shape: OracleShape,
  position: OraclePosition,
): ExpectedResult {
  if (shape.type === 'CIRCLE') {
    const distance = centralDistanceMeters(shape.center, position);
    if (Math.abs(distance - shape.radiusMeters) <= undecidedBandMeters) {
      return 'UNDECIDED';
    }
    return distance < shape.radiusMeters ? 'INSIDE' : 'OUTSIDE';
  }
  return polygonContains(shape.points, position) ? 'INSIDE' : 'OUTSIDE';
}

export function centralDistanceMeters(
  a: OraclePosition,
  b: OraclePosition,
): number {
  const [ax, ay, az] = unitVector(a);
  const [bx, by, bz] = unitVector(b);
  const chord = Math.hypot(ax - bx, ay - by, az - bz);
  return 2 * meanEarthRadiusMeters * Math.asin(Math.min(1, chord / 2));
}

export function isSimpleFourPoint(points: readonly OraclePosition[]): boolean {
  const scaled = exactPlane(points, points[0]);
  if (!scaled) {
    return false;
  }
  const { vertices } = scaled;
  for (let index = 0; index < 4; index += 1) {
    const previous = vertices[(index + 3) % 4];
    const current = vertices[index];
    const next = vertices[(index + 1) % 4];
    if (orientation(previous, current, next) === 0n) {
      return false;
    }
  }
  const [a, b, c, d] = vertices;
  return (
    !segmentsMeet(a, b, c, d) &&
    !segmentsMeet(b, c, d, a) &&
    interiorDiagonal(vertices) !== undefined
  );
}

function unitVector({ lat, lon }: OraclePosition): [number, number, number] {
  const phi = (lat * Math.PI) / 180;
  const lambda = (lon * Math.PI) / 180;
  return [
    Math.cos(phi) * Math.cos(lambda),
    Math.cos(phi) * Math.sin(lambda),
    Math.sin(phi),
  ];
}

function polygonContains(
  points: readonly OraclePosition[],
  position: OraclePosition,
): boolean {
  const plane = exactPlane(points, position);
  if (!plane) {
    throw new Error('The oracle cannot unwrap this four-point geofence.');
  }
  const triangles = interiorDiagonal(plane.vertices);
  if (!triangles) {
    throw new Error('The oracle found no interior diagonal.');
  }
  return plane.candidates.some((candidate) =>
    triangles.some(([a, b, c]) => triangleContains(a, b, c, candidate)),
  );
}

function exactPlane(
  points: readonly OraclePosition[],
  position: OraclePosition,
): { vertices: Vertex[]; candidates: Vertex[] } | undefined {
  const lons = points.map(({ lon }) => decimalOf(lon));
  const lats = points.map(({ lat }) => decimalOf(lat));
  const pointLon = decimalOf(position.lon);
  const pointLat = decimalOf(position.lat);
  const exponent = Math.min(
    0,
    ...[...lons, ...lats, pointLon, pointLat].map((value) => value.exponent),
  );
  const turn = 360n * 10n ** BigInt(-exponent);
  const halfTurn = turn / 2n;
  const xs = lons.map((value) => scaled(value, exponent));
  const ys = lats.map((value) => scaled(value, exponent));

  const unwrapped = [xs[0]];
  for (let index = 1; index <= 4; index += 1) {
    let step = xs[index % 4] - xs[index - 1];
    if (step > halfTurn) {
      step -= turn;
    } else if (step < -halfTurn) {
      step += turn;
    }
    if (step === halfTurn || step === -halfTurn) {
      return undefined;
    }
    unwrapped.push(unwrapped[index - 1] + step);
  }
  if (unwrapped[4] !== unwrapped[0]) {
    return undefined;
  }

  const vertices = unwrapped
    .slice(0, 4)
    .map((x, index) => ({ x, y: ys[index] }));
  const low = vertices.reduce((min, { x }) => (x < min ? x : min), xs[0]);
  const high = vertices.reduce((max, { x }) => (x > max ? x : max), xs[0]);
  const x = scaled(pointLon, exponent);
  const y = scaled(pointLat, exponent);
  const candidates = [-2n, -1n, 0n, 1n, 2n]
    .map((turns) => x + turns * turn)
    .filter((candidate) => candidate >= low && candidate <= high)
    .map((candidate) => ({ x: candidate, y }));
  return { vertices, candidates };
}

function decimalOf(value: number): Decimal {
  const match = decimalPattern.exec(String(value));
  if (!match) {
    throw new Error(`The oracle cannot read ${String(value)} as a decimal.`);
  }
  const [, sign, whole, fraction = '', power = '0'] = match;
  const units = BigInt(`${sign}${whole}${fraction}`);
  return { units, exponent: Number(power) - fraction.length };
}

function scaled({ units, exponent }: Decimal, target: number): bigint {
  return units * 10n ** BigInt(exponent - target);
}

function orientation(a: Vertex, b: Vertex, c: Vertex): bigint {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function sign(value: bigint): number {
  return value > 0n ? 1 : value < 0n ? -1 : 0;
}

function interiorDiagonal(
  vertices: Vertex[],
): [Vertex, Vertex, Vertex][] | undefined {
  const [a, b, c, d] = vertices;
  if (sign(orientation(a, c, b)) * sign(orientation(a, c, d)) < 0) {
    return [
      [a, b, c],
      [a, c, d],
    ];
  }
  if (sign(orientation(b, d, a)) * sign(orientation(b, d, c)) < 0) {
    return [
      [b, c, d],
      [b, d, a],
    ];
  }
  return undefined;
}

function triangleContains(a: Vertex, b: Vertex, c: Vertex, p: Vertex) {
  const signs = [
    orientation(a, b, p),
    orientation(b, c, p),
    orientation(c, a, p),
  ]
    .map(sign)
    .filter((value) => value !== 0);
  return signs.every((value) => value === signs[0]);
}

function onSegment(a: Vertex, b: Vertex, p: Vertex): boolean {
  return (
    orientation(a, b, p) === 0n &&
    p.x >= (a.x < b.x ? a.x : b.x) &&
    p.x <= (a.x > b.x ? a.x : b.x) &&
    p.y >= (a.y < b.y ? a.y : b.y) &&
    p.y <= (a.y > b.y ? a.y : b.y)
  );
}

function segmentsMeet(a: Vertex, b: Vertex, c: Vertex, d: Vertex): boolean {
  const abc = sign(orientation(a, b, c));
  const abd = sign(orientation(a, b, d));
  const cda = sign(orientation(c, d, a));
  const cdb = sign(orientation(c, d, b));
  if (abc * abd < 0 && cda * cdb < 0) {
    return true;
  }
  return (
    onSegment(a, b, c) ||
    onSegment(a, b, d) ||
    onSegment(c, d, a) ||
    onSegment(c, d, b)
  );
}
