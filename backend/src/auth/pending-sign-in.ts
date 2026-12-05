import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ParentCookieProvider } from './parent-sessions.js';

const pendingParents = new WeakMap<object, string>();

@Injectable()
export class PendingSignInGuard implements CanActivate {
  constructor(private readonly cookies: ParentCookieProvider) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const result = await this.cookies.authenticate(context);
    if (result?.mfa !== 'pending') {
      throw new UnauthorizedException();
    }
    pendingParents.set(context.switchToHttp().getRequest(), result.user.id);
    return true;
  }
}

export const PendingParent = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const parentId = pendingParents.get(context.switchToHttp().getRequest());
    if (parentId === undefined) {
      throw new UnauthorizedException();
    }
    return parentId;
  },
);
