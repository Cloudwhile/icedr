import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import {
  normalizePlatformRole,
  normalizeWorkspaceRole,
  type PlatformRole,
  type WorkspaceRole,
} from '../../../common/security/permission-policy';
import type {
  AdminPlatformUserResponse,
  WorkspaceMemberResponse,
} from './workspace-members.dto';

@Injectable()
export class WorkspaceMembersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listMembers(workspaceId: string): Promise<WorkspaceMemberResponse[]> {
    const [rows, personalNodeGroups, personalVersionRows] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: { workspaceId },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              displayName: true,
              role: true,
              storageQuotaBytes: true,
            },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
      }),
      this.prisma.fileNode.groupBy({
        by: ['ownerUserId'],
        where: {
          workspaceId,
          spaceScope: 'personal',
          ownerUserId: { not: null },
          sizeBytes: { not: null },
        },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.findMany({
        where: {
          node: {
            workspaceId,
            spaceScope: 'personal',
            ownerUserId: { not: null },
          },
        },
        select: {
          sizeBytes: true,
          node: { select: { ownerUserId: true } },
        },
      }),
    ]);

    const usedByUser = new Map<string, number>();
    for (const row of personalNodeGroups) {
      if (!row.ownerUserId) continue;
      usedByUser.set(
        row.ownerUserId,
        (usedByUser.get(row.ownerUserId) ?? 0) +
          Number(row._sum.sizeBytes ?? 0),
      );
    }
    for (const row of personalVersionRows) {
      const ownerId = row.node.ownerUserId;
      if (!ownerId) continue;
      usedByUser.set(
        ownerId,
        (usedByUser.get(ownerId) ?? 0) + Number(row.sizeBytes),
      );
    }

    return rows.map((row) => ({
      workspaceId: row.workspaceId,
      userId: row.userId,
      email: row.user.email,
      displayName: row.user.displayName,
      platformRole: normalizePlatformRole(row.user.role),
      workspaceRole: normalizeWorkspaceRole(row.role) ?? 'viewer',
      storageQuotaBytes:
        row.user.storageQuotaBytes !== null &&
        row.user.storageQuotaBytes !== undefined
          ? Number(row.user.storageQuotaBytes)
          : null,
      personalUsedBytes: usedByUser.get(row.userId) ?? 0,
      joinedAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async findMember(workspaceId: string, userId: string) {
    return this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            displayName: true,
            role: true,
            storageQuotaBytes: true,
          },
        },
      },
    });
  }

  async countManagers(workspaceId: string) {
    return this.prisma.workspaceMember.count({
      where: { workspaceId, role: 'manager' },
    });
  }

  async upsertMember(workspaceId: string, userId: string, role: WorkspaceRole) {
    const now = new Date();
    await this.prisma.workspaceMember.upsert({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
      update: {
        role,
        updatedAt: now,
      },
      create: {
        workspaceId,
        userId,
        role,
        createdAt: now,
        updatedAt: now,
      },
    });
    await this.syncWorkspaceMemberCount(workspaceId);
  }

  async removeMember(workspaceId: string, userId: string) {
    await this.prisma.workspaceMember.delete({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
    });
    await this.syncWorkspaceMemberCount(workspaceId);
  }

  async findUserByIdOrEmail(input: { userId?: string; email?: string }) {
    if (input.userId?.trim()) {
      return this.prisma.user.findUnique({
        where: { id: input.userId.trim() },
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          storageQuotaBytes: true,
          emailVerifiedAt: true,
          createdAt: true,
        },
      });
    }
    if (input.email?.trim()) {
      return this.prisma.user.findUnique({
        where: { email: input.email.trim().toLowerCase() },
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          storageQuotaBytes: true,
          emailVerifiedAt: true,
          createdAt: true,
        },
      });
    }
    return null;
  }

  async listPlatformUsers(): Promise<AdminPlatformUserResponse[]> {
    const [users, memberships, personalNodeGroups, personalVersionRows] =
      await Promise.all([
        this.prisma.user.findMany({
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            email: true,
            displayName: true,
            role: true,
            emailVerifiedAt: true,
            storageQuotaBytes: true,
            createdAt: true,
          },
        }),
        this.prisma.workspaceMember.findMany({
          select: {
            workspaceId: true,
            userId: true,
            role: true,
          },
        }),
        this.prisma.fileNode.groupBy({
          by: ['ownerUserId'],
          where: {
            spaceScope: 'personal',
            ownerUserId: { not: null },
            sizeBytes: { not: null },
          },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileVersion.findMany({
          where: {
            node: {
              spaceScope: 'personal',
              ownerUserId: { not: null },
            },
          },
          select: {
            sizeBytes: true,
            node: { select: { ownerUserId: true } },
          },
        }),
      ]);

    const rolesByUser = new Map<string, Record<string, WorkspaceRole>>();
    for (const membership of memberships) {
      const normalized = normalizeWorkspaceRole(membership.role);
      if (!normalized) continue;
      const current = rolesByUser.get(membership.userId) ?? {};
      current[membership.workspaceId] = normalized;
      rolesByUser.set(membership.userId, current);
    }

    const usedByUser = new Map<string, number>();
    for (const row of personalNodeGroups) {
      if (!row.ownerUserId) continue;
      usedByUser.set(
        row.ownerUserId,
        (usedByUser.get(row.ownerUserId) ?? 0) +
          Number(row._sum.sizeBytes ?? 0),
      );
    }
    for (const row of personalVersionRows) {
      const ownerId = row.node.ownerUserId;
      if (!ownerId) continue;
      usedByUser.set(
        ownerId,
        (usedByUser.get(ownerId) ?? 0) + Number(row.sizeBytes),
      );
    }

    return users.map((user) => ({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: normalizePlatformRole(user.role),
      emailVerified: Boolean(user.emailVerifiedAt),
      storageQuotaBytes:
        user.storageQuotaBytes !== null && user.storageQuotaBytes !== undefined
          ? Number(user.storageQuotaBytes)
          : null,
      personalUsedBytes: usedByUser.get(user.id) ?? 0,
      workspaceRoles: rolesByUser.get(user.id) ?? {},
      createdAt: user.createdAt.toISOString(),
    }));
  }

  async countPlatformOwners() {
    return this.prisma.user.count({
      where: { role: 'owner' },
    });
  }

  async updatePlatformUserRole(userId: string, role: PlatformRole) {
    const now = new Date();
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { role, updatedAt: now },
      select: {
        id: true,
        email: true,
        displayName: true,
        role: true,
        emailVerifiedAt: true,
        storageQuotaBytes: true,
        createdAt: true,
      },
    });
    return updated;
  }

  private async syncWorkspaceMemberCount(workspaceId: string) {
    const count = await this.prisma.workspaceMember.count({
      where: { workspaceId },
    });
    await this.prisma.workspace
      .update({
        where: { id: workspaceId },
        data: { memberCount: count, updatedAt: new Date() },
      })
      .catch(() => undefined);
  }
}
