import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Post,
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
import { ParentCredentials } from './parent-credentials.js';

const authenticatorCode = z.string().regex(/^[0-9]{6}$/);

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

  private async refuseWhenEnabled(parentId: string): Promise<void> {
    if (await this.mfa.isEnrolled(parentId)) {
      throw new ConflictException();
    }
  }
}
