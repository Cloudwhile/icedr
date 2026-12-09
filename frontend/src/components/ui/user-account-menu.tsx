"use client";

import { AppMenu, type AppMenuItem } from "./app-menu";
import { isAdminUser, isWorkspaceManager } from "@/features/auth/permissions";
import type { AuthUser } from "@/lib/drive-api";
import type { Palette } from "@/features/file/model";
import { LocalIcon } from "./app-icon";
import { AppUserAvatar } from "./app-user-avatar";

export type UserAccountMenuProps = {
  currentUser: AuthUser | null;
  onLogout?: () => void;
  onOpenAdmin?: () => void;
  onOpenSettings?: () => void;
  palette: Palette;
  t: (key: string, values?: Record<string, string | number>) => string;
};

export function UserAccountMenu({
  currentUser,
  onLogout,
  onOpenAdmin,
  onOpenSettings,
  palette,
  t,
}: UserAccountMenuProps) {
  const displayName = currentUser?.displayName?.trim() || (currentUser ? t("app.account") : t("app.accountGuest"));
  const items: AppMenuItem[] = [];

  const showAdminEntry =
    (isAdminUser(currentUser) || isWorkspaceManager(currentUser)) &&
    Boolean(onOpenAdmin);

  if (showAdminEntry) {
    items.push({
      icon: <LocalIcon name="slider" size={15} />,
      label: t("app.adminPanel"),
      onClick: onOpenAdmin,
      value: "admin",
    });
  }

  items.push(
    {
      icon: <LocalIcon name="settings" size={15} />,
      label: t("app.accountSettings"),
      onClick: onOpenSettings,
      separatorBefore: showAdminEntry,
      value: "settings",
    },
    {
      icon: <LocalIcon name="logout" size={15} />,
      label: t("auth.logout"),
      onClick: onLogout,
      separatorBefore: true,
      tone: "danger",
      value: "logout",
    },
  );

  return (
    <AppMenu ariaLabel={t("app.accountMenu")} className="drive-account-menu" items={items} palette={palette}>
      <button
        aria-label={`${displayName}, ${t("app.accountMenu")}`}
        className="drive-account-trigger"
        type="button"
      >
        <AppUserAvatar
          className="drive-user-avatar"
          fallbackClassName="drive-user-avatar-fallback"
          label={displayName}
          size="sm"
          src={currentUser?.avatarUrl}
        />
        <span className="drive-account-text">
          <span className="drive-account-name icedr-truncate">{displayName}</span>
        </span>
        <LocalIcon name="arrow_down" size={14} color={palette.subtle} />
      </button>
    </AppMenu>
  );
}
