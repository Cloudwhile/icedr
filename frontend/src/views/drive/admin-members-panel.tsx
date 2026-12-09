/*
 * Constraint brief (Refactoring UI Workflow B + modern-web-guidance responsive-table & tabs):
 * - Primary content: Workspace members & platform users tables with inline role selectors.
 * - Secondary content: Add-member form & personal storage quota controls.
 * - Tertiary content: Joined/created dates, email verification badges, workspace role summaries.
 * - Primary CTA: Single solid "Add member" submit button in the Workspace Members card.
 */
"use client";

import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { ActionButton } from "@/components/ui/action-button";
import { AppAlert } from "@/components/ui/app-alert";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { showAppToast } from "@/components/ui/app-toast-store";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { LdrsLoadingState } from "@/components/common/ui/loading-state";
import { isAdminUser, isPlatformOwner } from "@/features/auth/permissions";
import { formatFileSize, type Locale, type Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import {
  addWorkspaceMember,
  fetchAdminUsers,
  fetchWorkspaceMembers,
  getDriveApiErrorMessage,
  removeWorkspaceMember,
  updateAdminUserRole,
  updateUserStorageQuota,
  updateWorkspaceMemberRole,
  type AdminPlatformUserResponse,
  type AuthUser,
  type WorkspaceMemberResponse,
  type WorkspaceResponse,
  type WorkspaceRole,
} from "@/lib/drive-api";
import { LocalIcon, StatusPill, ToolButton } from "./drive-primitives";

type MembersTab = "workspace" | "platform";

const WORKSPACE_ROLES: WorkspaceRole[] = [
  "manager",
  "content_manager",
  "contributor",
  "viewer",
];

const PLATFORM_ROLES: Array<"owner" | "admin" | "user"> = [
  "owner",
  "admin",
  "user",
];

const GIB = 1024 * 1024 * 1024;

export type AdminMembersPanelProps = {
  currentUser: AuthUser | null;
  locale: Locale;
  palette: Palette;
  refreshSignal?: number;
  workspaceId: string;
  workspaces: WorkspaceResponse[];
};

export function AdminMembersPanel({
  currentUser,
  locale,
  palette,
  refreshSignal = 0,
  workspaceId,
  workspaces,
}: AdminMembersPanelProps) {
  const t = useTranslations();
  const canManagePlatformUsers = isAdminUser(currentUser);
  const callerIsOwner = isPlatformOwner(currentUser);
  const [activeTab, setActiveTab] = useState<MembersTab>("workspace");
  const effectiveTab: MembersTab =
    !canManagePlatformUsers && activeTab === "platform"
      ? "workspace"
      : activeTab;

  const [members, setMembers] = useState<WorkspaceMemberResponse[]>([]);
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersError, setMembersError] = useState<string | null>(null);

  const [platformUsers, setPlatformUsers] = useState<AdminPlatformUserResponse[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<WorkspaceRole>("contributor");
  const [addingMember, setAddingMember] = useState(false);

  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, string>>({});
  const [pendingRemove, setPendingRemove] =
    useState<WorkspaceMemberResponse | null>(null);

  const workspaceTableCaptionId = useId();
  const platformTableCaptionId = useId();
  const addEmailId = useId();
  const addRoleId = useId();
  const tabPrefixId = useId();

  const workspaceNameById = useMemo(
    () => new Map(workspaces.map((ws) => [ws.id, ws.name])),
    [workspaces],
  );
  const activeWorkspaceName =
    workspaceNameById.get(workspaceId) ?? workspaceId;

  const loadWorkspaceMembers = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const list = await fetchWorkspaceMembers(workspaceId, { signal });
        if (signal?.aborted) return;
        setMembers(list);
        setMembersError(null);
        setQuotaDrafts(
          Object.fromEntries(
            list.map((member) => [
              member.userId,
              member.storageQuotaBytes !== null
                ? formatBytesAsGiB(member.storageQuotaBytes)
                : "",
            ]),
          ),
        );
      } catch (error) {
        if (signal?.aborted) return;
        setMembersError(
          getDriveApiErrorMessage(error, t, {
            fallbackKey: "admin.loadFailed",
          }),
        );
      } finally {
        if (!signal?.aborted) setMembersLoading(false);
      }
    },
    [t, workspaceId],
  );

  const loadPlatformUsers = useCallback(
    async (signal?: AbortSignal) => {
      if (!canManagePlatformUsers) return;
      try {
        const list = await fetchAdminUsers({ signal });
        if (signal?.aborted) return;
        setPlatformUsers(list);
        setUsersError(null);
      } catch (error) {
        if (signal?.aborted) return;
        setUsersError(
          getDriveApiErrorMessage(error, t, {
            fallbackKey: "admin.loadFailed",
          }),
        );
      } finally {
        if (!signal?.aborted) setUsersLoading(false);
      }
    },
    [canManagePlatformUsers, t],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchWorkspaceMembers(workspaceId, { signal: controller.signal })
      .then((list) => {
        if (controller.signal.aborted) return;
        setMembers(list);
        setMembersError(null);
        setQuotaDrafts(
          Object.fromEntries(
            list.map((member) => [
              member.userId,
              member.storageQuotaBytes !== null
                ? formatBytesAsGiB(member.storageQuotaBytes)
                : "",
            ]),
          ),
        );
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setMembersError(
          getDriveApiErrorMessage(error, t, {
            fallbackKey: "admin.loadFailed",
          }),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setMembersLoading(false);
      });

    if (canManagePlatformUsers) {
      void fetchAdminUsers({ signal: controller.signal })
        .then((list) => {
          if (controller.signal.aborted) return;
          setPlatformUsers(list);
          setUsersError(null);
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setUsersError(
            getDriveApiErrorMessage(error, t, {
              fallbackKey: "admin.loadFailed",
            }),
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) setUsersLoading(false);
        });
    }

    return () => controller.abort();
  }, [canManagePlatformUsers, refreshSignal, t, workspaceId]);

  const managerCount = useMemo(
    () => members.filter((member) => member.workspaceRole === "manager").length,
    [members],
  );
  const ownerCount = useMemo(
    () => platformUsers.filter((user) => user.role === "owner").length,
    [platformUsers],
  );

  const workspaceRoleOptions = useMemo(
    () =>
      WORKSPACE_ROLES.map((role) => ({
        label: t(`roles.workspace.${role}`),
        value: role,
      })),
    [t],
  );

  const handleAddMember = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = newEmail.trim();
    if (!email || addingMember) return;
    setAddingMember(true);
    try {
      await addWorkspaceMember(workspaceId, { email, role: newRole });
      setNewEmail("");
      showAppToast({ title: t("admin.members.added"), tone: "success" });
      await Promise.all([
        loadWorkspaceMembers(),
        canManagePlatformUsers ? loadPlatformUsers() : Promise.resolve(),
      ]);
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setAddingMember(false);
    }
  };

  const handleChangeWorkspaceRole = async (
    member: WorkspaceMemberResponse,
    role: WorkspaceRole,
  ) => {
    if (member.workspaceRole === role || busyUserId) return;
    setBusyUserId(member.userId);
    try {
      const updated = await updateWorkspaceMemberRole(
        workspaceId,
        member.userId,
        role,
      );
      setMembers((current) =>
        current.map((item) =>
          item.userId === member.userId ? updated : item,
        ),
      );
      if (canManagePlatformUsers) {
        void loadPlatformUsers();
      }
      showAppToast({ title: t("admin.saved"), tone: "success" });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSaveMemberQuota = async (member: WorkspaceMemberResponse) => {
    if (busyUserId) return;
    const raw = (quotaDrafts[member.userId] ?? "").trim();
    let quotaBytes: number | null = null;
    if (raw) {
      const parsedGiB = Number(raw);
      if (!Number.isFinite(parsedGiB) || parsedGiB <= 0) {
        showAppToast({
          title: t("errors.storageQuotaInvalid"),
          tone: "error",
        });
        return;
      }
      quotaBytes = Math.round(parsedGiB * GIB);
    }
    setBusyUserId(member.userId);
    try {
      const updated = await updateUserStorageQuota({
        quotaBytes,
        userId: member.userId,
        workspaceId,
      });
      setMembers((current) =>
        current.map((item) =>
          item.userId === member.userId
            ? { ...item, storageQuotaBytes: updated.quotaBytes }
            : item,
        ),
      );
      setQuotaDrafts((current) => ({
        ...current,
        [member.userId]:
          updated.quotaBytes !== null
            ? formatBytesAsGiB(updated.quotaBytes)
            : "",
      }));
      showAppToast({ title: t("admin.saved"), tone: "success" });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!pendingRemove || busyUserId) return;
    const target = pendingRemove;
    setBusyUserId(target.userId);
    try {
      await removeWorkspaceMember(workspaceId, target.userId);
      setMembers((current) =>
        current.filter((item) => item.userId !== target.userId),
      );
      setPendingRemove(null);
      if (canManagePlatformUsers) {
        void loadPlatformUsers();
      }
      showAppToast({ title: t("admin.members.removed"), tone: "success" });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleChangePlatformRole = async (
    user: AdminPlatformUserResponse,
    role: "owner" | "admin" | "user",
  ) => {
    if (user.role === role || busyUserId) return;
    setBusyUserId(user.id);
    try {
      const updated = await updateAdminUserRole(user.id, role);
      setPlatformUsers((current) =>
        current.map((item) => (item.id === user.id ? updated : item)),
      );
      void loadWorkspaceMembers();
      showAppToast({ title: t("admin.saved"), tone: "success" });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const tabs: Array<{ count: number; id: MembersTab; label: string }> = [
    {
      count: members.length,
      id: "workspace",
      label: t("admin.members.workspaceTab"),
    },
    ...(canManagePlatformUsers
      ? [
          {
            count: platformUsers.length,
            id: "platform" as const,
            label: t("admin.members.platformTab"),
          },
        ]
      : []),
  ];

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (tabs.length < 2) return;
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    setActiveTab(nextTab.id);
    document.getElementById(`${tabPrefixId}-tab-${nextTab.id}`)?.focus();
  };

  return (
    <div className="admin-members-stack">
      <div
        aria-label={t("admin.members.title")}
        className="admin-members-tabs"
        role="tablist"
      >
        {tabs.map((tab, index) => {
          const selected = effectiveTab === tab.id;
          return (
            <button
              aria-selected={selected}
              className="admin-members-tab"
              id={`${tabPrefixId}-tab-${tab.id}`}
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              role="tab"
              tabIndex={selected ? 0 : -1}
              type="button"
            >
              <span>{tab.label}</span>
              <span className="admin-members-tab-count">{tab.count}</span>
            </button>
          );
        })}
      </div>

      {effectiveTab === "workspace" ? (
        <div
          aria-labelledby={`${tabPrefixId}-tab-workspace`}
          className="admin-members-stack"
          role="tabpanel"
        >
          <section className="admin-members-card">
            <div className="admin-members-card-header">
              <div>
                <h2 className="admin-members-card-title">
                  {t("admin.members.addTitle", {
                    workspace: activeWorkspaceName,
                  })}
                </h2>
                <p className="admin-members-card-desc">
                  {t("admin.members.addSubtitle")}
                </p>
              </div>
            </div>
            <form
              className="admin-members-add-form"
              onSubmit={(event) => void handleAddMember(event)}
            >
              <div className="admin-members-field">
                <label htmlFor={addEmailId}>
                  {t("admin.members.emailLabel")}
                </label>
                <AppInput
                  id={addEmailId}
                  onChange={(event) => setNewEmail(event.target.value)}
                  palette={palette}
                  placeholder={t("admin.members.emailPlaceholder")}
                  required
                  type="email"
                  value={newEmail}
                />
              </div>
              <div className="admin-members-field">
                <label htmlFor={addRoleId}>
                  {t("admin.members.workspaceRoleLabel")}
                </label>
                <AppSelect
                  id={addRoleId}
                  onChange={(event) =>
                    setNewRole(event.target.value as WorkspaceRole)
                  }
                  options={workspaceRoleOptions}
                  palette={palette}
                  value={newRole}
                />
              </div>
              <ActionButton
                disabled={addingMember || !newEmail.trim()}
                icon={<LocalIcon name="plus" size={15} />}
                palette={palette}
                tone="primary"
                type="submit"
              >
                {t("admin.members.addAction")}
              </ActionButton>
            </form>
          </section>

          {membersError ? (
            <AppAlert compact tone="danger">
              {membersError}
            </AppAlert>
          ) : null}

          {membersLoading && members.length === 0 ? (
            <LdrsLoadingState
              label={t("app.loading")}
              minHeight="220px"
              palette={palette}
              size={28}
            />
          ) : members.length === 0 ? (
            <div className="admin-members-card">
              <div className="admin-members-empty">
                {t("admin.members.empty")}
              </div>
            </div>
          ) : (
            <div
              aria-labelledby={workspaceTableCaptionId}
              className="admin-members-table-wrapper"
              role="region"
              tabIndex={0}
            >
              <table className="admin-members-table">
                <caption id={workspaceTableCaptionId}>
                  {t("admin.members.workspaceTab")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t("admin.members.colMember")}</th>
                    <th scope="col">{t("admin.members.colPlatformRole")}</th>
                    <th scope="col">{t("admin.members.colWorkspaceRole")}</th>
                    <th scope="col">{t("admin.members.colPersonalQuota")}</th>
                    <th scope="col">{t("admin.members.colActions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => {
                    const isBusy = busyUserId === member.userId;
                    const isLastManager =
                      member.workspaceRole === "manager" && managerCount <= 1;
                    const protectedOwner =
                      member.platformRole === "owner" && !callerIsOwner;
                    const removeDisabled =
                      isBusy || isLastManager || protectedOwner;

                    return (
                      <tr key={member.userId}>
                        <th scope="row">
                          <div className="admin-members-identity">
                            <span className="admin-members-name">
                              <span>{member.displayName}</span>
                              {currentUser?.id === member.userId ? (
                                <StatusPill palette={palette} tone="info">
                                  {t("admin.members.youBadge")}
                                </StatusPill>
                              ) : null}
                            </span>
                            <span className="admin-members-email">
                              {member.email}
                            </span>
                          </div>
                        </th>
                        <td data-label={t("admin.members.colPlatformRole")}>
                          <StatusPill
                            palette={palette}
                            tone={
                              member.platformRole === "owner"
                                ? "warning"
                                : member.platformRole === "admin"
                                  ? "info"
                                  : "neutral"
                            }
                          >
                            {t(`roles.platform.${member.platformRole}`)}
                          </StatusPill>
                        </td>
                        <td data-label={t("admin.members.colWorkspaceRole")}>
                          <div className="admin-members-role-select">
                            <AppSelect
                              aria-label={`${member.displayName} ${t("admin.members.colWorkspaceRole")}`}
                              disabled={isBusy || protectedOwner}
                              onChange={(event) =>
                                void handleChangeWorkspaceRole(
                                  member,
                                  event.target.value as WorkspaceRole,
                                )
                              }
                              options={workspaceRoleOptions}
                              palette={palette}
                              value={member.workspaceRole}
                            />
                          </div>
                        </td>
                        <td data-label={t("admin.members.colPersonalQuota")}>
                          <div className="admin-members-quota-cell">
                            <span className="admin-members-quota-usage">
                              {formatFileSize(member.personalUsedBytes, locale)}
                              {" / "}
                              {member.storageQuotaBytes !== null
                                ? formatFileSize(
                                    member.storageQuotaBytes,
                                    locale,
                                  )
                                : t("admin.members.quotaDefault")}
                            </span>
                            <div className="admin-members-quota-controls">
                              <div className="admin-members-quota-input">
                                <AppInput
                                  aria-label={`${member.displayName} ${t("admin.members.quotaInputAria")}`}
                                  disabled={isBusy}
                                  min="0.1"
                                  onChange={(event) =>
                                    setQuotaDrafts((current) => ({
                                      ...current,
                                      [member.userId]: event.target.value,
                                    }))
                                  }
                                  palette={palette}
                                  placeholder={t("admin.members.quotaPlaceholder")}
                                  step="0.5"
                                  type="number"
                                  value={quotaDrafts[member.userId] ?? ""}
                                />
                              </div>
                              <ToolButton
                                disabled={isBusy}
                                isPending={isBusy}
                                label={t("actions.save")}
                                onClick={() => void handleSaveMemberQuota(member)}
                                palette={palette}
                                showLabel
                                size="sm"
                                visual="surface"
                              >
                                <LocalIcon name="tick" size={14} />
                              </ToolButton>
                            </div>
                          </div>
                        </td>
                        <td data-label={t("admin.members.colActions")}>
                          <div className="admin-members-actions">
                            <ToolButton
                              disabled={removeDisabled}
                              disabledReason={
                                isLastManager
                                  ? t("errors.workspaceLastManagerProtected")
                                  : protectedOwner
                                    ? t("errors.platformLastOwnerProtected")
                                    : undefined
                              }
                              label={t("admin.members.removeAction")}
                              onClick={() => setPendingRemove(member)}
                              palette={palette}
                              showLabel
                              size="sm"
                              tone="danger"
                              visual="surface"
                            >
                              <LocalIcon name="trash" size={14} />
                            </ToolButton>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div
          aria-labelledby={`${tabPrefixId}-tab-platform`}
          className="admin-members-stack"
          role="tabpanel"
        >
          {usersError ? (
            <AppAlert compact tone="danger">
              {usersError}
            </AppAlert>
          ) : null}

          {usersLoading && platformUsers.length === 0 ? (
            <LdrsLoadingState
              label={t("app.loading")}
              minHeight="220px"
              palette={palette}
              size={28}
            />
          ) : platformUsers.length === 0 ? (
            <div className="admin-members-card">
              <div className="admin-members-empty">
                {t("admin.members.empty")}
              </div>
            </div>
          ) : (
            <div
              aria-labelledby={platformTableCaptionId}
              className="admin-members-table-wrapper"
              role="region"
              tabIndex={0}
            >
              <table className="admin-members-table">
                <caption id={platformTableCaptionId}>
                  {t("admin.members.platformTab")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t("admin.members.colMember")}</th>
                    <th scope="col">{t("admin.members.colPlatformRole")}</th>
                    <th scope="col">{t("admin.members.colWorkspaces")}</th>
                    <th scope="col">{t("admin.members.colPersonalUsage")}</th>
                  </tr>
                </thead>
                <tbody>
                  {platformUsers.map((user) => {
                    const isBusy = busyUserId === user.id;
                    const isLastOwner =
                      user.role === "owner" && ownerCount <= 1;
                    const canEditTarget =
                      callerIsOwner ||
                      (user.role !== "owner" && user.role !== "admin");
                    const roleOptions = PLATFORM_ROLES.filter(
                      (role) => callerIsOwner || role !== "owner",
                    ).map((role) => ({
                      label: t(`roles.platform.${role}`),
                      value: role,
                    }));
                    const workspaceRoleEntries = Object.entries(
                      user.workspaceRoles,
                    );

                    return (
                      <tr key={user.id}>
                        <th scope="row">
                          <div className="admin-members-identity">
                            <span className="admin-members-name">
                              <span>{user.displayName}</span>
                              {currentUser?.id === user.id ? (
                                <StatusPill palette={palette} tone="info">
                                  {t("admin.members.youBadge")}
                                </StatusPill>
                              ) : null}
                            </span>
                            <span className="admin-members-email">
                              {user.email}
                            </span>
                          </div>
                        </th>
                        <td data-label={t("admin.members.colPlatformRole")}>
                          <div className="admin-members-role-select">
                            <AppSelect
                              aria-label={`${user.displayName} ${t("admin.members.colPlatformRole")}`}
                              disabled={isBusy || !canEditTarget || isLastOwner}
                              onChange={(event) =>
                                void handleChangePlatformRole(
                                  user,
                                  event.target.value as
                                    | "owner"
                                    | "admin"
                                    | "user",
                                )
                              }
                              options={
                                roleOptions.some((o) => o.value === user.role)
                                  ? roleOptions
                                  : [
                                      {
                                        label: t(`roles.platform.${user.role}`),
                                        value: user.role,
                                      },
                                      ...roleOptions,
                                    ]
                              }
                              palette={palette}
                              value={user.role}
                            />
                          </div>
                        </td>
                        <td data-label={t("admin.members.colWorkspaces")}>
                          <div className="admin-members-workspace-badges">
                            {workspaceRoleEntries.length === 0 ? (
                              <span className="admin-members-email">--</span>
                            ) : (
                              workspaceRoleEntries.map(([wsId, wsRole]) => (
                                <StatusPill
                                  key={wsId}
                                  palette={palette}
                                  tone="neutral"
                                >
                                  {`${workspaceNameById.get(wsId) ?? wsId} · ${t(`roles.workspace.${wsRole}`)}`}
                                </StatusPill>
                              ))
                            )}
                          </div>
                        </td>
                        <td data-label={t("admin.members.colPersonalUsage")}>
                          <span className="admin-members-quota-usage">
                            {formatFileSize(user.personalUsedBytes, locale)}
                            {" / "}
                            {user.storageQuotaBytes !== null
                              ? formatFileSize(user.storageQuotaBytes, locale)
                              : t("admin.members.quotaDefault")}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmationDialog
        confirmLabel={t("admin.members.removeConfirmAction")}
        description={
          pendingRemove
            ? t("admin.members.removeConfirmDescription", {
                name: pendingRemove.displayName,
                workspace: activeWorkspaceName,
              })
            : ""
        }
        isPending={Boolean(pendingRemove && busyUserId === pendingRemove.userId)}
        onClose={() => setPendingRemove(null)}
        onConfirm={() => void handleConfirmRemove()}
        open={Boolean(pendingRemove)}
        palette={palette}
        title={t("admin.members.removeConfirmTitle")}
        tone="danger"
      />
    </div>
  );
}

function formatBytesAsGiB(bytes: number): string {
  const value = bytes / GIB;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}
