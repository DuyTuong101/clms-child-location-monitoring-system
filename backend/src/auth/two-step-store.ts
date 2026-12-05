import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type MfaStore,
  type TotpRecord,
} from '@nestjs/authentication';
import { SqliteDatabase } from '../database/sqlite-database.js';

type AuthenticatorRow = {
  secret: string;
  confirmed: number;
  pending_secret: string | null;
  last_used_step: number | null;
};

@Injectable()
export class SqliteTwoStepStore implements MfaStore {
  constructor(
    private readonly database: SqliteDatabase,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ mfa: this });
  }

  async getTotp(parentId: string): Promise<TotpRecord | undefined> {
    const row = this.database.connection
      .prepare(
        `
      SELECT secret, confirmed, pending_secret, last_used_step
      FROM parent_authenticators WHERE parent_id = ?
    `,
      )
      .get(parentId) as AuthenticatorRow | undefined;
    if (!row) {
      return undefined;
    }
    return {
      secret: row.secret,
      confirmed: row.confirmed === 1,
      ...(row.pending_secret === null
        ? {}
        : { pendingSecret: row.pending_secret }),
      ...(row.last_used_step === null
        ? {}
        : { lastUsedStep: row.last_used_step }),
    };
  }

  async saveTotp(parentId: string, record: TotpRecord | null): Promise<void> {
    const { connection } = this.database;
    if (!record) {
      connection
        .prepare('DELETE FROM parent_authenticators WHERE parent_id = ?')
        .run(parentId);
      return;
    }
    connection
      .prepare(
        `
      INSERT INTO parent_authenticators (parent_id, secret, confirmed, pending_secret, last_used_step)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (parent_id) DO UPDATE SET
        secret = excluded.secret,
        confirmed = excluded.confirmed,
        pending_secret = excluded.pending_secret,
        last_used_step = MAX(
          COALESCE(parent_authenticators.last_used_step, excluded.last_used_step),
          COALESCE(excluded.last_used_step, parent_authenticators.last_used_step)
        )
    `,
      )
      .run(
        parentId,
        record.secret,
        record.confirmed ? 1 : 0,
        record.pendingSecret ?? null,
        record.lastUsedStep ?? null,
      );
  }

  async claimTotpStep(parentId: string, step: number): Promise<boolean> {
    const result = this.database.connection
      .prepare(
        `
      UPDATE parent_authenticators SET last_used_step = ?
      WHERE parent_id = ? AND (last_used_step IS NULL OR last_used_step < ?)
    `,
      )
      .run(step, parentId, step);
    return result.changes > 0;
  }

  async saveRecoveryCodes(parentId: string, hashes: string[]): Promise<void> {
    const { connection } = this.database;
    this.database.transaction(() => {
      connection
        .prepare('DELETE FROM parent_recovery_codes WHERE parent_id = ?')
        .run(parentId);
      const insert = connection.prepare(
        'INSERT OR IGNORE INTO parent_recovery_codes (parent_id, code_hash) VALUES (?, ?)',
      );
      for (const hash of hashes) {
        insert.run(parentId, hash);
      }
    });
  }

  async consumeRecoveryCode(parentId: string, hash: string): Promise<boolean> {
    const result = this.database.connection
      .prepare(
        'DELETE FROM parent_recovery_codes WHERE parent_id = ? AND code_hash = ?',
      )
      .run(parentId, hash);
    return result.changes > 0;
  }

  async countRecoveryCodes(parentId: string): Promise<number> {
    const row = this.database.connection
      .prepare(
        'SELECT COUNT(*) AS count FROM parent_recovery_codes WHERE parent_id = ?',
      )
      .get(parentId) as { count: number };
    return row.count;
  }

  async recordMfaFailure(
    parentId: string,
    windowMs: number,
    now: number,
  ): Promise<number> {
    const { connection } = this.database;
    return this.database.transaction(() => {
      connection
        .prepare(
          'DELETE FROM parent_second_factor_failures WHERE parent_id = ? AND failed_at <= ?',
        )
        .run(parentId, now - windowMs);
      connection
        .prepare(
          'INSERT INTO parent_second_factor_failures (parent_id, failed_at) VALUES (?, ?)',
        )
        .run(parentId, now);
      return this.failuresSince(parentId, now - windowMs);
    });
  }

  async countMfaFailures(
    parentId: string,
    windowMs: number,
    now: number,
  ): Promise<number> {
    return this.failuresSince(parentId, now - windowMs);
  }

  async clearMfaFailures(parentId: string): Promise<void> {
    this.database.connection
      .prepare('DELETE FROM parent_second_factor_failures WHERE parent_id = ?')
      .run(parentId);
  }

  private failuresSince(parentId: string, after: number): number {
    const row = this.database.connection
      .prepare(
        `
      SELECT COUNT(*) AS count FROM parent_second_factor_failures
      WHERE parent_id = ? AND failed_at > ?
    `,
      )
      .get(parentId, after) as { count: number };
    return row.count;
  }
}
