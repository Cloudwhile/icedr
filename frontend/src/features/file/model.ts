import type { FilePreviewCapability, FileTagSummary } from "@/lib/drive-api";

export type Locale = string;
export type LanguageOption = {
  label: string;
  value: Locale;
};
export type ThemeMode = "dark" | "light";
export type ThemePreference = "system" | ThemeMode;
export type DriveModule = "drive" | "links" | "transfers";
export type DriveShortcutNav = "shared" | "recent" | "starred" | "tags" | "trash";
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
  | "tag"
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
  tags?: FileTagSummary[];
  archivedAt?: string | null;
  archivedBy?: string | null;
  originalParentNodeId?: string | null;
  originalPath?: string | null;
  searchPath?: string | null;
  storagePolicyId?: string | null;
  mountedStoragePolicyId?: string | null;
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
    backdrop: "rgba(4, 5, 8, 0.68)",
    controlBorder: "#767f8f",
    controlSurface: "#101216",
    primary: "#0a66e8",
    primaryHover: "#146ff0",
    primaryText: "#66adff",
    onPrimary: "#ffffff",
    inverseInk: "#ffffff",
    ink: "#eceef2",
    muted: "#b8c0cc",
    subtle: "#8e96a4",
    tertiary: "#646c7a",
    canvas: "#0d0e11",
    overlay: "#272c35",
    surface1: "#15171c",
    surface2: "#1b1e24",
    surface3: "#21252d",
    hairline: "#252932",
    hairlineStrong: "#363b47",
    danger: "#ef4444",
    dangerText: "#fca5a5",
    dangerRing: "rgba(239, 68, 68, 0.32)",
    info: "#38bdf8",
    infoText: "#7dd3fc",
    warning: "#f59e0b",
    warningText: "#fcd34d",
    success: "#22c55e",
    successText: "#6ee7a0",
    secure: "#38bdf8",
    selected: "#16243b",
    focusOutline: "#58a6ff",
    focusRing: "rgba(88, 166, 255, 0.34)",
    shadowButton: "0 1px 2px rgba(0, 0, 0, 0.38)",
    shadowCard: "0 1px 2px rgba(0, 0, 0, 0.38)",
    shadowDialog: "0 22px 48px rgba(0, 0, 0, 0.6)",
    shadowPopover: "0 12px 28px rgba(0, 0, 0, 0.48)",
    workspaceSurface: "#121418",
  },
  light: {
    backdrop: "rgba(15, 23, 42, 0.44)",
    controlBorder: "#748094",
    controlSurface: "#ffffff",
    primary: "#0062e6",
    primaryHover: "#0052c4",
    primaryText: "#0055cc",
    onPrimary: "#ffffff",
    inverseInk: "#ffffff",
    ink: "#0f172a",
    muted: "#334155",
    subtle: "#526075",
    tertiary: "#8592a6",
    canvas: "#f6f8fb",
    overlay: "#ffffff",
    surface1: "#ffffff",
    surface2: "#f8fafc",
    surface3: "#eef2f7",
    hairline: "#e2e8f0",
    hairlineStrong: "#cbd5e1",
    danger: "#dc2626",
    dangerText: "#b91c1c",
    dangerRing: "rgba(220, 38, 38, 0.18)",
    info: "#0284c7",
    infoText: "#0369a1",
    warning: "#b45309",
    warningText: "#9a4a06",
    success: "#047857",
    successText: "#047857",
    secure: "#0284c7",
    selected: "#e8f1ff",
    focusOutline: "#0055cc",
    focusRing: "rgba(0, 98, 230, 0.24)",
    shadowButton: "0 1px 2px rgba(15, 23, 42, 0.05)",
    shadowCard: "0 1px 2px rgba(15, 23, 42, 0.05)",
    shadowDialog: "0 20px 44px rgba(15, 23, 42, 0.18)",
    shadowPopover: "0 10px 24px rgba(15, 23, 42, 0.12)",
    workspaceSurface: "#f8fafc",
  },
};

export const navItems: Array<{ id: DriveWorkspaceNav; icon: LocalIconName }> = [
  { id: "drive", icon: "folder" },
  { id: "shared", icon: "user_group" },
  { id: "recent", icon: "clock" },
  { id: "links", icon: "link" },
  { id: "transfers", icon: "transfer" },
  { id: "starred", icon: "star" },
  { id: "tags", icon: "tag" },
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
  tsv: "sheet",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  avif: "image",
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

const bareSpecialFileNames = new Set([
  "dockerfile",
  "makefile",
  "gnumakefile",
  "cmakelists.txt",
]);

const recognizedDotfiles = new Set([
  "env",
  "gitignore",
  "gitattributes",
  "dockerignore",
  "editorconfig",
  "prettierrc",
  "eslintrc",
  "npmrc",
  "yarnrc",
  "babelrc",
  "browserslistrc",
]);

export function getItemExtension(item: DriveItem) {
  const normalized = item.name.trim().toLowerCase();
  if (bareSpecialFileNames.has(normalized)) {
    return normalized === "gnumakefile" ? "makefile" : normalized;
  }
  const dotIndex = normalized.lastIndexOf(".");
  if (dotIndex < 0 || dotIndex === normalized.length - 1) return "";
  if (dotIndex === 0) {
    const bare = normalized.slice(1);
    return recognizedDotfiles.has(bare) ? bare : "";
  }
  if (normalized.startsWith(".env.")) return "env";
  return normalized.slice(dotIndex + 1);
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
