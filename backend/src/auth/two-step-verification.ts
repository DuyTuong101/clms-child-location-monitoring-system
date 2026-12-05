import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  CurrentSession,
  CurrentUser,
  MfaService,
  SessionService,
  SignInService,
  type SessionRecord,
} from '@nestjs/authentication';
import { z } from 'zod';
import { PARENT_AUTH_ROUTE } from '../configure-http.js';
import {
  authenticatorCode,
  ParentCredentials,
  turnOffBody,
  type TurnOffInput,
} from './parent-credentials.js';
import { SignInAttempts } from './sign-in-attempts.js';

const confirmationBody = z.strictObject({ code: authenticatorCode });

type TwoStepStatus =
  | { enabled: false }
  | { enabled: true; recoveryCodesLeft: number };

@Controller(`${PARENT_AUTH_ROUTE}/two-step`)
export class TwoStepVerificationController {
  constructor(
    private readonly mfa: MfaService,
    private readonly signIn: SignInService,
    private readonly sessions: SessionService,
    private readonly credentials: ParentCredentials,
    private readonly attempts: SignInAttempts,
  ) {}

  @Get()
  async status(@CurrentUser('id') parentId: string): Promise<TwoStepStatus> {
    if (!(await this.mfa.isEnrolled(parentId))) {
      return { enabled: false };
    }
    return {
      enabled: true,
      recoveryCodesLeft: await this.mfa.remainingRecoveryCodes(parentId),
    };
  }

  @Post('enrollment')
  @HttpCode(200)
  async enroll(
    @CurrentUser('id') parentId: string,
  ): Promise<{ secret: string; uri: string }> {
    await this.refuseWhenEnabled(parentId);
    const { email } = this.credentials.account(parentId);
    return this.mfa.enroll(parentId, email);
  }

  @Post('confirmation')
  @HttpCode(200)
  async confirm(
    @CurrentUser('id') parentId: string,
    @CurrentSession() current: SessionRecord,
    @Body({ schema: confirmationBody }) { code }: z.infer<typeof confirmationBody>,
  ): Promise<{ recoveryCodes: string[] }> {
    await this.refuseWhenEnabled(parentId);
    const others = (await this.sessions.list(parentId)).filter(
      ({ id }) => id !== current.id,
    );
    if (!(await this.signIn.confirmMfa(parentId, code))) {
      throw new BadRequestException();
    }
    const recoveryCodes = await this.mfa.generateRecoveryCodes(parentId);
    for (const { id } of others) {
      await this.sessions.revoke(id, { userId: parentId });
    }
    return { recoveryCodes };
  }

  @Delete()
  @HttpCode(204)
  async turnOff(
    @CurrentUser('id') parentId: string,
    @Body({ schema: turnOffBody }) input: TurnOffInput,
    @Ip() client: string,
  ): Promise<void> {
    if (!(await this.mfa.isEnrolled(parentId))) {
      throw new ConflictException();
    }
    const { email } = this.credentials.account(parentId);
    const attempt = this.attempts.reserve({ account: email, client });
    const passwordMatches = await this.credentials
      .verify({ email, password: input.password })
      .then(
        () => true,
        (error: unknown) => {
          if (error instanceof UnauthorizedException) {
            return false;
          }
          throw error;
        },
      );
    const codeMatches =
      passwordMatches &&
      ('code' in input
        ? await this.mfa.verifyTotp(parentId, input.code)
        : await this.mfa.verifyRecoveryCode(parentId, input.recoveryCode));
    if (!codeMatches) {
      throw new BadRequestException();
    }
    await this.mfa.disable(parentId);
    attempt.succeeded();
  }

  private async refuseWhenEnabled(parentId: string): Promise<void> {
    if (await this.mfa.isEnrolled(parentId)) {
      throw new ConflictException();
    }
  }
}
