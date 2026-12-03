import { BadRequestException } from '@nestjs/common';
import {
  assertS3ConfigurationRfcCompliant,
  DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
  detectStoragePresetFromEndpoint,
  getStorageProfileProviderLabel,
  normalizeHybridObjectThresholdBytes,
  STORAGE_PRESET_CATALOG,
} from './storage-provider-presets';
import {
  normalizeStorageEndpoint,
  validateStorageEndpoint,
} from './storage-endpoint-policy';
import {
  baseStorageSettings,
  createStorageTestContext,
} from './storage-settings-usage.spec-helper';

describe('storage-provider-presets and RFC validation', () => {
  it('builds canonical endpoints for AWS (global & China), Tencent Cloud COS, and Alibaba Cloud OSS', () => {
    expect(STORAGE_PRESET_CATALOG.aws.buildEndpoint('us-east-1')).toBe(
      'https://s3.us-east-1.amazonaws.com',
    );
    expect(STORAGE_PRESET_CATALOG.aws.buildEndpoint('cn-north-1')).toBe(
      'https://s3.cn-north-1.amazonaws.com.cn',
    );
    expect(
      STORAGE_PRESET_CATALOG['tencent-cos'].buildEndpoint('ap-guangzhou'),
    ).toBe('https://cos.ap-guangzhou.myqcloud.com');
    expect(
      STORAGE_PRESET_CATALOG['aliyun-oss'].buildEndpoint('cn-hangzhou'),
    ).toBe('https://oss-cn-hangzhou.aliyuncs.com');
    expect(
      STORAGE_PRESET_CATALOG['aliyun-oss'].buildEndpoint('oss-cn-shanghai'),
    ).toBe('https://oss-cn-shanghai.aliyuncs.com');

    expect(
      detectStoragePresetFromEndpoint(
        'https://s3.ap-northeast-1.amazonaws.com',
      ),
    ).toBe('aws');
    expect(
      detectStoragePresetFromEndpoint('https://cos.ap-shanghai.myqcloud.com'),
    ).toBe('tencent-cos');
    expect(
      detectStoragePresetFromEndpoint('https://oss-cn-beijing.aliyuncs.com'),
    ).toBe('aliyun-oss');
    expect(
      detectStoragePresetFromEndpoint(
        'https://0123456789abcdef.r2.cloudflarestorage.com',
      ),
    ).toBe('cloudflare-r2');
    expect(
      detectStoragePresetFromEndpoint(
        'https://0123456789abcdef.eu.r2.cloudflarestorage.com',
      ),
    ).toBe('cloudflare-r2');
    expect(detectStoragePresetFromEndpoint('http://minio.local:9000')).toBe(
      'custom',
    );
  });

  it('validates RFC 3986 endpoints and rejects query parameters, fragments, and metadata hosts', () => {
    expect(
      normalizeStorageEndpoint('https://s3.us-east-1.amazonaws.com/'),
    ).toBe('https://s3.us-east-1.amazonaws.com');
    expect(() =>
      validateStorageEndpoint('https://s3.us-east-1.amazonaws.com?foo=1'),
    ).toThrow(/query/i);
    expect(() =>
      validateStorageEndpoint('https://s3.us-east-1.amazonaws.com#section'),
    ).toThrow(/fragment/i);
    expect(() =>
      validateStorageEndpoint('http://169.254.169.254/latest'),
    ).toThrow();
  });

  it('enforces RFC 1035/1123 bucket names, RFC 6125 HTTPS wildcard rules, and provider virtual-host requirements', () => {
    // Valid presets
    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'icedr-drive-1250000000',
        endpoint: 'https://cos.ap-guangzhou.myqcloud.com',
        forcePathStyle: false,
        region: 'ap-guangzhou',
        storagePreset: 'tencent-cos',
      }),
    ).not.toThrow();

    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'icedr-oss-prod',
        endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
        forcePathStyle: false,
        region: 'cn-hangzhou',
        storagePreset: 'aliyun-oss',
      }),
    ).not.toThrow();

    // RFC 1035 / 1123 invalid buckets
    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'ab',
        endpoint: 'https://s3.us-east-1.amazonaws.com',
        forcePathStyle: false,
        region: 'us-east-1',
        storagePreset: 'aws',
      }),
    ).toThrow(/RFC 1123/i);

    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'my.-bucket',
        endpoint: 'http://minio.local:9000',
        forcePathStyle: true,
        region: 'us-east-1',
        storagePreset: 'custom',
      }),
    ).toThrow(/RFC 1123/i);

    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'xn--punycode-bucket',
        endpoint: 'https://s3.us-east-1.amazonaws.com',
        forcePathStyle: false,
        region: 'us-east-1',
        storagePreset: 'aws',
      }),
    ).toThrow(/reserved/i);

    // RFC 6125 HTTPS virtual-hosted dot rejection
    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'my.dotted.bucket',
        endpoint: 'https://s3.us-east-1.amazonaws.com',
        forcePathStyle: false,
        region: 'us-east-1',
        storagePreset: 'aws',
      }),
    ).toThrow(/RFC 6125/i);

    // Path-style allowed for dotted bucket on custom S3
    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'my.dotted.bucket',
        endpoint: 'https://s3.custom.example',
        forcePathStyle: true,
        region: 'us-east-1',
        storagePreset: 'custom',
      }),
    ).not.toThrow();

    // Tencent COS & Aliyun OSS require virtual-hosted-style on official endpoints
    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'icedr-drive-1250000000',
        endpoint: 'https://cos.ap-guangzhou.myqcloud.com',
        forcePathStyle: true,
        region: 'ap-guangzhou',
        storagePreset: 'tencent-cos',
      }),
    ).toThrow(/virtual-hosted-style/i);

    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'icedr-oss-prod',
        endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
        forcePathStyle: true,
        region: 'cn-hangzhou',
        storagePreset: 'aliyun-oss',
      }),
    ).toThrow(/virtual-hosted-style/i);

    // Cloudflare R2 accepts auto region and path-style or virtual-hosted-style, but rejects dotted buckets
    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'icedr-r2-prod',
        endpoint: 'https://0123456789abcdef.r2.cloudflarestorage.com',
        forcePathStyle: true,
        region: 'auto',
        storagePreset: 'cloudflare-r2',
      }),
    ).not.toThrow();

    expect(() =>
      assertS3ConfigurationRfcCompliant({
        bucket: 'icedr.r2.prod',
        endpoint: 'https://0123456789abcdef.r2.cloudflarestorage.com',
        forcePathStyle: true,
        region: 'auto',
        storagePreset: 'cloudflare-r2',
      }),
    ).toThrow(/Cloudflare R2/i);
  });

  it('normalizes hybrid threshold bytes and formats provider profile labels', () => {
    expect(normalizeHybridObjectThresholdBytes(undefined)).toBe(
      DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
    );
    expect(() => normalizeHybridObjectThresholdBytes(0)).toThrow();
    expect(
      getStorageProfileProviderLabel({
        storageMode: 'hybrid',
        storagePreset: 'tencent-cos',
      }),
    ).toBe('Hybrid (Local + Tencent Cloud COS)');
    expect(
      getStorageProfileProviderLabel({
        storageMode: 'object',
        storagePreset: 'aliyun-oss',
      }),
    ).toBe('Alibaba Cloud OSS');
    expect(
      getStorageProfileProviderLabel({
        storageMode: 'hybrid',
        storagePreset: 'cloudflare-r2',
      }),
    ).toBe('Hybrid (Local + Cloudflare R2)');
  });

  it('routes hybrid uploads by file size threshold and updates hybrid + preset settings cleanly', async () => {
    const { get, service, settingsUsage, update } = createStorageTestContext();
    get.mockResolvedValue(
      baseStorageSettings({
        accessKeyId: 'AKID123',
        bucket: 'icedr-drive-1250000000',
        distributedStorageEnabled: true,
        endpoint: 'https://cos.ap-guangzhou.myqcloud.com',
        forcePathStyle: false,
        hybridObjectThresholdBytes: 1024 * 1024, // 1 MiB
        region: 'ap-guangzhou',
        secretAccessKey: 'secret-key',
        storageMode: 'hybrid',
        storagePreset: 'tencent-cos',
        storageProfileExplicit: true,
      }),
    );

    expect(await service.getStorageMode()).toBe('hybrid');
    expect(await service.shouldUseObjectStorageForSize(0)).toBe(false);
    expect(await service.shouldUseObjectStorageForSize(1024 * 1024 - 1)).toBe(
      false,
    );
    expect(await service.shouldUseObjectStorageForSize(1024 * 1024)).toBe(true);
    expect(await service.shouldUseObjectStorageForSize(5 * 1024 * 1024)).toBe(
      true,
    );

    const profile = await service.getProfile();
    expect(profile.storageMode).toBe('hybrid');
    expect(profile.storagePreset).toBe('tencent-cos');
    expect(profile.hybridObjectThresholdBytes).toBe(1024 * 1024);
    expect(profile.provider).toBe('Hybrid (Local + Tencent Cloud COS)');

    // Rejects path-style on official Aliyun OSS endpoint during update
    await expect(
      settingsUsage.updateSettings({
        bucket: 'icedr-oss',
        endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
        forcePathStyle: true,
        region: 'cn-hangzhou',
        storageMode: 'hybrid',
        storagePreset: 'aliyun-oss',
      }),
    ).rejects.toThrow(BadRequestException);

    // Succeeds with virtual-hosted-style Aliyun OSS + hybrid mode
    const updated = await settingsUsage.updateSettings({
      bucket: 'icedr-oss',
      endpoint: 'https://oss-cn-hangzhou.aliyuncs.com/',
      forcePathStyle: false,
      hybridObjectThresholdBytes: 5 * 1024 * 1024,
      region: 'cn-hangzhou',
      storageMode: 'hybrid',
      storagePreset: 'aliyun-oss',
    });
    expect(update).toHaveBeenCalled();
    expect(updated.storageProvider).toBe('hybrid');
    expect(updated.storageMode).toBe('hybrid');
    expect(updated.storagePreset).toBe('aliyun-oss');
    expect(updated.endpoint).toBe('https://oss-cn-hangzhou.aliyuncs.com');
    expect(updated.hybridObjectThresholdBytes).toBe(5 * 1024 * 1024);
    expect(updated.distributedStorageEnabled).toBe(true);
  });

  it('allows local writes and lists both local and S3 objects in hybrid mode', async () => {
    const { get, objectStorage, service } = createStorageTestContext();
    get.mockResolvedValue(
      baseStorageSettings({
        accessKeyId: 'AKID123',
        bucket: 'icedr-drive',
        distributedStorageEnabled: true,
        endpoint: 'https://s3.us-east-1.amazonaws.com',
        forcePathStyle: false,
        hybridObjectThresholdBytes: 10 * 1024 * 1024,
        region: 'us-east-1',
        secretAccessKey: 'secret-key',
        storageMode: 'hybrid',
        storagePreset: 'aws',
        storageProfileExplicit: true,
      }),
    );

    const listLocalSpy = jest
      .spyOn(
        objectStorage as unknown as {
          listLocalObjects: (prefix?: string) => Promise<unknown[]>;
        },
        'listLocalObjects',
      )
      .mockResolvedValue([
        { key: 'local/workspaces/ws-1/small.blob', lastModified: new Date(0) },
      ]);
    const listDistributedSpy = jest
      .spyOn(
        objectStorage as unknown as {
          listDistributedObjects: (prefix?: string) => Promise<unknown[]>;
        },
        'listDistributedObjects',
      )
      .mockResolvedValue([
        { key: 'workspaces/ws-1/large.blob', lastModified: new Date(0) },
      ]);

    const merged = await service.listObjects();
    expect(merged.map((item) => item.key)).toEqual([
      'local/workspaces/ws-1/small.blob',
      'workspaces/ws-1/large.blob',
    ]);
    expect(listLocalSpy).toHaveBeenCalledTimes(1);
    expect(listDistributedSpy).toHaveBeenCalledTimes(1);

    const localOnly = await service.listObjects('local/workspaces/ws-1/');
    expect(localOnly.map((item) => item.key)).toEqual([
      'local/workspaces/ws-1/small.blob',
    ]);

    const s3Only = await service.listObjects('workspaces/ws-1/');
    expect(s3Only.map((item) => item.key)).toEqual([
      'workspaces/ws-1/large.blob',
    ]);
  });
});
