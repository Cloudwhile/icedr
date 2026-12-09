import { NotFoundException } from '@nestjs/common';
import { getFileNameConflictKey } from '../../common/security/file-name-policy';
import { createNode } from './file-upload-test-fixtures.helper';
import {
  createFileNodesServiceTestHarness,
  type FileNodesServiceTestHarness,
} from './file-upload-test-harness.helper';

describe('FileNodesService facade', () => {
  let nodes: FileNodesServiceTestHarness['nodes'];
  let repository: FileNodesServiceTestHarness['repository'];
  let service: FileNodesServiceTestHarness['service'];
  let storage: FileNodesServiceTestHarness['storage'];

  beforeEach(() => {
    ({ nodes, repository, service, storage } =
      createFileNodesServiceTestHarness());
  });

  it('lists file nodes from the repository', async () => {
    const nodes = await service.listFileNodes('workspace-default');

    expect(nodes.some((node) => node.id === 'roadmap')).toBe(true);
  });

  it('keeps archived GET listings read-only without triggering destructive trash cleanup (RFC 9110 §9.2.1)', async () => {
    const cleanupTrash = jest.fn(() =>
      Promise.resolve({ nodes: [], objectKeysToDelete: [], versions: [] }),
    );
    Object.assign(repository, {
      cleanupTrash,
      getPolicy: jest.fn(() =>
        Promise.resolve({
          trashRetentionDays: 30,
          versionRetentionCount: 20,
          versionRetentionDays: 180,
          updatedAt: new Date(0).toISOString(),
        }),
      ),
    });

    await expect(
      service.listFileNodes('workspace-default', null, { state: 'archived' }),
    ).resolves.toBeDefined();
    await Promise.resolve();

    expect(cleanupTrash).not.toHaveBeenCalled();
  });

  it('treats a null personal owner as an explicit list and usage filter', async () => {
    nodes.push(
      createNode({
        id: 'personal-unowned',
        workspaceId: 'workspace-default',
        spaceScope: 'personal',
        parentNodeId: null,
        name: 'Unowned.txt',
        kind: 'doc',
        mimeType: 'text/plain',
        sizeBytes: 7,
        objectKey: 'uploads/workspace-default/personal-unowned.txt',
        owner: 'Legacy User',
        ownerUserId: null,
        starred: false,
        archivedAt: null,
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      }),
    );

    const listed = await service.listFileNodes('workspace-default', null, {
      ownerUserId: null,
      spaceScope: 'personal',
    });
    const usage = await repository.getStorageUsage('workspace-default', {
      ownerUserId: null,
      spaceScope: 'personal',
    });

    expect(listed.map((node) => node.id)).toEqual(['personal-unowned']);
    expect(usage).toMatchObject({
      activeBytes: 7,
      fileCount: 1,
      folderCount: 0,
      usedBytes: 7,
    });
  });

  it('keeps repeated generated copy names unique and within the byte limit', async () => {
    const sourceName = `${'界'.repeat(83)}ab.txt`;
    expect(Buffer.byteLength(sourceName, 'utf8')).toBe(255);
    const source = createNode({
      id: 'long-name-source',
      workspaceId: 'workspace-default',
      parentNodeId: null,
      name: sourceName,
      kind: 'doc',
      mimeType: 'text/plain',
      sizeBytes: 32,
      objectKey: 'uploads/workspace-default/root/long-name-source.txt',
      owner: 'Workspace User',
      starred: false,
      archivedAt: null,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    });
    jest.spyOn(repository, 'findById').mockResolvedValue(source);

    const first = await service.copyFileNode(source.id, {});
    const second = await service.copyFileNode(source.id, {});

    for (const copy of [first, second]) {
      expect(copy.name.endsWith('.txt')).toBe(true);
      expect(Buffer.byteLength(copy.name, 'utf8')).toBeLessThanOrEqual(255);
    }
    expect(
      new Set([first.name, second.name].map(getFileNameConflictKey)).size,
    ).toBe(2);
  });

  it('copies a nested node to root when the destination is explicitly null', async () => {
    const source = nodes.find((node) => node.id === 'roadmap')!;
    const folder = createNode({
      ...source,
      id: 'parent-folder',
      kind: 'folder',
      name: 'Parent',
      objectKey: null,
    });
    nodes.push(folder);
    source.parentNodeId = folder.id;
    const copy = await service.copyFileNode(source.id, { parentNodeId: null });
    expect(copy.parentNodeId).toBeNull();
    const siblingCopy = await service.copyFileNode(source.id, {});
    expect(siblingCopy.parentNodeId).toBe(source.parentNodeId);
  });

  it('prevents member IDOR across personal spaces', async () => {
    const memberAccess = { actorRole: 'member', actorUserId: 'user-a' };

    await expect(
      service.getFileNode('personal-b', memberAccess),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createDownloadIntent('personal-b', {}, memberAccess),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.renameFileNode(
        'personal-b',
        { name: 'Stolen.txt' },
        memberAccess,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createFolder({
        workspaceId: 'workspace-default',
        name: 'Injected Folder',
        parentNodeId: 'personal-folder-b',
        spaceScope: 'personal',
        ownerUserId: 'user-a',
        ...memberAccess,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.getFileNode('personal-b', {
        actorRole: 'admin',
        actorUserId: 'admin-user',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.getFileNode('personal-b', {
        actorRole: 'owner',
        actorUserId: 'owner-user',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.getFileNode('personal-b', {
        actorRole: 'user',
        actorUserId: 'user-b',
      }),
    ).resolves.toMatchObject({ id: 'personal-b' });
  });

  it('preserves the oversized text edit error message', async () => {
    await expect(service.getFileNodeContent('large-log')).rejects.toThrow(
      'File is too large to edit as text',
    );
  });

  it('removes a newly written text object when its metadata transaction fails', async () => {
    const writeObjectText = jest.fn(() => Promise.resolve());
    Object.assign(storage, { writeObjectText });
    const transactionError = new Error('concurrent file update');
    Object.assign(repository, {
      replaceContentObject: jest.fn(() => Promise.reject(transactionError)),
    });

    await expect(
      service.updateFileNodeContent(
        'personal-a',
        { content: 'updated content' },
        { actorRole: 'member', actorUserId: 'user-a' },
      ),
    ).rejects.toBe(transactionError);

    const objectKey = writeObjectText.mock.calls[0]?.[0];
    expect(objectKey).toEqual(expect.any(String));
    expect(storage.deleteObject).toHaveBeenCalledWith(objectKey);
  });
});
