import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Optional,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../../common/security/audit-metadata';
import { normalizePlatformRole } from '../../../common/security/permission-policy';
import { UpdateWorkspaceShareSettingsDto } from './share-settings.dto';
import {
  UpdateWorkspaceMemberRoleDto,
  UpsertWorkspaceMemberDto,
} from './workspace-members.dto';
import { WorkspaceMembersService } from './workspace-members.service';
import { WorkspacesService } from './workspaces.service';

@ApiTags('workspaces')
@Controller('workspaces')
export class WorkspacesController {
  constructor(
    private readonly workspacesService: WorkspacesService,
    private readonly adminGuard: AdminGuardService,
    @Optional()
    private readonly workspaceMembersService?: WorkspaceMembersService,
  ) {}

  @Get()
  async listWorkspaces(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'workspace', 'read');
    return this.workspacesService.listWorkspaces();
  }

  @Get(':workspaceId/share-settings')
  async getShareSettings(
    @Param('workspaceId') workspaceId: string,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'workspace', 'read');
    return this.workspacesService.getShareSettings(workspaceId);
  }

  @Patch(':workspaceId/share-settings')
  async updateShareSettings(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkspaceShareSettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session =
      typeof this.adminGuard.requireWorkspaceCapability === 'function'
        ? (
            await this.adminGuard.requireWorkspaceCapability(
              authorization,
              workspaceId,
              'workspace.manage_settings',
            )
          ).session
        : await this.adminGuard.requirePermission(
            authorization,
            'share',
            'manage',
          );
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(session, request, 'admin-security');
    }
    return this.workspacesService.updateShareSettings(
      workspaceId,
      dto,
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Get(':workspaceId/members')
  async listMembers(
    @Param('workspaceId') workspaceId: string,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requireWorkspaceCapability(
      authorization,
      workspaceId,
      'workspace.manage_members',
    );
    return this.workspaceMembersService?.listMembers(workspaceId) ?? [];
  }

  @Post(':workspaceId/members')
  async upsertMember(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertWorkspaceMemberDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const { session } = await this.adminGuard.requireWorkspaceCapability(
      authorization,
      workspaceId,
      'workspace.manage_members',
    );
    await this.adminGuard.requireStepUp(session, request, 'admin-security');
    return this.workspaceMembersService!.upsertMember(workspaceId, dto, {
      actorPlatformRole: normalizePlatformRole(session.user.role),
      actorUserId: session.user.id,
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Patch(':workspaceId/members/:userId')
  async updateMemberRole(
    @Param('workspaceId') workspaceId: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateWorkspaceMemberRoleDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const { session } = await this.adminGuard.requireWorkspaceCapability(
      authorization,
      workspaceId,
      'workspace.manage_members',
    );
    await this.adminGuard.requireStepUp(session, request, 'admin-security');
    return this.workspaceMembersService!.updateMemberRole(
      workspaceId,
      userId,
      dto,
      {
        actorPlatformRole: normalizePlatformRole(session.user.role),
        actorUserId: session.user.id,
        auditMetadata: createRequestAuditMetadata(session, request),
      },
    );
  }

  @Delete(':workspaceId/members/:userId')
  async removeMember(
    @Param('workspaceId') workspaceId: string,
    @Param('userId') userId: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const { session } = await this.adminGuard.requireWorkspaceCapability(
      authorization,
      workspaceId,
      'workspace.manage_members',
    );
    await this.adminGuard.requireStepUp(session, request, 'admin-security');
    return this.workspaceMembersService!.removeMember(workspaceId, userId, {
      actorPlatformRole: normalizePlatformRole(session.user.role),
      actorUserId: session.user.id,
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }
}
