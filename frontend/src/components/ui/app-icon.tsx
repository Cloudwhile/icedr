"use client";

import { type CSSProperties, type ReactNode } from "react";
import { usePrefersReducedMotion } from "./use-prefers-reduced-motion";
import {
  AlertCircle,
  AlertTriangle,
  AtSign,
  Ban,
  Bell,
  BoxArchive,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleInfo,
  ClipboardImport,
  ClipboardList,
  Clock,
  CodeFile,
  Copy,
  Database,
  Download,
  Envelope,
  Eye,
  EyeSlash,
  File,
  FileCheck,
  FilePlus,
  FileText,
  FileUp,
  FileZip,
  Files,
  Filter,
  Fingerprint,
  Floppy,
  Folder,
  FolderOpen,
  Globe,
  Grid,
  HardDrive,
  History,
  House,
  Image,
  Import,
  Key,
  Laptop,
  Link,
  LinkOff,
  Lock,
  LockKeyhole,
  Logout2,
  Maximize,
  Menu,
  Minus,
  Moon,
  More,
  MusicNote,
  Pause,
  Pen,
  Play,
  Plug,
  Plus,
  Power,
  Refresh,
  Scissors,
  Search,
  Send,
  Server,
  Settings,
  Share,
  ShieldCheck,
  Sliders,
  SortV,
  Star,
  StopCircle,
  Sun,
  Tag,
  TerminalSquare,
  Text,
  Timer,
  TransferV,
  Trash,
  Undo,
  UnorderedList,
  Upload,
  UserCheck,
  UserCircle,
  Users,
  Video,
  WavePulse,
  X,
  type IconComponent,
} from "reicon-react";
import type { DriveItem, LocalIconName, Palette } from "@/features/file/model";
import { getItemExtensionIconName, getItemKind, itemColor, kindIcons } from "@/features/file/model";

export type LocalIconProps = {
  color?: string;
  decorative?: boolean;
  filled?: boolean;
  label?: string;
  name: LocalIconName;
  size?: number;
  style?: CSSProperties;
};

const extensionIcons: Record<string, LocalIconName> = {
  folder: "folder",
  markdown: "document",
  txt: "document",
  pdf: "document",
  doc: "document",
  docx: "document",
  rtf: "document",
  xls: "grid",
  xlsx: "grid",
  csv: "grid",
  jpg: "image",
  jpeg: "image",
  png: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  avi: "video",
  m4v: "video",
  mkv: "video",
  mov: "video",
  mp4: "video",
  mpeg: "video",
  mpg: "video",
  ogv: "video",
  webm: "video",
  aac: "audio",
  flac: "audio",
  m4a: "audio",
  mp3: "audio",
  ogg: "audio",
  opus: "audio",
  wav: "audio",
  "7zip": "file_zip",
  "7z": "file_zip",
  bz2: "file_zip",
  gz: "file_zip",
  rar: "file_zip",
  tar: "file_zip",
  tgz: "file_zip",
  xz: "file_zip",
  zip: "file_zip",
  css: "code",
  go: "code",
  html: "code",
  js: "code",
  json: "code",
  jsx: "code",
  py: "code",
  rs: "code",
  sh: "code",
  sql: "code",
  ts: "code",
  tsx: "code",
  xml: "code",
  yaml: "code",
  yml: "code",
  apk: "terminal",
  bat: "terminal",
  deb: "terminal",
  dmg: "terminal",
  exe: "terminal",
  msi: "terminal",
  pkg: "terminal",
  rom: "terminal",
  rpm: "terminal",
  otf: "abc",
  ttf: "abc",
  woff: "abc",
  woff2: "abc",
};

const filledCapableIcons = new Set<LocalIconName>(["star"]);

