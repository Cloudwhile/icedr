import type { FilePreviewCapability } from "@/lib/drive-api";

export type Locale = string;
export type LanguageOption = {
  label: string;
  value: Locale;
};
export type ThemeMode = "dark" | "light";
export type ThemePreference = "system" | ThemeMode;
export type DriveModule = "drive" | "links" | "transfers";
export type DriveShortcutNav = "shared" | "recent" | "starred" | "trash";
export type DriveWorkspaceNav = DriveModule | DriveShortcutNav;
export type DriveUserNav = DriveWorkspaceNav | "settings";
export type DriveItemKind = "folder" | "doc" | "sheet" | "image" | "video" | "archive" | "other";
export type LocalIconName =
  | "abc"
  | "activity"
  | "alert_circle"
  | "archive"
  | "arrow_down"
  | "arrow_left"
  | "arrow_right"
  | "arrow_up"
  | "audio"
  | "audit"
  | "ban"
  | "calendar"
  | "clock"
  | "code"
  | "connection"
  | "copy"
  | "cut"
  | "cross"
  | "dark_mode"
  | "database"
  | "document"
  | "download"
  | "earth"
  | "eye_off"
  | "exclamation"
  | "expand"
  | "file"
  | "file_check"
  | "file_plus"
  | "file_up"
  | "file_zip"
  | "files"
  | "filter"
  | "fingerprint"
  | "folder"
  | "folder_open"
  | "grid"
  | "house"
  | "image"
  | "import"
  | "info"
  | "key"
  | "laptop"
  | "link"
  | "link_off"
  | "list"
  | "lock"
  | "lock_keyhole"
  | "logout"
  | "mail"
  | "mention"
  | "menu"
  | "menu7"
  | "minus"
  | "notification"
  | "pause"
  | "play"
  | "plus"
  | "paste"
  | "pencil"
  | "power"
  | "refresh"
  | "restore"
  | "save"
  | "search"
  | "send"
  | "server"
  | "settings"
  | "share2"
  | "shield"
  | "slider"
  | "sort"
  | "star"
  | "stop"
  | "storage"
  | "sun"
  | "terminal"
  | "tick"
  | "time"
  | "transfer"
  | "trash"
  | "undo"
  | "upload"
  | "user_check"
  | "user_group"
  | "user_avatar"
  | "video"
  | "visible";

export type DriveItem = {
  id: string;
  name: string;
  kind?: DriveItemKind;
  workspaceId?: string;
  spaceScope?: "workspace" | "personal";
  parentId: string | null;
  owner: string;
  ownerUserId?: string | null;
  createdAt?: string | null;
  modifiedAt: string | null;
  mimeType?: string;
  hasContent?: boolean;
  sizeBytes: number | null;
  shared: boolean;
  starred: boolean;
  archivedAt?: string | null;
  archivedBy?: string | null;
  originalParentNodeId?: string | null;
  originalPath?: string | null;
  searchPath?: string | null;
  previewCapability?: FilePreviewCapability;
  colorKey: "primary" | "success" | "secure" | "tertiary";
};

export type Palette = {
  backdrop: string;
  controlBorder: string;
  controlSurface: string;
  primary: string;
  primaryHover: string;
  primaryText?: string;
  onPrimary: string;
  inverseInk: string;
  ink: string;
  muted: string;
  subtle: string;
  tertiary: string;
  canvas: string;
  overlay: string;
  surface1: string;
  surface2: string;
  surface3: string;
  hairline: string;
  hairlineStrong: string;
  danger: string;
  dangerText?: string;
  dangerRing: string;
  info: string;
  infoText?: string;
  warning: string;
  warningText?: string;
  success: string;
  successText?: string;
  secure: string;
  selected: string;
  focusOutline?: string;
  focusRing: string;
  shadowButton?: string;
  shadowCard: string;
  shadowDialog: string;
  shadowPopover: string;
  workspaceSurface: string;
};

