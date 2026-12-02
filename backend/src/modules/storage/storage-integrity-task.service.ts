import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { recordStorageIntegrityAudit } from './storage-integrity-audit';
import {
  CreateStorageIntegrityTaskDto,
  type StorageIntegrityResultStatus,
} from './storage-integrity-task.dto';
import { StorageIntegrityTaskRepository } from './storage-integrity-task.repository';
import { StorageIntegrityTaskRunner } from './storage-integrity-task-runner.service';

type EnqueueObjectVerificationInput = {
  actorUserId?: string | null;
  nodeId: string;
  objectKey: string;
  versionId?: string | null;
  workspaceId: string;
};

type IntegrityTaskTransaction = Pick<
  Prisma.TransactionClient,
  'auditEvent' | 'blobIntegrityTask' | 'fileNode' | 'fileVersion'
>;

@Injectable()
export class StorageIntegrityTaskService {
  constructor(
    private readonly repository: StorageIntegrityTaskRepository,
    private readonly runner: StorageIntegrityTaskRunner,
    private readonly prisma: PrismaService,
  ) {}

  async createTask(
    input: CreateStorageIntegrityTaskDto,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const normalized = await this.validateCreateInput(input);
    const task = await this.prisma.$transaction(async (tx) => {
      const persisted = await this.repository.createOrReuseTask(
        { ...normalized, actorUserId },
        tx,
      );
      if (persisted.created) {
        await recordStorageIntegrityAudit(tx, {
          action: 'system.storage_integrity_task_started',
          actorUserId,
          auditMetadata,
          mode: persisted.task.mode,
          result: 'success',
          scope: persisted.task.scope,
          taskId: persisted.task.id,
          workspaceId: persisted.task.workspaceId,
        });
      }
      return persisted.task;
    });
    this.runner.kick();
    return task;
  }

