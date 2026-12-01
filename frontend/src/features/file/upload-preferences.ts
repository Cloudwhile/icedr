import { safeGetLocalStorage, safeSetLocalStorage } from "@/lib/safe-storage";

const uploadPreferencesStorageKey = "icedr.ui.uploadPreferences";

export type UploadPreferences = {
  autoClearCompleted: boolean;
  concurrentUploadLimit: number;
};

export const defaultUploadPreferences: UploadPreferences = {
  autoClearCompleted: false,
  concurrentUploadLimit: 3,
};

export function readUploadPreferences(): UploadPreferences {
  try {
    const stored = JSON.parse(
      safeGetLocalStorage(uploadPreferencesStorageKey) ?? "null",
    ) as Partial<UploadPreferences> | null;
    const concurrentUploadLimit = Number(stored?.concurrentUploadLimit);
    return {
      autoClearCompleted: stored?.autoClearCompleted === true,
      concurrentUploadLimit: Number.isInteger(concurrentUploadLimit)
        ? Math.min(4, Math.max(1, concurrentUploadLimit))
        : defaultUploadPreferences.concurrentUploadLimit,
    };
  } catch {
    return defaultUploadPreferences;
  }
}

export function persistUploadPreferences(preferences: UploadPreferences) {
  safeSetLocalStorage(uploadPreferencesStorageKey, JSON.stringify(preferences));
}
