import type { ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { HEALTH_ROUTE } from '../configure-http.js';

const startupTimeoutMs = 30_000;

export async function waitForBackend(
  baseUrl: string,
  backend: Pick<ChildProcess, 'exitCode'>,
  timeoutMs = startupTimeoutMs,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (backend.exitCode !== null) {
      throw new Error(`The backend exited with code ${backend.exitCode}.`);
    }
    try {
      const response = await fetch(`${baseUrl}/${HEALTH_ROUTE}`);
      if (response.ok) {
        return;
      }
    } catch {
      await delay(200);
      continue;
    }
    await delay(200);
  }
  throw new Error(`The backend did not answer within ${timeoutMs} ms.`);
}
