import { DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Db, DB } from './db/db';
import { AuthGuard } from './common/auth.guard';
import { ApiController } from './api.controller';
import { AuditService } from './modules/audit/audit.service';
import { AuthzService } from './modules/identity/authz.service';
import { AuthService } from './modules/identity/auth.service';
import { UsersService } from './modules/identity/users.service';
import { RolesService } from './modules/identity/roles.service';
import { OrgService } from './modules/org/org.service';
import { ApprovalsService } from './modules/approvals/approvals.service';

@Module({})
export class AppModule {
  static register(db: Db, jwtSecret: string): DynamicModule {
    return {
      module: AppModule,
      controllers: [ApiController],
      providers: [
        { provide: DB, useValue: db },
        { provide: 'JWT_SECRET', useValue: jwtSecret },
        { provide: APP_GUARD, useClass: AuthGuard },
        AuditService, AuthzService, AuthService, UsersService, RolesService, OrgService, ApprovalsService,
      ],
    };
  }
}
