import type { AdminGuardService } from '../../common/security/admin-guard.service';
import type { FileNodeResponse } from './file-nodes.dto';
import { FileTagsController } from './file-tags.controller';
import type { FileTagsService } from './file-tags.service';

describe('FileTagsController', () => {
  const session = {
    expiresAt: '2026-12-31T00:00:00.000Z',
    token: 'tok',
    user: {
      createdAt: '2026-01-01T00:00:00.000Z',
      displayName: 'Alice',
      email: 'alice@example.com',
      id: 'user-1',
      role: 'member',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  };

  function createHarness() {
    const requirePermission = jest.fn(() => Promise.resolve(session));
    const adminGuard = {
      requirePermission,
    } as unknown as AdminGuardService;

    const sampleTag = {
      color: 'blue' as const,
      createdAt: '2026-12-08T00:00:00.000Z',
      id: 'tag-1',
      itemCount: 1,
      name: 'Important',
      spaceScope: 'workspace' as const,
      updatedAt: '2026-12-08T00:00:00.000Z',
      workspaceId: 'workspace-default',
    };

    const sampleNode: FileNodeResponse = {
      archivedAt: null,
      archivedBy: null,
      checksumAlgorithm: 'sha256',
      checksumValue: 'c'.repeat(64),
      createdAt: '2026-12-08T00:00:00.000Z',
      id: 'node-1',
      integrityStatus: 'verified',
      kind: 'doc',
      lastVerifiedAt: '2026-12-08T00:00:00.000Z',
      mimeType: 'text/plain',
      name: 'Notes.txt',
      objectKey: 'local/private/notes.txt',
      originalParentNodeId: null,
      originalPath: null,
      owner: 'Alice',
      ownerUserId: 'user-1',
      parentNodeId: null,
      previewCapability: {
        downloadOnly: false,
        maxPreviewBytes: 1024,
        reason: 'previewable',
        renderMode: 'text',
        sanitized: false,
        supported: true,
      },
      sizeBytes: 42,
      spaceScope: 'workspace',
      starred: false,
      tags: [{ color: 'blue', id: 'tag-1', name: 'Important' }],
      updatedAt: '2026-12-08T00:00:00.000Z',
      verificationFailureCode: null,
      workspaceId: 'workspace-default',
    };

    const listTags = jest.fn(() => Promise.resolve([sampleTag]));
    const fileTagsService = {
      createTag: jest.fn(() => Promise.resolve(sampleTag)),
      deleteTag: jest.fn(() =>
        Promise.resolve({ deleted: true as const, id: 'tag-1' }),
      ),
      listTags,
      mergeTag: jest.fn(() => Promise.resolve(sampleTag)),
      updateNodeTags: jest.fn(() => Promise.resolve(sampleNode)),
      updateTag: jest.fn(() => Promise.resolve(sampleTag)),
    } as unknown as FileTagsService;

    const controller = new FileTagsController(fileTagsService, adminGuard);
    return { controller, listTags, requirePermission };
  }

  it('enforces file:read on listTags and file:write on tag mutations', async () => {
    const { controller, listTags, requirePermission } = createHarness();

    await controller.listTags(
      { spaceScope: 'workspace', workspaceId: 'workspace-default' },
      'Bearer token',
    );
    expect(requirePermission).toHaveBeenCalledWith(
      'Bearer token',
      'file',
      'read',
    );
    expect(listTags).toHaveBeenCalledWith(
      { spaceScope: 'workspace', workspaceId: 'workspace-default' },
      { actorRole: 'member', actorUserId: 'user-1' },
    );

    await controller.createTag(
      { color: 'blue', name: 'Important', workspaceId: 'workspace-default' },
      'Bearer token',
    );
    await controller.updateTag('tag-1', { name: 'Urgent' }, 'Bearer token');
    await controller.mergeTag(
      'tag-1',
      { targetTagId: 'tag-2' },
      'Bearer token',
    );
    await controller.deleteTag('tag-1', 'Bearer token');

    expect(requirePermission).toHaveBeenLastCalledWith(
      'Bearer token',
      'file',
      'write',
    );
  });

  it('sanitizes internal storage keys when returning tagged file nodes', async () => {
    const { controller } = createHarness();

    const response = await controller.updateNodeTags(
      'node-1',
      { tagIds: ['tag-1'] },
      'Bearer token',
    );

    expect(response).not.toHaveProperty('objectKey');
    expect(response).not.toHaveProperty('checksumValue');
    expect(response.hasContent).toBe(true);
    expect(response.tags).toEqual([
      { color: 'blue', id: 'tag-1', name: 'Important' },
    ]);
  });
});
