import { DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Db, DB } from './db/db';
import { AuthGuard } from './common/auth.guard';
import { ApiController } from './api.controller';
import { AuditService } from './modules/audit/audit.service';
import { AuthzService } from './modules/identity/authz.service';
import { AuthService } from './modules/identity/auth.service';
import { UsersService } from './modules/identity/users.service';
import { RolesService } from './modules/identity/roles.service';
import { OrgService } from './modules/org/org.service';
import { MfaService } from './modules/identity/mfa.service';
import { SettingsService } from './modules/settings/settings.service';
import { Cipher } from './common/crypto';
import { DEFAULT_RATES, RateConfig, RateLimitGuard } from './common/rate-limit';
import { I18nExceptionFilter } from './common/i18n.filter';
import { ApprovalsService } from './modules/approvals/approvals.service';

@Module({})
export class AppModule {
  static register(db: Db, jwtSecret: string, encKey: string, rates: RateConfig = DEFAULT_RATES): DynamicModule {
    return {
      module: AppModule,
      controllers: [ApiController],
      providers: [
        { provide: DB, useValue: db },
        { provide: 'JWT_SECRET', useValue: jwtSecret },
        { provide: 'CIPHER', useValue: new Cipher(encKey) },
        { provide: 'RATE_CONFIG', useValue: rates },
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: I18nExceptionFilter },
        AuditService, AuthzService, AuthService, UsersService, RolesService, OrgService, ApprovalsService, MfaService, SettingsService,
      ],
    };
  }
}
