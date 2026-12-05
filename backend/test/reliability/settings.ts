import { randomInt } from 'node:crypto';

export type RunSettings = { seed: number; count: number };

const digits = /^(0|[1-9]\d*)$/;
const seedLimit = 2 ** 32;

function readInteger(
  env: Record<string, string | undefined>,
  name: string,
  low: number,
  high: number,
  rule: string,
): number | undefined {
  const raw = env[name];
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!digits.test(raw) || value < low || value >= high) {
    throw new Error(`${name} must be ${rule}.`);
  }
  return value;
}

export function readRunSettings(
  env: Record<string, string | undefined>,
): RunSettings {
  const seed = readInteger(
    env,
    'CLMS_RELIABILITY_SEED',
    0,
    seedLimit,
    'an integer from 0 to 4294967295 without a leading zero',
  );
  const count = readInteger(
    env,
    'CLMS_RELIABILITY_CASES',
    1,
    Number.MAX_SAFE_INTEGER,
    'a positive integer without a leading zero',
  );
  return { seed: seed ?? randomInt(seedLimit), count: count ?? 10_000 };
}
