import { createHash } from 'crypto';
import { Readable } from 'stream';
import { StorageMigrationRunner } from './storage-migration-runner.service';
import type {
  StorageMigrationExecutionTask,
  StorageMigrationRepository,
  StorageMigrationTargetReference,
} from './storage-migration.repository';
import type { StorageObjectService } from './storage-object.service';
import type { StorageReconcileRepository } from './storage-reconcile.repository';
import type { StorageSettingsUsageService } from './storage-settings-usage.service';

function makeTask(
  overrides: Partial<StorageMigrationExecutionTask> = {},
): StorageMigrationExecutionTask {
  return {
    actorUserId: 'admin-1',
    batchSize: 50,
    concurrency: 2,
    createdAt: new Date(0).toISOString(),
    cursor: {},
    deleteSource: false,
    dryRun: false,
    failureCode: null,
    failureMessage: null,
    finishedAt: null,
    id: 'migtask_1',
    mode: 'local-to-object',
    progress: {
      bytesTransferred: 0,
      failed: 0,
      migrated: 0,
      processed: 0,
      skipped: 0,
      sourcesDeleted: 0,
      total: 0,
    },
    retryOfTaskId: null,
    retryResultIds: [],
    snapshotAt: new Date(0).toISOString(),
    startedAt: new Date(0).toISOString(),
    status: 'running',
    targetCount: null,
    thresholdBytes: null,
    workspaceId: null,
    ...overrides,
  };
}

function makeReference(
  overrides: Partial<StorageMigrationTargetReference> = {},
): StorageMigrationTargetReference {
  return {
    checksumAlgorithm: 'sha256',
    checksumValue: createHash('sha256').update('hello-world').digest('hex'),
    destinationIsObject: true,
    fileName: 'report.txt',
    mimeType: 'text/plain',
    nodeId: 'node-1',
    sizeBytes: 11,
    sourceObjectKey:
      'local/workspaces/workspace-default/spaces/workspace/objects/original/v2/2026/12/aaaaaaaaaaaaaaaa.blob',
    sourceResultId: null,
    spaceScope: 'workspace',
    targetKey: 'node:node-1',
    versionId: null,
    workspaceId: 'workspace-default',
    ...overrides,
  };
}

