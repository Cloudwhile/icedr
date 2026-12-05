import { randomBytes } from 'crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  Prisma,
  type BlobMigrationResult,
  type BlobMigrationTask,
} from '../../generated/prisma/client';
import { createAuditEvent } from '../logs/audit-events';
import type {
  StorageMigrationMode,
  StorageMigrationProgress,
  StorageMigrationResultResponse,
  StorageMigrationResultStatus,
  StorageMigrationTaskResponse,
  StorageMigrationTaskStatus,
} from './storage-migration.dto';

export type StorageMigrationCursor = {
  id?: string;
  kind?: 'node' | 'retry' | 'version';
};

export type StorageMigrationExecutionTask = StorageMigrationTaskResponse & {
  cursor: StorageMigrationCursor;
  retryResultIds: string[];
  targetCount: number | null;
};

export type StorageMigrationTargetReference = {
  checksumAlgorithm: string | null;
  checksumValue: string | null;
  destinationIsObject: boolean;
  fileName: string;
  mimeType: string;
  nodeId: string | null;
  sizeBytes: number;
  sourceObjectKey: string;
  sourceResultId: string | null;
  spaceScope: 'workspace' | 'personal';
  targetKey: string;
  versionId: string | null;
  workspaceId: string;
};

type CreateMigrationTaskInput = {
  actorUserId: string | null;
  batchSize: number;
  concurrency: number;
  deleteSource: boolean;
  dryRun: boolean;
  mode: StorageMigrationMode;
  retryOfTaskId?: string | null;
  retryResultIds?: string[];
  snapshotAt?: Date;
  sourcePolicyId?: string | null;
  targetPolicyId?: string | null;
  thresholdBytes: number | null;
  workspaceId: string | null;
};

const activeSingletonKey = 'storage-migration-active';
const leaseSingletonKey = 'storage-migration';

export function emptyMigrationProgress(): StorageMigrationProgress {
  return {
    bytesTransferred: 0,
    failed: 0,
    migrated: 0,
    processed: 0,
    skipped: 0,
    sourcesDeleted: 0,
    total: 0,
  };
}

