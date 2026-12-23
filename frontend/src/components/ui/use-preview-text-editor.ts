import { useCallback, useEffect, useRef, useState } from "react";
import { fetchFileNodeContent, updateFileNodeContent } from "@/lib/drive-api";
import { DriveApiError, getDriveApiErrorMessage } from "@/lib/drive-api-errors";
import { useTranslations } from "@/i18n/react";
import { showAppToast } from "./app-toast-store";

export type PreviewEditStatus = { dirty: boolean; pending: boolean };

export function usePreviewTextEditor(
  itemId: string,
  enabled: boolean,
  onStatusChange: (status: PreviewEditStatus) => void,
  onSaved?: () => void,
  externalRevision = 0,
) {
  const t = useTranslations();
  const [state, setState] = useState<{
    conflict: boolean;
    content: string;
    etag?: string;
    failed: boolean;
    itemId: string;
    saved: string;
  }>({ conflict: false, content: "", etag: undefined, failed: false, itemId: "", saved: "" });
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const loaded = state.itemId === itemId;
  const dirty = enabled && loaded && state.content !== state.saved;

  const loadContent = useCallback(async (targetId: string, isCancelled: () => boolean = () => false) => {
    try {
      const { content, etag } = await fetchFileNodeContent(targetId);
      if (!isCancelled()) {
        setState({ conflict: false, content, etag, failed: false, itemId: targetId, saved: content });
      }
    } catch {
      if (!isCancelled()) {
        setState({ conflict: false, content: "", etag: undefined, failed: true, itemId: targetId, saved: "" });
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const controller = new AbortController();
    void fetchFileNodeContent(itemId, { signal: controller.signal })
      .then(({ content, etag }) => {
        if (active) {
          setState((current) => {
            if (current.itemId === itemId && current.content !== current.saved) {
              return { ...current, etag };
            }
            return { conflict: false, content, etag, failed: false, itemId, saved: content };
          });
        }
      })
      .catch((error) => {
        if (
          !active ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          return;
        }
        setState((current) => {
          if (current.itemId === itemId && current.content !== current.saved) {
            return current;
          }
          return { conflict: false, content: "", etag: undefined, failed: true, itemId, saved: "" };
        });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, externalRevision, itemId]);

  useEffect(() => {
    onStatusChange({ dirty, pending });
    return () => onStatusChange({ dirty: false, pending: false });
  }, [dirty, onStatusChange, pending]);

  useEffect(() => {
    if (!dirty && !pending) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, pending]);

  const save = async (options?: { force?: boolean }) => {
    if (!enabled || !loaded || state.failed || (!dirty && !options?.force) || saving.current) return;
    saving.current = true;
    setPending(true);
    const submitted = state.content;
    const expectedEtag = options?.force ? undefined : state.etag;
    try {
      const result = await updateFileNodeContent(itemId, submitted, expectedEtag ? { expectedEtag } : undefined);
      setState((current) => current.itemId === itemId ? {
        ...current,
        conflict: false,
        content: current.content === submitted ? result.content : current.content,
        etag: result.etag ?? current.etag,
        saved: result.content,
      } : current);
      showAppToast({ title: t("preview.saved"), tone: "success" });
      onSaved?.();
    } catch (error) {
      const isConflict = error instanceof DriveApiError && (
        error.code === "FILE_CONTENT_CONFLICT" || error.status === 412
      );
      if (isConflict) {
        setState((current) => current.itemId === itemId ? { ...current, conflict: true } : current);
      }
      showAppToast({
        title: getDriveApiErrorMessage(error, t, { fallbackKey: "preview.saveFailed" }),
        tone: "error",
      });
    } finally {
      saving.current = false;
      setPending(false);
    }
  };

  const reload = async () => {
    if (!enabled || saving.current) return;
    setPending(true);
    try {
      await loadContent(itemId);
    } finally {
      setPending(false);
    }
  };

  return {
    conflict: loaded && state.conflict,
    content: loaded ? state.content : "",
    dirty,
    failed: loaded && state.failed,
    forceSave: () => save({ force: true }),
    loading: enabled && !loaded,
    pending,
    reload,
    save: () => save(),
    change: (content: string) => setState((current) => ({ ...current, content })),
  };
}
