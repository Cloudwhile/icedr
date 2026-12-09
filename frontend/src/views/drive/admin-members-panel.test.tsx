import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMessages } from "@/i18n/messages";
import { I18nProvider } from "@/i18n/react";
import { palettes } from "@/features/file/model";
import { AdminMembersPanel } from "./admin-members-panel";
import * as driveApi from "@/lib/drive-api";

vi.mock("@/lib/drive-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/drive-api")>(
    "@/lib/drive-api",
  );
  return {
    ...actual,
    addWorkspaceMember: vi.fn(),
    fetchAdminUsers: vi.fn(),
    fetchWorkspaceMembers: vi.fn(),
    removeWorkspaceMember: vi.fn(),
    updateAdminUserRole: vi.fn(),
    updateUserStorageQuota: vi.fn(),
    updateWorkspaceMemberRole: vi.fn(),
  };
});

describe("AdminMembersPanel", () => {
  const ownerUser: driveApi.AuthUser = {
    avatarUrl: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    displayName: "Root Owner",
    email: "owner@example.com",
    id: "user-owner",
    locale: null,
    role: "owner",
    theme: null,
    timezone: null,
    workspaceRoles: { "workspace-default": "manager" },
  };

  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(driveApi.fetchWorkspaceMembers).mockResolvedValue([
      {
        displayName: "Root Owner",
        email: "owner@example.com",
        joinedAt: "2026-01-01T00:00:00.000Z",
        personalUsedBytes: 1024,
        platformRole: "owner",
        storageQuotaBytes: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
        userId: "user-owner",
        workspaceId: "workspace-default",
        workspaceRole: "manager",
      },
      {
        displayName: "Bob Viewer",
        email: "bob@example.com",
        joinedAt: "2026-01-02T00:00:00.000Z",
        personalUsedBytes: 2048,
        platformRole: "user",
        storageQuotaBytes: 2 * 1024 * 1024 * 1024,
        updatedAt: "2026-01-02T00:00:00.000Z",
        userId: "user-bob",
        workspaceId: "workspace-default",
        workspaceRole: "viewer",
      },
    ]);
    vi.mocked(driveApi.fetchAdminUsers).mockResolvedValue([
      {
        createdAt: "2026-01-01T00:00:00.000Z",
        displayName: "Root Owner",
        email: "owner@example.com",
        emailVerified: true,
        id: "user-owner",
        personalUsedBytes: 1024,
        role: "owner",
        storageQuotaBytes: null,
        workspaceRoles: { "workspace-default": "manager" },
      },
    ]);
  });

  it("loads workspace members, disables removing the last manager, and adds a member", async () => {
    vi.mocked(driveApi.addWorkspaceMember).mockResolvedValue({
      displayName: "Carol",
      email: "carol@example.com",
      joinedAt: "2026-01-03T00:00:00.000Z",
      personalUsedBytes: 0,
      platformRole: "user",
      storageQuotaBytes: null,
      updatedAt: "2026-01-03T00:00:00.000Z",
      userId: "user-carol",
      workspaceId: "workspace-default",
      workspaceRole: "contributor",
    });

    render(
      <I18nProvider locale="en" messages={getMessages("en")}>
        <AdminMembersPanel
          currentUser={ownerUser}
          locale="en_US"
          palette={palettes.light}
          workspaceId="workspace-default"
          workspaces={[
            {
              createdAt: "2026-01-01T00:00:00.000Z",
              id: "workspace-default",
              memberCount: 2,
              name: "Default Workspace",
              rootNodeId: null,
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          ]}
        />
      </I18nProvider>,
    );

    expect(await screen.findByText("Root Owner")).toBeInTheDocument();
    expect(screen.getByText("Bob Viewer")).toBeInTheDocument();

    const removeButtons = screen.getAllByRole("button", { name: /Remove/i });
    expect(removeButtons[0]).toBeDisabled();
    expect(removeButtons[1]).not.toBeDisabled();

    fireEvent.change(screen.getByLabelText("User email"), {
      target: { value: "carol@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));

    await waitFor(() => {
      expect(driveApi.addWorkspaceMember).toHaveBeenCalledWith(
        "workspace-default",
        { email: "carol@example.com", role: "contributor" },
      );
    });
  });

  it("switches to the Platform Users & Roles tab for platform admins", async () => {
    render(
      <I18nProvider locale="en" messages={getMessages("en")}>
        <AdminMembersPanel
          currentUser={ownerUser}
          locale="en_US"
          palette={palettes.light}
          workspaceId="workspace-default"
          workspaces={[
            {
              createdAt: "2026-01-01T00:00:00.000Z",
              id: "workspace-default",
              memberCount: 2,
              name: "Default Workspace",
              rootNodeId: null,
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          ]}
        />
      </I18nProvider>,
    );

    const platformTab = await screen.findByRole("tab", {
      name: /Platform Users & Roles/i,
    });
    fireEvent.click(platformTab);

    expect(platformTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("Default Workspace · Manager")).toBeInTheDocument();
  });
});
