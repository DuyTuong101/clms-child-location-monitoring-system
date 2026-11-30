import {
  Body,
  Controller,
  HttpCode,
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

@Controller(PARENT_AUTH_ROUTE)
class ParentAuthController {
  constructor(
    private readonly credentials: ParentCredentials,
    private readonly signIn: SignInService,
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
  ): Promise<ParentAccount> {
    const parent = await this.credentials.verify(input);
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
  ],
})
export class ParentAuthModule {}
