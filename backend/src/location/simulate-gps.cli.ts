import { parseArgs } from 'node:util';
import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';
import {
  describeSimulatedReport,
  GpsSimulatorError,
  simulateGps,
} from './gps-simulator.js';

const usage =
  'Usage: npm run demo:simulate-gps -- [--where inside|outside] [--distance <meters>] [--interval <seconds>] [--count <reports>] [--device <device-id>] (defaults inside, 200, 1, until Ctrl+C, the first CLMS_ARDUINO_WEBHOOK_DEVICE_ID)';

const wholeNumber = (min: number, max: number) =>
  z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

const options = z.strictObject({
  where: z.enum(['inside', 'outside']).default('inside'),
  distance: wholeNumber(1, 100_000).default(200),
  interval: wholeNumber(1, 4).default(1),
  count: wholeNumber(1, 1_000_000).optional(),
  device: z.string().min(1).optional(),
});

function parseOptions() {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        where: { type: 'string' },
        distance: { type: 'string' },
        interval: { type: 'string' },
        count: { type: 'string' },
        device: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    });
    const parsed = options.safeParse(values);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function configuredDevice(requested: string | undefined): string {
  const token = process.env.CLMS_ARDUINO_WEBHOOK_TOKEN ?? '';
  const devices = (process.env.CLMS_ARDUINO_WEBHOOK_DEVICE_ID ?? '')
    .split(',')
    .map((deviceId) => deviceId.trim())
    .filter((deviceId) => deviceId.length > 0);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || devices.length === 0) {
    throw new GpsSimulatorError(
      'Set CLMS_ARDUINO_WEBHOOK_TOKEN and CLMS_ARDUINO_WEBHOOK_DEVICE_ID in backend/.env (npm run demo:prepare-env does it), and restart the API.',
    );
  }
  const deviceId = requested ?? devices[0];
  if (!devices.includes(deviceId)) {
    throw new GpsSimulatorError(
      `Device ${deviceId} is not listed in CLMS_ARDUINO_WEBHOOK_DEVICE_ID.`,
    );
  }
  return deviceId;
}

async function run(settings: NonNullable<ReturnType<typeof parseOptions>>) {
  const deviceId = configuredDevice(settings.device);
  const port = process.env.PORT ?? '3000';
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  const database = new SqliteDatabase();
  try {
    console.log(
      `Sending GPS ${settings.where === 'inside' ? 'inside the allowed area' : `${settings.distance} m outside the allowed area`} every ${settings.interval} s as device ${deviceId} to the API on port ${port}.${settings.count === undefined ? ' Press Ctrl+C to stop.' : ''}`,
    );
    const sent = await simulateGps(
      database,
      {
        baseUrl: `http://127.0.0.1:${port}`,
        token: process.env.CLMS_ARDUINO_WEBHOOK_TOKEN!,
        deviceId,
        where: settings.where,
        distanceMeters: settings.distance,
        intervalMs: settings.interval * 1_000,
        count: settings.count,
        signal: controller.signal,
      },
      (report) => console.log(describeSimulatedReport(report)),
    );
    console.log(
      `Stopped after ${sent} reports. With monitoring on, a GPS-loss warning opens about five seconds after the last one.`,
    );
  } finally {
    database.onModuleDestroy();
  }
}

const settings = parseOptions();
if (!settings) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    await run(settings);
  } catch (error) {
    if (!(error instanceof GpsSimulatorError)) {
      throw error;
    }
    console.error(error.message);
    process.exitCode = 1;
  }
}
