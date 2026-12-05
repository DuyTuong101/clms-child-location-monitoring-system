import type { DatabaseSync } from 'node:sqlite';

export type WatchdogState = 'running' | 'stale';

export const sweepIntervalMs = 250;

const maxHeartbeatAgeMs = 2_000;

export function recordHeartbeat(connection: DatabaseSync, now: number): void {
  connection
    .prepare(
      `INSERT INTO watchdog_heartbeats (id, beat_at) VALUES (1, ?)
       ON CONFLICT (id) DO UPDATE SET beat_at = excluded.beat_at`,
    )
    .run(now);
}

export function watchdogState(
  connection: DatabaseSync,
  now: number,
): WatchdogState {
  const heartbeat = connection
    .prepare('SELECT beat_at AS beatAt FROM watchdog_heartbeats WHERE id = 1')
    .get() as { beatAt: number } | undefined;
  return heartbeat && now - heartbeat.beatAt <= maxHeartbeatAgeMs
    ? 'running'
    : 'stale';
}