const iconByName: Record<LocalIconName, IconComponent> = {
  abc: Text,
  activity: WavePulse,
  alert_circle: AlertCircle,
  archive: BoxArchive,
  arrow_down: ChevronDown,
  arrow_left: ChevronLeft,
  arrow_right: ChevronRight,
  arrow_up: ChevronUp,
  audio: MusicNote,
  audit: ClipboardList,
  ban: Ban,
  calendar: Calendar,
  clock: Clock,
  code: CodeFile,
  connection: Plug,
  copy: Copy,
  cut: Scissors,
  cross: X,
  dark_mode: Moon,
  database: Database,
  document: FileText,
  download: Download,
  earth: Globe,
  eye_off: EyeSlash,
  exclamation: AlertTriangle,
  expand: Maximize,
  file: File,
  file_check: FileCheck,
  file_plus: FilePlus,
  file_up: FileUp,
  file_zip: FileZip,
  files: Files,
  filter: Filter,
  fingerprint: Fingerprint,
  folder: Folder,
  folder_open: FolderOpen,
  grid: Grid,
  house: House,
  image: Image,
  import: Import,
  info: CircleInfo,
  key: Key,
  laptop: Laptop,
  link: Link,
  link_off: LinkOff,
  list: UnorderedList,
  lock: Lock,
  lock_keyhole: LockKeyhole,
  logout: Logout2,
  mail: Envelope,
  mention: AtSign,
  menu: Menu,
  menu7: More,
  minus: Minus,
  notification: Bell,
  pause: Pause,
  paste: ClipboardImport,
  pencil: Pen,
  play: Play,
  plus: Plus,
  power: Power,
  refresh: Refresh,
  restore: History,
  save: Floppy,
  search: Search,
  send: Send,
  server: Server,
  settings: Settings,
  share2: Share,
  shield: ShieldCheck,
  slider: Sliders,
  sort: SortV,
  star: Star,
  stop: StopCircle,
  storage: HardDrive,
  sun: Sun,
  tag: Tag,
  terminal: TerminalSquare,
  tick: Check,
  time: Timer,
  transfer: TransferV,
  trash: Trash,
  undo: Undo,
  upload: Upload,
  user_check: UserCheck,
  user_group: Users,
  user_avatar: UserCircle,
  video: Video,
  visible: Eye,
};

export function LocalIcon({
  color,
  decorative = true,
  filled = false,
  label,
  name,
  size = 20,
  style,
}: LocalIconProps) {
  const Icon = iconByName[name] ?? File;
  const useFilled = filled && filledCapableIcons.has(name);

  return (
    <span
      aria-hidden={decorative ? true : undefined}
      aria-label={!decorative ? label : undefined}
      role={!decorative ? "img" : undefined}
      style={{
        alignItems: "center",
        color: color ?? "currentColor",
        display: "inline-flex",
        flexShrink: 0,
        height: size,
        justifyContent: "center",
        lineHeight: 0,
        width: size,
        ...style,
      }}
    >
      <Icon
        aria-hidden="true"
        focusable="false"
        size={size}
        strokeWidth={1.75}
        weight={useFilled ? "Filled" : "Outline"}
      />
    </span>
  );
}

export function ItemIcon({
  item,
  palette,
  size = 20,
}: {
  item: DriveItem;
  palette: Palette;
  size?: number;
}) {
  return <ExtensionIcon item={item} color={itemColor(item, palette)} size={size} />;
}

export function ExtensionIcon({
  className,
  color,
  fallback,
  item,
  size = 20,
}: {
  className?: string;
  color?: string;
  fallback?: ReactNode;
  item: DriveItem;
  size?: number;
}) {
  const iconName = getItemExtensionIconName(item);
  const name = extensionIcons[iconName];

  return (
    <span
      aria-hidden="true"
      className={className ? `icedr-ext-icon ${className}` : "icedr-ext-icon"}
      style={{ color, height: size, width: size }}
    >
      {!name && fallback ? fallback : <LocalIcon name={name ?? kindIcons[getItemKind(item)]} size={size} />}
    </span>
  );
}

export function AnimatedCheckMark({
  durationMs = 240,
  size = 13,
  strokeWidth = 2.4,
}: {
  durationMs?: number;
  size?: number;
  strokeWidth?: number;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      style={{ display: "block", flexShrink: 0 } as CSSProperties}
    >
      <path
        d="M4.5 10.4L8.1 14L15.8 6.2"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={strokeWidth}
        strokeDasharray={reduceMotion ? undefined : "18"}
        strokeDashoffset={reduceMotion ? undefined : "18"}
      >
        {reduceMotion ? null : (
          <animate
            attributeName="stroke-dashoffset"
            from="18"
            to="0"
            dur={`${durationMs}ms`}
            fill="freeze"
            calcMode="spline"
            keyTimes="0;1"
            keySplines="0.22 0.72 0.18 1"
          />
        )}
      </path>
    </svg>
  );
}
