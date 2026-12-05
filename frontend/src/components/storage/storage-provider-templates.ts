import { STORAGE_PROVIDER_PRESET_LIST } from "@/extensions/storage/provider-catalog";
import type { StoragePolicyProviderType } from "@/lib/drive-api-types";

export const STORAGE_PROVIDER_TEMPLATES: ReadonlyArray<{
  id: StoragePolicyProviderType;
  labelKey: string;
  captionKey: string;
}> = [
  {
    id: "local",
    labelKey: "storagePolicies.provider.local",
    captionKey: "storagePolicies.provider.localCaption",
  },
  ...STORAGE_PROVIDER_PRESET_LIST.map((preset) => ({
    id: preset.id,
    labelKey: preset.labelKey,
    captionKey: preset.captionKey,
  })),
];
