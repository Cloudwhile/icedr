import { randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  normalizePlatformRole,
  normalizeWorkspaceRole,
  type PlatformRole,
} from '../../../common/security/permission-policy';
import { PrismaService } from '../../../database/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import { WorkspacesRepository } from './workspaces.repository';
import { WorkspaceMembersRepository } from './workspace-members.repository';
import type {
  AdminPlatformUserResponse,
  UpdatePlatformUserRoleDto,
  UpdateWorkspaceMemberRoleDto,
  UpsertWorkspaceMemberDto,
  WorkspaceMemberResponse,
} from './workspace-members.dto';

type ActorContext = {
  actorUserId: string;
  actorPlatformRole: PlatformRole;
  auditMetadata?: Record<string, unknown>;
};

@Injectable()
export class WorkspaceMembersService {
  constructor(
    private readonly membersRepository: WorkspaceMembersRepository,
    private readonly workspacesRepository: WorkspacesRepository,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  async listMembers(workspaceId: string): Promise<WorkspaceMemberResponse[]> {
    await this.assertWorkspaceExists(workspaceId);
    return this.membersRepository.listMembers(workspaceId);
  }

  async upsertMember(
    workspaceId: string,
    dto: UpsertWorkspaceMemberDto,
    actor: ActorContext,
  ): Promise<WorkspaceMemberResponse> {
    await this.assertWorkspaceExists(workspaceId);
    if (!dto.userId?.trim() && !dto.email?.trim()) {
      throw new BadRequestException('User id or email is required');
    }
    const targetUser = await this.membersRepository.findUserByIdOrEmail({
      userId: dto.userId,
      email: dto.email,
    });
    if (!targetUser) {
      throw new NotFoundException('User not found');
    }

    const targetPlatformRole = normalizePlatformRole(targetUser.role);
    if (
      targetPlatformRole === 'owner' &&
      actor.actorPlatformRole !== 'owner' &&
      dto.role !== 'manager'
    ) {
      throw new ForbiddenException(
        'Platform owner workspace role cannot be downgraded by non-owners',
      );
    }

    const existing = await this.membersRepository.findMember(
      workspaceId,
      targetUser.id,
    );
    const previousRole = normalizeWorkspaceRole(existing?.role);
    if (previousRole === 'manager' && dto.role !== 'manager') {
      const managerCount =
        await this.membersRepository.countManagers(workspaceId);
      if (managerCount <= 1) {
        throw new ConflictException({
          code: 'WORKSPACE_LAST_MANAGER_PROTECTED',
          message: 'A workspace must retain at least one manager',
        });
      }
    }

    await this.membersRepository.upsertMember(
      workspaceId,
      targetUser.id,
      dto.role,
    );
    await this.recordAudit(
      existing ? 'workspace.member_role_updated' : 'workspace.member_added',
      targetUser.email,
      workspaceId,
      {
        ...(actor.auditMetadata ?? {}),
        actorUserId: actor.actorUserId,
        previousRole,
        role: dto.role,
        targetUserEmail: targetUser.email,
        targetUserId: targetUser.id,
        result: 'success',
      },
    );

    const members = await this.membersRepository.listMembers(workspaceId);
    const saved = members.find((member) => member.userId === targetUser.id);
    if (!saved) throw new NotFoundException('Workspace member not found');
    return saved;
  }

  async updateMemberRole(
    workspaceId: string,
    targetUserId: string,
    dto: UpdateWorkspaceMemberRoleDto,
    actor: ActorContext,
  ): Promise<WorkspaceMemberResponse> {
    await this.assertWorkspaceExists(workspaceId);
    const existing = await this.membersRepository.findMember(
      workspaceId,
      targetUserId,
    );
    if (!existing) {
      throw new NotFoundException('Workspace member not found');
    }
    return this.upsertMember(
      workspaceId,
      { userId: targetUserId, role: dto.role },
      actor,
    );
  }

  async removeMember(
    workspaceId: string,
    targetUserId: string,
    actor: ActorContext,
  ): Promise<{ ok: true; userId: string; workspaceId: string }> {
    await this.assertWorkspaceExists(workspaceId);
    const existing = await this.membersRepository.findMember(
      workspaceId,
      targetUserId,
    );
    if (!existing) {
      throw new NotFoundException('Workspace member not found');
    }
    const targetPlatformRole = normalizePlatformRole(existing.user.role);
    if (targetPlatformRole === 'owner' && actor.actorPlatformRole !== 'owner') {
      throw new ForbiddenException(
        'Platform owner cannot be removed from a workspace by non-owners',
      );
    }
    if (normalizeWorkspaceRole(existing.role) === 'manager') {
      const managerCount =
        await this.membersRepository.countManagers(workspaceId);
      if (managerCount <= 1) {
        throw new ConflictException({
          code: 'WORKSPACE_LAST_MANAGER_PROTECTED',
          message: 'Cannot remove the last manager from a workspace',
        });
      }
    }

    await this.membersRepository.removeMember(workspaceId, targetUserId);
    await this.recordAudit(
      'workspace.member_removed',
      existing.user.email,
      workspaceId,
      {
        ...(actor.auditMetadata ?? {}),
        actorUserId: actor.actorUserId,
        previousRole: normalizeWorkspaceRole(existing.role),
        targetUserEmail: existing.user.email,
        targetUserId,
        result: 'success',
      },
    );
    return { ok: true, userId: targetUserId, workspaceId };
  }

  async listPlatformUsers(): Promise<AdminPlatformUserResponse[]> {
    return this.membersRepository.listPlatformUsers();
  }

  async updatePlatformUserRole(
    targetUserId: string,
    dto: UpdatePlatformUserRoleDto,
    actor: ActorContext,
  ): Promise<AdminPlatformUserResponse> {
    const targetUser = await this.membersRepository.findUserByIdOrEmail({
      userId: targetUserId,
    });
    if (!targetUser) {
      throw new NotFoundException('User not found');
    }
    const currentRole = normalizePlatformRole(targetUser.role);
    const nextRole = dto.role;

    if (actor.actorPlatformRole !== 'owner') {
      if (currentRole === 'owner' || nextRole === 'owner') {
        throw new ForbiddenException(
          'Only a platform owner can modify or assign the owner role',
        );
      }
      if (currentRole === 'admin' && targetUser.id !== actor.actorUserId) {
        throw new ForbiddenException(
          'Only a platform owner can change another administrator role',
        );
      }
    }

    if (currentRole === 'owner' && nextRole !== 'owner') {
      const ownerCount = await this.membersRepository.countPlatformOwners();
      if (ownerCount <= 1) {
        throw new ConflictException({
          code: 'PLATFORM_LAST_OWNER_PROTECTED',
          message: 'The platform must retain at least one owner',
        });
      }
    }

    await this.membersRepository.updatePlatformUserRole(targetUserId, nextRole);
    if (nextRole === 'owner' || nextRole === 'admin') {
      const defaultWorkspace =
        await this.workspacesRepository.findById('workspace-default');
      if (defaultWorkspace) {
        await this.membersRepository.upsertMember(
          'workspace-default',
          targetUserId,
          'manager',
        );
      }
    }
    await this.recordAudit(
      'user.platform_role_updated',
      targetUser.email,
      null,
      {
        ...(actor.auditMetadata ?? {}),
        actorUserId: actor.actorUserId,
        previousRole: currentRole,
        role: nextRole,
        targetUserEmail: targetUser.email,
        targetUserId,
        result: 'success',
      },
    );

    const users = await this.membersRepository.listPlatformUsers();
    const updated = users.find((user) => user.id === targetUserId);
    if (!updated) throw new NotFoundException('User not found');
    return updated;
  }

  private async assertWorkspaceExists(workspaceId: string) {
    const workspace = await this.workspacesRepository.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }
  }

  private async recordAudit(
    action: string,
    target: string,
    workspaceId: string | null,
    metadata: Record<string, unknown>,
  ) {
    if (
      !this.prisma?.auditEvent ||
      typeof this.prisma.auditEvent.create !== 'function'
    ) {
      return;
    }
    try {
      await this.prisma.auditEvent.create({
        data: {
          id: `audit_${randomBytes(12).toString('base64url')}`,
          action,
          actor: 'account',
          target,
          workspaceId,
          metadata: metadata as Prisma.InputJsonValue,
        },
      });
    } catch {
      // Non-fatal audit logging failure
    }
  }
}