  async cancelTask(
    taskId: string,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const existing = await this.requireTask(taskId);
    if (existing.status !== 'queued' && existing.status !== 'running') {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_TASK_NOT_CANCELLABLE',
        message: 'Only queued or running integrity tasks can be cancelled',
      });
    }
    const cancelled = await this.repository.cancelTask(
      taskId,
      actorUserId,
      auditMetadata,
    );
    if (!cancelled) {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_TASK_NOT_CANCELLABLE',
        message: 'Integrity task is no longer running',
      });
    }
    this.runner.abortTask?.(taskId);
    return cancelled;
  }

  async enqueueObjectVerification(
    input: EnqueueObjectVerificationInput,
    transaction?: IntegrityTaskTransaction,
  ) {
    const dto: CreateStorageIntegrityTaskDto = {
      batchSize: 1,
      concurrency: 1,
      maxAttempts: 3,
      mode: 'backfill',
      scope: 'workspace',
      target: {
        nodeId: input.nodeId,
        ...(input.versionId ? { versionId: input.versionId } : {}),
      },
      workspaceId: input.workspaceId,
    };
    const persist = async (client: IntegrityTaskTransaction) => {
      const target = input.versionId
        ? await client.fileVersion.findFirst({
            where: {
              id: input.versionId,
              nodeId: input.nodeId,
              objectKey: input.objectKey,
              node: { workspaceId: input.workspaceId },
            },
            select: {
              checksumAlgorithm: true,
              checksumValue: true,
              objectKey: true,
              sizeBytes: true,
            },
          })
        : await client.fileNode.findFirst({
            where: {
              id: input.nodeId,
              objectKey: input.objectKey,
              workspaceId: input.workspaceId,
            },
            select: {
              checksumAlgorithm: true,
              checksumValue: true,
              objectKey: true,
              sizeBytes: true,
            },
          });
      if (!target?.objectKey || target.sizeBytes === null) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_TARGET_MISSING_OBJECT',
          message: 'Cannot create an integrity task for this file content',
        });
      }
      const expectedSizeBytes = Number(target.sizeBytes);
      if (!Number.isSafeInteger(expectedSizeBytes) || expectedSizeBytes < 0) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_TARGET_SIZE_INVALID',
          message: 'File size exceeds the supported range for integrity tasks',
        });
      }
      const mode = target.checksumValue?.trim()
        ? ('verify' as const)
        : ('backfill' as const);
      const persisted = await this.repository.createOrReuseTask(
        {
          ...dto,
          mode,
          actorUserId: input.actorUserId ?? null,
          targetChecksumAlgorithm: target.checksumAlgorithm,
          targetChecksumValue: target.checksumValue,
          targetExpectedSizeBytes: expectedSizeBytes,
          targetObjectKey: input.objectKey,
        },
        client,
      );
      if (persisted.created) {
        await recordStorageIntegrityAudit(client, {
          action: 'system.storage_integrity_task_started',
          actorUserId: input.actorUserId,
          mode,
          result: 'success',
          scope: 'workspace',
          taskId: persisted.task.id,
          workspaceId: input.workspaceId,
        });
      }
      return persisted.task.id;
    };
    if (transaction) return persist(transaction);
    const id = await this.prisma.$transaction((tx) => persist(tx));
    this.runner.kick();
    return id;
  }

  kickQueued() {
    this.runner.kick();
  }

  listTasks(input: {
    limit: number;
    offset: number;
    scope: 'all' | 'workspace';
    workspaceId?: string;
  }) {
    return this.validateScope(input.scope, input.workspaceId).then(
      (workspaceId) => this.repository.listTasks({ ...input, workspaceId }),
    );
  }

  async getTask(taskId: string) {
    return this.requireTask(taskId);
  }

  async listResults(input: {
    limit: number;
    offset: number;
    status?: StorageIntegrityResultStatus;
    taskId: string;
  }) {
    await this.requireTask(input.taskId);
    return this.repository.listResults(input);
  }

  async retryTask(
    taskId: string,
    resultIds: string[] | undefined,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const source = await this.requireTask(taskId);
    if (source.status === 'queued' || source.status === 'running') {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_TASK_RUNNING_RETRY',
        message: 'Queued or running integrity tasks cannot be retried',
      });
    }
    const requestedIds = resultIds
      ? [...new Set(resultIds.map((id) => id.trim()).filter(Boolean))]
      : undefined;
    if (resultIds && requestedIds?.length !== resultIds.length) {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_RETRY_RESULT_IDS_INVALID',
        message: 'resultIds must be non-empty and contain no duplicates',
      });
    }
    const retryWholeFailedTask =
      source.status === 'failed' && requestedIds === undefined;
    const executionSource = retryWholeFailedTask
      ? await this.repository.getExecutionTask(taskId)
      : null;
    if (retryWholeFailedTask && !executionSource) {
      throw new NotFoundException({
        code: 'STORAGE_INTEGRITY_TASK_NOT_FOUND',
        message: 'Storage integrity task was not found',
      });
    }
    if (
      executionSource?.retryResultIds.length &&
      !executionSource.retryOfTaskId
    ) {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_RETRY_SOURCE_INVALID',
        message: 'Integrity task retry source is invalid',
      });
    }
    const results = retryWholeFailedTask
      ? []
      : await this.repository.getRetryableResults(taskId, requestedIds);
    if (
      !retryWholeFailedTask &&
      (results.length === 0 ||
        (requestedIds && results.length !== requestedIds.length))
    ) {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_RETRY_RESULTS_UNAVAILABLE',
        message:
          'Selected results are not retryable or do not belong to this task',
      });
    }
    const replaySelectedResults = Boolean(
      retryWholeFailedTask && executionSource?.retryResultIds.length,
    );
    const task = await this.prisma.$transaction(async (tx) => {
      const persisted = await this.repository.createOrReuseTask(
        {
          actorUserId,
          bandwidthLimitBytesPerSecond:
            source.config.bandwidthLimitBytesPerSecond,
          batchSize: source.config.batchSize,
          concurrency: source.config.concurrency,
          maxAttempts: source.config.maxAttempts,
          mode: source.mode,
          retryOfTaskId: replaySelectedResults
            ? executionSource!.retryOfTaskId
            : source.id,
          retryResultIds: replaySelectedResults
            ? executionSource!.retryResultIds
            : results.map((result) => result.id),
          scope: source.scope,
          ...(executionSource
            ? {
                snapshotAt: executionSource.snapshotAt,
                targetChecksumAlgorithm:
                  executionSource.targetChecksumAlgorithm,
                targetChecksumValue: executionSource.targetChecksumValue,
                targetExpectedSizeBytes:
                  executionSource.targetExpectedSizeBytes,
                targetObjectKey: executionSource.targetObjectKey,
              }
            : {}),
          target: source.target ?? undefined,
          workspaceId: source.workspaceId ?? undefined,
        },
        tx,
      );
      if (persisted.created) {
        await recordStorageIntegrityAudit(tx, {
          action: 'system.storage_integrity_retry_started',
          actorUserId,
          auditMetadata,
          mode: persisted.task.mode,
          result: 'success',
          scope: persisted.task.scope,
          taskId: persisted.task.id,
          workspaceId: persisted.task.workspaceId,
        });
      }
      return persisted.task;
    });
    this.runner.kick();
    return task;
  }

  async getSummary(scope: 'all' | 'workspace', workspaceId?: string) {
    const normalizedWorkspaceId = await this.validateScope(scope, workspaceId);
    return this.repository.getSummary(scope, normalizedWorkspaceId);
  }

  async listTargets(input: {
    limit: number;
    offset: number;
    query?: string;
    workspaceId: string;
  }) {
    const workspaceId = await this.validateScope(
      'workspace',
      input.workspaceId,
    );
    return this.repository.listTargets({ ...input, workspaceId: workspaceId! });
  }

  async listTargetVersions(nodeId: string, workspaceId: string) {
    const normalizedWorkspaceId = await this.validateScope(
      'workspace',
      workspaceId,
    );
    const versions = await this.repository.listTargetVersions(
      nodeId.trim(),
      normalizedWorkspaceId!,
    );
    if (!versions) {
      throw new NotFoundException({
        code: 'STORAGE_INTEGRITY_TARGET_NOT_FOUND',
        message: 'Storage integrity target was not found',
      });
    }
    return versions;
  }

  private async validateCreateInput(input: CreateStorageIntegrityTaskDto) {
    const workspaceId = input.workspaceId?.trim() || undefined;
    await this.validateScope(input.scope, workspaceId);
    const nodeId = input.target?.nodeId?.trim() || undefined;
    const versionId = input.target?.versionId?.trim() || undefined;
    if (input.target && !nodeId && !versionId) {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_TARGET_INVALID',
        message: 'Target must specify nodeId or versionId',
      });
    }
    if ((nodeId || versionId) && input.scope !== 'workspace') {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_TARGET_SCOPE_INVALID',
        message: 'Single-target integrity checks must use workspace scope',
      });
    }
    if (nodeId || versionId) {
      const valid = versionId
        ? await this.prisma.fileVersion.findFirst({
            where: {
              id: versionId,
              ...(nodeId ? { nodeId } : {}),
              node: { workspaceId },
            },
            select: {
              checksumAlgorithm: true,
              checksumValue: true,
              id: true,
              nodeId: true,
              objectKey: true,
              sizeBytes: true,
            },
          })
        : await this.prisma.fileNode.findFirst({
            where: { id: nodeId, workspaceId },
            select: {
              checksumAlgorithm: true,
              checksumValue: true,
              id: true,
              objectKey: true,
              sizeBytes: true,
            },
          });
      if (!valid) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_TARGET_NOT_FOUND',
          message: 'Target does not belong to the specified workspace',
        });
      }
      if (!valid.objectKey) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_TARGET_MISSING_OBJECT',
          message: 'Target does not have a verifiable stored object',
        });
      }
      if (valid.sizeBytes === null) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_TARGET_SIZE_INVALID',
          message: 'Target is missing a valid file size',
        });
      }
      const targetExpectedSizeBytes = Number(valid.sizeBytes);
      if (
        !Number.isSafeInteger(targetExpectedSizeBytes) ||
        targetExpectedSizeBytes < 0
      ) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_TARGET_SIZE_INVALID',
          message: 'File size exceeds the supported range for integrity tasks',
        });
      }
      if (input.mode === 'verify' && !valid.checksumValue) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_TARGET_MISSING_CHECKSUM',
          message: 'Target has no recorded checksum yet; run backfill first',
        });
      }
      if (input.mode === 'backfill' && valid.checksumValue) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_TARGET_CHECKSUM_EXISTS',
          message: 'Target already has a checksum; use verify mode instead',
        });
      }
      const canonicalNodeId =
        versionId && 'nodeId' in valid && typeof valid.nodeId === 'string'
          ? valid.nodeId
          : nodeId;
      return {
        ...input,
        bandwidthLimitBytesPerSecond:
          input.bandwidthLimitBytesPerSecond == null
            ? null
            : Math.trunc(input.bandwidthLimitBytesPerSecond),
        target: { nodeId: canonicalNodeId, versionId },
        targetChecksumAlgorithm: valid.checksumAlgorithm,
        targetChecksumValue: valid.checksumValue,
        targetExpectedSizeBytes,
        targetObjectKey: valid.objectKey,
        workspaceId,
      };
    }
    return {
      ...input,
      bandwidthLimitBytesPerSecond:
        input.bandwidthLimitBytesPerSecond == null
          ? null
          : Math.trunc(input.bandwidthLimitBytesPerSecond),
      target: nodeId || versionId ? { nodeId, versionId } : undefined,
      workspaceId,
    };
  }

  private async validateScope(
    scope: 'all' | 'workspace',
    workspaceId?: string,
  ) {
    const normalizedWorkspaceId = workspaceId?.trim();
    if (scope === 'all') {
      if (normalizedWorkspaceId) {
        throw new BadRequestException({
          code: 'STORAGE_INTEGRITY_SCOPE_INVALID',
          message: 'workspaceId cannot be specified when scope is all',
        });
      }
      return undefined;
    }
    if (!normalizedWorkspaceId) {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_SCOPE_INVALID',
        message: 'workspaceId is required when scope is workspace',
      });
    }
    if (!(await this.repository.workspaceExists(normalizedWorkspaceId))) {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_WORKSPACE_NOT_FOUND',
        message: 'Specified workspace does not exist',
      });
    }
    return normalizedWorkspaceId;
  }

  private async requireTask(taskId: string) {
    const task = await this.repository.getTask(taskId.trim());
    if (!task) {
      throw new NotFoundException({
        code: 'STORAGE_INTEGRITY_TASK_NOT_FOUND',
        message: 'Storage integrity task was not found',
      });
    }
    return task;
  }
}
