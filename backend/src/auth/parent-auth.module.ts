import {
  Body,
  Controller,
  HttpCode,
  Ip,
  Module,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  AuthenticationModule,
  MfaService,
  Public,
  SignInService,
} from '@nestjs/authentication';
import { PARENT_AUTH_ROUTE } from '../configure-http.js';
import { DatabaseModule } from '../database/sqlite-database.js';
import {
  RateLimitSettings,
  RateLimitSettingsModule,
} from '../rate-limits/rate-limit-settings.js';
import {
  loginBody,
  ParentCredentials,
  secondFactorBody,
  type SecondFactorProof,
  type SecondFactorRequired,
  registrationBody,
  type ParentAccount,
  type ParentCredentialsInput,
} from './parent-credentials.js';
import { PendingParent, PendingSignInGuard } from './pending-sign-in.js';
import {
  ParentCookieProvider,
  SqliteParentSessionStore,
} from './parent-sessions.js';
import {
  InMemorySignInFailureStore,
  SignInAttempts,
  SignInFailureStore,
} from './sign-in-attempts.js';
import { parentAuthenticationOptions } from './parent-authentication-options.js';
import { SqliteTwoStepStore } from './two-step-store.js';
import { TwoStepVerificationController } from './two-step-verification.js';

@Controller(PARENT_AUTH_ROUTE)
class ParentAuthController {
  constructor(
    private readonly credentials: ParentCredentials,
    private readonly signIn: SignInService,
    private readonly attempts: SignInAttempts,
    private readonly mfa: MfaService,
  ) {}

  @Public()
  @Post('register')
  register(
    @Body({ schema: registrationBody }) input: ParentCredentialsInput,
  ): Promise<ParentAccount> {
    return this.credentials.register(input);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: loginBody }) input: ParentCredentialsInput,
    @Ip() client: string,
  ): Promise<ParentAccount | SecondFactorRequired> {
    const attempt = this.attempts.reserve({ account: input.email, client });
    const parent = await this.credentials.verify(input);
    if (await this.mfa.isEnrolled(parent.id)) {
      attempt.passedPassword();
      await this.signIn.signIn(parent.id, { method: 'password' });
      return { secondFactorRequired: true };
    }
    attempt.succeeded();
    await this.signIn.signIn(parent.id, { method: 'password' });
    return parent;
  }

  @Public()
  @UseGuards(PendingSignInGuard)
  @Post('second-factor')
  @HttpCode(200)
  async secondFactor(
    @PendingParent() parentId: string,
    @Body({ schema: secondFactorBody }) proof: SecondFactorProof,
    @Ip() client: string,
  ): Promise<ParentAccount> {
    const parent = this.credentials.account(parentId);
    const attempt = this.attempts.reserve({ account: parent.email, client });
    if (!(await this.signIn.completeMfa(proof))) {
      throw new UnauthorizedException();
    }
    attempt.succeeded();
    return parent;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(): Promise<void> {
    if (!(await this.signIn.signOut())) {
      throw new UnauthorizedException();
    }
  }
}

@Module({
  imports: [
    DatabaseModule,
    RateLimitSettingsModule,
    AuthenticationModule.forRootAsync({
      imports: [RateLimitSettingsModule],
      inject: [RateLimitSettings],
      useFactory: parentAuthenticationOptions,
    }),
  ],
  controllers: [ParentAuthController, TwoStepVerificationController],
  providers: [
    ParentCredentials,
    ParentCookieProvider,
    PendingSignInGuard,
    SqliteParentSessionStore,
    SqliteTwoStepStore,
    SignInAttempts,
    { provide: SignInFailureStore, useClass: InMemorySignInFailureStore },
  ],
})
export class ParentAuthModule {}