function createRunnerHarness(input: {
  references?: StorageMigrationTargetReference[];
  task?: StorageMigrationExecutionTask;
  localAvailableBytes?: number;
  swapResult?: boolean;
  isSourceProtected?: boolean;
  writtenChecksum?: string;
}) {
  const task = input.task ?? makeTask();
  const references = input.references ?? [makeReference()];
  const expectedChecksum =
    input.writtenChecksum ??
    createHash('sha256').update('hello-world').digest('hex');

  let claimed = false;
  let batchServed = false;
  const savedResults: Array<Record<string, unknown>> = [];

  const completeTask = jest.fn(
    (_id, _owner, payload: Record<string, unknown>) =>
      Promise.resolve({ ...task, ...payload }),
  );
  const swapObjectKeyAtomically = jest.fn(() =>
    Promise.resolve(input.swapResult ?? true),
  );
  const assertObjectExists = jest.fn(() => Promise.resolve());
  const deleteObject = jest.fn(() => Promise.resolve());
  const openObjectStream = jest.fn(() =>
    Promise.resolve({
      acceptRanges: 'bytes' as const,
      contentLength: 11,
      contentRange: null,
      contentType: 'text/plain',
      etag: '"etag"',
      lastModified: new Date(),
      statusCode: 200 as const,
      stream: Readable.from([Buffer.from('hello-world')]),
    }),
  );
  const writeObjectStream = jest.fn(() =>
    Promise.resolve({
      checksumSha256: expectedChecksum,
      sizeBytes: 11,
    }),
  );
  const isObjectKeyProtected = jest.fn(() =>
    Promise.resolve(input.isSourceProtected ?? false),
  );

  const repository = {
    claimNextTask: jest.fn(() => {
      if (claimed) return Promise.resolve(null);
      claimed = true;
      return Promise.resolve(task);
    }),
    completeTask,
    countTargets: jest.fn(() => Promise.resolve(references.length)),
    estimateTargetBytes: jest.fn(() =>
      Promise.resolve({
        toLocalBytes:
          task.mode === 'object-to-local'
            ? references.reduce((sum, r) => sum + r.sizeBytes, 0)
            : 0,
        toObjectBytes:
          task.mode === 'local-to-object'
            ? references.reduce((sum, r) => sum + r.sizeBytes, 0)
            : 0,
      }),
    ),
    getCurrentTargetState: jest.fn((ref: StorageMigrationTargetReference) =>
      Promise.resolve({
        checksumAlgorithm: ref.checksumAlgorithm,
        checksumValue: ref.checksumValue,
        objectKey: ref.sourceObjectKey,
        sizeBytes: ref.sizeBytes,
      }),
    ),
    getProgressFromResults: jest.fn(() => {
      const migrated = savedResults.filter((r) => r.status === 'migrated');
      const skipped = savedResults.filter((r) => r.status === 'skipped');
      const failed = savedResults.filter((r) => r.status === 'failed');
      return Promise.resolve({
        bytesTransferred: migrated.reduce(
          (sum, r) => sum + Number(r.sizeBytes ?? 0),
          0,
        ),
        failed: failed.length,
        migrated: migrated.length,
        processed: savedResults.length,
        skipped: skipped.length,
        sourcesDeleted: savedResults.filter((r) => r.sourceDeleted === true)
          .length,
        total: references.length,
      });
    }),
    getTaskCursor: jest.fn(() => Promise.resolve({})),
    initializeTargetCount: jest.fn((_id, _owner, count: number) =>
      Promise.resolve(count),
    ),
    listTargetBatch: jest.fn(() => {
      if (batchServed) return Promise.resolve([]);
      batchServed = true;
      return Promise.resolve(references);
    }),
    renewLease: jest.fn(() => Promise.resolve(true)),
    requeueOwnedTask: jest.fn(() => Promise.resolve()),
    saveProgress: jest.fn(() => Promise.resolve(true)),
    saveResult: jest.fn((payload: Record<string, unknown>) => {
      savedResults.push(payload);
      return Promise.resolve(true);
    }),
    swapObjectKeyAtomically,
  } as unknown as StorageMigrationRepository;

  const objectStorage = {
    assertObjectExists,
    deleteObject,
    openObjectStream,
    writeObjectStream,
  } as unknown as StorageObjectService;

  const s3Send = jest.fn(() => Promise.resolve({}));
  const settingsUsage = {
    checkLocalWritable: jest.fn(() => Promise.resolve()),
    createClient: jest.fn(() => ({ send: s3Send })),
    getBucket: jest.fn(() => 'icedr-prod'),
    getLocalCapacitySnapshot: jest.fn(() =>
      Promise.resolve({
        availableBytes: input.localAvailableBytes ?? 1024 * 1024,
        capacityBytes: 2 * 1024 * 1024,
        checkedAt: new Date().toISOString(),
        known: true,
        quotaLimitBytes: 1024 * 1024,
        reason: null,
      }),
    ),
    getResolvedSettings: jest.fn(() =>
      Promise.resolve({
        accessKeyId: 'ak',
        bucket: 'icedr-prod',
        distributedStorageEnabled: true,
        endpoint: 'https://s3.us-east-1.amazonaws.com',
        forcePathStyle: false,
        hybridObjectThresholdBytes: 10 * 1024 * 1024,
        quotaBytes: null,
        region: 'us-east-1',
        secretAccessKey: 'sk',
        storageMode: 'hybrid',
        storagePreset: 'aws',
        updatedAt: new Date().toISOString(),
      }),
    ),
    isConfigured: jest.fn(() => true),
  } as unknown as StorageSettingsUsageService;

  const reconcileRepository = {
    isObjectKeyProtected,
  } as unknown as StorageReconcileRepository;

  const runner = new StorageMigrationRunner(
    repository,
    objectStorage,
    settingsUsage,
    reconcileRepository,
  );

  return {
    assertObjectExists,
    completeTask,
    deleteObject,
    isObjectKeyProtected,
    openObjectStream,
    runner,
    savedResults,
    swapObjectKeyAtomically,
    writeObjectStream,
  };
}