@Injectable()
export class StorageMigrationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async workspaceExists(workspaceId: string) {
    return Boolean(
      await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true },
      }),
    );
  }

  async createTask(
    input: CreateMigrationTaskInput,
    auditMetadata?: Record<string, unknown>,
  ): Promise<StorageMigrationTaskResponse> {
    const now = new Date();
    const id = this.newId('migtask');
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.blobMigrationTask.create({
          data: {
            activeKey: activeSingletonKey,
            actorUserId: input.actorUserId,
            batchSize: input.batchSize,
            concurrency: input.concurrency,
            createdAt: now,
            cursor: {},
            deleteSource: input.deleteSource,
            dryRun: input.dryRun,
            id,
            mode: input.mode,
            progress: emptyMigrationProgress(),
            retryOfTaskId: input.retryOfTaskId ?? null,
            retryResultIds: input.retryResultIds ?? [],
            snapshotAt: input.snapshotAt ?? now,
            sourcePolicyId: input.sourcePolicyId ?? null,
            status: 'queued',
            targetPolicyId: input.targetPolicyId ?? null,
            thresholdBytes:
              input.thresholdBytes === null
                ? null
                : BigInt(Math.trunc(input.thresholdBytes)),
            workspaceId: input.workspaceId,
          },
        });
        await this.recordAuditWithClient(tx, {
          action: 'system.storage_migration_started',
          actorUserId: input.actorUserId,
          metadata: {
            ...(auditMetadata ?? {}),
            deleteSource: input.deleteSource,
            dryRun: input.dryRun,
            mode: input.mode,
            retryOfTaskId: input.retryOfTaskId ?? null,
            sourcePolicyId: input.sourcePolicyId ?? null,
            targetPolicyId: input.targetPolicyId ?? null,
            taskId: created.id,
            thresholdBytes: input.thresholdBytes,
            workspaceId: input.workspaceId,
          },
          target: input.workspaceId ?? 'storage',
          workspaceId: input.workspaceId,
        });
        return created;
      });
      return this.mapTask(row);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        const existing = await this.prisma.blobMigrationTask.findFirst({
          where: { status: { in: ['queued', 'running'] } },
          select: { id: true, mode: true, status: true },
        });
        throw new ConflictException({
          code: 'STORAGE_MIGRATION_ALREADY_RUNNING',
          message:
            'Another storage migration task is already queued or running',
          taskId: existing?.id ?? null,
        });
      }
      throw error;
    }
  }

  async getTask(id: string) {
    const row = await this.prisma.blobMigrationTask.findUnique({
      where: { id },
    });
    return row ? this.mapTask(row) : null;
  }

  async listTasks(input: {
    limit: number;
    offset: number;
    workspaceId?: string;
  }) {
    const where: Prisma.BlobMigrationTaskWhereInput = input.workspaceId
      ? { workspaceId: input.workspaceId }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.blobMigrationTask.findMany({
        orderBy: { createdAt: 'desc' },
        skip: input.offset,
        take: input.limit,
        where,
      }),
      this.prisma.blobMigrationTask.count({ where }),
    ]);
    return {
      items: rows.map((row) => this.mapTask(row)),
      limit: input.limit,
      offset: input.offset,
      total,
    };
  }

  async listResults(input: {
    limit: number;
    offset: number;
    status?: StorageMigrationResultStatus;
    taskId: string;
  }) {
    const where: Prisma.BlobMigrationResultWhereInput = {
      taskId: input.taskId,
      ...(input.status ? { status: input.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.blobMigrationResult.findMany({
        orderBy: [{ processedAt: 'desc' }, { id: 'desc' }],
        skip: input.offset,
        take: input.limit,
        where,
      }),
      this.prisma.blobMigrationResult.count({ where }),
    ]);
    return {
      items: rows.map((row) => this.mapResult(row)),
      limit: input.limit,
      offset: input.offset,
      total,
    };
  }

  async getRetryableResults(taskId: string, resultIds?: string[]) {
    return this.prisma.blobMigrationResult.findMany({
      orderBy: { id: 'asc' },
      where: {
        taskId,
        status: 'failed',
        ...(resultIds?.length ? { id: { in: resultIds } } : {}),
      },
    });
  }

  async claimNextTask(input: {
    leaseExpiresAt: Date;
    leaseOwner: string;
    now: Date;
  }): Promise<StorageMigrationExecutionTask | null> {
    if (this.prisma.isSqlite?.()) {
      return this.claimNextSqliteTask(input);
    }
    await this.recoverExpiredLease(input.now);
    const candidate = await this.prisma.blobMigrationTask.findFirst({
      orderBy: { createdAt: 'asc' },
      where: { status: 'queued' },
      select: { id: true, startedAt: true },
    });
    if (!candidate) return null;
    try {
      const row = await this.prisma.blobMigrationTask.update({
        data: {
          leaseExpiresAt: input.leaseExpiresAt,
          leaseKey: leaseSingletonKey,
          leaseOwner: input.leaseOwner,
          startedAt: candidate.startedAt ?? input.now,
          status: 'running',
        },
        where: { id: candidate.id, status: 'queued' },
      });
      return this.mapExecutionTask(row);
    } catch (error) {
      if (this.isClaimConflict(error)) return null;
      throw error;
    }
  }

  private async claimNextSqliteTask(input: {
    leaseExpiresAt: Date;
    leaseOwner: string;
    now: Date;
  }): Promise<StorageMigrationExecutionTask | null> {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ id: string }>>(
        `
          UPDATE "blob_migration_tasks"
          SET
            "lease_expires_at" = ?,
            "lease_key" = '${leaseSingletonKey}',
            "lease_owner" = ?,
            "started_at" = COALESCE("started_at", ?),
            "status" = 'running'
          WHERE "id" = (
            SELECT "candidate"."id"
            FROM "blob_migration_tasks" AS "candidate"
            WHERE (
              "candidate"."status" = 'queued'
              OR (
                "candidate"."status" = 'running'
                AND "candidate"."lease_expires_at" IS NOT NULL
                AND "candidate"."lease_expires_at" <= ?
              )
            )
            AND NOT EXISTS (
              SELECT 1
              FROM "blob_migration_tasks" AS "active"
              WHERE "active"."status" = 'running'
                AND "active"."lease_key" = '${leaseSingletonKey}'
                AND (
                  "active"."lease_expires_at" IS NULL
                  OR "active"."lease_expires_at" > ?
                )
            )
            ORDER BY "candidate"."created_at" ASC, "candidate"."id" ASC
            LIMIT 1
          )
          AND (
            "status" = 'queued'
            OR (
              "status" = 'running'
              AND "lease_expires_at" IS NOT NULL
              AND "lease_expires_at" <= ?
            )
          )
          RETURNING "id"
        `,
        input.leaseExpiresAt.toISOString(),
        input.leaseOwner,
        input.now.toISOString(),
        input.now.toISOString(),
        input.now.toISOString(),
        input.now.toISOString(),
      );
      const claimedId = rows[0]?.id;
      if (!claimedId) return null;
      const row = await this.prisma.blobMigrationTask.findUnique({
        where: { id: claimedId },
      });
      return row ? this.mapExecutionTask(row) : null;
    } catch (error) {
      if (this.isClaimConflict(error)) return null;
      throw error;
    }
  }

  async recoverExpiredLease(now: Date) {
    await this.prisma.blobMigrationTask.updateMany({
      data: {
        leaseExpiresAt: null,
        leaseKey: null,
        leaseOwner: null,
        status: 'queued',
      },
      where: {
        leaseExpiresAt: { lte: now },
        status: 'running',
      },
    });
  }

  async renewLease(id: string, leaseOwner: string, leaseExpiresAt: Date) {
    const result = await this.prisma.blobMigrationTask.updateMany({
      data: { leaseExpiresAt },
      where: { id, leaseOwner, status: 'running' },
    });
    return result.count === 1;
  }

  async requeueOwnedTask(id: string, leaseOwner: string) {
    await this.prisma.blobMigrationTask.updateMany({
      data: {
        leaseExpiresAt: null,
        leaseKey: null,
        leaseOwner: null,
        status: 'queued',
      },
      where: { id, leaseOwner, status: 'running' },
    });
  }

  async initializeTargetCount(
    id: string,
    leaseOwner: string,
    targetCount: number,
  ) {
    const now = new Date();
    const task = await this.prisma.blobMigrationTask.findFirst({
      select: { progress: true },
      where: {
        id,
        leaseExpiresAt: { gt: now },
        leaseOwner,
        status: 'running',
        targetCount: null,
      },
    });
    if (!task) return null;
    const result = await this.prisma.blobMigrationTask.updateMany({
      data: {
        progress: {
          ...this.parseProgress(task.progress),
          total: targetCount,
        },
        targetCount,
      },
      where: {
        id,
        leaseExpiresAt: { gt: now },
        leaseOwner,
        status: 'running',
        targetCount: null,
      },
    });
    return result.count === 1 ? targetCount : null;
  }

  async countTargets(task: StorageMigrationExecutionTask): Promise<number> {
    if (task.retryOfTaskId && task.retryResultIds.length > 0) {
      return task.retryResultIds.length;
    }
    const [nodes, versions] = await Promise.all([
      this.prisma.fileNode.count({ where: this.nodeWhere(task) }),
      this.prisma.fileVersion.count({ where: this.versionWhere(task) }),
    ]);
    return nodes + versions;
  }

  async estimateTargetBytes(task: StorageMigrationExecutionTask): Promise<{
    toLocalBytes: number;
    toObjectBytes: number;
  }> {
    if (task.retryOfTaskId && task.retryResultIds.length > 0) {
      const results = await this.prisma.blobMigrationResult.findMany({
        where: { id: { in: task.retryResultIds } },
        select: { sizeBytes: true, sourceObjectKey: true },
      });
      let toLocalBytes = 0;
      let toObjectBytes = 0;
      for (const row of results) {
        const size = Number(row.sizeBytes ?? 0);
        if (row.sourceObjectKey.startsWith('local/')) {
          toObjectBytes += size;
        } else {
          toLocalBytes += size;
        }
      }
      return { toLocalBytes, toObjectBytes };
    }

    const baseNodeWhere: Prisma.FileNodeWhereInput = {
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      createdAt: { lte: new Date(task.snapshotAt) },
      objectKey: { not: null },
      sizeBytes: { not: null },
    };
    const baseVersionWhere: Prisma.FileVersionWhereInput = {
      ...(task.workspaceId ? { node: { workspaceId: task.workspaceId } } : {}),
      createdAt: { lte: new Date(task.snapshotAt) },
    };

    if (task.mode === 'policy-to-policy' && task.sourcePolicyId) {
      const targetPolicy = task.targetPolicyId
        ? await this.prisma.storagePolicy.findUnique({
            where: { id: task.targetPolicyId },
            select: { providerType: true },
          })
        : null;
      const [nodes, versions] = await Promise.all([
        this.prisma.fileNode.aggregate({
          where: { ...baseNodeWhere, storagePolicyId: task.sourcePolicyId },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileVersion.aggregate({
          where: { ...baseVersionWhere, storagePolicyId: task.sourcePolicyId },
          _sum: { sizeBytes: true },
        }),
      ]);
      const sumBytes =
        Number(nodes._sum.sizeBytes ?? 0) +
        Number(versions._sum.sizeBytes ?? 0);
      return targetPolicy?.providerType === 'local'
        ? { toLocalBytes: sumBytes, toObjectBytes: 0 }
        : { toLocalBytes: 0, toObjectBytes: sumBytes };
    }

    if (task.mode === 'local-to-object') {
      const [nodes, versions] = await Promise.all([
        this.prisma.fileNode.aggregate({
          where: { ...baseNodeWhere, objectKey: { startsWith: 'local/' } },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileVersion.aggregate({
          where: { ...baseVersionWhere, objectKey: { startsWith: 'local/' } },
          _sum: { sizeBytes: true },
        }),
      ]);
      return {
        toLocalBytes: 0,
        toObjectBytes:
          Number(nodes._sum.sizeBytes ?? 0) +
          Number(versions._sum.sizeBytes ?? 0),
      };
    }

    if (task.mode === 'object-to-local') {
      const [nodes, versions] = await Promise.all([
        this.prisma.fileNode.aggregate({
          where: {
            ...baseNodeWhere,
            NOT: { objectKey: { startsWith: 'local/' } },
          },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileVersion.aggregate({
          where: {
            ...baseVersionWhere,
            NOT: { objectKey: { startsWith: 'local/' } },
          },
          _sum: { sizeBytes: true },
        }),
      ]);
      return {
        toLocalBytes:
          Number(nodes._sum.sizeBytes ?? 0) +
          Number(versions._sum.sizeBytes ?? 0),
        toObjectBytes: 0,
      };
    }

    const threshold = BigInt(task.thresholdBytes ?? 10 * 1024 * 1024);
    const [localNodes, localVersions, objectNodes, objectVersions] =
      await Promise.all([
        this.prisma.fileNode.aggregate({
          where: {
            ...baseNodeWhere,
            objectKey: { startsWith: 'local/' },
            sizeBytes: { gte: threshold },
          },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileVersion.aggregate({
          where: {
            ...baseVersionWhere,
            objectKey: { startsWith: 'local/' },
            sizeBytes: { gte: threshold },
          },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileNode.aggregate({
          where: {
            ...baseNodeWhere,
            NOT: { objectKey: { startsWith: 'local/' } },
            sizeBytes: { lt: threshold },
          },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileVersion.aggregate({
          where: {
            ...baseVersionWhere,
            NOT: { objectKey: { startsWith: 'local/' } },
            sizeBytes: { lt: threshold },
          },
          _sum: { sizeBytes: true },
        }),
      ]);
    return {
      toLocalBytes:
        Number(objectNodes._sum.sizeBytes ?? 0) +
        Number(objectVersions._sum.sizeBytes ?? 0),
      toObjectBytes:
        Number(localNodes._sum.sizeBytes ?? 0) +
        Number(localVersions._sum.sizeBytes ?? 0),
    };
  }

  async listTargetBatch(
    task: StorageMigrationExecutionTask,
    cursor: StorageMigrationCursor,
  ): Promise<StorageMigrationTargetReference[]> {
    if (task.retryOfTaskId && task.retryResultIds.length > 0) {
      return this.listRetryTargetBatch(task, cursor);
    }
    const targetPolicyIsObject = await this.resolveTargetPolicyIsObject(task);
    const remaining = task.batchSize;
    const results: StorageMigrationTargetReference[] = [];

    if (cursor.kind !== 'version') {
      const nodes = await this.prisma.fileNode.findMany({
        orderBy: { id: 'asc' },
        take: remaining,
        where: {
          AND: [
            this.nodeWhere(task),
            ...(cursor.id ? [{ id: { gt: cursor.id } }] : []),
          ],
        },
        select: {
          checksumAlgorithm: true,
          checksumValue: true,
          id: true,
          mimeType: true,
          name: true,
          objectKey: true,
          sizeBytes: true,
          spaceScope: true,
          workspaceId: true,
        },
      });
      for (const row of nodes) {
        if (!row.objectKey || row.sizeBytes === null) continue;
        results.push({
          checksumAlgorithm: row.checksumAlgorithm,
          checksumValue: row.checksumValue,
          destinationIsObject: this.destinationIsObjectForSource(
            task,
            row.objectKey,
            targetPolicyIsObject,
          ),
          fileName: row.name,
          mimeType: row.mimeType || 'application/octet-stream',
          nodeId: row.id,
          sizeBytes: Number(row.sizeBytes),
          sourceObjectKey: row.objectKey,
          sourceResultId: null,
          spaceScope: row.spaceScope === 'personal' ? 'personal' : 'workspace',
          targetKey: `node:${row.id}`,
          versionId: null,
          workspaceId: row.workspaceId,
        });
      }
      if (nodes.length === remaining) {
        return results;
      }
    }

    const versionCursor = cursor.kind === 'version' ? cursor.id : undefined;
    const versions = await this.prisma.fileVersion.findMany({
      orderBy: { id: 'asc' },
      take: remaining - results.length,
      where: {
        AND: [
          this.versionWhere(task),
          ...(versionCursor ? [{ id: { gt: versionCursor } }] : []),
        ],
      },
      select: {
        checksumAlgorithm: true,
        checksumValue: true,
        id: true,
        mimeType: true,
        nodeId: true,
        objectKey: true,
        sizeBytes: true,
        node: {
          select: {
            name: true,
            spaceScope: true,
            workspaceId: true,
          },
        },
      },
    });
    for (const row of versions) {
      results.push({
        checksumAlgorithm: row.checksumAlgorithm,
        checksumValue: row.checksumValue,
        destinationIsObject: this.destinationIsObjectForSource(
          task,
          row.objectKey,
          targetPolicyIsObject,
        ),
        fileName: row.node.name,
        mimeType: row.mimeType || 'application/octet-stream',
        nodeId: row.nodeId,
        sizeBytes: Number(row.sizeBytes),
        sourceObjectKey: row.objectKey,
        sourceResultId: null,
        spaceScope:
          row.node.spaceScope === 'personal' ? 'personal' : 'workspace',
        targetKey: `version:${row.id}`,
        versionId: row.id,
        workspaceId: row.node.workspaceId,
      });
    }
    return results;
  }

  private async listRetryTargetBatch(
    task: StorageMigrationExecutionTask,
    cursor: StorageMigrationCursor,
  ): Promise<StorageMigrationTargetReference[]> {
    const targetPolicyIsObject = await this.resolveTargetPolicyIsObject(task);
    const failedRows = await this.prisma.blobMigrationResult.findMany({
      orderBy: { id: 'asc' },
      take: task.batchSize,
      where: {
        id: {
          in: task.retryResultIds,
          ...(cursor.id ? { gt: cursor.id } : {}),
        },
      },
    });
    const results: StorageMigrationTargetReference[] = [];
    for (const row of failedRows) {
      if (row.versionId) {
        const version = await this.prisma.fileVersion.findUnique({
          where: { id: row.versionId },
          select: {
            checksumAlgorithm: true,
            checksumValue: true,
            id: true,
            mimeType: true,
            nodeId: true,
            objectKey: true,
            sizeBytes: true,
            node: {
              select: { name: true, spaceScope: true, workspaceId: true },
            },
          },
        });
        results.push({
          checksumAlgorithm: version?.checksumAlgorithm ?? null,
          checksumValue: version?.checksumValue ?? null,
          destinationIsObject: this.destinationIsObjectForSource(
            task,
            version?.objectKey ?? row.sourceObjectKey,
            targetPolicyIsObject,
          ),
          fileName: version?.node.name ?? 'file.bin',
          mimeType: version?.mimeType || 'application/octet-stream',
          nodeId: version?.nodeId ?? row.nodeId,
          sizeBytes: Number(version?.sizeBytes ?? row.sizeBytes),
          sourceObjectKey: version?.objectKey ?? row.sourceObjectKey,
          sourceResultId: row.id,
          spaceScope:
            version?.node.spaceScope === 'personal' ? 'personal' : 'workspace',
          targetKey: row.targetKey,
          versionId: row.versionId,
          workspaceId: version?.node.workspaceId ?? row.workspaceId,
        });
      } else if (row.nodeId) {
        const node = await this.prisma.fileNode.findUnique({
          where: { id: row.nodeId },
          select: {
            checksumAlgorithm: true,
            checksumValue: true,
            id: true,
            mimeType: true,
            name: true,
            objectKey: true,
            sizeBytes: true,
            spaceScope: true,
            workspaceId: true,
          },
        });
        results.push({
          checksumAlgorithm: node?.checksumAlgorithm ?? null,
          checksumValue: node?.checksumValue ?? null,
          destinationIsObject: this.destinationIsObjectForSource(
            task,
            node?.objectKey ?? row.sourceObjectKey,
            targetPolicyIsObject,
          ),
          fileName: node?.name ?? 'file.bin',
          mimeType: node?.mimeType || 'application/octet-stream',
          nodeId: row.nodeId,
          sizeBytes: Number(node?.sizeBytes ?? row.sizeBytes),
          sourceObjectKey: node?.objectKey ?? row.sourceObjectKey,
          sourceResultId: row.id,
          spaceScope:
            node?.spaceScope === 'personal' ? 'personal' : 'workspace',
          targetKey: row.targetKey,
          versionId: null,
          workspaceId: node?.workspaceId ?? row.workspaceId,
        });
      }
    }
    return results;
  }

  async getCurrentTargetState(reference: StorageMigrationTargetReference) {
    if (reference.versionId) {
      const version = await this.prisma.fileVersion.findUnique({
        where: { id: reference.versionId },
        select: {
          checksumAlgorithm: true,
          checksumValue: true,
          objectKey: true,
          sizeBytes: true,
          storagePolicyId: true,
        },
      });
      if (!version) return null;
      return {
        checksumAlgorithm: version.checksumAlgorithm,
        checksumValue: version.checksumValue,
        objectKey: version.objectKey,
        sizeBytes: Number(version.sizeBytes),
        storagePolicyId: version.storagePolicyId ?? null,
      };
    }
    if (reference.nodeId) {
      const node = await this.prisma.fileNode.findUnique({
        where: { id: reference.nodeId },
        select: {
          checksumAlgorithm: true,
          checksumValue: true,
          objectKey: true,
          sizeBytes: true,
          storagePolicyId: true,
        },
      });
      if (!node?.objectKey || node.sizeBytes === null) return null;
      return {
        checksumAlgorithm: node.checksumAlgorithm,
        checksumValue: node.checksumValue,
        objectKey: node.objectKey,
        sizeBytes: Number(node.sizeBytes),
        storagePolicyId: node.storagePolicyId ?? null,
      };
    }
    return null;
  }

  async swapObjectKeyAtomically(input: {
    checksumSha256: string;
    nodeId: string | null;
    sourceObjectKey: string;
    targetObjectKey: string;
    targetPolicyId?: string | null;
    verifiedAt: Date;
    versionId: string | null;
  }): Promise<boolean> {
    if (input.versionId) {
      const updated = await this.prisma.fileVersion.updateMany({
        where: {
          id: input.versionId,
          objectKey: input.sourceObjectKey,
        },
        data: {
          checksumAlgorithm: 'sha256',
          checksumValue: input.checksumSha256,
          integrityStatus: 'verified',
          lastVerifiedAt: input.verifiedAt,
          objectKey: input.targetObjectKey,
          ...(input.targetPolicyId !== undefined
            ? { storagePolicyId: input.targetPolicyId }
            : {}),
          verificationFailureCode: null,
        },
      });
      return updated.count === 1;
    }
    if (input.nodeId) {
      const updated = await this.prisma.fileNode.updateMany({
        where: {
          id: input.nodeId,
          objectKey: input.sourceObjectKey,
        },
        data: {
          checksumAlgorithm: 'sha256',
          checksumValue: input.checksumSha256,
          integrityStatus: 'verified',
          lastVerifiedAt: input.verifiedAt,
          objectKey: input.targetObjectKey,
          ...(input.targetPolicyId !== undefined
            ? { storagePolicyId: input.targetPolicyId }
            : {}),
          updatedAt: input.verifiedAt,
          verificationFailureCode: null,
        },
      });
      return updated.count === 1;
    }
    return false;
  }

  async saveResult(input: {
    checksumValue: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    leaseOwner: string;
    processedAt: Date;
    reference: StorageMigrationTargetReference;
    sizeBytes: number;
    sourceDeleted: boolean;
    status: StorageMigrationResultStatus;
    targetObjectKey: string | null;
    taskId: string;
  }): Promise<boolean> {
    const owned = await this.prisma.blobMigrationTask.findFirst({
      where: {
        id: input.taskId,
        leaseOwner: input.leaseOwner,
        status: 'running',
      },
      select: { id: true },
    });
    if (!owned) return false;

    await this.prisma.blobMigrationResult.upsert({
      where: {
        taskId_targetKey: {
          targetKey: input.reference.targetKey,
          taskId: input.taskId,
        },
      },
      create: {
        checksumValue: input.checksumValue,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        id: this.newId('migres'),
        nodeId: input.reference.nodeId,
        processedAt: input.processedAt,
        sizeBytes: BigInt(Math.max(0, Math.trunc(input.sizeBytes))),
        sourceDeleted: input.sourceDeleted,
        sourceObjectKey: input.reference.sourceObjectKey,
        sourceResultId: input.reference.sourceResultId,
        status: input.status,
        targetKey: input.reference.targetKey,
        targetObjectKey: input.targetObjectKey,
        taskId: input.taskId,
        versionId: input.reference.versionId,
        workspaceId: input.reference.workspaceId,
      },
      update: {
        checksumValue: input.checksumValue,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        processedAt: input.processedAt,
        sizeBytes: BigInt(Math.max(0, Math.trunc(input.sizeBytes))),
        sourceDeleted: input.sourceDeleted,
        targetObjectKey: input.targetObjectKey,
        status: input.status,
      },
    });
    return true;
  }

  async getTaskCursor(id: string): Promise<StorageMigrationCursor> {
    const row = await this.prisma.blobMigrationTask.findUnique({
      where: { id },
      select: { cursor: true },
    });
    return this.parseCursor(row?.cursor);
  }

  async getProgressFromResults(
    taskId: string,
    total: number,
  ): Promise<StorageMigrationProgress> {
    const [migratedStats, skipped, failed, sourcesDeleted] = await Promise.all([
      this.prisma.blobMigrationResult.aggregate({
        where: { status: 'migrated', taskId },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.blobMigrationResult.count({
        where: { status: 'skipped', taskId },
      }),
      this.prisma.blobMigrationResult.count({
        where: { status: 'failed', taskId },
      }),
      this.prisma.blobMigrationResult.count({
        where: { sourceDeleted: true, taskId },
      }),
    ]);
    const migrated = migratedStats._count._all;
    const processed = migrated + skipped + failed;
    return {
      bytesTransferred: Number(migratedStats._sum.sizeBytes ?? 0),
      failed,
      migrated,
      processed,
      skipped,
      sourcesDeleted,
      total: Math.max(total, processed),
    };
  }

  async saveProgress(
    id: string,
    leaseOwner: string,
    progress: StorageMigrationProgress,
    cursor: StorageMigrationCursor,
  ) {
    const result = await this.prisma.blobMigrationTask.updateMany({
      data: {
        cursor,
        progress,
      },
      where: {
        id,
        leaseOwner,
        status: 'running',
      },
    });
    return result.count === 1;
  }

  async completeTask(
    id: string,
    leaseOwner: string,
    input: {
      actorUserId: string | null;
      failureCode?: string | null;
      failureMessage?: string | null;
      mode: StorageMigrationMode;
      progress: StorageMigrationProgress;
      status: 'completed' | 'failed';
      workspaceId: string | null;
    },
  ): Promise<StorageMigrationTaskResponse | null> {
    const finishedAt = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.blobMigrationTask.updateMany({
        where: {
          id,
          leaseOwner,
          status: 'running',
        },
        data: {
          activeKey: null,
          failureCode: input.failureCode ?? null,
          failureMessage: input.failureMessage ?? null,
          finishedAt,
          leaseExpiresAt: null,
          leaseKey: null,
          leaseOwner: null,
          progress: input.progress,
          status: input.status,
        },
      });
      if (result.count !== 1) return null;
      await this.recordAuditWithClient(tx, {
        action:
          input.status === 'completed'
            ? 'system.storage_migration_completed'
            : 'system.storage_migration_failed',
        actorUserId: input.actorUserId,
        metadata: {
          ...input.progress,
          failureCode: input.failureCode ?? null,
          mode: input.mode,
          result: input.status === 'completed' ? 'success' : 'failure',
          taskId: id,
        },
        target: input.workspaceId ?? 'storage',
        workspaceId: input.workspaceId,
      });
      return tx.blobMigrationTask.findUnique({ where: { id } });
    });
    return updated ? this.mapTask(updated) : null;
  }

  async cancelTask(
    id: string,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ): Promise<StorageMigrationTaskResponse | null> {
    const finishedAt = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.blobMigrationTask.findUnique({ where: { id } });
      if (
        !existing ||
        (existing.status !== 'queued' && existing.status !== 'running')
      ) {
        return null;
      }
      const result = await tx.blobMigrationTask.updateMany({
        where: {
          id,
          status: { in: ['queued', 'running'] },
        },
        data: {
          activeKey: null,
          finishedAt,
          leaseExpiresAt: null,
          leaseKey: null,
          leaseOwner: null,
          status: 'canceled',
        },
      });
      if (result.count !== 1) return null;
      await this.recordAuditWithClient(tx, {
        action: 'system.storage_migration_canceled',
        actorUserId,
        metadata: {
          ...(auditMetadata ?? {}),
          mode: existing.mode,
          taskId: id,
        },
        target: existing.workspaceId ?? 'storage',
        workspaceId: existing.workspaceId,
      });
      return tx.blobMigrationTask.findUnique({ where: { id } });
    });
    return updated ? this.mapTask(updated) : null;
  }

  private async resolveTargetPolicyIsObject(
    task: StorageMigrationExecutionTask,
  ): Promise<boolean | null> {
    if (task.mode !== 'policy-to-policy' || !task.targetPolicyId) return null;
    const target = await this.prisma.storagePolicy.findUnique({
      where: { id: task.targetPolicyId },
      select: { providerType: true },
    });
    return target ? target.providerType !== 'local' : null;
  }

  private destinationIsObjectForSource(
    task: StorageMigrationExecutionTask,
    sourceObjectKey: string,
    targetPolicyIsObject: boolean | null = null,
  ) {
    if (task.mode === 'policy-to-policy' && targetPolicyIsObject !== null) {
      return targetPolicyIsObject;
    }
    if (task.mode === 'local-to-object') return true;
    if (task.mode === 'object-to-local') return false;
    return sourceObjectKey.startsWith('local/');
  }

  private nodeWhere(
    task: StorageMigrationExecutionTask,
  ): Prisma.FileNodeWhereInput {
    const base: Prisma.FileNodeWhereInput = {
      ...(task.workspaceId ? { workspaceId: task.workspaceId } : {}),
      createdAt: { lte: new Date(task.snapshotAt) },
      objectKey: { not: null },
      sizeBytes: { not: null },
    };
    if (task.mode === 'policy-to-policy' && task.sourcePolicyId) {
      return { ...base, storagePolicyId: task.sourcePolicyId };
    }
    if (task.mode === 'local-to-object') {
      return { ...base, objectKey: { startsWith: 'local/' } };
    }
    if (task.mode === 'object-to-local') {
      return { ...base, NOT: { objectKey: { startsWith: 'local/' } } };
    }
    const threshold = BigInt(task.thresholdBytes ?? 10 * 1024 * 1024);
    return {
      ...base,
      OR: [
        { objectKey: { startsWith: 'local/' }, sizeBytes: { gte: threshold } },
        {
          NOT: { objectKey: { startsWith: 'local/' } },
          sizeBytes: { lt: threshold },
        },
      ],
    };
  }

  private versionWhere(
    task: StorageMigrationExecutionTask,
  ): Prisma.FileVersionWhereInput {
    const base: Prisma.FileVersionWhereInput = {
      ...(task.workspaceId ? { node: { workspaceId: task.workspaceId } } : {}),
      createdAt: { lte: new Date(task.snapshotAt) },
    };
    if (task.mode === 'policy-to-policy' && task.sourcePolicyId) {
      return { ...base, storagePolicyId: task.sourcePolicyId };
    }
    if (task.mode === 'local-to-object') {
      return { ...base, objectKey: { startsWith: 'local/' } };
    }
    if (task.mode === 'object-to-local') {
      return { ...base, NOT: { objectKey: { startsWith: 'local/' } } };
    }
    const threshold = BigInt(task.thresholdBytes ?? 10 * 1024 * 1024);
    return {
      ...base,
      OR: [
        { objectKey: { startsWith: 'local/' }, sizeBytes: { gte: threshold } },
        {
          NOT: { objectKey: { startsWith: 'local/' } },
          sizeBytes: { lt: threshold },
        },
      ],
    };
  }

  private mapTask(row: BlobMigrationTask): StorageMigrationTaskResponse {
    const status = this.normalizeStatus(row.status);
    return {
      actorUserId: row.actorUserId,
      batchSize: row.batchSize,
      concurrency: row.concurrency,
      createdAt: row.createdAt.toISOString(),
      deleteSource: row.deleteSource,
      dryRun: row.dryRun,
      failureCode: row.failureCode,
      failureMessage: row.failureMessage,
      finishedAt: row.finishedAt?.toISOString() ?? null,
      id: row.id,
      mode: this.normalizeMode(row.mode),
      progress: this.parseProgress(row.progress),
      retryOfTaskId: row.retryOfTaskId,
      snapshotAt: row.snapshotAt.toISOString(),
      ...(row.sourcePolicyId ? { sourcePolicyId: row.sourcePolicyId } : {}),
      startedAt: row.startedAt?.toISOString() ?? null,
      status,
      ...(row.targetPolicyId ? { targetPolicyId: row.targetPolicyId } : {}),
      thresholdBytes:
        row.thresholdBytes !== null && row.thresholdBytes !== undefined
          ? Number(row.thresholdBytes)
          : null,
      workspaceId: row.workspaceId,
    };
  }

  private mapExecutionTask(
    row: BlobMigrationTask,
  ): StorageMigrationExecutionTask {
    return {
      ...this.mapTask(row),
      cursor: this.parseCursor(row.cursor),
      retryResultIds: this.parseStringArray(row.retryResultIds),
      targetCount: row.targetCount ?? null,
    };
  }

  private mapResult(row: BlobMigrationResult): StorageMigrationResultResponse {
    const status: StorageMigrationResultStatus =
      row.status === 'migrated' ||
      row.status === 'skipped' ||
      row.status === 'failed'
        ? row.status
        : 'failed';
    return {
      checksumValue: row.checksumValue,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      id: row.id,
      nodeId: row.nodeId,
      processedAt: row.processedAt.toISOString(),
      sizeBytes: Number(row.sizeBytes ?? 0),
      sourceDeleted: row.sourceDeleted,
      sourceObjectKey: row.sourceObjectKey,
      sourceResultId: row.sourceResultId,
      status,
      targetKey: row.targetKey,
      targetObjectKey: row.targetObjectKey,
      taskId: row.taskId,
      versionId: row.versionId,
      workspaceId: row.workspaceId,
    };
  }

  private normalizeMode(value: string): StorageMigrationMode {
    if (
      value === 'local-to-object' ||
      value === 'object-to-local' ||
      value === 'rebalance-hybrid' ||
      value === 'policy-to-policy'
    ) {
      return value;
    }
    return 'local-to-object';
  }

  private normalizeStatus(value: string): StorageMigrationTaskStatus {
    if (
      value === 'queued' ||
      value === 'running' ||
      value === 'completed' ||
      value === 'failed' ||
      value === 'canceled'
    ) {
      return value;
    }
    return 'failed';
  }

  private parseProgress(value: unknown): StorageMigrationProgress {
    const parsed = this.parseJson(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyMigrationProgress();
    }
    const record = parsed as Record<string, unknown>;
    return {
      bytesTransferred: this.toSafeNumber(record.bytesTransferred),
      failed: this.toSafeNumber(record.failed),
      migrated: this.toSafeNumber(record.migrated),
      processed: this.toSafeNumber(record.processed),
      skipped: this.toSafeNumber(record.skipped),
      sourcesDeleted: this.toSafeNumber(record.sourcesDeleted),
      total: this.toSafeNumber(record.total),
    };
  }

  private parseCursor(value: unknown): StorageMigrationCursor {
    const parsed = this.parseJson(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const record = parsed as Record<string, unknown>;
    const kind =
      record.kind === 'node' ||
      record.kind === 'version' ||
      record.kind === 'retry'
        ? record.kind
        : undefined;
    const id = typeof record.id === 'string' ? record.id : undefined;
    return { ...(kind ? { kind } : {}), ...(id ? { id } : {}) };
  }

  private parseStringArray(value: unknown): string[] {
    const parsed = this.parseJson(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  }

  private parseJson(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }

  private toSafeNumber(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : 0;
  }

  private newId(prefix: string) {
    return `${prefix}_${randomBytes(12).toString('base64url')}`;
  }

  private isUniqueConstraintError(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      ((error as { code?: string }).code === 'P2002' ||
        String((error as { message?: string }).message ?? '').includes(
          'UNIQUE constraint failed',
        ))
    );
  }

  private isClaimConflict(error: unknown) {
    const code = (error as { code?: string })?.code;
    return code === 'P2002' || code === 'P2025';
  }

  private async recordAuditWithClient(
    tx: Pick<Prisma.TransactionClient, 'auditEvent'>,
    input: {
      action: string;
      actorUserId: string | null;
      metadata: Record<string, unknown>;
      target: string;
      workspaceId: string | null;
    },
  ) {
    if (!tx.auditEvent || typeof tx.auditEvent.create !== 'function') return;
    try {
      const event = createAuditEvent({
        action: input.action,
        actor: input.actorUserId ? 'account' : 'system',
        metadata: {
          ...input.metadata,
          ...(input.actorUserId ? { actorUserId: input.actorUserId } : {}),
        },
        target: input.target,
        workspaceId: input.workspaceId,
      });
      await tx.auditEvent.create({
        data: {
          action: event.action,
          actor: event.actor,
          id: event.id,
          metadata: event.metadata as Prisma.InputJsonValue,
          nodeId: event.nodeId,
          shareToken: event.shareToken,
          target: event.target,
          workspaceId: event.workspaceId,
        },
      });
    } catch {
      return;
    }
  }
}
