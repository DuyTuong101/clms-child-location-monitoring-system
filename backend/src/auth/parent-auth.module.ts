import {
  Body,
  Controller,
  HttpCode,
  Ip,
  Module,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AuthenticationModule,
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
  registrationBody,
  type ParentAccount,
  type ParentCredentialsInput,
} from './parent-credentials.js';
import {
  ParentCookieProvider,
  SqliteParentSessionStore,
} from './parent-sessions.js';
import {
  InMemorySignInFailureStore,
  SignInAttempts,
  SignInFailureStore,
} from './sign-in-attempts.js';
import { parentAuthenticationOptions } from './two-step-settings.js';
import { SqliteTwoStepStore } from './two-step-store.js';
import { TwoStepVerificationController } from './two-step-verification.js';

@Controller(PARENT_AUTH_ROUTE)
class ParentAuthController {
  constructor(
    private readonly credentials: ParentCredentials,
    private readonly signIn: SignInService,
    private readonly attempts: SignInAttempts,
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
  ): Promise<ParentAccount> {
    const attempt = this.attempts.reserve({ account: input.email, client });
    const parent = await this.credentials.verify(input);
    attempt.succeeded();
    await this.signIn.signIn(parent.id, { method: 'password' });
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
    SqliteParentSessionStore,
    SqliteTwoStepStore,
    SignInAttempts,
    { provide: SignInFailureStore, useClass: InMemorySignInFailureStore },
  ],
})
export class ParentAuthModule {}
