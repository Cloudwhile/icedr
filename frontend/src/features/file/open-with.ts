import { getItemExtension, getItemKind, type DriveItem, type LocalIconName } from "./model";
import type { PreviewRenderMode } from "@/lib/drive-api";

export type FileOpenWithApp = "audio" | "image" | "markdown" | "office" | "text" | "video";

export type FileOpenWithOption = {
  icon: LocalIconName;
  labelKey: string;
  value: FileOpenWithApp;
};

const explicitSourceTextExtensions = new Set([
  "js",
  "jsx",
  "mjs",
  "cjs",
  "mts",
  "cts",
  "xml",
  "plist",
  "csproj",
  "fsproj",
  "vbproj",
  "props",
  "targets",
  "pom",
  "iml",
]);

const textEditableExtensions = [
  "txt",
  "json",
  "jsonl",
  "ndjson",
  "csv",
  "tsv",
  "log",
  "yaml",
  "yml",
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "css",
  "scss",
  "sass",
  "less",
  "vue",
  "svelte",
  "astro",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "kts",
  "swift",
  "dart",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "lua",
  "r",
  "scala",
  "groovy",
  "pl",
  "pm",
  "zig",
  "nim",
  "ex",
  "exs",
  "erl",
  "clj",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "sql",
  "toml",
  "ini",
  "conf",
  "properties",
  "tex",
  "bib",
  "diff",
  "patch",
  "makefile",
  "mk",
  "cmake",
  "gradle",
  "xml",
  "plist",
  "csproj",
  "fsproj",
  "vbproj",
  "props",
  "targets",
  "pom",
  "iml",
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
  "dockerfile",
];
const markdownExtensions = ["md", "markdown", "mkd"];
const csvTableExtensions = ["csv", "tsv"];
const officePreviewExtensions = ["docx", "pdf"];
const videoPreviewExtensions = ["mp4", "webm", "mov", "m4v", "ogv"];
const audioPreviewExtensions = ["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac"];
const unsafeHtmlExtensions = ["html", "htm", "xhtml", "svg", "svgz", "mht", "mhtml"];

export function getPreviewRenderMode(item: DriveItem): PreviewRenderMode {
  return item.previewCapability?.renderMode ?? getLegacyPreviewRenderMode(item);
}

export function isDownloadOnlyFile(item: DriveItem) {
  return Boolean(item.previewCapability?.downloadOnly);
}

export function canOpenFilePreview(item: DriveItem) {
  return getFileOpenWithOptions(item).length > 0;
}

export function isFileOpenWithAvailable(item: DriveItem, openWith: FileOpenWithApp | null | undefined) {
  if (!openWith) return false;
  return getFileOpenWithOptions(item).some((option) => option.value === openWith);
}

export function isTextEditableFile(item: DriveItem) {
  if (item.previewCapability) {
    return Boolean(
      item.previewCapability.supported &&
        (item.previewCapability.renderMode === "markdown" || item.previewCapability.renderMode === "text"),
    );
  }

  const extension = getItemExtension(item);
  if (unsafeHtmlExtensions.includes(extension)) return false;
  const mime = item.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const allowExplicitSourcePlainText =
    explicitSourceTextExtensions.has(extension) &&
    mime !== "text/html" &&
    mime !== "application/xhtml+xml" &&
    mime !== "image/svg+xml" &&
    mime !== "message/rfc822" &&
    mime !== "multipart/related";
  if (
    !allowExplicitSourcePlainText &&
    (mime === "text/html" ||
      mime === "text/xml" ||
      mime === "application/xml" ||
      mime === "text/javascript" ||
      mime === "application/javascript" ||
      mime === "application/ecmascript" ||
      mime.endsWith("+xml"))
  ) {
    return false;
  }

  return Boolean(
    mime.startsWith("text/") ||
      mime === "application/json" ||
      mime === "application/x-ndjson" ||
      textEditableExtensions.includes(extension) ||
      markdownExtensions.includes(extension),
  );
}

export function isCsvTableFile(item: DriveItem) {
  return csvTableExtensions.includes(getItemExtension(item));
}

export function isOversizedTextPreviewFile(item: DriveItem) {
  if (getItemKind(item) === "folder" || getItemKind(item) === "archive" || item.hasContent === false) {
    return false;
  }
  const reason = item.previewCapability?.reason;
  const oversizedByBytes = typeof item.sizeBytes === "number" && item.sizeBytes > 1024 * 1024;
  if (reason !== "too-large" && !oversizedByBytes) {
    return false;
  }
  return isTextEditableFile({
    ...item,
    previewCapability: undefined,
    sizeBytes: 0,
  });
}

export function isMarkdownFile(item: DriveItem) {
  if (item.previewCapability) {
    return Boolean(item.previewCapability.supported && item.previewCapability.renderMode === "markdown");
  }

  return markdownExtensions.includes(getItemExtension(item));
}

