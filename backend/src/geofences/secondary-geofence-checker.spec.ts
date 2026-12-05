import { SecondaryGeofenceChecker } from './secondary-geofence-checker.js';

type Expected = 'INSIDE' | 'OUTSIDE';

const checker = new SecondaryGeofenceChecker();

function circleAt(lat: number, lon: number, radiusMeters: number) {
  return { type: 'CIRCLE' as const, center: { lat, lon }, radiusMeters };
}

function polygonAt(
  ...points: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ]
) {
  return {
    type: 'POLYGON' as const,
    points: points.map(([lon, lat]) => ({ lat, lon })) as [
      { lat: number; lon: number },
      { lat: number; lon: number },
      { lat: number; lon: number },
      { lat: number; lon: number },
    ],
  };
}

function classify(contains: boolean): Expected {
  return contains ? 'INSIDE' : 'OUTSIDE';
}

describe('SecondaryGeofenceChecker', () => {
  it.each([
    {
      name: 'a 1 km circle at the origin',
      shape: circleAt(0, 0, 1_000),
      cases: [
        [0, 0, 'INSIDE'],
        [0, 0.008, 'INSIDE'],
        [0, 0.02, 'OUTSIDE'],
        [0.01, 0, 'OUTSIDE'],
      ],
    },
    {
      name: 'an equatorial circle whose boundary passes through one degree of longitude',
      shape: circleAt(0, 0, 111_195.0802335329),
      cases: [
        [0, 1, 'INSIDE'],
        [0, -1, 'INSIDE'],
        [1, 0, 'INSIDE'],
        [0, 1.000001, 'OUTSIDE'],
      ],
    },
    {
      name: 'a nanometre circle beside the antimeridian',
      shape: circleAt(0, 179.99999999999997, 1e-9),
      cases: [
        [0, -180, 'OUTSIDE'],
        [0, 179.99999999999997, 'INSIDE'],
      ],
    },
    {
      name: 'a centimetre circle across the antimeridian',
      shape: circleAt(0, 180, 0.01),
      cases: [
        [0, -180, 'INSIDE'],
        [0, -179.99999999999997, 'INSIDE'],
        [0, -179.9999, 'OUTSIDE'],
      ],
    },
    {
      name: 'a circle centred on the north pole',
      shape: circleAt(90, 0, 1_000),
      cases: [
        [89.995, 45, 'INSIDE'],
        [89.995, -135, 'INSIDE'],
        [89.99, 123, 'OUTSIDE'],
      ],
    },
    {
      name: 'a circle centred on the south pole',
      shape: circleAt(-90, 180, 5.5),
      cases: [
        [-90, 0, 'INSIDE'],
        [-89.9999, 0, 'OUTSIDE'],
      ],
    },
  ] as const)('classifies positions against $name', ({ shape, cases }) => {
    for (const [lat, lon, expected] of cases) {
      expect({
        lat,
        lon,
        result: classify(checker.contains(shape, { lat, lon })),
      }).toEqual({
        lat,
        lon,
        result: expected,
      });
    }
  });

  it.each([
    {
      name: 'a decimal diagonal with vertices and both sides of an edge',
      shape: polygonAt(
        [106.6, 10.7],
        [106.7, 10.8],
        [106.7, 10.9],
        [106.6, 10.9],
      ),
      cases: [
        [106.65, 10.8, 'INSIDE'],
        [106.65, 10.75, 'INSIDE'],
        [106.7, 10.8, 'INSIDE'],
        [106.6, 10.7, 'INSIDE'],
        [106.65, 10.9, 'INSIDE'],
        [106.65, 10.749999999999998, 'OUTSIDE'],
        [106.65, 10.750000000000002, 'INSIDE'],
        [106.75, 10.85, 'OUTSIDE'],
      ],
    },
    {
      name: 'a concave boundary',
      shape: polygonAt([0, 0], [6, 0], [2, 2], [0, 6]),
      cases: [
        [3, 1, 'INSIDE'],
        [3, 3, 'OUTSIDE'],
        [2, 2, 'INSIDE'],
        [4, 1, 'INSIDE'],
        [1, 4, 'INSIDE'],
        [5, 5, 'OUTSIDE'],
      ],
    },
    {
      name: 'a straight-through middle vertex',
      shape: polygonAt([0, 0], [2, 0], [4, 0], [0, 4]),
      cases: [
        [1, 1, 'INSIDE'],
        [2, 0, 'INSIDE'],
        [-1, 0, 'OUTSIDE'],
        [5, 0, 'OUTSIDE'],
      ],
    },
    {
      name: 'an antimeridian boundary',
      shape: polygonAt([179.9, 10], [-179.9, 10], [-179.9, 11], [179.9, 11]),
      cases: [
        [179.95, 10.5, 'INSIDE'],
        [-179.95, 10.5, 'INSIDE'],
        [180, 10, 'INSIDE'],
        [-180, 10, 'INSIDE'],
        [0, 10.5, 'OUTSIDE'],
        [-179.89999999999998, 10.5, 'OUTSIDE'],
        [179.95, 11.000000000000002, 'OUTSIDE'],
      ],
    },
    {
      name: 'an unwrapped interval wider than half a turn',
      shape: polygonAt([0, 0], [120, 1], [-120, 0], [120, -1]),
      cases: [
        [-170, 0, 'INSIDE'],
        [-60, 0, 'OUTSIDE'],
        [120, 1, 'INSIDE'],
        [-120, 0, 'INSIDE'],
      ],
    },
    {
      name: 'positive area at the smallest decimal scale',
      shape: polygonAt([0, 0], [1e-323, 0], [1e-323, 1e-323], [0, 1e-323]),
      cases: [
        [5e-324, 5e-324, 'INSIDE'],
        [1.5e-323, 5e-324, 'OUTSIDE'],
        [0, 1e-323, 'INSIDE'],
      ],
    },
    {
      name: 'a clockwise square',
      shape: polygonAt(
        [-0.01, -0.01],
        [-0.01, 0.01],
        [0.01, 0.01],
        [0.01, -0.01],
      ),
      cases: [
        [0, 0, 'INSIDE'],
        [0.01, 0, 'INSIDE'],
        [0.02, 0, 'OUTSIDE'],
        [0, -0.010000000000000002, 'OUTSIDE'],
      ],
    },
  ] as const)('classifies positions against $name', ({ shape, cases }) => {
    for (const [lon, lat, expected] of cases) {
      expect({
        lat,
        lon,
        result: classify(checker.contains(shape, { lat, lon })),
      }).toEqual({
        lat,
        lon,
        result: expected,
      });
    }
  });
});
