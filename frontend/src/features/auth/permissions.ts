import type { DriveModule } from "@/features/file/model";
import type { AuthUser, WorkspaceRole } from "@/lib/drive-api";

export type DrivePermissionModule = DriveModule | "settings";

export function isPlatformOwner(user: AuthUser | null | undefined) {
  return user?.role === "owner";
}

export function isAdminUser(user: AuthUser | null | undefined) {
  return user?.role === "admin" || user?.role === "owner";
}

export function isWorkspaceManager(
  user: AuthUser | null | undefined,
  workspaceId?: string | null,
): boolean {
  if (!user) return false;
  if (isAdminUser(user)) return true;
  if (!user.workspaceRoles) return false;
  if (workspaceId) {
    return user.workspaceRoles[workspaceId] === "manager";
  }
  return Object.values(user.workspaceRoles).includes("manager");
}

export function resolveUserWorkspaceRole(
  user: AuthUser | null | undefined,
  workspaceId?: string | null,
): WorkspaceRole | null {
  if (!user) return null;
  if (isAdminUser(user)) return "manager";
  if (!workspaceId) return null;
  return user.workspaceRoles?.[workspaceId] ?? null;
}

export function canAccessDriveModule(
  user: AuthUser | null | undefined,
  module: DrivePermissionModule,
) {
  if (!user) return false;
  if (user.role === "admin" || user.role === "owner") return true;
  if (user.role === "user" || user.role === "member") {
    return ["drive", "links", "transfers", "settings"].includes(module);
  }
  return false;
}
