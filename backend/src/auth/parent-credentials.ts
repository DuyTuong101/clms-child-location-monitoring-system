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

const fitsPasswordHasher = (password: string): boolean =>
  Buffer.byteLength(password.normalize('NFKC'), 'utf8') <= 4096;

const loginPassword = z.string().min(1).max(128);

export const loginBody = z.strictObject({
  email: parentEmail,
  password: loginPassword.refine(fitsPasswordHasher),
});

export const registrationBody = loginBody.extend({
  password: loginPassword.min(12).refine(fitsPasswordHasher),
});

export type ParentCredentialsInput = z.infer<typeof registrationBody>;

export const authenticatorCode = z.string().regex(/^[0-9]{6}$/);

const recoveryCode = z.string().min(1).max(32);

export const secondFactorBody = z.union([
  z.strictObject({ code: authenticatorCode }),
  z.strictObject({ recoveryCode }),
]);

export type SecondFactorProof = z.infer<typeof secondFactorBody>;

const confirmingPassword = loginPassword.refine(fitsPasswordHasher);

export const turnOffBody = z.union([
  z.strictObject({ password: confirmingPassword, code: authenticatorCode }),
  z.strictObject({ password: confirmingPassword, recoveryCode }),
]);

export type TurnOffInput = z.infer<typeof turnOffBody>;

export interface SecondFactorRequired {
  secondFactorRequired: true;
}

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

  account(id: string): ParentAccount {
    const parent = this.database.connection
      .prepare('SELECT id, email FROM parents WHERE id = ?')
      .get(id) as ParentAccount | undefined;
    if (!parent) {
      throw new UnauthorizedException();
    }
    return { id: parent.id, email: parent.email };
  }

  async verify(input: ParentCredentialsInput): Promise<ParentAccount> {
    const parent = await this.matching(input);
    if (!parent) {
      throw new UnauthorizedException();
    }
    return parent;
  }

  async matches(input: ParentCredentialsInput): Promise<boolean> {
    return (await this.matching(input)) !== undefined;
  }

  private async matching({
    email,
    password,
  }: ParentCredentialsInput): Promise<ParentAccount | undefined> {
    const parent = this.database.connection
      .prepare(
        `
      SELECT id, email, password_hash FROM parents WHERE email = ?
    `,
      )
      .get(email) as ParentCredentialsRow | undefined;

    const valid = await this.passwords.verify(password, parent?.password_hash);
    return parent && valid ? { id: parent.id, email: parent.email } : undefined;
  }
}
