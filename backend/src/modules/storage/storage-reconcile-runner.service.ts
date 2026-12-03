import { ConflictException, Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { createAuditEvent } from '../logs/audit-events';
import type { BlobReconcileTaskResponse } from './storage-reconcile.dto';
import {
  blobReconcileTaskStaleMs,
  StorageReconcileRepository,
  uploadCompletionClaimLeaseMs,
} from './storage-reconcile.repository';
import {
  isTransferObjectReferenceProtected,
  isUploadSessionStagingCleanupProtected,
} from './storage-reconcile-policy';
import {
  type ListedStorageObject,
  StorageObjectService,
} from './storage-object.service';
import { getWorkspaceObjectPrefixes } from './storage-object-keys';
import { StorageSettingsUsageService } from './storage-settings-usage.service';

const minimumOrphanGraceMinutes = 15;

@Injectable()
export class StorageReconcileRunner {
  private reconcileInFlight = false;

  constructor(
    private readonly reconcileRepository: StorageReconcileRepository,
    private readonly objectStorage: StorageObjectService,
    private readonly settingsUsage: StorageSettingsUsageService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  async reconcileObjects(
    input: {
      cleanup?: boolean;
      staleUploadMinutes?: number;
      workspaceId?: string;
    },
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    if (this.reconcileInFlight) {
      throw new ConflictException('Storage reconciliation is already running');
    }
    this.reconcileInFlight = true;
    try {
      return await this.runReconcileObjects(input, actorUserId, auditMetadata);
    } finally {
      this.reconcileInFlight = false;
    }
  }

  private async runReconcileObjects(
    input: {
      cleanup?: boolean;
      staleUploadMinutes?: number;
      workspaceId?: string;
    },
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const taskStartedAt = new Date();
    const startedAt = taskStartedAt.toISOString();
    const cleanup = Boolean(input.cleanup);
    const staleUploadMinutes = Math.min(
      Math.max(Math.trunc(input.staleUploadMinutes ?? 60), 1),
      10080,
    );
    const workspaceId = input.workspaceId?.trim() || undefined;
    await this.reconcileRepository.recoverStaleRunningTasks(
      new Date(taskStartedAt.getTime() - blobReconcileTaskStaleMs),
      taskStartedAt,
    );
    const task = await this.reconcileRepository.createTask({
      actorUserId,
      cleanup,
      staleUploadMinutes,
      startedAt,
      status: 'running',
      workspaceId: workspaceId ?? null,
    });
    let results: Pick<
      BlobReconcileTaskResponse,
      | 'deletedObjects'
      | 'missingObjects'
      | 'orphanObjects'
      | 'staleUploads'
      | 'summary'
    > = {
      deletedObjects: [],
      missingObjects: [],
      orphanObjects: [],
      staleUploads: [],
      summary: {
        deletedObjects: 0,
        missingObjects: 0,
        orphanObjects: 0,
        referencedObjects: 0,
        staleUploads: 0,
        storageObjects: 0,
      },
    };

    try {
      const scanNow = new Date();
      const staleBefore = new Date(
        scanNow.getTime() - staleUploadMinutes * 60 * 1000,
      );
      const protectionWindow = {
        completionClaimStaleBefore: new Date(
          scanNow.getTime() - uploadCompletionClaimLeaseMs,
        ),
        now: scanNow,
        staleBefore,
      };
      const storageMode =
        typeof this.settingsUsage.getStorageMode === 'function'
          ? await this.settingsUsage.getStorageMode()
          : (await this.settingsUsage.distributedStorageEnabled())
            ? 'object'
            : 'local';
      const [
        allFileReferences,
        allTransferReferences,
        uploadSessionCleanupReferences,
      ] = await Promise.all([
        this.reconcileRepository.listFileObjectReferences(
          workspaceId,
          protectionWindow,
        ),
        this.reconcileRepository.listUploadTransferObjectReferences(
          workspaceId,
        ),
        this.reconcileRepository.listUploadSessionCleanupReferences(
          workspaceId,
        ),
      ]);

      const hasLocalReferences =
        allFileReferences.some((r) => r.objectKey.startsWith('local/')) ||
        allTransferReferences.some((r) => r.objectKey.startsWith('local/'));
      const hasObjectReferences =
        allFileReferences.some((r) => !r.objectKey.startsWith('local/')) ||
        allTransferReferences.some((r) => !r.objectKey.startsWith('local/'));
      const objectStorageConfigured = await this.isObjectStorageConfigured();
      const scanLocal =
        storageMode === 'local' ||
        storageMode === 'hybrid' ||
        hasLocalReferences;
      const scanObject =
        storageMode === 'object' ||
        storageMode === 'hybrid' ||
        (hasObjectReferences && objectStorageConfigured);
      const matchesScannedBackend = (objectKey: string) =>
        objectKey.startsWith('local/') ? scanLocal : scanObject;

      const storageObjects = await this.listObjectsForScan({
        scanLocal,
        scanObject,
        storageMode,
        workspaceId,
      });

      const orphanGraceMinutes = Math.max(
        staleUploadMinutes,
        minimumOrphanGraceMinutes,
      );
      const orphanBefore = new Date(
        scanNow.getTime() - orphanGraceMinutes * 60 * 1000,
      );
      const fileReferences = allFileReferences.filter((reference) =>
        matchesScannedBackend(reference.objectKey),
      );
      const otherBackendReferencedKeys = new Set(
        allFileReferences
          .filter((reference) => !matchesScannedBackend(reference.objectKey))
          .map((reference) => reference.objectKey),
      );
      const transferReferences = allTransferReferences.filter((reference) =>
        matchesScannedBackend(reference.objectKey),
      );

      const fileReferenceByObjectKey = new Map(
        fileReferences.map((reference) => [reference.objectKey, reference]),
      );
      const referencedObjectKeys = new Set(fileReferenceByObjectKey.keys());
      const storageObjectKeys = new Set(storageObjects.map((item) => item.key));
      const protectedUploadObjectKeys = new Set<string>();
      const cleanupEligibleUploadReferences = transferReferences.filter(
        (reference) =>
          !isTransferObjectReferenceProtected(reference, protectionWindow),
      );
      const cleanupEligibleUploadSessions =
        uploadSessionCleanupReferences.filter(
          (reference) =>
            (!reference.objectKey ||
              matchesScannedBackend(reference.objectKey)) &&
            !isUploadSessionStagingCleanupProtected(
              reference,
              protectionWindow,
            ),
        );
      const staleUploadReferences = cleanupEligibleUploadReferences.filter(
        (reference) => !referencedObjectKeys.has(reference.objectKey),
      );
      const staleUploadTransferIds = new Set(
        staleUploadReferences.map((reference) => reference.transferId),
      );
      const staleUploads = staleUploadReferences.map((reference) => ({
        objectKey: reference.objectKey,
        transferId: reference.transferId,
        workspaceId: reference.workspaceId,
        reason: 'stale-upload' as const,
      }));

      transferReferences.forEach((reference) => {
        const stale = staleUploadTransferIds.has(reference.transferId);
        if (!stale && !referencedObjectKeys.has(reference.objectKey)) {
          protectedUploadObjectKeys.add(reference.objectKey);
        }
      });

      const missingObjects = fileReferences
        .filter((reference) => !storageObjectKeys.has(reference.objectKey))
        .map((reference) => ({
          objectKey: reference.objectKey,
          nodeId: reference.nodeId,
          workspaceId: reference.workspaceId,
          reason: 'missing-object' as const,
        }));
      const orphanObjects = storageObjects
        .filter(
          (item) =>
            !referencedObjectKeys.has(item.key) &&
            !protectedUploadObjectKeys.has(item.key) &&
            (item.lastModified === null ||
              item.lastModified.getTime() <= orphanBefore.getTime()),
        )
        .map((item) => ({
          objectKey: item.key,
          workspaceId,
          reason: 'orphan-object' as const,
        }));

      const cleanupCandidates = [
        ...new Set([
          ...orphanObjects.map((issue) => issue.objectKey),
          ...staleUploads
            .filter((issue) => storageObjectKeys.has(issue.objectKey))
            .map((issue) => issue.objectKey),
        ]),
      ].filter((objectKey) => !protectedUploadObjectKeys.has(objectKey));
      const deletedObjects: string[] = [];
      results = {
        deletedObjects,
        missingObjects,
        orphanObjects,
        staleUploads,
        summary: {
          referencedObjects: referencedObjectKeys.size,
          storageObjects: storageObjects.length,
          missingObjects: missingObjects.length,
          orphanObjects: orphanObjects.length,
          staleUploads: staleUploads.length,
          deletedObjects: 0,
          ...(otherBackendReferencedKeys.size > 0
            ? {
                otherBackendReferencedObjects: otherBackendReferencedKeys.size,
              }
            : {}),
        },
      };
      if (cleanup) {
        for (const objectKey of cleanupCandidates) {
          const deleteCheckNow = new Date();
          const isProtected =
            await this.reconcileRepository.isObjectKeyProtected({
              completionClaimStaleBefore: new Date(
                deleteCheckNow.getTime() - uploadCompletionClaimLeaseMs,
              ),
              now: deleteCheckNow,
              objectKey,
              staleBefore: new Date(
                deleteCheckNow.getTime() - staleUploadMinutes * 60 * 1000,
              ),
            });
          if (isProtected) continue;
          await this.objectStorage.deleteObject(objectKey);
          deletedObjects.push(objectKey);
          results.summary.deletedObjects = deletedObjects.length;
        }
        const cleanedUploadSessionIds = new Set<string>();
        for (const reference of cleanupEligibleUploadSessions) {
          if (cleanedUploadSessionIds.has(reference.uploadSessionId)) {
            continue;
          }
          const cleanupCheckNow = new Date();
          const cleanupProtected = await this.reconcileRepository
            .isUploadSessionCleanupProtected({
              completionClaimStaleBefore: new Date(
                cleanupCheckNow.getTime() - uploadCompletionClaimLeaseMs,
              ),
              now: cleanupCheckNow,
              staleBefore: new Date(
                cleanupCheckNow.getTime() - staleUploadMinutes * 60 * 1000,
              ),
              transferId: reference.transferId,
              uploadSessionId: reference.uploadSessionId,
            })
            .catch(() => true);
          if (cleanupProtected) continue;
          cleanedUploadSessionIds.add(reference.uploadSessionId);
          if (
            reference.multipartUploadId &&
            reference.storageFinalizedAt === null
          ) {
            await this.objectStorage
              .abortMultipartUpload({
                objectKey: reference.objectKey,
                uploadId: reference.multipartUploadId,
              })
              .catch((abortError: unknown) => {
                const name = abortError instanceof Error ? abortError.name : '';
                const status =
                  typeof (
                    abortError as {
                      $metadata?: { httpStatusCode?: number };
                    }
                  )?.$metadata?.httpStatusCode === 'number'
                    ? (
                        abortError as {
                          $metadata?: { httpStatusCode?: number };
                        }
                      ).$metadata?.httpStatusCode
                    : undefined;
                if (name === 'NoSuchUpload' || status === 404) {
                  return undefined;
                }
                throw abortError;
              });
            await this.reconcileRepository
              .markUploadSessionMultipartCleaned?.(reference.uploadSessionId)
              .catch(() => undefined);
          } else {
            await this.objectStorage
              .deleteUploadSessionParts(reference.uploadSessionId)
              .catch(() => undefined);
            await this.reconcileRepository
              .markUploadSessionMultipartCleaned?.(reference.uploadSessionId)
              .catch(() => undefined);
          }
        }
      }

      const finishedAt = new Date().toISOString();
      const completedTask = await this.reconcileRepository.updateTask(task.id, {
        ...results,
        failureCode: null,
        finishedAt,
        status: 'completed',
      });
      await this.recordAudit(
        'system.storage_reconcile_completed',
        workspaceId ?? 'storage',
        {
          ...(auditMetadata ?? {}),
          actorUserId,
          cleanup,
          deletedObjects: results.summary.deletedObjects,
          missingObjects: results.summary.missingObjects,
          orphanObjects: results.summary.orphanObjects,
          result: 'success',
          staleUploads: results.summary.staleUploads,
          taskId: task.id,
        },
        workspaceId ?? null,
      );
      return completedTask;
    } catch (error) {
      await this.reconcileRepository
        .updateTask(task.id, {
          ...results,
          failureCode: 'STORAGE_RECONCILE_FAILED',
          finishedAt: new Date().toISOString(),
          status: 'failed',
        })
        .catch(() => undefined);
      throw error;
    }
  }

  listReconcileTasks(limit?: number) {
    return this.reconcileRepository.listTasks(limit);
  }

  private async listObjectsForPrefixes(
    prefixes: string[],
  ): Promise<ListedStorageObject[]> {
    const fetchForPrefix = async (
      prefix?: string,
    ): Promise<ListedStorageObject[]> => {
      if (typeof this.objectStorage.listObjects === 'function') {
        return this.objectStorage.listObjects(prefix);
      }
      const keys = await this.objectStorage.listObjectKeys(prefix);
      return keys.map((key) => ({ key, lastModified: null }));
    };
    if (prefixes.length === 0) return fetchForPrefix();
    const lists = await Promise.all(
      prefixes.map((prefix) => fetchForPrefix(prefix)),
    );
    const byKey = new Map<string, ListedStorageObject>();
    for (const item of lists.flat()) {
      const existing = byKey.get(item.key);
      if (
        !existing ||
        (item.lastModified !== null &&
          (existing.lastModified === null ||
            item.lastModified.getTime() > existing.lastModified.getTime()))
      ) {
        byKey.set(item.key, item);
      }
    }
    return [...byKey.values()];
  }

  private async recordAudit(
    action: string,
    target: string,
    metadata: Record<string, unknown>,
    workspaceId: string | null,
  ) {
    if (
      !this.prisma?.auditEvent ||
      typeof this.prisma.auditEvent.create !== 'function'
    ) {
      return;
    }
    try {
      const event = createAuditEvent({
        action,
        actor:
          typeof metadata.actorUserId === 'string' &&
          metadata.actorUserId.trim()
            ? 'account'
            : 'system',
        target,
        workspaceId,
        metadata,
      });
      await this.prisma.auditEvent.create({
        data: {
          id: event.id,
          action: event.action,
          actor: event.actor,
          target: event.target,
          workspaceId: event.workspaceId,
          shareToken: event.shareToken,
          nodeId: event.nodeId,
          metadata: event.metadata as Prisma.InputJsonValue,
        },
      });
    } catch {
      return;
    }
  }

  private async isObjectStorageConfigured() {
    if (
      typeof this.settingsUsage.getResolvedSettings !== 'function' ||
      typeof this.settingsUsage.isConfigured !== 'function'
    ) {
      return this.settingsUsage.distributedStorageEnabled();
    }
    const resolved = await this.settingsUsage.getResolvedSettings();
    return this.settingsUsage.isConfigured(resolved);
  }

  private async listObjectsForScan(input: {
    scanLocal: boolean;
    scanObject: boolean;
    storageMode: 'local' | 'object' | 'hybrid';
    workspaceId?: string;
  }): Promise<ListedStorageObject[]> {
    if (input.workspaceId) {
      const prefixes = [
        ...(input.scanLocal
          ? getWorkspaceObjectPrefixes({
              distributedStorage: false,
              workspaceId: input.workspaceId,
            })
          : []),
        ...(input.scanObject
          ? getWorkspaceObjectPrefixes({
              distributedStorage: true,
              workspaceId: input.workspaceId,
            })
          : []),
      ];
      return this.listObjectsForPrefixes(prefixes);
    }

    if (
      (input.storageMode === 'local' && input.scanLocal && !input.scanObject) ||
      (input.storageMode === 'object' &&
        !input.scanLocal &&
        input.scanObject) ||
      (input.storageMode === 'hybrid' && input.scanLocal && input.scanObject)
    ) {
      return this.listObjectsForPrefixes([]);
    }

    const lists: ListedStorageObject[][] = [];
    if (input.storageMode === 'object') {
      lists.push(await this.listObjectsForPrefixes([]));
      if (input.scanLocal) {
        lists.push(await this.listObjectsForPrefixes(['local/']));
      }
    } else if (input.storageMode === 'local') {
      lists.push(await this.listObjectsForPrefixes([]));
      if (input.scanObject) {
        lists.push(await this.objectStorage.listBackendObjects('object'));
      }
    } else {
      lists.push(await this.listObjectsForPrefixes([]));
    }
    const byKey = new Map<string, ListedStorageObject>();
    for (const item of lists.flat()) {
      const existing = byKey.get(item.key);
      if (
        !existing ||
        (item.lastModified !== null &&
          (existing.lastModified === null ||
            item.lastModified.getTime() > existing.lastModified.getTime()))
      ) {
        byKey.set(item.key, item);
      }
    }
    return [...byKey.values()];
  }
}
