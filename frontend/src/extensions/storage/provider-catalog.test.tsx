import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  applyStoragePresetSelection,
  DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
  detectStoragePresetFromEndpoint,
  parseHybridThresholdBytes,
  splitHybridThresholdBytes,
  STORAGE_PROVIDER_PRESET_MAP,
  syncStorageEndpointForRegionChange,
} from "@/extensions/storage/provider-catalog";
import { validateObjectStorageDraft } from "@/features/settings/connection-input-validation";
import { palettes } from "@/features/file/model";
import { StoragePresetSelector } from "@/components/ui/storage-preset-selector";

vi.mock("@/i18n/react", () => ({
  useTranslations: () => (key: string) => key,
}));

describe("storage provider presets, RFC validation, and selector UI", () => {
  it("applies AWS, Tencent Cloud COS, Alibaba Cloud OSS, and Custom S3 presets cleanly", () => {
    const aws = applyStoragePresetSelection(
      { endpoint: "", forcePathStyle: true, region: "us-east-1", storagePreset: "custom" },
      "aws",
    );
    expect(aws).toEqual({
      endpoint: "https://s3.us-east-1.amazonaws.com",
      forcePathStyle: false,
      region: "us-east-1",
      storagePreset: "aws",
    });

    const tencent = applyStoragePresetSelection(aws, "tencent-cos");
    expect(tencent).toEqual({
      endpoint: "https://cos.ap-guangzhou.myqcloud.com",
      forcePathStyle: false,
      region: "ap-guangzhou",
      storagePreset: "tencent-cos",
    });

    const aliyun = applyStoragePresetSelection(tencent, "aliyun-oss");
    expect(aliyun).toEqual({
      endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
      forcePathStyle: false,
      region: "cn-hangzhou",
      storagePreset: "aliyun-oss",
    });

    const cloudflareR2 = applyStoragePresetSelection(aliyun, "cloudflare-r2");
    expect(cloudflareR2).toEqual({
      endpoint: "",
      forcePathStyle: true,
      region: "auto",
      storagePreset: "cloudflare-r2",
    });

    // Preserves an already entered account-scoped R2 endpoint when re-selecting or changing region
    const existingR2 = applyStoragePresetSelection(
      {
        endpoint: "https://a1b2c3d4.r2.cloudflarestorage.com",
        forcePathStyle: false,
        region: "us-east-1",
        storagePreset: "custom",
      },
      "cloudflare-r2",
    );
    expect(existingR2).toEqual({
      endpoint: "https://a1b2c3d4.r2.cloudflarestorage.com",
      forcePathStyle: true,
      region: "auto",
      storagePreset: "cloudflare-r2",
    });

    const custom = applyStoragePresetSelection(aliyun, "custom");
    expect(custom).toEqual({
      endpoint: "",
      forcePathStyle: true,
      region: "cn-hangzhou",
      storagePreset: "custom",
    });
  });

  it("synchronizes template endpoints when region changes and auto-detects presets", () => {
    expect(
      syncStorageEndpointForRegionChange(
        {
          endpoint: "https://s3.us-east-1.amazonaws.com",
          region: "us-east-1",
          storagePreset: "aws",
        },
        "cn-north-1",
      ),
    ).toEqual({
      endpoint: "https://s3.cn-north-1.amazonaws.com.cn",
      region: "cn-north-1",
    });

    expect(
      syncStorageEndpointForRegionChange(
        {
          endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
          region: "cn-hangzhou",
          storagePreset: "aliyun-oss",
        },
        "oss-cn-shanghai",
      ),
    ).toEqual({
      endpoint: "https://oss-cn-shanghai.aliyuncs.com",
      region: "oss-cn-shanghai",
    });

    expect(
      syncStorageEndpointForRegionChange(
        {
          endpoint: "https://cos.ap-guangzhou.myqcloud.com",
          region: "ap-guangzhou",
          storagePreset: "tencent-cos",
        },
        "ap-hongkong",
      ),
    ).toEqual({
      endpoint: "https://cos.ap-hongkong.myqcloud.com",
      region: "ap-hongkong",
    });

    expect(
      syncStorageEndpointForRegionChange(
        {
          endpoint: "https://a1b2c3d4.r2.cloudflarestorage.com",
          region: "auto",
          storagePreset: "cloudflare-r2",
        },
        "weur",
      ),
    ).toEqual({
      region: "weur",
    });

    expect(
      detectStoragePresetFromEndpoint("https://oss-cn-shenzhen.aliyuncs.com"),
    ).toBe("aliyun-oss");
    expect(
      detectStoragePresetFromEndpoint("https://a1b2c3d4.r2.cloudflarestorage.com"),
    ).toBe("cloudflare-r2");
    expect(
      detectStoragePresetFromEndpoint("https://a1b2c3d4.eu.r2.cloudflarestorage.com"),
    ).toBe("cloudflare-r2");
    expect(STORAGE_PROVIDER_PRESET_MAP.aws.defaultForcePathStyle).toBe(false);
    expect(STORAGE_PROVIDER_PRESET_MAP["cloudflare-r2"].defaultRegion).toBe("auto");
  });

  it("splits and parses hybrid threshold bytes using IEC binary units", () => {
    expect(splitHybridThresholdBytes(DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES)).toEqual({
      unit: "MiB",
      value: "10",
    });
    expect(splitHybridThresholdBytes(2 * 1024 * 1024 * 1024)).toEqual({
      unit: "GiB",
      value: "2",
    });
    expect(parseHybridThresholdBytes("16", "MiB")).toBe(16 * 1024 * 1024);
    expect(parseHybridThresholdBytes("0", "MiB")).toBeNull();
    expect(parseHybridThresholdBytes("-5", "KiB")).toBeNull();
  });

  it("enforces RFC 3986, RFC 1123, RFC 6125, and cloud preset rules in validateObjectStorageDraft", () => {
    // Valid hybrid Tencent Cloud COS config
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "AKID123",
          bucket: "icedr-1250000000",
          distributedStorageEnabled: true,
          endpoint: "https://cos.ap-guangzhou.myqcloud.com",
          forcePathStyle: false,
          hybridObjectThresholdBytes: 10 * 1024 * 1024,
          region: "ap-guangzhou",
          secretAccessKeyConfigured: true,
          storageMode: "hybrid",
          storagePreset: "tencent-cos",
        },
        "",
      ),
    ).toEqual({ errorKey: null, valid: true });

    // Rejects query string in endpoint (RFC 3986)
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "AKID123",
          bucket: "icedr-drive",
          distributedStorageEnabled: true,
          endpoint: "https://s3.us-east-1.amazonaws.com?x=1",
          forcePathStyle: false,
          region: "us-east-1",
          secretAccessKeyConfigured: true,
          storageMode: "object",
          storagePreset: "aws",
        },
        "",
      ),
    ).toEqual({ errorKey: "admin.storageEndpointInvalid", valid: false });

    // Rejects dotted bucket on HTTPS virtual-hosted-style (RFC 6125)
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "AKID123",
          bucket: "my.bucket.name",
          distributedStorageEnabled: true,
          endpoint: "https://s3.us-east-1.amazonaws.com",
          forcePathStyle: false,
          region: "us-east-1",
          secretAccessKeyConfigured: true,
          storageMode: "object",
          storagePreset: "aws",
        },
        "",
      ),
    ).toEqual({
      errorKey: "admin.storageBucketNoDotsForHttpsVirtualHost",
      valid: false,
    });

    // Rejects path-style on official Aliyun OSS endpoint
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "LTAI123",
          bucket: "icedr-oss",
          distributedStorageEnabled: true,
          endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
          forcePathStyle: true,
          region: "cn-hangzhou",
          secretAccessKeyConfigured: true,
          storageMode: "hybrid",
          storagePreset: "aliyun-oss",
        },
        "",
      ),
    ).toEqual({
      errorKey: "admin.storagePresetRequiresVirtualHost",
      valid: false,
    });

    // Valid Cloudflare R2 config with auto region and path-style
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "r2-ak",
          bucket: "icedr-r2-prod",
          distributedStorageEnabled: true,
          endpoint: "https://a1b2c3d4.r2.cloudflarestorage.com",
          forcePathStyle: true,
          hybridObjectThresholdBytes: 10 * 1024 * 1024,
          region: "auto",
          secretAccessKeyConfigured: true,
          storageMode: "hybrid",
          storagePreset: "cloudflare-r2",
        },
        "",
      ),
    ).toEqual({ errorKey: null, valid: true });

    // Rejects dotted bucket for Cloudflare R2
    expect(
      validateObjectStorageDraft(
        {
          accessKeyId: "r2-ak",
          bucket: "icedr.r2.prod",
          distributedStorageEnabled: true,
          endpoint: "https://a1b2c3d4.r2.cloudflarestorage.com",
          forcePathStyle: true,
          region: "auto",
          secretAccessKeyConfigured: true,
          storageMode: "object",
          storagePreset: "cloudflare-r2",
        },
        "",
      ),
    ).toEqual({
      errorKey: "admin.storageBucketNoDotsForProvider",
      valid: false,
    });
  });

  it("renders all five S3 presets with brand logos and supports radiogroup keyboard navigation", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <StoragePresetSelector
        onSelect={onSelect}
        palette={palettes.light}
        value="aws"
      />,
    );

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(5);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    // AWS, Tencent Cloud COS, Alibaba Cloud OSS, and Cloudflare R2 each render crisp inline SVG marks
    expect(container.querySelector('[data-provider="aws"] svg')).not.toBeNull();
    expect(
      container.querySelector('[data-provider="tencent-cos"] svg'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-provider="aliyun-oss"] svg'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-provider="cloudflare-r2"] svg'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-provider="custom"]'),
    ).not.toBeNull();

    fireEvent.keyDown(radios[0], { key: "ArrowRight" });
    expect(onSelect).toHaveBeenCalledWith("tencent-cos");

    fireEvent.keyDown(radios[0], { key: "End" });
    expect(onSelect).toHaveBeenCalledWith("custom");
  });
});
