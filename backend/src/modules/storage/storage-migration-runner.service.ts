import { HeadBucketCommand } from '@aws-sdk/client-s3';
import {
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { createFileObjectKey } from './storage-object-keys';
import { StorageObjectService } from './storage-object.service';
import { StoragePoliciesService } from './storage-policies.service';
import {
  StorageReconcileRepository,
  uploadCompletionClaimLeaseMs,
} from './storage-reconcile.repository';
import { StorageSettingsUsageService } from './storage-settings-usage.service';
import {
  StorageMigrationRepository,
  type StorageMigrationCursor,
  type StorageMigrationExecutionTask,
  type StorageMigrationTargetReference,
} from './storage-migration.repository';

const leaseDurationMs = 90_000;
const leaseHeartbeatMs = 20_000;
const scanIntervalMs = 30_000;
const defaultStaleUploadMinutes = 60;

class MigrationLeaseLostError extends Error {}

class MigrationPreflightError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class StorageMigrationRunner implements OnModuleInit, OnModuleDestroy {
  private readonly leaseOwner = `migration_${randomBytes(12).toString('base64url')}`;
  private readonly activeControllers = new Set<AbortController>();
  private readonly activeTaskControllers = new Map<string, AbortController>();
  private readonly canceledTaskIds = new Set<string>();
  private currentLoop: Promise<void> | null = null;
  private destroyed = false;
  private requested = false;
  private scanTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly repository: StorageMigrationRepository,
    private readonly objectStorage: StorageObjectService,
    private readonly settingsUsage: StorageSettingsUsageService,
    private readonly reconcileRepository: StorageReconcileRepository,
    @Optional() private readonly policiesService?: StoragePoliciesService,
  ) {}

  onModuleInit() {
    this.kick();
    this.scanTimer = setInterval(() => this.kick(), scanIntervalMs);
    this.scanTimer.unref();
  }

  async onModuleDestroy() {
    this.destroyed = true;
    if (this.scanTimer) clearInterval(this.scanTimer);
    this.activeControllers.forEach((controller) => controller.abort());
    await this.currentLoop?.catch(() => undefined);
  }

  kick() {
    if (this.destroyed) return;
    this.requested = true;
    if (this.currentLoop) return;
    this.currentLoop = this.runClaimLoop()
      .catch(() => undefined)
      .finally(() => {
        this.currentLoop = null;
        if (this.requested && !this.destroyed) this.kick();
      });
  }

  abortTask(taskId: string) {
    this.canceledTaskIds.add(taskId);
    this.activeTaskControllers.get(taskId)?.abort();
  }

  async waitForIdle() {
    while (this.currentLoop) await this.currentLoop;
  }

  private async runClaimLoop() {
    while (!this.destroyed) {
      this.requested = false;
      const now = new Date();
      const task = await this.repository.claimNextTask({
        leaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
        leaseOwner: this.leaseOwner,
        now,
      });
      if (task) {
        await this.runTask(task);
        continue;
      }
      if (!this.requested) return;
    }
  }

  private async runTask(task: StorageMigrationExecutionTask) {
    const controller = new AbortController();
    this.activeControllers.add(controller);
    this.activeTaskControllers.set(task.id, controller);
    let leaseLost = false;
    let total = task.targetCount ?? task.progress.total;

    const heartbeat = setInterval(() => {
      void this.repository
        .renewLease(
          task.id,
          this.leaseOwner,
          new Date(Date.now() + leaseDurationMs),
        )
        .then((renewed) => {
          if (!renewed) {
            leaseLost = true;
            controller.abort();
          }
        })
        .catch(() => {
          leaseLost = true;
          controller.abort();
        });
    }, leaseHeartbeatMs);
    heartbeat.unref();

    try {
      await this.runPreflightChecks(task);

      if (task.targetCount === null) {
        const countedTargets = await this.repository.countTargets(task);
        const initializedTotal = await this.repository.initializeTargetCount(
          task.id,
          this.leaseOwner,
          countedTargets,
        );
        if (initializedTotal === null) throw new MigrationLeaseLostError();
        total = initializedTotal;
      }

      let cursor: StorageMigrationCursor = await this.repository.getTaskCursor(
        task.id,
      );
      let progress = await this.repository.getProgressFromResults(
        task.id,
        total,
      );

      while (!this.destroyed) {
        if (leaseLost || controller.signal.aborted) {
          throw new MigrationLeaseLostError();
        }
        const references = await this.repository.listTargetBatch(task, cursor);
        if (references.length === 0) break;

        await this.processBatch(task, references, controller);
        progress = await this.repository.getProgressFromResults(task.id, total);
        const last = references.at(-1);
        if (!last) break;

        cursor = {
          id:
            last.sourceResultId ??
            last.versionId ??
            last.nodeId ??
            last.targetKey,
          kind: last.sourceResultId
            ? 'retry'
            : last.versionId
              ? 'version'
              : 'node',
        };
        const saved = await this.repository.saveProgress(
          task.id,
          this.leaseOwner,
          progress,
          cursor,
        );
        if (!saved) throw new MigrationLeaseLostError();
      }

      if (this.destroyed) throw new Error('migration runner stopped');
      if (leaseLost || controller.signal.aborted) {
        throw new MigrationLeaseLostError();
      }

      progress = await this.repository.getProgressFromResults(task.id, total);
      progress = {
        ...progress,
        total: Math.max(progress.processed, total),
      };

      const completed = await this.repository.completeTask(
        task.id,
        this.leaseOwner,
        {
          actorUserId: task.actorUserId,
          mode: task.mode,
          progress,
          status: 'completed',
          workspaceId: task.workspaceId,
        },
      );
      if (!completed) throw new MigrationLeaseLostError();
      return completed;
    } catch (error) {
      if (
        this.destroyed ||
        error instanceof MigrationLeaseLostError ||
        this.canceledTaskIds.delete(task.id)
      ) {
        if (this.destroyed) {
          await this.repository
            .requeueOwnedTask(task.id, this.leaseOwner)
            .catch(() => undefined);
        }
        return;
      }

      const failureCode =
        error instanceof MigrationPreflightError
          ? error.code
          : 'STORAGE_MIGRATION_FAILED';
      const failureMessage =
        error instanceof MigrationPreflightError
          ? error.message
          : error instanceof Error && error.message
            ? error.message.slice(0, 300)
            : 'Storage migration task execution failed';
      const progress = await this.repository
        .getProgressFromResults(task.id, total)
        .catch(() => ({ ...task.progress, total }));

      await this.repository
        .completeTask(task.id, this.leaseOwner, {
          actorUserId: task.actorUserId,
          failureCode,
          failureMessage,
          mode: task.mode,
          progress,
          status: 'failed',
          workspaceId: task.workspaceId,
        })
        .catch(() => undefined);
    } finally {
      clearInterval(heartbeat);
      this.activeControllers.delete(controller);
      this.activeTaskControllers.delete(task.id);
      this.canceledTaskIds.delete(task.id);
    }
  }

  private async runPreflightChecks(task: StorageMigrationExecutionTask) {
    if (task.mode === 'policy-to-policy') {
      if (!task.sourcePolicyId || !task.targetPolicyId) {
        throw new MigrationPreflightError(
          'STORAGE_MIGRATION_POLICY_MISSING',
          'Source and target storage policies are required',
        );
      }
      if (this.policiesService) {
        try {
          await this.policiesService.testPolicy({
            policyId: task.sourcePolicyId,
          });
          await this.policiesService.testPolicy({
            policyId: task.targetPolicyId,
          });
        } catch (error) {
          throw new MigrationPreflightError(
            'STORAGE_POLICY_UNREACHABLE',
            error instanceof Error
              ? error.message
              : 'Source or target storage policy is unreachable',
          );
        }
        if (!task.dryRun) {
          const [{ toLocalBytes }, targetRecord] = await Promise.all([
            this.repository.estimateTargetBytes(task),
            this.policiesService.findPolicyRecord(task.targetPolicyId),
          ]);
          if (targetRecord?.providerType === 'local' && toLocalBytes > 0) {
            const localCapacity =
              await this.settingsUsage.getLocalCapacitySnapshot();
            if (
              localCapacity.known &&
              localCapacity.availableBytes !== null &&
              toLocalBytes > localCapacity.availableBytes
            ) {
              throw new MigrationPreflightError(
                'STORAGE_LOCAL_INSUFFICIENT_SPACE',
                `Local filesystem does not have enough free space (${localCapacity.availableBytes} bytes available, ${toLocalBytes} bytes required)`,
              );
            }
          }
        }
      }
      return;
    }

    const settings = await this.settingsUsage.getResolvedSettings();
    if (!this.settingsUsage.isConfigured(settings)) {
      throw new MigrationPreflightError(
        'STORAGE_OBJECT_NOT_CONFIGURED',
        'Object storage must be configured before running storage migration',
      );
    }

    try {
      const bucket = this.settingsUsage.getBucket(settings);
      await this.settingsUsage
        .createClient(settings)
        .send(new HeadBucketCommand({ Bucket: bucket }));
    } catch {
      throw new MigrationPreflightError(
        'STORAGE_OBJECT_UNREACHABLE',
        'Object storage bucket could not be reached during migration preflight',
      );
    }

    if (task.mode === 'object-to-local' || task.mode === 'rebalance-hybrid') {
      try {
        await this.settingsUsage.checkLocalWritable();
      } catch {
        throw new MigrationPreflightError(
          'STORAGE_LOCAL_NOT_WRITABLE',
          'Local storage directory is not writable',
        );
      }

      if (!task.dryRun) {
        const [{ toLocalBytes }, localCapacity] = await Promise.all([
          this.repository.estimateTargetBytes(task),
          this.settingsUsage.getLocalCapacitySnapshot(),
        ]);
        if (
          toLocalBytes > 0 &&
          localCapacity.known &&
          localCapacity.availableBytes !== null &&
          toLocalBytes > localCapacity.availableBytes
        ) {
          throw new MigrationPreflightError(
            'STORAGE_LOCAL_INSUFFICIENT_SPACE',
            `Local filesystem does not have enough free space (${localCapacity.availableBytes} bytes available, ${toLocalBytes} bytes required)`,
          );
        }
      }
    }
  }

  private async processBatch(
    task: StorageMigrationExecutionTask,
    references: StorageMigrationTargetReference[],
    controller: AbortController,
  ) {
    let nextIndex = 0;
    let failed = false;
    let firstError: unknown;

    const worker = async () => {
      while (nextIndex < references.length) {
        if (controller.signal.aborted) {
          throw new MigrationLeaseLostError();
        }
        const reference = references[nextIndex++];
        if (!reference) return;
        await this.migrateTarget(task, reference, controller.signal);
      }
    };

    const workerCount = Math.min(
      Math.max(1, task.concurrency),
      references.length,
    );
    const workers = Array.from({ length: workerCount }, async () => {
      try {
        await worker();
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
        }
        controller.abort();
      }
    });
    await Promise.all(workers);
    if (failed) throw firstError;
  }

  private async migrateTarget(
    task: StorageMigrationExecutionTask,
    reference: StorageMigrationTargetReference,
    signal: AbortSignal,
  ) {
    if (signal.aborted) throw new MigrationLeaseLostError();

    const current = await this.repository.getCurrentTargetState(reference);
    if (!current || current.objectKey !== reference.sourceObjectKey) {
      const saved = await this.repository.saveResult({
        checksumValue: null,
        errorCode: 'target-changed',
        errorMessage: 'File reference changed or was removed before migration',
        leaseOwner: this.leaseOwner,
        processedAt: new Date(),
        reference,
        sizeBytes: reference.sizeBytes,
        sourceDeleted: false,
        status: 'skipped',
        targetObjectKey: null,
        taskId: task.id,
      });
      if (!saved) throw new MigrationLeaseLostError();
      return;
    }

    const alreadyOnDestination =
      task.mode === 'policy-to-policy' && task.targetPolicyId
        ? (current as { storagePolicyId?: string | null }).storagePolicyId ===
          task.targetPolicyId
        : !current.objectKey.startsWith('local/') ===
          reference.destinationIsObject;
    if (alreadyOnDestination) {
      const saved = await this.repository.saveResult({
        checksumValue: current.checksumValue,
        errorCode: 'already-migrated',
        errorMessage: 'Object already resides on the target storage backend',
        leaseOwner: this.leaseOwner,
        processedAt: new Date(),
        reference,
        sizeBytes: current.sizeBytes,
        sourceDeleted: false,
        status: 'skipped',
        targetObjectKey: current.objectKey,
        taskId: task.id,
      });
      if (!saved) throw new MigrationLeaseLostError();
      return;
    }

    if (task.dryRun) {
      try {
        if (task.sourcePolicyId) {
          await this.objectStorage.assertObjectExists(
            reference.sourceObjectKey,
            current.sizeBytes,
            task.sourcePolicyId,
          );
        } else {
          await this.objectStorage.assertObjectExists(
            reference.sourceObjectKey,
            current.sizeBytes,
          );
        }
        const saved = await this.repository.saveResult({
          checksumValue: current.checksumValue,
          errorCode: null,
          errorMessage: null,
          leaseOwner: this.leaseOwner,
          processedAt: new Date(),
          reference,
          sizeBytes: current.sizeBytes,
          sourceDeleted: false,
          status: 'migrated',
          targetObjectKey: null,
          taskId: task.id,
        });
        if (!saved) throw new MigrationLeaseLostError();
      } catch (error) {
        if (signal.aborted) throw new MigrationLeaseLostError();
        const saved = await this.repository.saveResult({
          checksumValue: null,
          errorCode: this.classifyItemErrorCode(error),
          errorMessage: this.safeErrorMessage(error),
          leaseOwner: this.leaseOwner,
          processedAt: new Date(),
          reference,
          sizeBytes: current.sizeBytes,
          sourceDeleted: false,
          status: 'failed',
          targetObjectKey: null,
          taskId: task.id,
        });
        if (!saved) throw new MigrationLeaseLostError();
      }
      return;
    }

    const targetObjectKey = createFileObjectKey({
      distributedStorage: reference.destinationIsObject,
      fileName: reference.fileName,
      spaceScope: reference.spaceScope,
      workspaceId: reference.workspaceId,
    });

    let writtenToDestination = false;
    try {
      const opened = await this.objectStorage.openObjectStream({
        objectKey: reference.sourceObjectKey,
        ...(task.sourcePolicyId ? { policyId: task.sourcePolicyId } : {}),
        signal,
      });
      const written = await this.objectStorage.writeObjectStream({
        contentType: reference.mimeType || opened.contentType,
        expectedSizeBytes: current.sizeBytes,
        objectKey: targetObjectKey,
        ...(task.targetPolicyId ? { policyId: task.targetPolicyId } : {}),
        signal,
        stream: opened.stream,
      });
      writtenToDestination = true;

      if (written.sizeBytes !== current.sizeBytes) {
        await this.safeCleanupTarget(targetObjectKey, task.targetPolicyId);
        const saved = await this.repository.saveResult({
          checksumValue: written.checksumSha256,
          errorCode: 'size-mismatch',
          errorMessage: 'Copied object size does not match recorded file size',
          leaseOwner: this.leaseOwner,
          processedAt: new Date(),
          reference,
          sizeBytes: current.sizeBytes,
          sourceDeleted: false,
          status: 'failed',
          targetObjectKey: null,
          taskId: task.id,
        });
        if (!saved) throw new MigrationLeaseLostError();
        return;
      }

      if (
        current.checksumAlgorithm?.toLowerCase() === 'sha256' &&
        current.checksumValue &&
        current.checksumValue.toLowerCase() !==
          written.checksumSha256.toLowerCase()
      ) {
        await this.safeCleanupTarget(targetObjectKey, task.targetPolicyId);
        const saved = await this.repository.saveResult({
          checksumValue: written.checksumSha256,
          errorCode: 'checksum-mismatch',
          errorMessage:
            'Copied object SHA-256 digest does not match recorded checksum',
          leaseOwner: this.leaseOwner,
          processedAt: new Date(),
          reference,
          sizeBytes: current.sizeBytes,
          sourceDeleted: false,
          status: 'failed',
          targetObjectKey: null,
          taskId: task.id,
        });
        if (!saved) throw new MigrationLeaseLostError();
        return;
      }

      if (task.targetPolicyId) {
        await this.objectStorage.assertObjectExists(
          targetObjectKey,
          current.sizeBytes,
          task.targetPolicyId,
        );
      } else {
        await this.objectStorage.assertObjectExists(
          targetObjectKey,
          current.sizeBytes,
        );
      }

      const verifiedAt = new Date();
      const swapped = await this.repository.swapObjectKeyAtomically({
        checksumSha256: written.checksumSha256,
        nodeId: reference.nodeId,
        sourceObjectKey: reference.sourceObjectKey,
        targetObjectKey,
        ...(task.targetPolicyId ? { targetPolicyId: task.targetPolicyId } : {}),
        verifiedAt,
        versionId: reference.versionId,
      });

      if (!swapped) {
        await this.safeCleanupTarget(targetObjectKey, task.targetPolicyId);
        const saved = await this.repository.saveResult({
          checksumValue: written.checksumSha256,
          errorCode: 'target-changed',
          errorMessage:
            'File content changed concurrently during migration; kept newer object',
          leaseOwner: this.leaseOwner,
          processedAt: new Date(),
          reference,
          sizeBytes: current.sizeBytes,
          sourceDeleted: false,
          status: 'skipped',
          targetObjectKey: null,
          taskId: task.id,
        });
        if (!saved) throw new MigrationLeaseLostError();
        return;
      }

      let sourceDeleted = false;
      if (task.deleteSource) {
        sourceDeleted = await this.tryDeleteUnreferencedSource(
          reference.sourceObjectKey,
          task.sourcePolicyId,
        );
      }

      const saved = await this.repository.saveResult({
        checksumValue: written.checksumSha256,
        errorCode: null,
        errorMessage: null,
        leaseOwner: this.leaseOwner,
        processedAt: verifiedAt,
        reference,
        sizeBytes: written.sizeBytes,
        sourceDeleted,
        status: 'migrated',
        targetObjectKey,
        taskId: task.id,
      });
      if (!saved) throw new MigrationLeaseLostError();
    } catch (error) {
      if (writtenToDestination) {
        await this.safeCleanupTarget(targetObjectKey, task.targetPolicyId);
      }
      if (
        signal.aborted ||
        error instanceof MigrationLeaseLostError ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw new MigrationLeaseLostError();
      }
      const saved = await this.repository.saveResult({
        checksumValue: null,
        errorCode: this.classifyItemErrorCode(error),
        errorMessage: this.safeErrorMessage(error),
        leaseOwner: this.leaseOwner,
        processedAt: new Date(),
        reference,
        sizeBytes: current.sizeBytes,
        sourceDeleted: false,
        status: 'failed',
        targetObjectKey: null,
        taskId: task.id,
      });
      if (!saved) throw new MigrationLeaseLostError();
    }
  }

  private async tryDeleteUnreferencedSource(
    sourceObjectKey: string,
    sourcePolicyId?: string | null,
  ) {
    try {
      const now = new Date();
      const isProtected = await this.reconcileRepository.isObjectKeyProtected({
        completionClaimStaleBefore: new Date(
          now.getTime() - uploadCompletionClaimLeaseMs,
        ),
        now,
        objectKey: sourceObjectKey,
        staleBefore: new Date(
          now.getTime() - defaultStaleUploadMinutes * 60 * 1000,
        ),
      });
      if (isProtected) return false;
      if (sourcePolicyId) {
        await this.objectStorage.deleteObject(sourceObjectKey, sourcePolicyId);
      } else {
        await this.objectStorage.deleteObject(sourceObjectKey);
      }
      return true;
    } catch {
      return false;
    }
  }

  private async safeCleanupTarget(
    targetObjectKey: string,
    targetPolicyId?: string | null,
  ) {
    const deletion = targetPolicyId
      ? this.objectStorage.deleteObject(targetObjectKey, targetPolicyId)
      : this.objectStorage.deleteObject(targetObjectKey);
    await deletion.catch(() => undefined);
  }

  private classifyItemErrorCode(error: unknown) {
    if (error instanceof NotFoundException) return 'missing-object';
    const message = error instanceof Error ? error.message.toLowerCase() : '';
    if (message.includes('not found')) return 'missing-object';
    if (message.includes('size')) return 'size-mismatch';
    return 'transfer-failed';
  }

  private safeErrorMessage(error: unknown) {
    if (error instanceof Error && error.message.trim()) {
      return error.message.trim().slice(0, 300);
    }
    return 'Object migration failed';
  }
}
