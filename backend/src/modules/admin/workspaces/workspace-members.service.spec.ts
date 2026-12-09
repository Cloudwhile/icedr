import { ConflictException, ForbiddenException } from '@nestjs/common';
import { WorkspaceMembersRepository } from './workspace-members.repository';
import { WorkspaceMembersService } from './workspace-members.service';
import { WorkspacesRepository } from './workspaces.repository';

describe('WorkspaceMembersService', () => {
  function createHarness() {
    const members = new Map<
      string,
      {
        workspaceId: string;
        userId: string;
        role: string;
        createdAt: Date;
        updatedAt: Date;
        user: {
          id: string;
          email: string;
          displayName: string;
          role: string;
          storageQuotaBytes: bigint | null;
        };
      }
    >();
    const users = new Map<
      string,
      {
        id: string;
        email: string;
        displayName: string;
        role: string;
        storageQuotaBytes: bigint | null;
        emailVerifiedAt: Date | null;
        createdAt: Date;
      }
    >([
      [
        'u-owner',
        {
          id: 'u-owner',
          email: 'owner@example.com',
          displayName: 'Owner',
          role: 'owner',
          storageQuotaBytes: null,
          emailVerifiedAt: new Date(),
          createdAt: new Date(),
        },
      ],
      [
        'u-admin',
        {
          id: 'u-admin',
          email: 'admin@example.com',
          displayName: 'Admin',
          role: 'admin',
          storageQuotaBytes: null,
          emailVerifiedAt: new Date(),
          createdAt: new Date(),
        },
      ],
      [
        'u-user',
        {
          id: 'u-user',
          email: 'user@example.com',
          displayName: 'User',
          role: 'user',
          storageQuotaBytes: null,
          emailVerifiedAt: new Date(),
          createdAt: new Date(),
        },
      ],
    ]);

    members.set('workspace-default:u-owner', {
      workspaceId: 'workspace-default',
      userId: 'u-owner',
      role: 'manager',
      createdAt: new Date(),
      updatedAt: new Date(),
      user: users.get('u-owner')!,
    });
    members.set('workspace-default:u-user', {
      workspaceId: 'workspace-default',
      userId: 'u-user',
      role: 'contributor',
      createdAt: new Date(),
      updatedAt: new Date(),
      user: users.get('u-user')!,
    });

    const repo = {
      listMembers: jest.fn((workspaceId: string) =>
        Promise.resolve(
          [...members.values()]
            .filter((item) => item.workspaceId === workspaceId)
            .map((item) => ({
              workspaceId: item.workspaceId,
              userId: item.userId,
              email: item.user.email,
              displayName: item.user.displayName,
              platformRole: item.user.role,
              workspaceRole: item.role,
              storageQuotaBytes: null,
              personalUsedBytes: 0,
              joinedAt: item.createdAt.toISOString(),
              updatedAt: item.updatedAt.toISOString(),
            })),
        ),
      ),
      findMember: jest.fn((workspaceId: string, userId: string) =>
        Promise.resolve(members.get(`${workspaceId}:${userId}`) ?? null),
      ),
      countManagers: jest.fn((workspaceId: string) =>
        Promise.resolve(
          [...members.values()].filter(
            (item) =>
              item.workspaceId === workspaceId && item.role === 'manager',
          ).length,
        ),
      ),
      upsertMember: jest.fn(
        (workspaceId: string, userId: string, role: string) => {
          const user = users.get(userId)!;
          members.set(`${workspaceId}:${userId}`, {
            workspaceId,
            userId,
            role,
            createdAt: new Date(),
            updatedAt: new Date(),
            user,
          });
          return Promise.resolve();
        },
      ),
      removeMember: jest.fn((workspaceId: string, userId: string) => {
        members.delete(`${workspaceId}:${userId}`);
        return Promise.resolve();
      }),
      findUserByIdOrEmail: jest.fn(
        (input: { userId?: string; email?: string }) =>
          Promise.resolve(
            input.userId
              ? (users.get(input.userId) ?? null)
              : ([...users.values()].find((u) => u.email === input.email) ??
                  null),
          ),
      ),
      listPlatformUsers: jest.fn(() =>
        Promise.resolve(
          [...users.values()].map((u) => ({
            id: u.id,
            email: u.email,
            displayName: u.displayName,
            role: u.role,
            emailVerified: Boolean(u.emailVerifiedAt),
            storageQuotaBytes: null,
            personalUsedBytes: 0,
            workspaceRoles: {},
            createdAt: u.createdAt.toISOString(),
          })),
        ),
      ),
      countPlatformOwners: jest.fn(() =>
        Promise.resolve(
          [...users.values()].filter((u) => u.role === 'owner').length,
        ),
      ),
      updatePlatformUserRole: jest.fn((userId: string, role: string) => {
        const user = users.get(userId)!;
        user.role = role;
        return Promise.resolve(user);
      }),
    };
    const workspacesRepo = {
      findById: jest.fn((id: string) =>
        Promise.resolve(
          id === 'workspace-default'
            ? {
                id: 'workspace-default',
                name: 'Default Workspace',
                rootNodeId: null,
                memberCount: members.size,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              }
            : null,
        ),
      ),
    };
    return {
      service: new WorkspaceMembersService(
        repo as unknown as WorkspaceMembersRepository,
        workspacesRepo as unknown as WorkspacesRepository,
      ),
      repo,
    };
  }

  it('protects the last manager in a workspace from demotion or removal', async () => {
    const { service } = createHarness();
    const ownerActor = {
      actorUserId: 'u-owner',
      actorPlatformRole: 'owner' as const,
    };

    await expect(
      service.updateMemberRole(
        'workspace-default',
        'u-owner',
        { role: 'viewer' },
        ownerActor,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.removeMember('workspace-default', 'u-owner', ownerActor),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('prevents non-owners from modifying owner roles or promoting to owner', async () => {
    const { service } = createHarness();
    const adminActor = {
      actorUserId: 'u-admin',
      actorPlatformRole: 'admin' as const,
    };

    await expect(
      service.updatePlatformUserRole('u-owner', { role: 'user' }, adminActor),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.updatePlatformUserRole('u-user', { role: 'owner' }, adminActor),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('protects the last platform owner from demotion', async () => {
    const { service } = createHarness();
    await expect(
      service.updatePlatformUserRole(
        'u-owner',
        { role: 'admin' },
        { actorUserId: 'u-owner', actorPlatformRole: 'owner' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates workspace member role and allows promoting user to content_manager', async () => {
    const { service } = createHarness();
    const updated = await service.updateMemberRole(
      'workspace-default',
      'u-user',
      { role: 'content_manager' },
      { actorUserId: 'u-owner', actorPlatformRole: 'owner' },
    );
    expect(updated.workspaceRole).toBe('content_manager');
  });
});
