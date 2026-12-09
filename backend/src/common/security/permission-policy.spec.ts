import {
  canAccessResource,
  canWorkspaceRole,
  permissionMatrix,
  PLATFORM_ROLES,
  type PermissionAction,
  type PermissionResource,
} from './permission-policy';

describe('permission policy', () => {
  it('allows users (and legacy member alias) to use workspace resources without admin privileges', () => {
    for (const role of ['user', 'member'] as const) {
      expect(canAccessResource(role, 'workspace', 'read')).toBe(true);
      expect(canAccessResource(role, 'file', 'write')).toBe(true);
      expect(canAccessResource(role, 'file', 'download')).toBe(true);
      expect(canAccessResource(role, 'share', 'write')).toBe(true);
      expect(canAccessResource(role, 'transfer', 'delete')).toBe(true);
    }
  });

  it('keeps admin-only resources out of the user role', () => {
    expect(canAccessResource('user', 'audit', 'read')).toBe(false);
    expect(canAccessResource('user', 'settings', 'manage')).toBe(false);
    expect(canAccessResource('user', 'storage', 'manage')).toBe(false);
    expect(canAccessResource('user', 'share', 'manage')).toBe(false);
    expect(canAccessResource('member', 'audit', 'read')).toBe(false);
  });

  it('allows admins to manage backend administration resources', () => {
    expect(canAccessResource('admin', 'audit', 'read')).toBe(true);
    expect(canAccessResource('admin', 'settings', 'manage')).toBe(true);
    expect(canAccessResource('admin', 'storage', 'manage')).toBe(true);
    expect(canAccessResource('admin', 'share', 'manage')).toBe(true);
  });

  it('keeps the documented matrix explicit for every platform role', () => {
    const resources: PermissionResource[] = [
      'audit',
      'file',
      'settings',
      'share',
      'storage',
      'transfer',
      'user',
      'workspace',
    ];

    PLATFORM_ROLES.forEach((role) => {
      expect(permissionMatrix[role]).toBeDefined();
      resources.forEach((resource) => {
        const actions = permissionMatrix[role][resource] ?? [];
        actions.forEach((action: PermissionAction) => {
          expect(canAccessResource(role, resource, action)).toBe(true);
        });
      });
    });
  });

  it('enforces Google Shared Drives workspace role capabilities', () => {
    expect(canWorkspaceRole('viewer', 'node.read')).toBe(true);
    expect(canWorkspaceRole('viewer', 'node.create')).toBe(false);
    expect(canWorkspaceRole('viewer', 'share.create')).toBe(false);

    expect(canWorkspaceRole('contributor', 'node.create')).toBe(true);
    expect(canWorkspaceRole('contributor', 'node.edit_content')).toBe(true);
    expect(canWorkspaceRole('contributor', 'node.modify_own')).toBe(true);
    expect(canWorkspaceRole('contributor', 'node.modify_any')).toBe(false);
    expect(canWorkspaceRole('contributor', 'node.delete_permanent')).toBe(
      false,
    );
    expect(canWorkspaceRole('contributor', 'tag.create')).toBe(true);
    expect(canWorkspaceRole('contributor', 'tag.manage')).toBe(false);

    expect(canWorkspaceRole('content_manager', 'node.delete_permanent')).toBe(
      true,
    );
    expect(canWorkspaceRole('content_manager', 'tag.manage')).toBe(true);
    expect(
      canWorkspaceRole('content_manager', 'workspace.manage_members'),
    ).toBe(false);

    expect(canWorkspaceRole('manager', 'workspace.manage_members')).toBe(true);
    expect(canWorkspaceRole('manager', 'workspace.manage_settings')).toBe(true);
  });
});
