import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../../common/security/audit-metadata';
import { normalizePlatformRole } from '../../../common/security/permission-policy';
import { UpdatePlatformUserRoleDto } from './workspace-members.dto';
import { WorkspaceMembersService } from './workspace-members.service';

@ApiTags('admin')
@Controller('admin/users')
export class AdminUsersController {
  constructor(
    private readonly workspaceMembersService: WorkspaceMembersService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Get()
  async listUsers(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'user', 'manage');
    return this.workspaceMembersService.listPlatformUsers();
  }

  @Patch(':userId/role')
  async updateUserRole(
    @Param('userId') userId: string,
    @Body() dto: UpdatePlatformUserRoleDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'user',
      'manage',
    );
    await this.adminGuard.requireStepUp(session, request, 'admin-security');
    return this.workspaceMembersService.updatePlatformUserRole(userId, dto, {
      actorPlatformRole: normalizePlatformRole(session.user.role),
      actorUserId: session.user.id,
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }
}
