import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, createParamDecorator, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService, AuthUser } from '../modules/identity/auth.service';
import { MfaService } from '../modules/identity/mfa.service';
import { SettingsService } from '../modules/settings/settings.service';

export const Public = () => SetMetadata('public', true);
export const UserTypes = (...t: string[]) => SetMetadata('user_types', t);
export const CurrentUser = createParamDecorator((_d, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);

/** Routes a staff member can still reach while the two-step requirement blocks everything else: their own account and the settings screen. */
const MFA_EXEMPT = /^\/v1\/(me|me\/profile|me\/language|me\/password|me\/mfa\/[a-z]+|settings(\/[a-z0-9_.]+)?)$/;

/** Global: every route needs a valid access token unless marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly reflector: Reflector, private readonly mfa: MfaService, private readonly settings: SettingsService) {}
  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers['authorization'] ?? '';
    if (!h.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'missing_token' });
    req.user = await this.auth.authenticate(h.slice(7));
    const allowed = this.reflector.getAllAndOverride<string[]>('user_types', [ctx.getHandler(), ctx.getClass()]);
    if (allowed && !allowed.includes(req.user.type)) throw new ForbiddenException({ code: 'wrong_account_type' });
    // When management requires a second factor, a staff account without one can do nothing except set it up.
    if (req.user.type === 'staff' && !MFA_EXEMPT.test(String(req.path)) && (await this.settings.value<boolean>(req.user.companyId, 'security.mfa_required_for_admins')) && !(await this.mfa.isEnabled(req.user.id)))
      throw new ForbiddenException({ code: 'mfa_enrollment_required' });
    return true;
  }
}