export function isOfficePreviewFile(item: DriveItem) {
  if (item.previewCapability) {
    return Boolean(
      item.previewCapability.supported &&
        (item.previewCapability.renderMode === "docx" || item.previewCapability.renderMode === "pdf"),
    );
  }

  return officePreviewExtensions.includes(getItemExtension(item));
}

export function isVideoPreviewFile(item: DriveItem) {
  if (item.previewCapability) {
    return Boolean(item.previewCapability.supported && item.previewCapability.renderMode === "video");
  }

  const extension = getItemExtension(item);
  return Boolean(item.mimeType?.startsWith("video/") || videoPreviewExtensions.includes(extension));
}

export function isAudioPreviewFile(item: DriveItem) {
  if (item.previewCapability) {
    return Boolean(item.previewCapability.supported && item.previewCapability.renderMode === "audio");
  }

  const extension = getItemExtension(item);
  return Boolean(item.mimeType?.startsWith("audio/") || audioPreviewExtensions.includes(extension));
}

export function isImagePreviewFile(item: DriveItem) {
  if (item.previewCapability) {
    return Boolean(item.previewCapability.supported && item.previewCapability.renderMode === "image");
  }

  const extension = getItemExtension(item);
  if (unsafeHtmlExtensions.includes(extension) || item.mimeType?.toLowerCase().includes("svg")) {
    return false;
  }

  return getItemKind(item) === "image" || Boolean(item.mimeType?.startsWith("image/"));
}

export function getFileOpenWithStorageKey(item: DriveItem) {
  const extension = getItemExtension(item);
  return `icedr.preview.openWith.${extension || getItemKind(item)}`;
}

export function getDefaultFileOpenWith(item: DriveItem): FileOpenWithApp {
  if (item.previewCapability) {
    switch (item.previewCapability.renderMode) {
      case "markdown":
        return "markdown";
      case "text":
        return "text";
      case "image":
        return "image";
      case "video":
        return "video";
      case "audio":
        return "audio";
      case "docx":
      case "pdf":
      default:
        return "office";
    }
  }

  if (isMarkdownFile(item)) return "markdown";
  if (isTextEditableFile(item)) return "text";
  if (isImagePreviewFile(item)) return "image";
  if (isVideoPreviewFile(item)) return "video";
  if (isAudioPreviewFile(item)) return "audio";
  return "office";
}

export function getFileOpenWithOptions(item: DriveItem): FileOpenWithOption[] {
  if (item.previewCapability) {
    if (!item.previewCapability.supported) return [];

    switch (item.previewCapability.renderMode) {
      case "markdown":
        return [
          { icon: "document", labelKey: "preview.markdown", value: "markdown" },
          { icon: "document", labelKey: "preview.plainText", value: "text" },
        ];
      case "text":
        return [{ icon: "document", labelKey: "preview.plainText", value: "text" }];
      case "image":
        return [{ icon: "image", labelKey: "files.kind.image", value: "image" }];
      case "video":
        return [{ icon: "video", labelKey: "files.kind.video", value: "video" }];
      case "audio":
        return [{ icon: "audio", labelKey: "preview.audio", value: "audio" }];
      case "docx":
      case "pdf":
        return [{ icon: "document", labelKey: "files.kind.doc", value: "office" }];
      default:
        return [];
    }
  }

  if (isMarkdownFile(item)) {
    return [
      { icon: "document", labelKey: "preview.markdown", value: "markdown" },
      { icon: "document", labelKey: "preview.plainText", value: "text" },
    ];
  }

  if (isTextEditableFile(item)) {
    return [{ icon: "document", labelKey: "preview.plainText", value: "text" }];
  }

  if (isImagePreviewFile(item)) {
    return [{ icon: "image", labelKey: "files.kind.image", value: "image" }];
  }

  if (isVideoPreviewFile(item)) {
    return [{ icon: "video", labelKey: "files.kind.video", value: "video" }];
  }

  if (isAudioPreviewFile(item)) {
    return [{ icon: "audio", labelKey: "preview.audio", value: "audio" }];
  }

  if (isOfficePreviewFile(item)) {
    return [{ icon: "document", labelKey: "files.kind.doc", value: "office" }];
  }

  return [];
}

function getLegacyPreviewRenderMode(item: DriveItem): PreviewRenderMode {
  if (isMarkdownFile(item)) return "markdown";
  if (isTextEditableFile(item)) return "text";
  if (isImagePreviewFile(item)) return "image";
  if (isVideoPreviewFile(item)) return "video";
  if (isAudioPreviewFile(item)) return "audio";

  const extension = getItemExtension(item);
  if (extension === "pdf") return "pdf";
  if (extension === "docx") return "docx";
  return "download-only";
}
