import { ConflictException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';
import { base64urlBytes } from './base64url.js';
import { WebPushSettings } from './web-push-settings.js';

const maxSubscriptionsPerParent = 10;
const maxEndpointLength = 2048;
const pushServiceHosts = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);
const pushServiceDomains = ['.notify.windows.com'];

function isPushServiceEndpoint(value: string): boolean {
  if (!URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    (pushServiceHosts.has(url.hostname) ||
      pushServiceDomains.some((domain) => url.hostname.endsWith(domain)))
  );
}

function encodedBytes(length: number) {
  return z.string().refine((value) => base64urlBytes(value)?.length === length);
}

const endpoint = z
  .string()
  .max(maxEndpointLength)
  .refine(isPushServiceEndpoint);

export const subscriptionBody = z.strictObject({
  endpoint,
  expirationTime: z.number().nullable().optional(),
  keys: z.strictObject({
    p256dh: encodedBytes(65),
    auth: encodedBytes(16),
  }),
});
export type SubscriptionBody = z.infer<typeof subscriptionBody>;

export const unsubscribeBody = z.strictObject({
  endpoint: z.string().max(maxEndpointLength),
});

@Injectable()
export class PushSubscriptions {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly settings: WebPushSettings,
  ) {}

  register(parentId: string, { endpoint, keys }: SubscriptionBody): void {
    if (!this.settings.keys) {
      throw new ConflictException();
    }
    this.database.transaction(() => {
      const { connection } = this.database;
      connection
        .prepare(
          `DELETE FROM notification_deliveries
           WHERE status = 'PENDING' AND endpoint IN (
             SELECT endpoint FROM push_subscriptions
             WHERE endpoint = ? AND parent_id <> ?
           )`,
        )
        .run(endpoint, parentId);
      connection
        .prepare(
          `INSERT INTO push_subscriptions (endpoint, parent_id, p256dh, auth, registered_at)
           VALUES ($endpoint, $parentId, $p256dh, $auth, $registeredAt)
           ON CONFLICT (endpoint) DO UPDATE SET
             parent_id = excluded.parent_id, p256dh = excluded.p256dh, auth = excluded.auth, registered_at = excluded.registered_at`,
        )
        .run({
          endpoint,
          parentId,
          p256dh: keys.p256dh,
          auth: keys.auth,
          registeredAt: Date.now(),
        });
      connection
        .prepare(
          `DELETE FROM push_subscriptions
           WHERE parent_id = $parentId AND endpoint NOT IN (
             SELECT endpoint FROM push_subscriptions
             WHERE parent_id = $parentId
             ORDER BY registered_at DESC, rowid DESC
             LIMIT $limit
           )`,
        )
        .run({ parentId, limit: maxSubscriptionsPerParent });
    });
  }

  remove(parentId: string, endpoint: string): void {
    this.database.connection
      .prepare(
        'DELETE FROM push_subscriptions WHERE endpoint = ? AND parent_id = ?',
      )
      .run(endpoint, parentId);
  }
}
