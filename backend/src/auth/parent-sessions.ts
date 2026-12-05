import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  AuthenticationStorage,
  SessionCookieProvider,
  type SessionRecord,
  type SessionStore,
} from '@nestjs/authentication';
import { SqliteDatabase } from '../database/sqlite-database.js';

type SessionRow = {
  id: string;
  parent_id: string;
  created_at: number;
  expires_at: number;
  last_active_at: number;
  mfa: 'pending' | 'verified' | null;
  metadata: string | null;
};

function readSession(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.parent_id,
    createdAt: new Date(row.created_at),
    expiresAt: new Date(row.expires_at),
    lastActiveAt: new Date(row.last_active_at),
    ...(row.mfa === null ? {} : { mfa: row.mfa }),
    ...(row.metadata === null
      ? {}
      : { metadata: JSON.parse(row.metadata) as Record<string, unknown> }),
  };
}

@Injectable()
export class SqliteParentSessionStore implements SessionStore {
  constructor(
    private readonly database: SqliteDatabase,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ sessions: this });
  }

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const row = this.database.connection
      .prepare(
        `
      SELECT * FROM parent_sessions WHERE id = ?
    `,
      )
      .get(id) as SessionRow | undefined;
    return row && readSession(row);
  }

  async createSession(session: SessionRecord): Promise<void> {
    const { connection } = this.database;
    this.database.transaction(() => {
      connection
        .prepare('DELETE FROM parent_sessions WHERE expires_at <= ?')
        .run(session.createdAt.getTime());
      connection
        .prepare(
          `
        INSERT INTO parent_sessions (id, parent_id, created_at, expires_at, last_active_at, mfa, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
        )
        .run(
          session.id,
          session.userId,
          session.createdAt.getTime(),
          session.expiresAt.getTime(),
          session.lastActiveAt.getTime(),
          session.mfa ?? null,
          session.metadata === undefined
            ? null
            : JSON.stringify(session.metadata),
        );
    });
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    const timestamp = lastActiveAt.getTime();
    this.database.connection
      .prepare(
        `
      UPDATE parent_sessions SET last_active_at = ? WHERE id = ? AND last_active_at < ?
    `,
      )
      .run(timestamp, id, timestamp);
  }

  async deleteSession(id: string): Promise<boolean> {
    const result = this.database.connection
      .prepare('DELETE FROM parent_sessions WHERE id = ?')
      .run(id);
    return Boolean(result.changes);
  }

  async listUserSessions(parentId: string): Promise<SessionRecord[]> {
    const rows = this.database.connection
      .prepare(
        `
      SELECT * FROM parent_sessions WHERE parent_id = ?
    `,
      )
      .all(parentId) as SessionRow[];
    return rows.map(readSession);
  }

  async deleteUserSessions(parentId: string): Promise<void> {
    this.database.connection
      .prepare('DELETE FROM parent_sessions WHERE parent_id = ?')
      .run(parentId);
  }
}

@Injectable()
export class ParentCookieProvider extends SessionCookieProvider<{
  id: string;
}> {
  constructor(registry: AuthenticationRegistry) {
    super();
    registry.registerProvider(this);
  }

  protected validate(session: SessionRecord): { id: string } {
    return { id: session.userId };
  }
}
