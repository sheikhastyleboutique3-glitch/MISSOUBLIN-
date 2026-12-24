import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, createParamDecorator, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService, AuthUser } from '../modules/identity/auth.service';

export const Public = () => SetMetadata('public', true);
export const UserTypes = (...t: string[]) => SetMetadata('user_types', t);
export const CurrentUser = createParamDecorator((_d, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);

/** Global: every route needs a valid access token unless marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers['authorization'] ?? '';
    if (!h.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'missing_token' });
    req.user = await this.auth.authenticate(h.slice(7));
    const allowed = this.reflector.getAllAndOverride<string[]>('user_types', [ctx.getHandler(), ctx.getClass()]);
    if (allowed && !allowed.includes(req.user.type)) throw new ForbiddenException({ code: 'wrong_account_type' });
    return true;
  }
}
