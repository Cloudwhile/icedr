"use client";

import { ActionButton } from "@/components/ui/action-button";
import { AppMenu as ActionMenu, type AppMenuItem } from "@/components/ui/app-menu";
import {
  findDriveItem,
  formatDriveItemModified,
  formatFileSize,
  getItemKind,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type Palette,
} from "@/features/file/model";
import { canOpenFilePreview } from "@/features/file/open-with";
import { getRegisteredShareParent, type RegisteredShare } from "@/features/share/registry";
import { useTimeZone, useTranslations } from "@/i18n/react";
import { useCallback, useId, useMemo, useState, type CSSProperties, type RefObject } from "react";
import { ItemIcon, LocalIcon, StatusPill, Surface, ToolButton } from "./drive-primitives";

type ShareBrowserSortField = "name" | "size" | "modified";

const buttonTypeAttr: {
  type?: "button";
} = {
  type: "button",
};

export function VisitorShareBrowser({
  activeItemId,
  allowDownload,
  allowPreview,
  collectionTitle,
  currentFolder,
  folderId,
  goUp,
  locale,
  locked = false,
  lockedHint,
  onDownloadItem,
  onOpenFolder,
  onPreviewItem,
  onUnlock,
  palette,
  registeredShare,
  sourceItems,
  totalItems,
  visibleItems,
  visibleListRef,
}: {
  activeItemId: string | null;
  allowDownload: boolean;
  allowPreview: boolean;
  collectionTitle: string;
  currentFolder?: DriveItem;
  folderId: string | null;
  goUp: () => void;
  locale: Locale;
  locked?: boolean;
  lockedHint?: string;
  onDownloadItem: (item: DriveItem) => void;
  onOpenFolder: (id: string | null) => void;
  onPreviewItem: (item: DriveItem) => void;
  onUnlock?: () => void;
  palette: Palette;
  registeredShare: RegisteredShare;
  sourceItems: DriveItem[];
  totalItems: number;
  visibleItems: DriveItem[];
  visibleListRef: RefObject<HTMLDivElement | null>;
}) {
  const t = useTranslations();
  const timeZone = useTimeZone();
  const searchInputId = useId();
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<ShareBrowserSortField>("name");
  const memberById = useMemo(
    () => new Map((registeredShare.items ?? []).map((item) => [item.id, item])),
    [registeredShare.items],
  );
  const canOpenFolder = useCallback(
    (item: DriveItem) => {
      if (getItemKind(item) !== "folder") return false;
      const member = memberById.get(item.id);
      return !member || member.availability === "available";
    },
    [memberById],
  );
  const filteredAndSortedItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = query
      ? visibleItems.filter((item) => item.name.toLowerCase().includes(query))
      : visibleItems;
    if (filtered.length <= 1) return filtered;
    return [...filtered].sort((left, right) => {
      const leftFolder = getItemKind(left) === "folder" ? 0 : 1;
      const rightFolder = getItemKind(right) === "folder" ? 0 : 1;
      if (leftFolder !== rightFolder) return leftFolder - rightFolder;
      if (sortBy === "size") {
        return (right.sizeBytes ?? 0) - (left.sizeBytes ?? 0);
      }
      if (sortBy === "modified") {
        return (
          Date.parse(right.modifiedAt ?? "") - Date.parse(left.modifiedAt ?? "")
        );
      }
      return left.name.localeCompare(right.name);
    });
  }, [searchQuery, sortBy, visibleItems]);
  const showFilterBar = !locked && (visibleItems.length >= 4 || searchQuery.trim().length > 0);
  const firstBrowsableFolder = !folderId ? visibleItems.find(canOpenFolder) ?? null : null;
  const folderBreadcrumbs = useMemo(() => {
    if (!folderId) return [] as DriveItem[];
    const trail: DriveItem[] = [];
    const visited = new Set<string>();
    let cursor: string | null = folderId;
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const item = findDriveItem(cursor, sourceItems);
      if (!item) break;
      trail.unshift(item);
      cursor = getRegisteredShareParent(registeredShare, cursor, sourceItems);
    }
    return trail;
  }, [folderId, registeredShare, sourceItems]);
  const hasDuplicateRootCrumb =
    registeredShare.rootItemIds.length === 1 &&
    folderBreadcrumbs.length > 0 &&
    folderBreadcrumbs[0]?.id === registeredShare.rootItemIds[0] &&
    folderBreadcrumbs[0]?.name === collectionTitle;
  const displayedBreadcrumbs = hasDuplicateRootCrumb
    ? folderBreadcrumbs.slice(1)
    : folderBreadcrumbs;
  const showFooterAction =
    !folderId &&
    totalItems > visibleItems.length &&
    firstBrowsableFolder !== null;

  return (
    <Surface
      palette={palette}
      className="icedr-r-min-height external-share-browser"
      style={{
        overflow: "hidden",
        flex: "0 0 auto",
        "--r-min-height-base": "360px",
        "--r-min-height-lg": "0px",
      } as CSSProperties}
    >
      <div
        className="external-share-browser-header"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          height: "52px",
          paddingInline: "16px",
          borderBottomWidth: "1px",
          borderColor: palette.hairline,
        }}
      >
        <div
          className="external-share-browser-heading"
          style={{
            alignItems: "center",
            display: "flex",
            gap: "8px",
            minWidth: "0px",
          }}
        >
          {folderId ? (
            <ToolButton label={t("app.up")} palette={palette} onClick={goUp}>
              <LocalIcon name="arrow_up" size={16} />
            </ToolButton>
          ) : null}
          <div className="external-share-browser-title-stack">
            <h2 className="external-share-browser-title icedr-truncate" style={{ margin: 0 }}>{t("share.contentPreview")}</h2>
            {folderBreadcrumbs.length > 0 ? (
              <nav aria-label={t("share.contentPreview")} className="external-share-breadcrumbs">
                <button
                  className="external-share-breadcrumb-btn"
                  onClick={() =>
                    onOpenFolder(
                      hasDuplicateRootCrumb && displayedBreadcrumbs.length > 0
                        ? folderBreadcrumbs[0]!.id
                        : null,
                    )
                  }
                  type="button"
                >
                  {collectionTitle}
                </button>
                {displayedBreadcrumbs.map((crumb, index) => {
                  const isCurrent = index === displayedBreadcrumbs.length - 1;
                  return (
                    <span key={crumb.id} className="external-share-breadcrumb-item">
                      <span aria-hidden="true">/</span>
                      {isCurrent ? (
                        <span aria-current="page" className="icedr-truncate">{crumb.name}</span>
                      ) : (
                        <button
                          className="external-share-breadcrumb-btn icedr-truncate"
                          onClick={() => onOpenFolder(crumb.id)}
                          type="button"
                        >
                          {crumb.name}
                        </button>
                      )}
                    </span>
                  );
                })}
              </nav>
            ) : (
              <span className="external-share-browser-subtitle icedr-truncate">
                {currentFolder?.name ?? collectionTitle}
              </span>
            )}
          </div>
        </div>
        <StatusPill palette={palette} tone={locked && totalItems === 0 ? "neutral" : undefined}>
          {locked && totalItems === 0
            ? t("share.lockedContentSummary")
            : t("share.itemCountValue", { count: totalItems })}
        </StatusPill>
      </div>

      {showFilterBar ? (
        <search className="external-share-browser-filterbar">
          <div className="external-share-search-field">
            <LocalIcon name="search" size={14} />
            <label className="icedr-sr-only" htmlFor={searchInputId}>
              {t("share.filterPlaceholder")}
            </label>
            <input
              autoCapitalize="none"
              autoCorrect="off"
              className="external-share-search-input"
              id={searchInputId}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("share.filterPlaceholder")}
              spellCheck={false}
              type="search"
              value={searchQuery}
            />
          </div>
          <label className="external-share-sort-field">
            <span>{t("share.sortBy")}</span>
            <select
              className="external-share-sort-select"
              onChange={(event) =>
                setSortBy(event.target.value as ShareBrowserSortField)
              }
              value={sortBy}
            >
              <option value="name">{t("files.name")}</option>
              <option value="size">{t("files.size")}</option>
              <option value="modified">{t("files.modified")}</option>
            </select>
          </label>
        </search>
      ) : null}

      {locked ? (
        <div className="external-share-browser-locked">
          <span className="external-share-locked-icon" aria-hidden="true">
            <LocalIcon name="lock" size={22} />
          </span>
          <h2>{t("share.lockedTitle")}</h2>
          <p>
            {totalItems > 0
              ? t("share.lockedHint", { count: totalItems })
              : lockedHint ?? t("share.verificationHint")}
          </p>
          {onUnlock ? (
            <ActionButton
              icon={<LocalIcon name="lock_keyhole" size={16} />}
              onClick={onUnlock}
              palette={palette}
              tone="surface"
            >
              {t("share.authenticate")}
            </ActionButton>
          ) : null}
        </div>
      ) : visibleItems.length === 0 ? (
        <div
          className="external-share-browser-empty"
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "12px",
            minHeight: "300px",
            color: palette.subtle,
          }}
        >
          <LocalIcon name="folder" size={28} />
          <span style={{ fontWeight: "var(--font-weight-semibold)" }}>{t("files.emptyTitle")}</span>
        </div>
      ) : (
        <div
          ref={visibleListRef}
          className="external-share-browser-list"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0px",
          }}
        >
          <div className="external-share-browser-table-head" aria-hidden="true">
            <span>{t("files.name")}</span>
            <span>{t("files.size")}</span>
            <span>{t("files.type")}</span>
            <span />
          </div>
          {filteredAndSortedItems.map((item) => {
            const isFolder = getItemKind(item) === "folder";
            const member = memberById.get(item.id);
            const available = !member || member.availability === "available";
            const canOpen = canOpenFolder(item);
            const isActive = activeItemId === item.id;
            const itemCopy = (
              <>
                <div
                  style={{
                    alignItems: "center",
                    display: "flex",
                    gap: "8px",
                    minWidth: "0px",
                  }}
                >
                  <span
                    className="icedr-truncate"
                    style={{
                      color: "inherit",
                      fontWeight: "var(--font-weight-medium)",
                    }}
                  >
                    {item.name}
                  </span>
                  {isFolder ? <LocalIcon name="arrow_right" size={14} color={palette.subtle} /> : null}
                  {member && member.availability !== "available" ? (
                    <StatusPill palette={palette} tone="risk">
                      {t(`share.memberStatus.${member.availability}`)}
                    </StatusPill>
                  ) : member?.changes.length ? (
                    <StatusPill palette={palette} tone="accent">
                      {t(`share.memberChange.${member.changes[0]}`)}
                    </StatusPill>
                  ) : null}
                </div>
                <div
                  style={{
                    alignItems: "center",
                    display: "flex",
                    gap: "8px",
                    marginTop: "4px",
                    color: palette.subtle,
                    fontSize: "var(--text-ui-xs)",
                  }}
                >
                  <span>{t(`files.kind.${getItemKind(item)}`)}</span>
                  <span>/</span>
                  <span>{formatDriveItemModified(item, locale, timeZone)}</span>
                </div>
              </>
            );

            return (
              <div
                key={item.id}
                data-motion-row
                className="icedr-has-hover external-share-file-row"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "12px",
                  paddingInline: "16px",
                  paddingBlock: "12px",
                  minHeight: "64px",
                  textAlign: "left",
                  borderBottomWidth: "1px",
                  borderColor: palette.hairline,
                  background: "transparent",
                  boxShadow: isActive ? `inset 2px 0 0 ${palette.primary}` : "none",
                  transition:
                    "background-color var(--motion-base) var(--motion-ease), box-shadow var(--motion-base) var(--motion-ease)",
                  "--hover-bg": "transparent",
                  "--hover-box-shadow": `inset 2px 0 0 ${palette.primary}`,
                } as CSSProperties}
              >
                <div
                  className="external-share-file-primary"
                  style={{
                    alignItems: "center",
                    display: "flex",
                    gap: "12px",
                    minWidth: "0px",
                    flex: "1 1 auto",
                  }}
                >
                  <ItemIcon item={item} palette={palette} size={20} />
                  {canOpen ? (
                    <button
                      aria-label={t("share.enterFolder", { name: item.name })}
                      className="external-share-file-primary-copy external-share-folder-name-button"
                      onClick={() => onOpenFolder(item.id)}
                      style={{
                        "--external-share-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
                      } as CSSProperties}
                      type="button"
                    >
                      {itemCopy}
                    </button>
                  ) : !isFolder && allowPreview && available && canOpenFilePreview(item) ? (
                    <button
                      aria-label={item.name}
                      className="external-share-file-primary-copy external-share-folder-name-button"
                      onClick={() => onPreviewItem(item)}
                      style={{
                        "--external-share-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
                      } as CSSProperties}
                      type="button"
                    >
                      {itemCopy}
                    </button>
                  ) : (
                    <div className="external-share-file-primary-copy">
                      {itemCopy}
                    </div>
                  )}
                </div>

                <span className="external-share-file-size">
                  {formatFileSize(sumDriveItemSizes([item], sourceItems), locale)}
                </span>
                <span className="external-share-file-type icedr-truncate">
                  {t(`files.kind.${getItemKind(item)}`)}
                </span>
                <div
                  className="external-share-file-actions"
                  style={{
                    alignItems: "center",
                    display: "flex",
                    gap: "8px",
                    marginLeft: "12px",
                    flexShrink: "0",
                  }}
                >
                  {isFolder ? (
                    <ToolButton
                      label={
                        canOpen || !member
                          ? t("actions.open")
                          : t(`share.memberStatus.${member.availability}`)
                      }
                      palette={palette}
                      disabled={!canOpen}
                      onClick={() => canOpen && onOpenFolder(item.id)}
                      showLabel={canOpen}
                      size="sm"
                      visual={canOpen ? "surface" : "quiet"}
                    >
                      <LocalIcon name="folder_open" size={16} />
                    </ToolButton>
                  ) : (
                    <>
                      {allowDownload && available ? (
                        <ToolButton
                          label={t("actions.download")}
                          onClick={() => onDownloadItem(item)}
                          palette={palette}
                          showLabel
                          size="sm"
                          visual="surface"
                        >
                          <LocalIcon name="download" size={15} />
                        </ToolButton>
                      ) : null}
                      <ToolButton
                        label={
                          !available && member
                            ? t(`share.memberStatus.${member.availability}`)
                            : !allowPreview
                              ? t("share.previewBlocked")
                              : canOpenFilePreview(item)
                                ? t("share.openPreview")
                                : t("preview.noArtifact")
                        }
                        palette={palette}
                        disabled={!allowPreview || !available || !canOpenFilePreview(item)}
                        onClick={() => onPreviewItem(item)}
                        showLabel={allowPreview && available && canOpenFilePreview(item)}
                        size="sm"
                        visual={allowPreview && available && canOpenFilePreview(item) ? "surface" : "quiet"}
                      >
                        <LocalIcon name="visible" size={16} />
                      </ToolButton>
                      <VisitorActionsMenu
                        allowDownload={allowDownload}
                        allowPreview={allowPreview}
                        available={available}
                        item={item}
                        onDownloadItem={onDownloadItem}
                        onPreviewItem={onPreviewItem}
                        palette={palette}
                      />
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {showFooterAction && firstBrowsableFolder ? (
            <button
              className="external-share-browser-footer"
              type="button"
              onClick={() => onOpenFolder(firstBrowsableFolder.id)}
            >
              <span>
                {t("share.enterFolder", { name: firstBrowsableFolder.name })}
              </span>
              <LocalIcon name="arrow_right" size={15} />
            </button>
          ) : null}
        </div>
      )}
    </Surface>
  );
}

