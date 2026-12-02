import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
  PreconditionFailedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'stream';
import {
  writeDownloadHeadResponse,
  writeDownloadResponse,
} from '../../common/http/download-response';
import { createFileContentEtag } from './file-content-etag';
import { createFileNodesRepository } from './file-nodes.repository.spec-helpers';
import { PREVIEW_TEXT_MAX_BYTES } from './file-preview-policy';
import { createFileNodesServiceTestHarness } from './file-upload-test-harness.helper';
import { FileUploadPolicyService } from './file-upload-policy.service';

describe('Wave 5 files, search, ETag, restore, and conditional downloads', () => {
  it('throws 404 NotFoundException when getFileNode cannot find a node', async () => {
    const { service } = createFileNodesServiceTestHarness();

    await expect(
      service.getFileNode('non-existent-node'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('enforces 1 MiB limit, If-Match ETag concurrency, and actor attribution on text content edits', async () => {
    const { service, repository, repositoryMocks, storage, nodes } =
      createFileNodesServiceTestHarness();
    Object.assign(storage, {
      readObjectText: jest.fn(() => Promise.resolve('# Initial')),
      writeObjectText: jest.fn(() => Promise.resolve()),
    });
    const replaceContentObject = jest.fn(
      (input: { id: string; objectKey: string; sizeBytes: number }) => {
        const target = nodes.find((item) => item.id === input.id)!;
        const updated = {
          ...target,
          objectKey: input.objectKey,
          sizeBytes: input.sizeBytes,
          updatedAt: new Date(Date.now() + 1000).toISOString(),
        };
        return Promise.resolve(updated);
      },
    );
    Object.assign(repository, {
      replaceContentObject,
      pruneVersions: jest.fn(() => Promise.resolve([])),
    });
    void repositoryMocks;
    const roadmap = nodes.find((item) => item.id === 'roadmap')!;
    const textNode = {
      ...roadmap,
      id: 'notes-md',
      name: 'notes.md',
      kind: 'doc' as const,
      mimeType: 'text/markdown',
      sizeBytes: 12,
      objectKey: 'uploads/workspace-default/root/notes.md',
      owner: 'Original Owner',
    };
    nodes.push(textNode);

    const content = await service.getFileNodeContent('notes-md');
    const expectedEtag = createFileContentEtag(
      textNode.objectKey,
      textNode.updatedAt,
    );
    expect(content.etag).toBe(expectedEtag);

    await expect(
      service.updateFileNodeContent(
        'notes-md',
        { content: 'x'.repeat(PREVIEW_TEXT_MAX_BYTES + 1) },
        { actor: 'Editor Alice', expectedEtag },
      ),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);

    await expect(
      service.updateFileNodeContent(
        'notes-md',
        { content: 'updated' },
        { actor: 'Editor Alice', expectedEtag: '"stale-etag"' },
      ),
    ).rejects.toBeInstanceOf(PreconditionFailedException);

    const updated = await service.updateFileNodeContent(
      'notes-md',
      { content: '# Updated' },
      { actor: 'Editor Alice', actorUserId: 'user-alice', expectedEtag },
    );
    expect(updated.etag).toEqual(expect.any(String));
    expect(replaceContentObject).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'notes-md',
        uploadedBy: 'Editor Alice',
        expectedEtag,
      }),
    );
  });

  it('throws structured FILE_RESTORE_PARENT_UNAVAILABLE when original parent is missing or archived and restores ancestor-first in batchRestore', async () => {
    const { service, repository, nodes } = createFileNodesServiceTestHarness();
    Object.assign(repository, {
      findByIds: jest.fn((ids: string[]) =>
        Promise.resolve(
          ids
            .map((id) => nodes.find((item) => item.id === id))
            .filter((item): item is NonNullable<typeof item> => Boolean(item)),
        ),
      ),
      restoreTree: jest.fn((id: string) => {
        const index = nodes.findIndex((item) => item.id === id);
        if (index < 0) return Promise.resolve(null);
        const restored = { ...nodes[index], archivedAt: null };
        nodes[index] = restored;
        return Promise.resolve(restored);
      }),
    });
    const base = nodes.find((item) => item.id === 'roadmap')!;
    const archivedFolder = {
      ...base,
      id: 'folder-archived',
      name: 'Archived Folder',
      kind: 'folder' as const,
      mimeType: 'inode/directory',
      sizeBytes: null,
      objectKey: null,
      parentNodeId: null,
      originalParentNodeId: null,
      archivedAt: new Date(1000).toISOString(),
    };
    const archivedChild = {
      ...base,
      id: 'child-in-archived-folder',
      name: 'child.txt',
      parentNodeId: 'folder-archived',
      originalParentNodeId: 'folder-archived',
      archivedAt: new Date(1000).toISOString(),
    };
    nodes.push(archivedFolder, archivedChild);

    const restorePromise = service.restoreFileNode(archivedChild.id, {});
    await expect(restorePromise).rejects.toBeInstanceOf(ConflictException);
    await expect(restorePromise).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'FILE_RESTORE_PARENT_UNAVAILABLE',
        nodeId: archivedChild.id,
        originalParentNodeId: archivedFolder.id,
      },
    });

    const batch = await service.batchRestore({
      ids: [archivedChild.id, archivedFolder.id],
    });
    expect(batch.summary).toEqual({
      requested: 2,
      succeeded: 2,
      failed: 0,
    });
    expect(batch.succeeded[0]?.id).toBe(archivedFolder.id);
    expect(batch.succeeded[1]?.id).toBe(archivedChild.id);
  });

  it('combines type=other and query via AND, expands subtree search, parses inclusive dateTo, and filters expired shares', async () => {
    let capturedWhere: Record<string, unknown> | undefined;
    const findMany = jest.fn((input: { where: Record<string, unknown> }) => {
      capturedWhere = input.where;
      return Promise.resolve([]);
    });
    const shareLinkFindMany = jest.fn(() =>
      Promise.resolve([
        {
          allowedItemIds: ['expired-node'],
          rootItemIds: ['expired-node'],
          scopeMode: 'fixed',
          dynamicRootId: null,
          expiresDays: 1,
          createdAt: new Date('2020-01-01T00:00:00.000Z'),
          policySnapshot: {},
        },
        {
          allowedItemIds: ['active-shared'],
          rootItemIds: ['folder-shared'],
          scopeMode: 'entire-folder',
          dynamicRootId: 'folder-shared',
          expiresDays: 0,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          policySnapshot: {},
        },
      ]),
    );
    const queryRaw = jest.fn(() =>
      Promise.resolve([
        {
          id: 'subfolder-1',
          kind: 'folder',
          archivedAt: null,
        },
        {
          id: 'dynamic-child-1',
          kind: 'doc',
          archivedAt: null,
        },
      ]),
    );
    const repo = createFileNodesRepository({
      isSqlite: () => false,
      $queryRaw: queryRaw,
      fileNode: {
        count: jest.fn(() => Promise.resolve(0)),
        findMany,
      },
      shareLink: {
        findMany: shareLinkFindMany,
      },
    });

    await repo.search({
      workspaceId: 'workspace-default',
      parentNodeId: 'root-folder',
      type: 'other',
      query: 'Archive',
      shared: 'shared',
      createdTo: '2026-05-10',
    });

    expect(capturedWhere?.AND).toHaveLength(2);
    expect(capturedWhere?.parentNodeId).toEqual({
      in: ['root-folder', 'subfolder-1'],
    });
    expect(capturedWhere?.createdAt).toEqual({
      lte: new Date('2026-05-10T23:59:59.999Z'),
    });
    expect(capturedWhere?.id).toEqual({
      in: expect.arrayContaining([
        'folder-shared',
        'active-shared',
        'dynamic-child-1',
      ]) as unknown,
    });
    expect((capturedWhere?.id as { in: string[] }).in).not.toContain(
      'expired-node',
    );
  });

  it('throws structured STORAGE_QUOTA_EXCEEDED on workspace quota breach', async () => {
    const repo = {
      getStorageUsage: jest.fn(() =>
        Promise.resolve({ usedBytes: 90, quotaBytes: 100 }),
      ),
      getReservedUploadBytes: jest.fn(() => Promise.resolve(0)),
      recordAudit: jest.fn(() => Promise.resolve()),
    };
    const policy = new FileUploadPolicyService(
      repo as never,
      {
        getConfiguredQuotaBytes: jest.fn(() => Promise.resolve(null)),
      } as never,
    );

    await expect(
      policy.assertWithinWorkspaceQuota('workspace-default', 50, 'workspace'),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'STORAGE_QUOTA_EXCEEDED',
      },
    });
    await expect(
      policy.assertWithinWorkspaceQuota('workspace-default', 50, 'workspace'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('responds 304 Not Modified on conditional GET and HEAD downloads when ETag or Last-Modified matches', () => {
    const headers = new Map<string, unknown>();
    let statusCode = 0;
    const response = {
      setHeader: jest.fn((key: string, value: unknown) => {
        headers.set(key.toLowerCase(), value);
      }),
      status: jest.fn((code: number) => {
        statusCode = code;
      }),
      once: jest.fn(),
      off: jest.fn(),
      writableEnded: false,
    } as unknown as Response;

    const stream = Readable.from(['hello']);
    const destroy = jest.spyOn(stream, 'destroy');
    const request = {
      headers: { 'if-none-match': '"abc123"' },
      once: jest.fn(),
      off: jest.fn(),
    } as unknown as Request;

    const result = writeDownloadResponse(
      {
        acceptRanges: 'bytes',
        contentLength: 5,
        contentRange: null,
        contentType: 'text/plain',
        etag: '"abc123"',
        filename: 'hello.txt',
        lastModified: new Date('2026-06-01T10:00:00.000Z'),
        method: 'stream',
        purpose: 'download',
        statusCode: 200,
        stream,
      },
      request,
      response,
    );

    expect(result).toBeUndefined();
    expect(statusCode).toBe(304);
    expect(destroy).toHaveBeenCalledTimes(1);

    statusCode = 0;
    writeDownloadHeadResponse(
      {
        acceptRanges: 'bytes',
        contentLength: 5,
        contentRange: null,
        contentType: 'text/plain',
        etag: null,
        filename: 'hello.txt',
        lastModified: new Date('2026-06-01T10:00:00.000Z'),
        method: 'stream',
        purpose: 'download',
        statusCode: 200,
      },
      response,
      {
        headers: { 'if-modified-since': 'Mon, 01 Jun 2026 10:00:00 GMT' },
      } as unknown as Request,
    );
    expect(statusCode).toBe(304);
  });
});
