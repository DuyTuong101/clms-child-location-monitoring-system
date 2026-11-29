import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { z } from 'zod';
import { SqliteDatabase } from '../database/sqlite-database.js';

export const parentEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email());

export const registrationBody = z.strictObject({
  email: parentEmail,
  password: z.string().min(12).max(128),
});

export type ParentCredentialsInput = z.infer<typeof registrationBody>;

export interface ParentAccount {
  id: string;
  email: string;
}

interface ParentCredentialsRow extends ParentAccount {
  password_hash: string;
}

@Injectable()
export class ParentCredentials {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly passwords: PasswordHasher,
  ) {}

  async register({
    email,
    password,
  }: ParentCredentialsInput): Promise<ParentAccount> {
    const id = randomUUID();
    const hash = await this.passwords.hash(password);
    const result = this.database.connection
      .prepare(
        `
      INSERT INTO parents (id, email, password_hash) VALUES (?, ?, ?)
      ON CONFLICT (email) DO NOTHING
    `,
      )
      .run(id, email, hash);

    if (!result.changes) {
      throw new ConflictException();
    }
    return { id, email };
  }

  async verify({
    email,
    password,
  }: ParentCredentialsInput): Promise<ParentAccount> {
    const parent = this.database.connection
      .prepare(
        `
      SELECT id, email, password_hash FROM parents WHERE email = ?
    `,
      )
      .get(email) as ParentCredentialsRow | undefined;

    const valid = await this.passwords.verify(password, parent?.password_hash);
    if (!parent || !valid) {
      throw new UnauthorizedException();
    }
    return { id: parent.id, email: parent.email };
  }
}
