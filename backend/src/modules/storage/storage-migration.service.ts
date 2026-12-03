import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CreateStorageMigrationTaskDto,
  RetryStorageMigrationTaskDto,
  type StorageMigrationResultStatus,
} from './storage-migration.dto';
import { StorageMigrationRepository } from './storage-migration.repository';
import { StorageMigrationRunner } from './storage-migration-runner.service';
import { StorageSettingsUsageService } from './storage-settings-usage.service';

@Injectable()
export class StorageMigrationService {
  constructor(
    private readonly repository: StorageMigrationRepository,
    private readonly runner: StorageMigrationRunner,
    private readonly settingsUsage: StorageSettingsUsageService,
  ) {}

  async createTask(
    dto: CreateStorageMigrationTaskDto,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const workspaceId = dto.workspaceId?.trim() || null;
    if (workspaceId && !(await this.repository.workspaceExists(workspaceId))) {
      throw new NotFoundException('Workspace was not found');
    }

    const settings = await this.settingsUsage.getResolvedSettings();
    if (!this.settingsUsage.isConfigured(settings)) {
      throw new ServiceUnavailableException(
        'Object storage must be configured before starting a storage migration task',
      );
    }

    const task = await this.repository.createTask(
      {
        actorUserId,
        batchSize: dto.batchSize ?? 50,
        concurrency: dto.concurrency ?? 2,
        deleteSource: Boolean(dto.deleteSource),
        dryRun: Boolean(dto.dryRun),
        mode: dto.mode,
        thresholdBytes:
          dto.mode === 'rebalance-hybrid'
            ? settings.hybridObjectThresholdBytes
            : null,
        workspaceId,
      },
      auditMetadata,
    );
    this.runner.kick();
    return task;
  }

  listTasks(input: { limit?: number; offset?: number; workspaceId?: string }) {
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? 20), 1), 100);
    const offset = Math.max(Math.trunc(input.offset ?? 0), 0);
    return this.repository.listTasks({
      limit,
      offset,
      workspaceId: input.workspaceId?.trim() || undefined,
    });
  }

  async getTask(taskId: string) {
    const task = await this.repository.getTask(taskId);
    if (!task) {
      throw new NotFoundException('Storage migration task was not found');
    }
    return task;
  }

  async listResults(
    taskId: string,
    input: {
      limit?: number;
      offset?: number;
      status?: StorageMigrationResultStatus;
    } = {},
  ) {
    await this.getTask(taskId);
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 200);
    const offset = Math.max(Math.trunc(input.offset ?? 0), 0);
    return this.repository.listResults({
      limit,
      offset,
      status: input.status,
      taskId,
    });
  }

  async cancelTask(
    taskId: string,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const existing = await this.getTask(taskId);
    if (existing.status !== 'queued' && existing.status !== 'running') {
      throw new BadRequestException({
        code: 'STORAGE_MIGRATION_NOT_CANCELLABLE',
        message: 'Only queued or running migration tasks can be canceled',
      });
    }
    const canceled = await this.repository.cancelTask(
      taskId,
      actorUserId,
      auditMetadata,
    );
    if (!canceled) {
      throw new BadRequestException({
        code: 'STORAGE_MIGRATION_NOT_CANCELLABLE',
        message: 'Storage migration task is no longer running',
      });
    }
    this.runner.abortTask(taskId);
    return canceled;
  }

  async retryTask(
    taskId: string,
    dto: RetryStorageMigrationTaskDto,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const sourceTask = await this.getTask(taskId);
    if (sourceTask.status === 'queued' || sourceTask.status === 'running') {
      throw new BadRequestException({
        code: 'STORAGE_MIGRATION_TASK_ACTIVE',
        message: 'Cannot retry a storage migration task that is still active',
      });
    }

    const settings = await this.settingsUsage.getResolvedSettings();
    if (!this.settingsUsage.isConfigured(settings)) {
      throw new ServiceUnavailableException(
        'Object storage must be configured before retrying a storage migration task',
      );
    }

    const retryable = await this.repository.getRetryableResults(
      taskId,
      dto.resultIds,
    );
    if (retryable.length === 0) {
      throw new BadRequestException({
        code: 'STORAGE_MIGRATION_NO_FAILED_ITEMS',
        message: 'This migration task has no failed items to retry',
      });
    }

    const retryTask = await this.repository.createTask(
      {
        actorUserId,
        batchSize: sourceTask.batchSize,
        concurrency: sourceTask.concurrency,
        deleteSource: sourceTask.deleteSource,
        dryRun: sourceTask.dryRun,
        mode: sourceTask.mode,
        retryOfTaskId: sourceTask.id,
        retryResultIds: retryable.map((item) => item.id),
        thresholdBytes: sourceTask.thresholdBytes,
        workspaceId: sourceTask.workspaceId,
      },
      auditMetadata,
    );
    this.runner.kick();
    return retryTask;
  }
}
