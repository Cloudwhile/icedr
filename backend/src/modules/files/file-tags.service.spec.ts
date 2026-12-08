import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../../database/prisma.service';
import type { FileTag } from '../../generated/prisma/client';
import { createFileNodesRepository } from './file-nodes.repository.spec-helpers';
import type { FileNodeResponse } from './file-nodes.dto';
import type { FileNodesRepository } from './file-nodes.repository';
import type { FileNodesService } from './file-nodes.service';
import { FileTagsService } from './file-tags.service';

type StoredNodeTag = {
  createdAt: Date;
  nodeId: string;
  tagId: string;
};

function createTestNode(
  overrides: Partial<FileNodeResponse> = {},
): FileNodeResponse {
  return {
    id: overrides.id ?? 'node-1',
    workspaceId: overrides.workspaceId ?? 'workspace-default',
    spaceScope: overrides.spaceScope ?? 'workspace',
    parentNodeId: overrides.parentNodeId ?? null,
    name: overrides.name ?? 'Roadmap.md',
    kind: overrides.kind ?? 'doc',
    mimeType: overrides.mimeType ?? 'text/markdown',
    sizeBytes: overrides.sizeBytes ?? 128,
    objectKey:
      overrides.objectKey === undefined
        ? 'local/roadmap.md'
        : overrides.objectKey,
    checksumAlgorithm: 'sha256',
    checksumValue: 'a'.repeat(64),
    integrityStatus: 'verified',
    lastVerifiedAt: new Date(0).toISOString(),
    verificationFailureCode: null,
    owner: overrides.owner ?? 'Alice',
    ownerUserId: overrides.ownerUserId ?? null,
    starred: overrides.starred ?? false,
    archivedAt: overrides.archivedAt ?? null,
    archivedBy: overrides.archivedBy ?? null,
    originalParentNodeId: null,
    originalPath: null,
    previewCapability: {
      downloadOnly: false,
      maxPreviewBytes: 1024,
      reason: 'previewable',
      renderMode: 'markdown',
      sanitized: false,
      supported: true,
    },
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

function createFileTagsHarness() {
  const workspaces = new Set(['workspace-default', 'workspace-other']);
  const nodes = new Map<string, FileNodeResponse>([
    ['doc-1', createTestNode({ id: 'doc-1', name: 'Spec.md' })],
    [
      'folder-1',
      createTestNode({
        id: 'folder-1',
        kind: 'folder',
        mimeType: 'inode/directory',
        name: 'Contracts',
        objectKey: null,
        sizeBytes: null,
      }),
    ],
    [
      'archived-1',
      createTestNode({
        archivedAt: '2026-12-01T00:00:00.000Z',
        id: 'archived-1',
        name: 'Old.md',
      }),
    ],
    [
      'personal-user-a',
      createTestNode({
        id: 'personal-user-a',
        name: 'PrivateA.md',
        ownerUserId: 'user-a',
        spaceScope: 'personal',
      }),
    ],
  ]);
  const tags = new Map<string, FileTag>();
  let nodeTags: StoredNodeTag[] = [];
  const audits: Array<{
    action: string;
    metadata?: Record<string, unknown>;
    target: string;
  }> = [];

  const fileTagModel = {
    create: jest.fn(({ data }: { data: FileTag }) => {
      for (const existing of tags.values()) {
        if (
          existing.workspaceId === data.workspaceId &&
          existing.spaceScope === data.spaceScope &&
          existing.ownerScopeKey === data.ownerScopeKey &&
          existing.nameKey === data.nameKey
        ) {
          const err = Object.assign(
            new Error('UNIQUE constraint failed: file_tags'),
            {
              code: 'P2002',
            },
          );
          return Promise.reject(err);
        }
      }
      tags.set(data.id, { ...data });
      return Promise.resolve({ ...data });
    }),
    delete: jest.fn(({ where }: { where: { id: string } }) => {
      const existing = tags.get(where.id);
      tags.delete(where.id);
      return Promise.resolve(existing ?? null);
    }),
    findFirst: jest.fn(
      ({
        where,
      }: {
        where: {
          id?: { not: string };
          nameKey: string;
          ownerScopeKey: string;
          spaceScope: string;
          workspaceId: string;
        };
      }) => {
        for (const tag of tags.values()) {
          if (
            tag.workspaceId === where.workspaceId &&
            tag.spaceScope === where.spaceScope &&
            tag.ownerScopeKey === where.ownerScopeKey &&
            tag.nameKey === where.nameKey &&
            (!where.id?.not || tag.id !== where.id.not)
          ) {
            return Promise.resolve({ id: tag.id });
          }
        }
        return Promise.resolve(null);
      },
    ),
    findMany: jest.fn(
      ({
        where,
      }: {
        where: {
          id?: { in: string[] };
          ownerScopeKey: string;
          spaceScope: string;
          workspaceId: string;
        };
      }) => {
        const result = [...tags.values()]
          .filter(
            (tag) =>
              tag.workspaceId === where.workspaceId &&
              tag.spaceScope === where.spaceScope &&
              tag.ownerScopeKey === where.ownerScopeKey &&
              (!where.id?.in || where.id.in.includes(tag.id)),
          )
          .sort((left, right) => left.nameKey.localeCompare(right.nameKey));
        return Promise.resolve(result);
      },
    ),
    findUnique: jest.fn(({ where }: { where: { id: string } }) =>
      Promise.resolve(tags.get(where.id) ?? null),
    ),
    update: jest.fn(
      ({ data, where }: { data: Partial<FileTag>; where: { id: string } }) => {
        const existing = tags.get(where.id);
        if (!existing) throw new Error('Missing tag');
        const next: FileTag = { ...existing, ...data };
        tags.set(where.id, next);
        return Promise.resolve(next);
      },
    ),
  };

  const fileNodeTagModel = {
    createMany: jest.fn(
      ({ data }: { data: Array<{ nodeId: string; tagId: string }> }) => {
        for (const entry of data) {
          if (
            nodeTags.some(
              (existing) =>
                existing.nodeId === entry.nodeId &&
                existing.tagId === entry.tagId,
            )
          ) {
            throw new Error('Duplicate nodeTag primary key');
          }
          nodeTags.push({
            createdAt: new Date(),
            nodeId: entry.nodeId,
            tagId: entry.tagId,
          });
        }
        return Promise.resolve({ count: data.length });
      },
    ),
    deleteMany: jest.fn(
      ({ where }: { where: { nodeId?: string; tagId?: string } }) => {
        const before = nodeTags.length;
        nodeTags = nodeTags.filter(
          (entry) =>
            (where.nodeId === undefined || entry.nodeId !== where.nodeId) &&
            (where.tagId === undefined || entry.tagId !== where.tagId),
        );
        return Promise.resolve({ count: before - nodeTags.length });
      },
    ),
    findMany: jest.fn(
      (args: {
        where: {
          node?: {
            archivedAt: null;
            ownerUserId?: string | null;
            spaceScope: string;
            workspaceId: string;
          };
          nodeId?: { in: string[] };
          tagId?: string | { in: string[] };
        };
      }) => {
        const filtered = nodeTags.filter((entry) => {
          if (
            typeof args.where.tagId === 'string' &&
            entry.tagId !== args.where.tagId
          ) {
            return false;
          }
          if (
            typeof args.where.tagId === 'object' &&
            args.where.tagId?.in &&
            !args.where.tagId.in.includes(entry.tagId)
          ) {
            return false;
          }
          if (
            args.where.nodeId?.in &&
            !args.where.nodeId.in.includes(entry.nodeId)
          ) {
            return false;
          }
          if (args.where.node) {
            const node = nodes.get(entry.nodeId);
            if (!node) return false;
            if (node.workspaceId !== args.where.node.workspaceId) return false;
            if (node.spaceScope !== args.where.node.spaceScope) return false;
            if (
              args.where.node.archivedAt === null &&
              node.archivedAt !== null
            ) {
              return false;
            }
            if (
              args.where.node.ownerUserId !== undefined &&
              node.ownerUserId !== args.where.node.ownerUserId
            ) {
              return false;
            }
          }
          return true;
        });
        return Promise.resolve(
          filtered.map((entry) => ({
            ...entry,
            tag: tags.get(entry.tagId)!,
          })),
        );
      },
    ),
  };

  const prisma = {
    $transaction: jest.fn(
      async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> =>
        callback({
          fileNodeTag: fileNodeTagModel,
          fileTag: fileTagModel,
        }),
    ),
    fileNodeTag: fileNodeTagModel,
    fileTag: fileTagModel,
    workspace: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(workspaces.has(where.id) ? { id: where.id } : null),
      ),
    },
  } as unknown as PrismaService;

  const fileNodesService = {
    getFileNode: jest.fn(
      (
        id: string,
        access: { actorRole?: string; actorUserId?: string } = {},
      ) => {
        const node = nodes.get(id);
        if (!node)
          return Promise.reject(new NotFoundException('File node not found'));
        if (
          node.spaceScope === 'personal' &&
          access.actorUserId &&
          access.actorRole !== 'admin' &&
          access.actorRole !== 'owner' &&
          node.ownerUserId !== access.actorUserId
        ) {
          return Promise.reject(new NotFoundException('File node not found'));
        }
        const attached = nodeTags
          .filter((entry) => entry.nodeId === id)
          .map((entry) => tags.get(entry.tagId))
          .filter((tag): tag is FileTag => Boolean(tag))
          .sort((left, right) => left.nameKey.localeCompare(right.nameKey))
          .map((tag) => ({
            color: tag.color as 'blue',
            id: tag.id,
            name: tag.name,
          }));
        return Promise.resolve({
          ...node,
          ...(attached.length > 0 ? { tags: attached } : {}),
        });
      },
    ),
  } as unknown as FileNodesService;

  const fileNodesRepository = {
    recordAudit: jest.fn(
      (
        action: string,
        target: string,
        options?: { metadata?: Record<string, unknown> },
      ) => {
        audits.push({ action, metadata: options?.metadata, target });
        return Promise.resolve();
      },
    ),
  } as unknown as FileNodesRepository;

  const service = new FileTagsService(
    prisma,
    fileNodesService,
    fileNodesRepository,
  );

  return {
    audits,
    fileNodeTagModel,
    fileTagModel,
    getNodeTags: () => nodeTags,
    nodes,
    prisma,
    service,
  };
}

