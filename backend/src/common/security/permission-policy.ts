export const PLATFORM_ROLES = ['owner', 'admin', 'user'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/**
 * Legacy `'member'` is retained only as an input alias and normalized to `'user'`.
 */
export type PermissionRole = PlatformRole | 'member';

export const WORKSPACE_ROLES = [
  'manager',
  'content_manager',
  'contributor',
  'viewer',
] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export type WorkspaceCapability =
  | 'node.read'
  | 'node.create'
  | 'node.edit_content'
  | 'node.modify_own'
  | 'node.modify_any'
  | 'node.delete_permanent'
  | 'tag.create'
  | 'tag.assign'
  | 'tag.manage'
  | 'share.create'
  | 'share.manage_own'
  | 'share.manage_any'
  | 'workspace.manage_members'
  | 'workspace.manage_settings'
  | 'workspace.manage_storage';

export type PermissionResource =
  | 'audit'
  | 'file'
  | 'settings'
  | 'share'
  | 'storage'
  | 'transfer'
  | 'user'
  | 'workspace';

export type PermissionAction =
  | 'delete'
  | 'download'
  | 'manage'
  | 'read'
  | 'share'
  | 'write';

type PermissionMatrix = Record<
  PlatformRole,
  Partial<Record<PermissionResource, readonly PermissionAction[]>>
>;

const allActions: readonly PermissionAction[] = [
  'delete',
  'download',
  'manage',
  'read',
  'share',
  'write',
];

export const permissionMatrix: PermissionMatrix = {
  owner: {
    audit: allActions,
    file: allActions,
    settings: allActions,
    share: allActions,
    storage: allActions,
    transfer: allActions,
    user: allActions,
    workspace: allActions,
  },
  admin: {
    audit: ['read', 'manage'],
    file: ['read', 'write', 'delete', 'download', 'share', 'manage'],
    settings: ['read', 'write', 'manage'],
    share: ['read', 'write', 'delete', 'manage'],
    storage: ['read', 'write', 'manage'],
    transfer: ['read', 'write', 'delete', 'manage'],
    user: ['read', 'write', 'manage'],
    workspace: ['read', 'write', 'manage'],
  },
  user: {
    file: ['read', 'write', 'delete', 'download', 'share'],
    share: ['read', 'write', 'delete'],
    storage: ['read'],
    transfer: ['read', 'write', 'delete'],
    user: ['read', 'write'],
    workspace: ['read'],
  },
};

const workspaceRoleCapabilities: Record<
  WorkspaceRole,
  ReadonlySet<WorkspaceCapability>
> = {
  manager: new Set<WorkspaceCapability>([
    'node.read',
    'node.create',
    'node.edit_content',
    'node.modify_own',
    'node.modify_any',
    'node.delete_permanent',
    'tag.create',
    'tag.assign',
    'tag.manage',
    'share.create',
    'share.manage_own',
    'share.manage_any',
    'workspace.manage_members',
    'workspace.manage_settings',
    'workspace.manage_storage',
  ]),
  content_manager: new Set<WorkspaceCapability>([
    'node.read',
    'node.create',
    'node.edit_content',
    'node.modify_own',
    'node.modify_any',
    'node.delete_permanent',
    'tag.create',
    'tag.assign',
    'tag.manage',
    'share.create',
    'share.manage_own',
    'share.manage_any',
  ]),
  contributor: new Set<WorkspaceCapability>([
    'node.read',
    'node.create',
    'node.edit_content',
    'node.modify_own',
    'tag.create',
    'tag.assign',
    'share.create',
    'share.manage_own',
  ]),
  viewer: new Set<WorkspaceCapability>(['node.read']),
};

export function normalizePlatformRole(
  role: string | null | undefined,
): PlatformRole {
  if (role === 'owner' || role === 'admin') return role;
  return 'user';
}

export function isPlatformAdminRole(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export function normalizeWorkspaceRole(
  role: string | null | undefined,
): WorkspaceRole | null {
  if (
    role === 'manager' ||
    role === 'content_manager' ||
    role === 'contributor' ||
    role === 'viewer'
  ) {
    return role;
  }
  return null;
}

export function canAccessResource(
  role: string | null | undefined,
  resource: PermissionResource,
  action: PermissionAction,
) {
  if (!role) return false;
  if (
    role !== 'owner' &&
    role !== 'admin' &&
    role !== 'user' &&
    role !== 'member'
  ) {
    return false;
  }
  const normalized = normalizePlatformRole(role);
  return permissionMatrix[normalized]?.[resource]?.includes(action) ?? false;
}

export function canWorkspaceRole(
  role: string | null | undefined,
  capability: WorkspaceCapability,
): boolean {
  const normalized = normalizeWorkspaceRole(role);
  if (!normalized) return false;
  return workspaceRoleCapabilities[normalized].has(capability);
}

export function resolveEffectiveWorkspaceRole(input: {
  actorRole?: string | null;
  workspaceId: string;
  workspaceRoles?: Record<string, WorkspaceRole>;
}): WorkspaceRole | null {
  if (isPlatformAdminRole(input.actorRole)) {
    return 'manager';
  }
  if (input.workspaceRoles !== undefined) {
    return normalizeWorkspaceRole(input.workspaceRoles[input.workspaceId]);
  }
  return null;
}

export function formatPermission(
  resource: PermissionResource,
  action: PermissionAction,
) {
  return `${resource}.${action}`;
}
