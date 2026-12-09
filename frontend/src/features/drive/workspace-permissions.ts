import { isAdminUser, resolveUserWorkspaceRole } from "@/features/auth/permissions";
import type { DriveItem } from "@/features/file/model";
import type { AuthUser, DriveSpaceScope, WorkspaceRole } from "@/lib/drive-api";

export type WorkspaceCapability =
  | "node.read"
  | "node.create"
  | "node.edit_content"
  | "node.modify_own"
  | "node.modify_any"
  | "node.delete_permanent"
  | "tag.create"
  | "tag.assign"
  | "tag.manage"
  | "share.create"
  | "share.manage_own"
  | "share.manage_any"
  | "workspace.manage_members"
  | "workspace.manage_settings"
  | "workspace.manage_storage";

const WORKSPACE_ROLE_CAPABILITIES: Record<
  WorkspaceRole,
  ReadonlySet<WorkspaceCapability>
> = {
  viewer: new Set(["node.read"]),
  contributor: new Set([
    "node.read",
    "node.create",
    "node.edit_content",
    "node.modify_own",
    "tag.create",
    "tag.assign",
    "share.create",
    "share.manage_own",
  ]),
  content_manager: new Set([
    "node.read",
    "node.create",
    "node.edit_content",
    "node.modify_own",
    "node.modify_any",
    "node.delete_permanent",
    "tag.create",
    "tag.assign",
    "tag.manage",
    "share.create",
    "share.manage_own",
    "share.manage_any",
  ]),
  manager: new Set([
    "node.read",
    "node.create",
    "node.edit_content",
    "node.modify_own",
    "node.modify_any",
    "node.delete_permanent",
    "tag.create",
    "tag.assign",
    "tag.manage",
    "share.create",
    "share.manage_own",
    "share.manage_any",
    "workspace.manage_members",
    "workspace.manage_settings",
    "workspace.manage_storage",
  ]),
};

export function canWorkspaceRole(
  role: WorkspaceRole | null | undefined,
  capability: WorkspaceCapability,
): boolean {
  if (!role) return false;
  return WORKSPACE_ROLE_CAPABILITIES[role]?.has(capability) ?? false;
}

export type DrivePermissions = {
  workspaceRole: WorkspaceRole | null;
  isReadOnly: boolean;
  canCreate: boolean;
  canUpload: boolean;
  canEditContent: boolean;
  canModifyOwn: boolean;
  canModifyAny: boolean;
  canDeletePermanent: boolean;
  canCreateTags: boolean;
  canAssignTags: boolean;
  canManageTags: boolean;
  canCreateShare: boolean;
  canManageAnyShare: boolean;
  canManageStorage: boolean;
  canManageMembers: boolean;
  canModifyItem: (item: Pick<DriveItem, "ownerUserId" | "spaceScope">) => boolean;
  canDeleteItemPermanently: (
    item: Pick<DriveItem, "ownerUserId" | "spaceScope">,
  ) => boolean;
};

export function resolveDrivePermissions({
  spaceScope,
  user,
  workspaceId,
}: {
  spaceScope: DriveSpaceScope;
  user: AuthUser | null | undefined;
  workspaceId: string | null | undefined;
}): DrivePermissions {
  const effectiveWorkspaceRole = resolveEffectiveRoleForUi(user, workspaceId);

  if (spaceScope === "personal") {
    const canOperatePersonal = Boolean(user);
    return {
      workspaceRole: effectiveWorkspaceRole,
      isReadOnly: !canOperatePersonal,
      canCreate: canOperatePersonal,
      canUpload: canOperatePersonal,
      canEditContent: canOperatePersonal,
      canModifyOwn: canOperatePersonal,
      canModifyAny: canOperatePersonal,
      canDeletePermanent: canOperatePersonal,
      canCreateTags: canOperatePersonal,
      canAssignTags: canOperatePersonal,
      canManageTags: canOperatePersonal,
      canCreateShare: canOperatePersonal,
      canManageAnyShare: canOperatePersonal,
      canManageStorage: false,
      canManageMembers: canWorkspaceRole(
        effectiveWorkspaceRole,
        "workspace.manage_members",
      ),
      canModifyItem: () => canOperatePersonal,
      canDeleteItemPermanently: () => canOperatePersonal,
    };
  }

  const canCreate = canWorkspaceRole(effectiveWorkspaceRole, "node.create");
  const canEditContent = canWorkspaceRole(
    effectiveWorkspaceRole,
    "node.edit_content",
  );
  const canModifyOwn = canWorkspaceRole(
    effectiveWorkspaceRole,
    "node.modify_own",
  );
  const canModifyAny = canWorkspaceRole(
    effectiveWorkspaceRole,
    "node.modify_any",
  );
  const canDeletePermanent = canWorkspaceRole(
    effectiveWorkspaceRole,
    "node.delete_permanent",
  );
  const canCreateTags = canWorkspaceRole(effectiveWorkspaceRole, "tag.create");
  const canAssignTags = canWorkspaceRole(effectiveWorkspaceRole, "tag.assign");
  const canManageTags = canWorkspaceRole(effectiveWorkspaceRole, "tag.manage");
  const canCreateShare = canWorkspaceRole(
    effectiveWorkspaceRole,
    "share.create",
  );
  const canManageAnyShare = canWorkspaceRole(
    effectiveWorkspaceRole,
    "share.manage_any",
  );
  const canManageStorage =
    isAdminUser(user) ||
    canWorkspaceRole(effectiveWorkspaceRole, "workspace.manage_storage");
  const canManageMembers =
    isAdminUser(user) ||
    canWorkspaceRole(effectiveWorkspaceRole, "workspace.manage_members");

  return {
    workspaceRole: effectiveWorkspaceRole,
    isReadOnly: !canCreate,
    canCreate,
    canUpload: canCreate,
    canEditContent,
    canModifyOwn,
    canModifyAny,
    canDeletePermanent,
    canCreateTags,
    canAssignTags,
    canManageTags,
    canCreateShare,
    canManageAnyShare,
    canManageStorage,
    canManageMembers,
    canModifyItem: (item) => {
      if (item.spaceScope === "personal") {
        return Boolean(user && item.ownerUserId === user.id);
      }
      if (canModifyAny) return true;
      if (!canModifyOwn) return false;
      return Boolean(user?.id && item.ownerUserId === user.id);
    },
    canDeleteItemPermanently: (item) => {
      if (item.spaceScope === "personal") {
        return Boolean(user && item.ownerUserId === user.id);
      }
      return canDeletePermanent;
    },
  };
}

function resolveEffectiveRoleForUi(
  user: AuthUser | null | undefined,
  workspaceId: string | null | undefined,
): WorkspaceRole | null {
  if (!user) return null;
  if (isAdminUser(user)) return "manager";
  if (user.workspaceRoles !== undefined) {
    return resolveUserWorkspaceRole(user, workspaceId);
  }
  // Legacy sessions/fixtures without hydrated workspaceRoles default to contributor.
  return "contributor";
}
