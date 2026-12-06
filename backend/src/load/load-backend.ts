import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { RateLimitSettings } from '../rate-limits/rate-limit-settings.js';
import { waitForBackend } from './backend-readiness.js';
import type { LatencySummary, LoadErrors } from './gps-latency-load.js';

export const loadHost = '127.0.0.1';
export const rateLimitPrefix = 'CLMS_RATE_LIMIT_';

export const positiveInteger = (max: number) =>
  z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().max(max));

export function setupAnonymousRequestLimit(devices: number): number {
  return Math.max(1_000, devices * 4);
}

export function errorLine(
  label: string,
  { status, network, mismatches }: LoadErrors,
): string {
  const statuses = Object.entries(status).map(
    ([code, count]) => `status ${code}: ${count}`,
  );
  return `${label}: ${[...statuses, `network: ${network}`, `result mismatches: ${mismatches}`].join(', ')}`;
}

export async function portIsTaken(port: number): Promise<boolean> {
  const socket = connect(port, loadHost);
  try {
    await once(socket, 'connect');
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

export function withoutRateLimits(
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(environment).filter(
      ([name]) => !name.startsWith(rateLimitPrefix),
    ),
  );
}

export async function stopBackend(backend: ChildProcess): Promise<void> {
  if (backend.exitCode !== null || backend.signalCode !== null) {
    return;
  }
  const exited = once(backend, 'exit');
  backend.kill();
  await exited;
}

export async function startBackend(
  baseUrl: string,
  environment: NodeJS.ProcessEnv,
): Promise<ChildProcess> {
  const backend = spawn(
    process.execPath,
    [join(import.meta.dirname, '..', 'main.js')],
    { env: environment, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  try {
    await waitForBackend(baseUrl, backend);
    return backend;
  } catch (error) {
    await stopBackend(backend);
    throw error;
  }
}

function milliseconds(value: number): string {
  return value.toFixed(1);
}

export function latencyLine(name: string, summary: LatencySummary): string {
  return `${name} (ms): samples ${summary.samples}, p50 ${milliseconds(summary.p50)}, p95 ${milliseconds(summary.p95)}, p99 ${milliseconds(summary.p99)}, max ${milliseconds(summary.max)}`;
}

export function machineLine(): string {
  const [cpu] = cpus();
  return `Machine: Node.js ${process.version}, ${process.platform} ${process.arch}, ${cpu?.model.trim() ?? 'unknown CPU'} (${cpus().length} logical CPUs)`;
}

export function rateLimitLines(): string[] {
  const settings = new RateLimitSettings();
  const seconds = (windowMs: number) => windowMs / 1_000;
  const values: Record<string, number> = {
    LOGIN_ACCOUNT_FAILURES: settings.loginAccountFailures.limit,
    LOGIN_CLIENT_FAILURES: settings.loginClientFailures.limit,
    LOGIN_WINDOW_SECONDS: seconds(settings.loginAccountFailures.windowMs),
    PARENT_REQUESTS: settings.parentRequests.limit,
    ANONYMOUS_REQUESTS: settings.anonymousRequests.limit,
    API_WINDOW_SECONDS: seconds(settings.parentRequests.windowMs),
    WEBHOOK_DEVICE_REQUESTS: settings.webhookDeviceRequests.limit,
    WEBHOOK_WINDOW_SECONDS: seconds(settings.webhookDeviceRequests.windowMs),
  };
  return Object.entries(values).map(
    ([name, value]) => `  ${rateLimitPrefix}${name}=${value}`,
  );
}