describe('StorageMigrationRunner', () => {
  it('streams local-to-object copy, verifies SHA-256, swaps DB atomically, and deletes unreferenced source when deleteSource=true', async () => {
    const ref = makeReference();
    const {
      completeTask,
      deleteObject,
      isObjectKeyProtected,
      runner,
      savedResults,
      swapObjectKeyAtomically,
      writeObjectStream,
    } = createRunnerHarness({
      isSourceProtected: false,
      references: [ref],
      task: makeTask({ deleteSource: true, mode: 'local-to-object' }),
    });

    runner.kick();
    await runner.waitForIdle();

    expect(writeObjectStream).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedSizeBytes: 11,
        objectKey: expect.stringMatching(
          /^workspaces\/workspace-default\//,
        ) as unknown,
      }),
    );
    expect(swapObjectKeyAtomically).toHaveBeenCalledTimes(1);
    expect(isObjectKeyProtected).toHaveBeenCalledWith(
      expect.objectContaining({ objectKey: ref.sourceObjectKey }),
    );
    expect(deleteObject).toHaveBeenCalledWith(ref.sourceObjectKey);
    expect(savedResults).toHaveLength(1);
    expect(savedResults[0]).toMatchObject({
      sourceDeleted: true,
      status: 'migrated',
    });
    expect(completeTask).toHaveBeenCalledWith(
      'migtask_1',
      expect.any(String),
      expect.objectContaining({ status: 'completed' }),
    );
  });

  it('never deletes a shared source object when another file or version still references it', async () => {
    const ref = makeReference();
    const { deleteObject, runner, savedResults } = createRunnerHarness({
      isSourceProtected: true,
      references: [ref],
      task: makeTask({ deleteSource: true, mode: 'local-to-object' }),
    });

    runner.kick();
    await runner.waitForIdle();

    expect(deleteObject).not.toHaveBeenCalled();
    expect(savedResults[0]).toMatchObject({
      sourceDeleted: false,
      status: 'migrated',
    });
  });

  it('cleans up copied destination and skips item without touching source on concurrent edit conflict', async () => {
    const ref = makeReference();
    const { deleteObject, runner, savedResults } = createRunnerHarness({
      references: [ref],
      swapResult: false,
      task: makeTask({ deleteSource: true, mode: 'local-to-object' }),
    });

    runner.kick();
    await runner.waitForIdle();

    expect(deleteObject).toHaveBeenCalledTimes(1);
    expect(deleteObject).not.toHaveBeenCalledWith(ref.sourceObjectKey);
    expect(savedResults[0]).toMatchObject({
      errorCode: 'target-changed',
      status: 'skipped',
      targetObjectKey: null,
    });
  });

  it('aborts DB swap and deletes copied destination on SHA-256 checksum mismatch', async () => {
    const ref = makeReference();
    const { deleteObject, runner, savedResults, swapObjectKeyAtomically } =
      createRunnerHarness({
        references: [ref],
        task: makeTask({ mode: 'local-to-object' }),
        writtenChecksum: 'deadbeef'.repeat(8),
      });

    runner.kick();
    await runner.waitForIdle();

    expect(swapObjectKeyAtomically).not.toHaveBeenCalled();
    expect(deleteObject).toHaveBeenCalledTimes(1);
    expect(savedResults[0]).toMatchObject({
      errorCode: 'checksum-mismatch',
      status: 'failed',
    });
  });

  it('fails preflight cleanly when local filesystem lacks free space for object-to-local migration', async () => {
    const ref = makeReference({
      destinationIsObject: false,
      sizeBytes: 5 * 1024 * 1024,
      sourceObjectKey:
        'workspaces/workspace-default/spaces/workspace/objects/original/v2/2026/12/bbbbbbbbbbbbbbbb.blob',
    });
    const { completeTask, openObjectStream, runner } = createRunnerHarness({
      localAvailableBytes: 1024,
      references: [ref],
      task: makeTask({ mode: 'object-to-local' }),
    });

    runner.kick();
    await runner.waitForIdle();

    expect(openObjectStream).not.toHaveBeenCalled();
    expect(completeTask).toHaveBeenCalledWith(
      'migtask_1',
      expect.any(String),
      expect.objectContaining({
        failureCode: 'STORAGE_LOCAL_INSUFFICIENT_SPACE',
        status: 'failed',
      }),
    );
  });

  it('verifies sources without copying or mutating DB when dryRun=true', async () => {
    const ref = makeReference();
    const {
      assertObjectExists,
      runner,
      savedResults,
      swapObjectKeyAtomically,
      writeObjectStream,
    } = createRunnerHarness({
      references: [ref],
      task: makeTask({ dryRun: true, mode: 'local-to-object' }),
    });

    runner.kick();
    await runner.waitForIdle();

    expect(assertObjectExists).toHaveBeenCalledWith(ref.sourceObjectKey, 11);
    expect(writeObjectStream).not.toHaveBeenCalled();
    expect(swapObjectKeyAtomically).not.toHaveBeenCalled();
    expect(savedResults[0]).toMatchObject({
      sourceDeleted: false,
      status: 'migrated',
      targetObjectKey: null,
    });
  });
});