export const palettes: Record<ThemeMode, Palette> = {
  dark: {
    backdrop: "rgba(3, 4, 7, 0.68)",
    controlBorder: "#6e7687",
    controlSurface: "#0d0f14",
    primary: "#4f5cc6",
    primaryHover: "#5d6ad1",
    primaryText: "#a5b0ff",
    onPrimary: "#ffffff",
    inverseInk: "#ffffff",
    ink: "#f3f5f8",
    muted: "#c9d0dc",
    subtle: "#949ba8",
    tertiary: "#68707d",
    canvas: "#0a0b0e",
    overlay: "#222733",
    surface1: "#12141a",
    surface2: "#171a22",
    surface3: "#1d212b",
    hairline: "#252934",
    hairlineStrong: "#4a5266",
    danger: "#ef4444",
    dangerText: "#fca5a5",
    dangerRing: "rgba(239, 68, 68, 0.34)",
    info: "#38bdf8",
    infoText: "#7dd3fc",
    warning: "#f59e0b",
    warningText: "#fcd34d",
    success: "#22c55e",
    successText: "#6ee7a0",
    secure: "#8b93c9",
    selected: "#1c213e",
    focusOutline: "#8b97ff",
    focusRing: "rgba(139, 151, 255, 0.36)",
    shadowButton: "0 1px 2px rgba(0, 0, 0, 0.36)",
    shadowCard: "0 1px 2px rgba(0, 0, 0, 0.28)",
    shadowDialog: "0 20px 44px rgba(0, 0, 0, 0.56)",
    shadowPopover: "0 10px 24px rgba(0, 0, 0, 0.44)",
    workspaceSurface: "#0f1116",
  },
  light: {
    backdrop: "rgba(15, 18, 26, 0.48)",
    controlBorder: "#848a98",
    controlSurface: "#ffffff",
    primary: "#535fc7",
    primaryHover: "#4652bd",
    primaryText: "#434fb8",
    onPrimary: "#ffffff",
    inverseInk: "#ffffff",
    ink: "#111217",
    muted: "#343843",
    subtle: "#5c606a",
    tertiary: "#848a96",
    canvas: "#f5f6f8",
    overlay: "#ffffff",
    surface1: "#ffffff",
    surface2: "#f6f7f9",
    surface3: "#eef0f4",
    hairline: "#d9dce3",
    hairlineStrong: "#bdc2cf",
    danger: "#dc2626",
    dangerText: "#b91c1c",
    dangerRing: "rgba(220, 38, 38, 0.18)",
    info: "#0284c7",
    infoText: "#0369a1",
    warning: "#b45309",
    warningText: "#9a4c04",
    success: "#157a31",
    successText: "#13752c",
    secure: "#5b639c",
    selected: "#eef0ff",
    focusOutline: "#4652bd",
    focusRing: "rgba(83, 95, 199, 0.28)",
    shadowButton: "0 1px 2px rgba(17, 18, 23, 0.08)",
    shadowCard: "0 1px 3px rgba(17, 18, 23, 0.06), 0 4px 12px rgba(17, 18, 23, 0.05)",
    shadowDialog: "0 20px 44px rgba(17, 18, 23, 0.2)",
    shadowPopover: "0 10px 24px rgba(17, 18, 23, 0.14)",
    workspaceSurface: "#f7f8fa",
  },
};

export const navItems: Array<{ id: DriveWorkspaceNav; icon: LocalIconName }> = [
  { id: "drive", icon: "folder" },
  { id: "shared", icon: "user_group" },
  { id: "recent", icon: "clock" },
  { id: "links", icon: "link" },
  { id: "transfers", icon: "transfer" },
  { id: "starred", icon: "star" },
  { id: "trash", icon: "trash" },
];

export const kindIcons: Record<DriveItemKind, LocalIconName> = {
  folder: "folder",
  doc: "document",
  sheet: "grid",
  image: "image",
  video: "video",
  archive: "file_zip",
  other: "file",
};

