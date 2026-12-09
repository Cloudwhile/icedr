import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type { FileNodeSpaceScope } from './file-nodes.dto';

export type FileNodeSpaceFilter = {
  ownerUserId?: string | null;
  spaceScope?: FileNodeSpaceScope;
};

@Injectable()
export class FileStorageUsageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getStorageUsage(workspaceId: string, filter: FileNodeSpaceFilter = {}) {
    const scopedWhere: Prisma.FileNodeWhereInput = {
      workspaceId,
      spaceScope: filter.spaceScope ?? 'workspace',
      ...(filter.ownerUserId !== undefined
        ? { ownerUserId: filter.ownerUserId }
        : {}),
    };
    const [activeStats, trashStats, folderCount, versionStats, workspace] =
      await Promise.all([
        this.prisma.fileNode.aggregate({
          where: {
            archivedAt: null,
            sizeBytes: { not: null },
            ...scopedWhere,
          },
          _count: { _all: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileNode.aggregate({
          where: {
            archivedAt: { not: null },
            sizeBytes: { not: null },
            ...scopedWhere,
          },
          _count: { _all: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileNode.count({
          where: {
            archivedAt: null,
            sizeBytes: null,
            ...scopedWhere,
          },
        }),
        this.prisma.fileVersion.aggregate({
          where: {
            node: scopedWhere,
          },
          _count: { _all: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.workspace.findUnique({ where: { id: workspaceId } }),
      ]);
    const trashBytes = Number(trashStats._sum.sizeBytes ?? 0);
    const versionBytes = Number(versionStats._sum.sizeBytes ?? 0);
    const activeBytes = Number(activeStats._sum.sizeBytes ?? 0);
    return {
      activeBytes,
      defaultUserQuotaBytes:
        workspace?.defaultUserQuotaBytes !== null &&
        workspace?.defaultUserQuotaBytes !== undefined
          ? Number(workspace.defaultUserQuotaBytes)
          : null,
      fileCount: activeStats._count._all,
      folderCount,
      quotaBytes:
        workspace?.quotaBytes !== null && workspace?.quotaBytes !== undefined
          ? Number(workspace.quotaBytes)
          : null,
      trashBytes,
      trashFileCount: trashStats._count._all,
      usedBytes: activeBytes + trashBytes + versionBytes,
      versionBytes,
      versionCount: versionStats._count._all,
    };
  }

  async getUserStorageUsage(workspaceId: string, userId: string) {
    const [fileStats, versionStats, user, workspace] = await Promise.all([
      this.prisma.fileNode.aggregate({
        where: {
          ownerUserId: userId,
          sizeBytes: { not: null },
          spaceScope: 'personal',
          workspaceId,
        },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: {
          node: {
            ownerUserId: userId,
            spaceScope: 'personal',
            workspaceId,
          },
        },
        _sum: { sizeBytes: true },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { storageQuotaBytes: true },
      }),
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { defaultUserQuotaBytes: true },
      }),
    ]);
    const fileBytes = Number(fileStats._sum.sizeBytes ?? 0);
    const versionBytes = Number(versionStats._sum.sizeBytes ?? 0);
    const rawUserQuota =
      user?.storageQuotaBytes !== null && user?.storageQuotaBytes !== undefined
        ? Number(user.storageQuotaBytes)
        : null;
    const userQuotaBytes =
      rawUserQuota !== null && rawUserQuota > 0 ? rawUserQuota : null;
    const rawDefaultQuota =
      workspace?.defaultUserQuotaBytes !== null &&
      workspace?.defaultUserQuotaBytes !== undefined
        ? Number(workspace.defaultUserQuotaBytes)
        : null;
    const defaultUserQuotaBytes =
      rawDefaultQuota !== null && rawDefaultQuota > 0 ? rawDefaultQuota : null;
    return {
      defaultUserQuotaBytes,
      quotaBytes: userQuotaBytes ?? defaultUserQuotaBytes,
      usedBytes: fileBytes + versionBytes,
      userId,
      workspaceId,
    };
  }

  async getWorkspaceQuota(workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { quotaBytes: true },
    });
    return workspace?.quotaBytes !== null && workspace?.quotaBytes !== undefined
      ? Number(workspace.quotaBytes)
      : null;
  }

  async getReservedUploadBytes(
    filter: {
      excludeUploadSessionId?: string;
      ownerUserId?: string;
      spaceScope?: FileNodeSpaceScope;
      storagePolicyId?: string;
      workspaceId?: string;
    } = {},
  ) {
    const now = new Date();
    const stats = await this.prisma.uploadSession.aggregate({
      where: {
        status: { in: ['running', 'paused', 'failed'] },
        nodeId: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        ...(filter.workspaceId ? { workspaceId: filter.workspaceId } : {}),
        ...(filter.spaceScope ? { spaceScope: filter.spaceScope } : {}),
        ...(filter.ownerUserId ? { ownerUserId: filter.ownerUserId } : {}),
        ...(filter.storagePolicyId
          ? { storagePolicyId: filter.storagePolicyId }
          : {}),
        ...(filter.excludeUploadSessionId
          ? { id: { not: filter.excludeUploadSessionId } }
          : {}),
      },
      _sum: { sizeBytes: true },
    });
    return Number(stats._sum.sizeBytes ?? 0);
  }

  async getWorkspacePooledUsage(
    workspaceId: string,
    excludeUploadSessionId?: string,
  ) {
    const [fileStats, versionStats, reservedBytes, workspace] =
      await Promise.all([
        this.prisma.fileNode.aggregate({
          where: { workspaceId, sizeBytes: { not: null } },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileVersion.aggregate({
          where: { node: { workspaceId } },
          _sum: { sizeBytes: true },
        }),
        this.getReservedUploadBytes({
          workspaceId,
          excludeUploadSessionId,
        }),
        this.prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { defaultUserQuotaBytes: true, quotaBytes: true },
        }),
      ]);
    const usedBytes =
      Number(fileStats._sum.sizeBytes ?? 0) +
      Number(versionStats._sum.sizeBytes ?? 0);
    return {
      defaultUserQuotaBytes:
        workspace?.defaultUserQuotaBytes !== null &&
        workspace?.defaultUserQuotaBytes !== undefined
          ? Number(workspace.defaultUserQuotaBytes)
          : null,
      quotaBytes:
        workspace?.quotaBytes !== null && workspace?.quotaBytes !== undefined
          ? Number(workspace.quotaBytes)
          : null,
      reservedBytes,
      totalUsedBytes: usedBytes + reservedBytes,
      usedBytes,
      workspaceId,
    };
  }

  async getPolicyStorageUsage(
    storagePolicyId: string,
    excludeUploadSessionId?: string,
  ) {
    const [fileStats, versionStats, reservedBytes, policy] = await Promise.all([
      this.prisma.fileNode.aggregate({
        where: { storagePolicyId, sizeBytes: { not: null } },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: { storagePolicyId },
        _sum: { sizeBytes: true },
      }),
      this.getReservedUploadBytes({
        storagePolicyId,
        excludeUploadSessionId,
      }),
      typeof this.prisma.storagePolicy?.findUnique === 'function'
        ? this.prisma.storagePolicy.findUnique({
            where: { id: storagePolicyId },
            select: { quotaBytes: true },
          })
        : Promise.resolve(null),
    ]);
    const usedBytes =
      Number(fileStats._sum.sizeBytes ?? 0) +
      Number(versionStats._sum.sizeBytes ?? 0);
    const rawQuota =
      policy?.quotaBytes !== null && policy?.quotaBytes !== undefined
        ? Number(policy.quotaBytes)
        : null;
    return {
      quotaBytes: rawQuota !== null && rawQuota > 0 ? rawQuota : null,
      reservedBytes,
      storagePolicyId,
      totalUsedBytes: usedBytes + reservedBytes,
      usedBytes,
    };
  }

  async getGlobalStorageUsage(excludeUploadSessionId?: string) {
    const [fileStats, versionStats, reservedUploadBytes] = await Promise.all([
      this.prisma.fileNode.aggregate({
        where: { sizeBytes: { not: null } },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        _sum: { sizeBytes: true },
      }),
      this.getReservedUploadBytes({ excludeUploadSessionId }),
    ]);
    return (
      Number(fileStats._sum.sizeBytes ?? 0) +
      Number(versionStats._sum.sizeBytes ?? 0) +
      reservedUploadBytes
    );
  }

  async updateWorkspaceQuota(input: {
    workspaceId: string;
    quotaBytes?: number | null;
    defaultUserQuotaBytes?: number | null;
  }) {
    const row = await this.prisma.workspace.update({
      where: { id: input.workspaceId },
      data: {
        ...(input.quotaBytes !== undefined
          ? {
              quotaBytes:
                input.quotaBytes === null ? null : BigInt(input.quotaBytes),
            }
          : {}),
        ...(input.defaultUserQuotaBytes !== undefined
          ? {
              defaultUserQuotaBytes:
                input.defaultUserQuotaBytes === null
                  ? null
                  : BigInt(input.defaultUserQuotaBytes),
            }
          : {}),
        updatedAt: new Date(),
      },
    });
    return {
      defaultUserQuotaBytes:
        row.defaultUserQuotaBytes !== null &&
        row.defaultUserQuotaBytes !== undefined
          ? Number(row.defaultUserQuotaBytes)
          : null,
      quotaBytes:
        row.quotaBytes !== null && row.quotaBytes !== undefined
          ? Number(row.quotaBytes)
          : null,
      workspaceId: row.id,
    };
  }
}
