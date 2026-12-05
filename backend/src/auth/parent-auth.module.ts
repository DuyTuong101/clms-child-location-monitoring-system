import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Ip,
  Module,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AuthenticationModule,
  Public,
  SignInService,
} from '@nestjs/authentication';
import type { Response } from 'express';
import { PARENT_AUTH_ROUTE } from '../configure-http.js';
import { DatabaseModule } from '../database/sqlite-database.js';
import { RateLimitSettingsModule } from '../rate-limits/rate-limit-settings.js';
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
    @Res({ passthrough: true }) response: Response,
  ): Promise<ParentAccount> {
    const keys = { account: input.email, client };
    const retryAfter = this.attempts.retryAfterSeconds(keys);
    if (retryAfter > 0) {
      response.setHeader('Retry-After', retryAfter);
      throw new HttpException(
        'Too Many Requests',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    let parent: ParentAccount;
    try {
      parent = await this.credentials.verify(input);
    } catch (failure) {
      if (failure instanceof UnauthorizedException) {
        this.attempts.recordFailure(keys);
      }
      throw failure;
    }
    this.attempts.clearAccount(input.email);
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
    AuthenticationModule.forRoot({
      session: {
        cookieName: '__Host-clms-session',
        absoluteTtl: '8h',
        idleTtl: 0,
        cookie: { secure: true, sameSite: 'lax', path: '/' },
      },
    }),
  ],
  controllers: [ParentAuthController],
  providers: [
    ParentCredentials,
    ParentCookieProvider,
    SqliteParentSessionStore,
    SignInAttempts,
    { provide: SignInFailureStore, useClass: InMemorySignInFailureStore },
  ],
})
export class ParentAuthModule {}