function VisitorActionsMenu({
  allowDownload,
  allowPreview,
  available,
  item,
  onDownloadItem,
  onPreviewItem,
  palette,
}: {
  allowDownload: boolean;
  allowPreview: boolean;
  available: boolean;
  item: DriveItem;
  onDownloadItem: (item: DriveItem) => void;
  onPreviewItem: (item: DriveItem) => void;
  palette: Palette;
}) {
  const t = useTranslations();
  const previewSupported = canOpenFilePreview(item);
  const actionItems: AppMenuItem[] = [
    {
      disabled: !allowPreview || !available || !previewSupported,
      icon: <LocalIcon name="visible" size={15} />,
      label: !allowPreview
        ? t("share.previewBlocked")
        : previewSupported
          ? t("share.openPreview")
          : t("preview.noArtifact"),
      onClick: () => allowPreview && available && previewSupported && onPreviewItem(item),
      value: "preview",
    },
    {
      disabled: !allowDownload || !available,
      icon: <LocalIcon name="download" size={15} />,
      label: allowDownload ? t("actions.download") : t("share.downloadBlocked"),
      onClick: () => allowDownload && available && onDownloadItem(item),
      value: "download",
    },
  ];

  return (
    <ActionMenu ariaLabel={t("actions.more")} items={actionItems} palette={palette}>
      <button
        {...buttonTypeAttr}
        aria-label={t("actions.more")}
        className="icedr-tool-button icedr-tool-button-sm icedr-file-menu-trigger icedr-has-hover icedr-has-active icedr-has-focus-visible"
        style={{
          "--tool-color": palette.subtle,
          "--tool-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
          "--tool-hover-bg": palette.surface2,
          "--tool-hover-border": palette.hairline,
          "--tool-hover-color": palette.ink,
          "--active-transform": "scale(0.96)",
          "--focus-visible-outline": "2px solid",
          "--focus-visible-outline-color": palette.focusOutline ?? "var(--ui-focus-outline)",
          "--focus-visible-outline-offset": "2px",
        } as CSSProperties}
      >
        <LocalIcon name="menu7" size={16} />
      </button>
    </ActionMenu>
  );
}
