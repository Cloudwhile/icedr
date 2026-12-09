import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../database/prisma.service';
import type { StoragePolicyRecord } from './storage-policies.dto';
import {
  DEFAULT_LOCAL_STORAGE_POLICY_ID,
  type StoragePoliciesRepository,
} from './storage-policies.repository';
import { StoragePoliciesService } from './storage-policies.service';
import type { StorageSettingsUsageService } from './storage-settings-usage.service';

function makePolicy(
  overrides: Partial<StoragePolicyRecord> = {},
): StoragePolicyRecord {
  const now = new Date('2026-12-04T10:00:00.000Z').toISOString();
  return {
    id: DEFAULT_LOCAL_STORAGE_POLICY_ID,
    name: 'Local Default Storage',
    providerType: 'local',
    enabled: true,
    isDefault: true,
    localSubpath: '',
    endpoint: '',
    region: 'us-east-1',
    bucket: '',
    accessKeyId: '',
    secretAccessKey: '',
    forcePathStyle: true,
    quotaBytes: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createPoliciesHarness(initialPolicies?: StoragePolicyRecord[]) {
  const store = new Map<string, StoragePolicyRecord>();
  for (const item of initialPolicies ?? [makePolicy()]) {
    store.set(item.id, item);
  }

  const folders = new Map<
    string,
    {
      id: string;
      name: string;
      parentNodeId: string | null;
      workspaceId: string;
      kind: 'folder' | 'doc';
      archivedAt: Date | null;
      mountedStoragePolicyId: string | null;
      updatedAt: Date;
    }
  >();

  const workspaces = new Map<
    string,
    { id: string; storagePolicyId: string | null }
  >([
    ['workspace-default', { id: 'workspace-default', storagePolicyId: null }],
  ]);

  const prisma = {
    fileNode: {
      groupBy: jest.fn(() => Promise.resolve([])),
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(folders.get(where.id) ?? null),
      ),
      findMany: jest.fn(() =>
        Promise.resolve(
          [...folders.values()].filter(
            (item) => !item.archivedAt && item.kind === 'folder',
          ),
        ),
      ),
      findFirst: jest.fn(() => Promise.resolve(null)),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: { mountedStoragePolicyId: string | null; updatedAt: Date };
        }) => {
          const cur = folders.get(where.id);
          if (!cur) return Promise.resolve(null);
          const next = { ...cur, ...data };
          folders.set(where.id, next);
          return Promise.resolve(next);
        },
      ),
    },
    fileVersion: {
      groupBy: jest.fn(() => Promise.resolve([])),
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
    uploadSession: {
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
    previewArtifact: {
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
    workspace: {
      groupBy: jest.fn(() => Promise.resolve([])),
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(workspaces.get(where.id) ?? null),
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: { storagePolicyId: string | null };
        }) => {
          const cur = workspaces.get(where.id);
          if (!cur) return Promise.resolve(null);
          const next = { ...cur, storagePolicyId: data.storagePolicyId };
          workspaces.set(where.id, next);
          return Promise.resolve(next);
        },
      ),
    },
    storageSetting: {
      upsert: jest.fn(() => Promise.resolve({})),
    },
    auditEvent: {
      create: jest.fn(() => Promise.resolve({})),
    },
  } as unknown as PrismaService;

  let seq = 1;
  const repository = {
    listAll: jest.fn(() => Promise.resolve([...store.values()])),
    findById: jest.fn((id: string) => Promise.resolve(store.get(id) ?? null)),
    getDefaultPolicy: jest.fn(() => {
      const def =
        [...store.values()].find((p) => p.isDefault && p.enabled) ??
        [...store.values()][0];
      return Promise.resolve(def);
    }),
    create: jest.fn(
      (input: Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'>) => {
        const id = `sp_custom_${seq++}`;
        const now = new Date().toISOString();
        if (input.isDefault) {
          for (const [key, val] of store) {
            store.set(key, { ...val, isDefault: false });
          }
        }
        const created: StoragePolicyRecord = {
          ...input,
          id,
          createdAt: now,
          updatedAt: now,
        };
        store.set(id, created);
        return Promise.resolve(created);
      },
    ),
    update: jest.fn(
      (
        id: string,
        mutate: (
          cur: StoragePolicyRecord,
        ) => Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'>,
      ) => {
        const cur = store.get(id);
        if (!cur) throw new Error('missing');
        const nextDraft = mutate(cur);
        if (nextDraft.isDefault) {
          for (const [key, val] of store) {
            if (key !== id) store.set(key, { ...val, isDefault: false });
          }
        }
        const updated: StoragePolicyRecord = {
          ...cur,
          ...nextDraft,
          updatedAt: new Date().toISOString(),
        };
        store.set(id, updated);
        return Promise.resolve(updated);
      },
    ),
    delete: jest.fn((id: string) => {
      const cur = store.get(id);
      store.delete(id);
      return Promise.resolve(cur!);
    }),
  } as unknown as StoragePoliciesRepository;

  const settingsUsage = {
    getLocalRoot: jest.fn(() => '/var/lib/icedr-storage'),
    createClient: jest.fn(() => ({ send: jest.fn(() => Promise.resolve({})) })),
  } as unknown as StorageSettingsUsageService;

  const service = new StoragePoliciesService(prisma, repository, settingsUsage);
  return {
    folders,
    prisma,
    repository,
    service,
    settingsUsage,
    store,
    workspaces,
  };
}

