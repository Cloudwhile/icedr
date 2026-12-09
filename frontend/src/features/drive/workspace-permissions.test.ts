import { describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/drive-api";
import { resolveDrivePermissions } from "./workspace-permissions";

function makeUser(
  overrides: Partial<AuthUser> = {},
): AuthUser {
  return {
    avatarUrl: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    displayName: "Alice",
    email: "alice@example.com",
    id: "user-alice",
    locale: null,
    role: "user",
    theme: null,
    timezone: null,
    workspaceRoles: { "workspace-default": "contributor" },
    ...overrides,
  };
}

describe("resolveDrivePermissions", () => {
  it("makes workspace space read-only for viewers while keeping personal space fully writable", () => {
    const viewer = makeUser({
      workspaceRoles: { "workspace-default": "viewer" },
    });

    const workspacePerms = resolveDrivePermissions({
      spaceScope: "workspace",
      user: viewer,
      workspaceId: "workspace-default",
    });
    expect(workspacePerms.isReadOnly).toBe(true);
    expect(workspacePerms.canCreate).toBe(false);
    expect(workspacePerms.canEditContent).toBe(false);
    expect(workspacePerms.canCreateShare).toBe(false);
    expect(workspacePerms.canCreateTags).toBe(false);
    expect(workspacePerms.canAssignTags).toBe(false);
    expect(
      workspacePerms.canModifyItem({
        ownerUserId: viewer.id,
        spaceScope: "workspace",
      }),
    ).toBe(false);

    const personalPerms = resolveDrivePermissions({
      spaceScope: "personal",
      user: viewer,
      workspaceId: "workspace-default",
    });
    expect(personalPerms.isReadOnly).toBe(false);
    expect(personalPerms.canCreate).toBe(true);
    expect(personalPerms.canDeletePermanent).toBe(true);
    expect(personalPerms.canCreateShare).toBe(true);
    expect(personalPerms.canManageTags).toBe(true);
    expect(
      personalPerms.canModifyItem({
        ownerUserId: viewer.id,
        spaceScope: "personal",
      }),
    ).toBe(true);
  });

  it("enforces Shared Drives contributor boundaries in workspace space", () => {
    const contributor = makeUser({
      workspaceRoles: { "workspace-default": "contributor" },
    });

    const perms = resolveDrivePermissions({
      spaceScope: "workspace",
      user: contributor,
      workspaceId: "workspace-default",
    });
    expect(perms.canCreate).toBe(true);
    expect(perms.canEditContent).toBe(true);
    expect(perms.canCreateTags).toBe(true);
    expect(perms.canAssignTags).toBe(true);
    expect(perms.canManageTags).toBe(false);
    expect(perms.canDeletePermanent).toBe(false);
    expect(
      perms.canModifyItem({
        ownerUserId: contributor.id,
        spaceScope: "workspace",
      }),
    ).toBe(true);
    expect(
      perms.canModifyItem({
        ownerUserId: "user-bob",
        spaceScope: "workspace",
      }),
    ).toBe(false);
    expect(
      perms.canDeleteItemPermanently({
        ownerUserId: contributor.id,
        spaceScope: "workspace",
      }),
    ).toBe(false);
  });

  it("grants full content governance to content_manager without storage/member admin", () => {
    const cm = makeUser({
      workspaceRoles: { "workspace-default": "content_manager" },
    });
    const perms = resolveDrivePermissions({
      spaceScope: "workspace",
      user: cm,
      workspaceId: "workspace-default",
    });
    expect(perms.canModifyAny).toBe(true);
    expect(perms.canDeletePermanent).toBe(true);
    expect(perms.canManageTags).toBe(true);
    expect(perms.canManageAnyShare).toBe(true);
    expect(perms.canManageStorage).toBe(false);
    expect(perms.canManageMembers).toBe(false);
  });

  it("grants workspace governance to managers and platform owners", () => {
    const owner = makeUser({ role: "owner", workspaceRoles: {} });
    const perms = resolveDrivePermissions({
      spaceScope: "workspace",
      user: owner,
      workspaceId: "workspace-default",
    });
    expect(perms.workspaceRole).toBe("manager");
    expect(perms.canManageStorage).toBe(true);
    expect(perms.canManageMembers).toBe(true);
  });
});