const extensionKinds: Record<string, DriveItemKind> = {
  doc: "doc",
  docx: "doc",
  md: "doc",
  pdf: "doc",
  xls: "sheet",
  xlsx: "sheet",
  csv: "sheet",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  mp4: "video",
  webm: "video",
  mov: "video",
  m4v: "video",
  ogv: "video",
  zip: "archive",
  rar: "archive",
  "7z": "archive",
  tar: "archive",
  gz: "archive",
};

const extensionIconAliases: Record<string, string> = {
  md: "markdown",
  mkd: "markdown",
  markdown: "markdown",
};

export function getItemExtension(item: DriveItem) {
  const dotIndex = item.name.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === item.name.length - 1) return "";
  return item.name.slice(dotIndex + 1).toLowerCase();
}

export function getItemExtensionIconName(item: DriveItem) {
  if (getItemKind(item) === "folder") return "folder";
  const extension = getItemExtension(item);
  if (!extension) return "";
  return extensionIconAliases[extension] ?? extension;
}

export function getItemKind(item: DriveItem): DriveItemKind {
  if (item.kind) return item.kind;
  if (item.mimeType === "inode/directory") return "folder";
  if (item.mimeType?.startsWith("image/")) return "image";
  if (item.mimeType?.startsWith("video/")) return "video";
  const extension = getItemExtension(item);
  if (extension) return extensionKinds[extension] ?? "other";
  if (item.hasContent === false && item.sizeBytes === null) return "folder";
  return "other";
}

export function formatFileSize(sizeBytes: number | null, locale: Locale) {
  if (sizeBytes === null) return "--";

  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = sizeBytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const maximumFractionDigits = value >= 10 || unitIndex === 0 ? 0 : 1;
  const formatter = new Intl.NumberFormat(getIntlLocale(locale), {
    maximumFractionDigits,
  });

  return `${formatter.format(value)} ${units[unitIndex]}`;
}

export function sumDriveItemSizes(items: DriveItem[], sourceItems: DriveItem[] = []) {
  const visited = new Set<string>();
  let hasMeasuredSize = false;

  const sumItem = (item: DriveItem): number => {
    if (visited.has(item.id)) return 0;
    visited.add(item.id);

    if (item.sizeBytes !== null) {
      hasMeasuredSize = true;
      return item.sizeBytes;
    }
    return getChildItems(item.id, sourceItems).reduce((total, child) => total + sumItem(child), 0);
  };

  const total = items.reduce((sum, item) => sum + sumItem(item), 0);
  return hasMeasuredSize ? total : null;
}

export function itemColor(item: DriveItem, palette: Palette) {
  return palette[item.colorKey];
}

export function findDriveItem(id: string, sourceItems: DriveItem[] = []) {
  return sourceItems.find((item) => item.id === id);
}

export function getChildItems(parentId: string | null, sourceItems: DriveItem[] = []) {
  return sourceItems.filter((item) => item.parentId === parentId);
}

export function getFolderPath(folderId: string | null, sourceItems: DriveItem[] = []) {
  const path: DriveItem[] = [];
  const visited = new Set<string>();
  let current = folderId ? findDriveItem(folderId, sourceItems) : undefined;

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    path.unshift(current);
    current = current.parentId ? findDriveItem(current.parentId, sourceItems) : undefined;
  }

  return path;
}

export function formatDriveItemModified(item: DriveItem, locale: Locale, timeZone?: string) {
  if (!item.modifiedAt) return "--";
  const date = new Date(item.modifiedAt);
  if (Number.isNaN(date.getTime())) return "--";
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function compareByModified(a: DriveItem, b: DriveItem) {
  const aTime = a.modifiedAt ? new Date(a.modifiedAt).getTime() : 0;
  const bTime = b.modifiedAt ? new Date(b.modifiedAt).getTime() : 0;
  return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
}

export function getIntlLocale(locale: Locale) {
  if (locale === "zh") return "zh-CN";
  if (locale === "en") return "en";
  return locale.replace(/_/g, "-");
}
