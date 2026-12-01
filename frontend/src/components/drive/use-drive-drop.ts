import { useRef, useState, type DragEvent } from "react";
import { getItemKind, type DriveItem } from "@/features/file/model";

const internalType = "application/x-icedr-items";

type WebkitEntry = {
  isDirectory?: boolean;
  isFile?: boolean;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebkitEntry[]) => void,
      error?: (err: unknown) => void,
    ) => void;
  };
};

type DataTransferItemWithEntry = DataTransferItem & {
  webkitGetAsEntry?: () => WebkitEntry | null;
};

function resolveElementTarget(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

async function collectFilesFromEntry(entry: WebkitEntry, maxFiles = 500): Promise<File[]> {
  if (entry.isFile && typeof entry.file === "function") {
    return new Promise<File[]>((resolve) => {
      entry.file!(
        (file) => resolve([file]),
        () => resolve([]),
      );
    });
  }
  if (entry.isDirectory && typeof entry.createReader === "function") {
    const reader = entry.createReader();
    const collected: File[] = [];
    const readBatch = (): Promise<WebkitEntry[]> =>
      new Promise((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      });
    while (collected.length < maxFiles) {
      const batch = await readBatch();
      if (batch.length === 0) break;
      for (const child of batch) {
        if (collected.length >= maxFiles) break;
        const childFiles = await collectFilesFromEntry(child, maxFiles - collected.length);
        collected.push(...childFiles);
      }
    }
    return collected;
  }
  return [];
}

function extractDroppedEntries(dataTransfer: DataTransfer): WebkitEntry[] | null {
  const items = dataTransfer.items;
  if (!items || items.length === 0) return null;
  const entries: WebkitEntry[] = [];
  let hasWebkitEntry = false;
  for (const item of Array.from(items) as DataTransferItemWithEntry[]) {
    if (typeof item.webkitGetAsEntry === "function") {
      hasWebkitEntry = true;
      const entry = item.webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
  }
  return hasWebkitEntry ? entries : null;
}

export function useDriveDrop({ enabled, items, selected, currentFolderId, onUpload, onMove }: {
  enabled: boolean; items: DriveItem[]; selected: string[]; currentFolderId: string | null;
  onUpload?: (files: File[], folderId: string | null) => void; onMove?: (items: DriveItem[], folderId: string | null) => void;
}) {
  const source = useRef<DriveItem[]>([]);
  const [over, setOver] = useState(false);
  const [overFiles, setOverFiles] = useState(false);
  const highlighted = useRef<HTMLElement | null>(null);
  const highlight = (target: HTMLElement | null, draggingExternalFiles = false) => {
    highlighted.current?.removeAttribute("data-drive-drop-target");
    highlighted.current = target;
    target?.setAttribute("data-drive-drop-target", "true");
    setOver(Boolean(target));
    setOverFiles(Boolean(target) && draggingExternalFiles);
  };
  const dropTarget = (target: EventTarget | null) =>
    resolveElementTarget(target)?.closest<HTMLElement>(
      "[data-drive-drop-folder], [data-drive-item-id], .drive-files-module",
    ) ?? null;
  const row = (target: EventTarget | null) =>
    resolveElementTarget(target)?.closest<HTMLElement>("[data-drive-item-id]") ?? null;
  const accepts = (event: DragEvent) => enabled && (event.dataTransfer.types.includes("Files") || source.current.length > 0);
  return {
    "aria-dropeffect": over ? "move" as const : "none" as const,
    "data-drive-file-drag-over": overFiles ? "true" : undefined,
    onDragStart: (event: DragEvent) => {
      const targetEl = resolveElementTarget(event.target);
      const item = items.find((candidate) => candidate.id === row(targetEl)?.dataset.driveItemId);
      if (!item || targetEl?.closest("input, textarea")) return;
      if (!enabled) { event.preventDefault(); return; }
      source.current = selected.includes(item.id) ? items.filter((candidate) => selected.includes(candidate.id)) : [item];
      event.dataTransfer.setData(internalType, "move");
      event.dataTransfer.effectAllowed = "move";
    },
    onDragOver: (event: DragEvent) => {
      const isExternalFiles = event.dataTransfer.types.includes("Files") && source.current.length === 0;
      if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "none"; }
      if (!accepts(event)) return;
      const target = dropTarget(event.target);
      if (!target) { highlight(null); return; }
      const item = items.find((candidate) => candidate.id === target.dataset.driveItemId);
      if (item && getItemKind(item) !== "folder") { highlight(null); return; }
      event.preventDefault();
      event.dataTransfer.dropEffect = source.current.length ? "move" : "copy";
      highlight(target, isExternalFiles);
    },
    onDragLeave: (event: DragEvent) => {
      const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (!event.currentTarget.contains(related)) highlight(null);
    },
    onDragEnd: () => { source.current = []; highlight(null); },
    onDrop: (event: DragEvent) => {
      // Always stop file drops from navigating the browser, even in a read-only collection.
      if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      highlight(null);
      if (!accepts(event)) return;
      event.preventDefault(); event.stopPropagation();
      const destination = dropTarget(event.target);
      if (!destination) return;
      const target = items.find((candidate) => candidate.id === destination.dataset.driveItemId);
      if (target && getItemKind(target) !== "folder") return;
      const folderId = destination.hasAttribute("data-drive-drop-folder") ? destination.dataset.driveDropFolder || null : target?.id ?? currentFolderId;
      const moving = source.current; source.current = [];
      if (moving.length) {
        onMove?.(moving, folderId);
      } else {
        const entries = extractDroppedEntries(event.dataTransfer);
        if (entries && entries.some((entry) => entry.isDirectory)) {
          void Promise.all(entries.map((entry) => collectFilesFromEntry(entry)))
            .then((nested) => {
              const files = nested.flat();
              if (files.length > 0) onUpload?.(files, folderId);
            });
          return;
        }
        const files = Array.from(event.dataTransfer.files);
        if (files.length) onUpload?.(files, folderId);
      }
    },
  };
}