describe('StoragePoliciesService', () => {
  it('supports draft S3 policy creation, activation, and blocks path traversal on local subpaths', async () => {
    const { service } = createPoliciesHarness();

    const draft = await service.createPolicy({
      name: 'Cloudflare R2 Draft',
      providerType: 'cloudflare-r2',
      enabled: false,
      bucket: '',
      endpoint: '',
    });
    expect(draft.status).toBe('draft');
    expect(draft.configured).toBe(false);

    await expect(service.activatePolicy(draft.id)).rejects.toBeInstanceOf(
      BadRequestException,
    );

    const updated = await service.updatePolicy(draft.id, {
      endpoint: 'https://acc123.r2.cloudflarestorage.com',
      region: 'auto',
      bucket: 'media-assets',
      accessKeyId: 'r2-ak',
      secretAccessKey: 'r2-sk',
      enabled: true,
    });
    expect(updated.status).toBe('active');
    expect(updated.configured).toBe(true);
    expect(updated.secretAccessKeyConfigured).toBe(true);

    await expect(
      service.createPolicy({
        name: 'Escaped Local',
        providerType: 'local',
        localSubpath: '../outside',
        enabled: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents duplicate local subpaths and protects built-in default local policy from deletion', async () => {
    const { service } = createPoliciesHarness();

    await service.createPolicy({
      name: 'Local SSD Archive',
      providerType: 'local',
      localSubpath: 'ssd-tier/videos',
      enabled: true,
    });

    await expect(
      service.createPolicy({
        name: 'Duplicate SSD',
        providerType: 'local',
        localSubpath: '/ssd-tier/videos/',
        enabled: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.deletePolicy(DEFAULT_LOCAL_STORAGE_POLICY_ID),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('resolves Cloudreve-style mount inheritance: folder -> nearest ancestor -> workspace -> global default', async () => {
    const r2Policy = makePolicy({
      id: 'sp_r2_media',
      name: 'R2 Media',
      providerType: 'cloudflare-r2',
      enabled: true,
      isDefault: false,
      endpoint: 'https://acc.r2.cloudflarestorage.com',
      region: 'auto',
      bucket: 'media-bucket',
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      forcePathStyle: false,
    });
    const cosPolicy = makePolicy({
      id: 'sp_cos_ws',
      name: 'Tencent COS Workspace',
      providerType: 'tencent-cos',
      enabled: true,
      isDefault: false,
      endpoint: 'https://cos.ap-guangzhou.myqcloud.com',
      region: 'ap-guangzhou',
      bucket: 'icedr-1250000000',
      accessKeyId: 'ak2',
      secretAccessKey: 'sk2',
      forcePathStyle: false,
    });

    const { folders, service, store, workspaces } = createPoliciesHarness([
      makePolicy(),
      r2Policy,
      cosPolicy,
    ]);

    const now = new Date();
    folders.set('folder-media', {
      id: 'folder-media',
      name: 'Media',
      parentNodeId: null,
      workspaceId: 'workspace-default',
      kind: 'folder',
      archivedAt: null,
      mountedStoragePolicyId: null,
      updatedAt: now,
    });
    folders.set('folder-raw', {
      id: 'folder-raw',
      name: 'RawFootage',
      parentNodeId: 'folder-media',
      workspaceId: 'workspace-default',
      kind: 'folder',
      archivedAt: null,
      mountedStoragePolicyId: null,
      updatedAt: now,
    });

    // 1. Global fallback
    const globalResolved = await service.resolveEffectiveWritePolicy({
      workspaceId: 'workspace-default',
      parentNodeId: 'folder-raw',
    });
    expect(globalResolved.policy.id).toBe(DEFAULT_LOCAL_STORAGE_POLICY_ID);
    expect(globalResolved.source).toBe('global');

    // 2. Workspace mount overrides global
    await service.setWorkspaceMount('workspace-default', {
      policyId: 'sp_cos_ws',
    });
    expect(workspaces.get('workspace-default')?.storagePolicyId).toBe(
      'sp_cos_ws',
    );
    const wsResolved = await service.resolveEffectiveWritePolicy({
      workspaceId: 'workspace-default',
      parentNodeId: 'folder-raw',
    });
    expect(wsResolved.policy.id).toBe('sp_cos_ws');
    expect(wsResolved.source).toBe('workspace');

    // 3. Ancestor folder mount overrides workspace
    await service.setFolderMount('folder-media', { policyId: 'sp_r2_media' });
    const ancestorResolved = await service.resolveEffectiveWritePolicy({
      workspaceId: 'workspace-default',
      parentNodeId: 'folder-raw',
    });
    expect(ancestorResolved.policy.id).toBe('sp_r2_media');
    expect(ancestorResolved.source).toBe('ancestor');
    expect(ancestorResolved.mountedNodeId).toBe('folder-media');

    // 4. Direct folder mount reports source = 'folder'
    const directResolved = await service.resolveEffectiveWritePolicy({
      workspaceId: 'workspace-default',
      parentNodeId: 'folder-media',
    });
    expect(directResolved.policy.id).toBe('sp_r2_media');
    expect(directResolved.source).toBe('folder');

    // 5. If mounted policy is later disabled, inheritance gracefully falls back to workspace mount
    store.set('sp_r2_media', { ...r2Policy, enabled: false });
    const fallbackResolved = await service.resolveEffectiveWritePolicy({
      workspaceId: 'workspace-default',
      parentNodeId: 'folder-raw',
    });
    expect(fallbackResolved.policy.id).toBe('sp_cos_ws');
    expect(fallbackResolved.source).toBe('workspace');

    // 6. Personal-space folders cannot be mounted and return 404
    folders.set('folder-personal', {
      id: 'folder-personal',
      name: 'Private',
      parentNodeId: null,
      workspaceId: 'workspace-default',
      spaceScope: 'personal',
      kind: 'folder',
      archivedAt: null,
      mountedStoragePolicyId: null,
      updatedAt: now,
    } as never);
    await expect(
      service.setFolderMount('folder-personal', { policyId: 'sp_cos_ws' }),
    ).rejects.toThrow('Folder not found');
  });
});
