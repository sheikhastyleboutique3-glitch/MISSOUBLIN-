import { ForbiddenException } from '@nestjs/common';
export class PermissionDenied extends ForbiddenException {
  constructor(permission: string) { super({ code: 'permission_denied', permission }); }
}
