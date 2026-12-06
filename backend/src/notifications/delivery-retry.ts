export const runIntervalMs = 1000;
export const retryWindowMs = 3_600_000;
export const claimLeaseMs = 60_000;

const firstRetryDelayMs = 5000;
const maxRetryDelayMs = 300_000;

export function retryDelay(attempts: number): number {
  return Math.min(firstRetryDelayMs * 2 ** (attempts - 1), maxRetryDelayMs);
}