describe('FileTagsService', () => {
  it('creates, renames, recolors, and rejects duplicate case-insensitive tag names within a scope', async () => {
    const { service, audits } = createFileTagsHarness();

    const urgent = await service.createTag(
      {
        color: 'red',
        name: '  Urgent  ',
        workspaceId: 'workspace-default',
      },
      { actorUserId: 'user-a' },
    );
    expect(urgent).toMatchObject({
      color: 'red',
      itemCount: 0,
      name: 'Urgent',
      spaceScope: 'workspace',
      workspaceId: 'workspace-default',
    });

    await expect(
      service.createTag({
        name: 'urgent',
        workspaceId: 'workspace-default',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const finance = await service.createTag({
      color: 'green',
      name: 'Finance',
      workspaceId: 'workspace-default',
    });

    await expect(
      service.updateTag(finance.id, { name: 'URGENT' }),
    ).rejects.toBeInstanceOf(ConflictException);

    const updated = await service.updateTag(finance.id, {
      color: 'amber',
      name: 'Q4 Finance',
    });
    expect(updated).toMatchObject({
      color: 'amber',
      name: 'Q4 Finance',
    });
    expect(audits.map((entry) => entry.action)).toEqual([
      'file.tag_created',
      'file.tag_created',
      'file.tag_updated',
    ]);
  });

  it('assigns tags to files and folders, counts only active items, and rejects archived or cross-scope tags', async () => {
    const { nodes, service } = createFileTagsHarness();

    const releaseTag = await service.createTag({
      color: 'blue',
      name: 'Release',
      workspaceId: 'workspace-default',
    });
    const otherWorkspaceTag = await service.createTag({
      color: 'purple',
      name: 'External',
      workspaceId: 'workspace-other',
    });

    const taggedFile = await service.updateNodeTags(
      'doc-1',
      { tagIds: [releaseTag.id] },
      { actorUserId: 'user-a' },
    );
    const taggedFolder = await service.updateNodeTags(
      'folder-1',
      { tagIds: [releaseTag.id] },
      { actorUserId: 'user-a' },
    );

    expect(taggedFile.tags).toEqual([
      { color: 'blue', id: releaseTag.id, name: 'Release' },
    ]);
    expect(taggedFolder.tags).toEqual([
      { color: 'blue', id: releaseTag.id, name: 'Release' },
    ]);

    let listed = await service.listTags({ workspaceId: 'workspace-default' });
    expect(listed).toEqual([
      expect.objectContaining({ id: releaseTag.id, itemCount: 2 }),
    ]);

    // If a tagged node becomes archived, active itemCount excludes it
    const folder = nodes.get('folder-1')!;
    nodes.set('folder-1', {
      ...folder,
      archivedAt: '2026-12-08T00:00:00.000Z',
    });
    listed = await service.listTags({ workspaceId: 'workspace-default' });
    expect(listed[0]?.itemCount).toBe(1);

    await expect(
      service.updateNodeTags('archived-1', { tagIds: [releaseTag.id] }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.updateNodeTags('doc-1', { tagIds: [otherWorkspaceTag.id] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('merges tags without duplicating node associations and deletes tags cleanly', async () => {
    const { getNodeTags, service } = createFileTagsHarness();

    const legacyTag = await service.createTag({
      color: 'slate',
      name: 'v1',
      workspaceId: 'workspace-default',
    });
    const canonicalTag = await service.createTag({
      color: 'green',
      name: 'v2',
      workspaceId: 'workspace-default',
    });

    // doc-1 carries BOTH v1 and v2; folder-1 carries only v1
    await service.updateNodeTags('doc-1', {
      tagIds: [legacyTag.id, canonicalTag.id],
    });
    await service.updateNodeTags('folder-1', {
      tagIds: [legacyTag.id],
    });

    await expect(
      service.mergeTag(legacyTag.id, { targetTagId: legacyTag.id }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const merged = await service.mergeTag(legacyTag.id, {
      targetTagId: canonicalTag.id,
    });
    expect(merged).toMatchObject({
      id: canonicalTag.id,
      itemCount: 2,
      name: 'v2',
    });

    const remainingTags = await service.listTags({
      workspaceId: 'workspace-default',
    });
    expect(remainingTags.map((tag) => tag.id)).toEqual([canonicalTag.id]);

    const deleted = await service.deleteTag(canonicalTag.id);
    expect(deleted).toEqual({ deleted: true, id: canonicalTag.id });
    expect(getNodeTags()).toHaveLength(0);
  });

  it('isolates personal-space tags strictly per user', async () => {
    const { service } = createFileTagsHarness();

    const personalTagA = await service.createTag(
      {
        color: 'purple',
        name: 'My Drafts',
        spaceScope: 'personal',
        workspaceId: 'workspace-default',
      },
      { actorUserId: 'user-a' },
    );

    await service.updateNodeTags(
      'personal-user-a',
      { tagIds: [personalTagA.id] },
      { actorUserId: 'user-a' },
    );

    const userATags = await service.listTags(
      { spaceScope: 'personal', workspaceId: 'workspace-default' },
      { actorUserId: 'user-a' },
    );
    const userBTags = await service.listTags(
      { spaceScope: 'personal', workspaceId: 'workspace-default' },
      { actorUserId: 'user-b' },
    );

    expect(userATags).toHaveLength(1);
    expect(userATags[0]?.itemCount).toBe(1);
    expect(userBTags).toHaveLength(0);

    await expect(
      service.updateTag(
        personalTagA.id,
        { name: 'Hijacked' },
        { actorUserId: 'user-b' },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.deleteTag(personalTagA.id, { actorUserId: 'user-b' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.updateNodeTags(
        'personal-user-a',
        { tagIds: [personalTagA.id] },
        { actorRole: 'member', actorUserId: 'user-b' },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('replaces node tags sequentially [A] -> [B] -> [] and returns refreshed.tags accurately', async () => {
    const { getNodeTags, service } = createFileTagsHarness();
    const tagA = await service.createTag({
      color: 'blue',
      name: 'Alpha',
      workspaceId: 'workspace-default',
    });
    const tagB = await service.createTag({
      color: 'green',
      name: 'Beta',
      workspaceId: 'workspace-default',
    });

    const stepA = await service.updateNodeTags('doc-1', { tagIds: [tagA.id] });
    expect(stepA.tags?.map((t) => t.id)).toEqual([tagA.id]);
    expect(
      getNodeTags()
        .filter((link) => link.nodeId === 'doc-1')
        .map((link) => link.tagId),
    ).toEqual([tagA.id]);

    const stepB = await service.updateNodeTags('doc-1', { tagIds: [tagB.id] });
    expect(stepB.tags?.map((t) => t.id)).toEqual([tagB.id]);
    expect(
      getNodeTags()
        .filter((link) => link.nodeId === 'doc-1')
        .map((link) => link.tagId),
    ).toEqual([tagB.id]);

    const stepEmpty = await service.updateNodeTags('doc-1', { tagIds: [] });
    expect(stepEmpty.tags).toEqual([]);
    expect(
      getNodeTags().filter((link) => link.nodeId === 'doc-1'),
    ).toHaveLength(0);
  });

  it('acquires FOR UPDATE locks on file_nodes and file_tags and rejects concurrent assignment of a merged source tag', async () => {
    const { fileNodeTagModel, fileTagModel, getNodeTags, prisma, service } =
      createFileTagsHarness();
    const sourceTag = await service.createTag({
      color: 'slate',
      name: 'Legacy',
      workspaceId: 'workspace-default',
    });
    const targetTag = await service.createTag({
      color: 'green',
      name: 'Current',
      workspaceId: 'workspace-default',
    });

    const lockQueries: string[] = [];
    const queryRaw = jest.fn(
      (sql: { strings?: readonly string[]; values?: readonly unknown[] }) => {
        const text = (sql.strings ?? []).join('?');
        lockQueries.push(text);
        if (text.includes('FROM file_nodes')) {
          return Promise.resolve([{ id: 'doc-1' }]);
        }
        if (text.includes('FROM file_tags')) {
          // Return matching existing tag IDs from the live store
          const requestedIds = Array.isArray(sql.values?.[0])
            ? (sql.values?.[0] as string[])
            : (sql.values ?? []).filter(
                (val): val is string => typeof val === 'string',
              );
          return Promise.all(
            requestedIds.map((id) =>
              fileTagModel.findUnique({ where: { id } }),
            ),
          ).then((found) =>
            found
              .filter((item): item is FileTag => Boolean(item))
              .map((item) => ({ id: item.id })),
          );
        }
        return Promise.resolve([]);
      },
    );

    // Serialize transactions through a promise queue so locking order simulates PostgreSQL row locks
    let txQueue = Promise.resolve();
    (prisma.$transaction as jest.Mock).mockImplementation(
      <T>(callback: (tx: unknown) => Promise<T>) => {
        const run = txQueue.then(() =>
          callback({
            $queryRaw: queryRaw,
            fileNodeTag: fileNodeTagModel,
            fileTag: fileTagModel,
          }),
        );
        txQueue = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      },
    );

    // Ordering A: updateNodeTags enters $transaction first (1 pre-tx await) while mergeTag enters second (2 pre-tx awaits) -> both succeed AND doc-1's tag is migrated to targetTag without being lost!
    const [mergeFirstPair, assignFirstPair] = await Promise.allSettled([
      service.mergeTag(sourceTag.id, { targetTagId: targetTag.id }),
      service.updateNodeTags('doc-1', { tagIds: [sourceTag.id] }),
    ]);
    expect(mergeFirstPair.status).toBe('fulfilled');
    expect(assignFirstPair.status).toBe('fulfilled');
    expect(
      getNodeTags()
        .filter((link) => link.nodeId === 'doc-1')
        .map((link) => link.tagId),
    ).toEqual([targetTag.id]);
    expect(lockQueries.some((q) => q.includes('FOR UPDATE'))).toBe(true);

    // Ordering B: mergeTag acquires the transaction lock right after updateNodeTags read getFileNode -> updateNodeTags re-verifies inside the locked tx and cleanly rejects with BadRequestException!
    const secondSource = await service.createTag({
      color: 'red',
      name: 'Obsolete',
      workspaceId: 'workspace-default',
    });
    let releaseMergeHold!: () => void;
    const mergeHold = new Promise<void>((resolve) => {
      releaseMergeHold = resolve;
    });
    let notifyMergeInTx!: () => void;
    const mergeInTx = new Promise<void>((resolve) => {
      notifyMergeInTx = resolve;
    });
    let pauseFirstTx = true;
    (prisma.$transaction as jest.Mock).mockImplementation(
      <T>(callback: (tx: unknown) => Promise<T>) => {
        const run = txQueue.then(async () => {
          if (pauseFirstTx) {
            pauseFirstTx = false;
            notifyMergeInTx();
            await mergeHold;
          }
          return callback({
            $queryRaw: queryRaw,
            fileNodeTag: fileNodeTagModel,
            fileTag: fileTagModel,
          });
        });
        txQueue = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      },
    );

    const mergePromise = service.mergeTag(secondSource.id, {
      targetTagId: targetTag.id,
    });
    await mergeInTx;
    const assignAfterMergePromise = service.updateNodeTags('doc-1', {
      tagIds: [secondSource.id],
    });
    releaseMergeHold();

    const [mergeSecondResult, assignSecondResult] = await Promise.allSettled([
      mergePromise,
      assignAfterMergePromise,
    ]);
    expect(mergeSecondResult.status).toBe('fulfilled');
    expect(assignSecondResult.status).toBe('rejected');
    expect((assignSecondResult as PromiseRejectedResult).reason).toBeInstanceOf(
      BadRequestException,
    );

    // Case C: two concurrent tag replacements on doc-1 serialize cleanly without interleaving into [targetTag, extraTag]
    const extraTag = await service.createTag({
      color: 'amber',
      name: 'Extra',
      workspaceId: 'workspace-default',
    });
    await Promise.all([
      service.updateNodeTags('doc-1', { tagIds: [targetTag.id] }),
      service.updateNodeTags('doc-1', { tagIds: [extraTag.id] }),
    ]);
    expect(
      getNodeTags()
        .filter((link) => link.nodeId === 'doc-1')
        .map((link) => link.tagId),
    ).toEqual([extraTag.id]);
  });
});

describe('FileNodesRepository tag filtering and hydration', () => {
  it('filters list and search queries by tagId and attaches hydrated tags', async () => {
    const storedRow = {
      id: 'node-tagged',
      workspaceId: 'workspace-default',
      spaceScope: 'workspace',
      parentNodeId: null,
      directoryKey: '',
      ownerScopeKey: '',
      name: 'Proposal.pdf',
      nameKey: 'active:proposal.pdf',
      kind: 'doc',
      mimeType: 'application/pdf',
      sizeBytes: 256n,
      objectKey: 'objects/proposal.pdf',
      checksumAlgorithm: 'sha256',
      checksumValue: 'b'.repeat(64),
      integrityStatus: 'verified',
      lastVerifiedAt: new Date(0),
      verificationFailureCode: null,
      ownerName: 'Alice',
      ownerUserId: null,
      starred: false,
      archivedAt: null,
      archivedBy: null,
      originalParentNodeId: null,
      originalPath: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
    const findManyNodes = jest.fn((_args: unknown) => {
      void _args;
      return Promise.resolve([storedRow]);
    });
    const countNodes = jest.fn((_args: unknown) => {
      void _args;
      return Promise.resolve(1);
    });
    const findManyNodeTags = jest.fn(() =>
      Promise.resolve([
        {
          nodeId: 'node-tagged',
          tag: { color: 'green', id: 'tag-1', name: 'Approved' },
        },
      ]),
    );

    const repository = createFileNodesRepository({
      fileNode: {
        count: countNodes,
        findMany: findManyNodes,
      },
      fileNodeTag: {
        findMany: findManyNodeTags,
      },
    });

    const listed = await repository.list(
      'workspace-default',
      undefined,
      'active',
      {
        spaceScope: 'workspace',
        tagId: 'tag-1',
      },
    );
    expect(findManyNodes.mock.calls[0]?.[0]).toMatchObject({
      where: {
        nodeTags: { some: { tagId: 'tag-1' } },
      },
    });
    expect(listed[0]?.tags).toEqual([
      { color: 'green', id: 'tag-1', name: 'Approved' },
    ]);

    const searched = await repository.search({
      spaceScope: 'workspace',
      tagId: 'tag-1',
      workspaceId: 'workspace-default',
    });
    expect(countNodes.mock.calls[0]?.[0]).toMatchObject({
      where: {
        nodeTags: { some: { tagId: 'tag-1' } },
      },
    });
    expect(searched.items[0]?.tags).toEqual([
      { color: 'green', id: 'tag-1', name: 'Approved' },
    ]);

    await repository.search({
      spaceScope: 'workspace',
      tagged: true,
      workspaceId: 'workspace-default',
    });
    expect(countNodes.mock.calls[1]?.[0]).toMatchObject({
      where: {
        nodeTags: { some: {} },
      },
    });
  });
});
