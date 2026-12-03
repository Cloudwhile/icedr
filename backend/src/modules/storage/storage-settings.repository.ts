import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  decryptSecretValue,
  encryptSecretValue,
} from '../../common/security/secret-cipher';
import { PrismaService } from '../../database/prisma.service';
import type { StorageSetting } from '../../generated/prisma/client';
import { StorageSettings } from './storage-settings.dto';
import {
  DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
  normalizeHybridObjectThresholdBytes,
  normalizeStorageMode,
  normalizeStoragePreset,
} from './storage-provider-presets';

const storageSettingsKey = 'global';

export const defaultStorageSettings: StorageSettings = {
  distributedStorageEnabled: false,
  storageMode: 'local',
  storagePreset: 'custom',
  hybridObjectThresholdBytes: DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
  storageProfileExplicit: false,
  quotaBytes: null,
  endpoint: '',
  region: 'us-east-1',
  bucket: '',
  accessKeyId: '',
  secretAccessKey: '',
  forcePathStyle: true,
  updatedAt: new Date(0).toISOString(),
};

@Injectable()
export class StorageSettingsRepository implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private get masterSecret() {
    return (
      this.config?.get<string>('auth.securitySecret') ??
      process.env.AUTH_SECURITY_SECRET ??
      'icedr-dev-auth-security-secret'
    );
  }

  async onModuleInit() {
    await this.ensureDefault();
  }

  async get(): Promise<StorageSettings> {
    const row = await this.prisma.storageSetting.findUnique({
      where: { settingKey: storageSettingsKey },
    });
    if (row) return this.mapRow(row);
    return this.update(defaultStorageSettings);
  }

  async initializeQuota(quotaBytes: number | null) {
    const current = await this.get();
    if (current.quotaBytes !== null) return current;
    return this.update({ ...current, quotaBytes });
  }

  async update(settings: StorageSettings): Promise<StorageSettings> {
    const storageMode = normalizeStorageMode(
      settings.storageMode,
      settings.distributedStorageEnabled,
    );
    const distributedStorageEnabled = storageMode !== 'local';
    const storagePreset = normalizeStoragePreset(
      settings.storagePreset,
      settings.endpoint,
    );
    const hybridObjectThresholdBytes = normalizeHybridObjectThresholdBytes(
      settings.hybridObjectThresholdBytes,
    );
    const normalizedSettings: StorageSettings = {
      ...settings,
      distributedStorageEnabled,
      storageMode,
      storagePreset,
      hybridObjectThresholdBytes,
    };
    const row = await this.prisma.storageSetting.upsert({
      where: { settingKey: storageSettingsKey },
      create: this.toPrismaCreate(normalizedSettings),
      update: {
        distributedStorageEnabled,
        storageMode,
        storagePreset,
        hybridObjectThresholdBytes: BigInt(hybridObjectThresholdBytes),
        storageProfileExplicit: settings.storageProfileExplicit ?? true,
        quotaBytes:
          settings.quotaBytes === null ? null : BigInt(settings.quotaBytes),
        endpoint: settings.endpoint,
        region: settings.region,
        bucket: settings.bucket,
        accessKeyId: settings.accessKeyId,
        secretAccessKey: encryptSecretValue(
          settings.secretAccessKey,
          this.masterSecret,
          'storage.secretAccessKey',
        ),
        forcePathStyle: settings.forcePathStyle,
        updatedAt: new Date(),
      },
    });
    return this.mapRow(row);
  }

  private async ensureDefault() {
    await this.prisma.storageSetting.upsert({
      where: { settingKey: storageSettingsKey },
      update: {},
      create: this.toPrismaCreate(defaultStorageSettings),
    });
  }

  private toPrismaCreate(settings: StorageSettings) {
    const storageMode = normalizeStorageMode(
      settings.storageMode,
      settings.distributedStorageEnabled,
    );
    const storagePreset = normalizeStoragePreset(
      settings.storagePreset,
      settings.endpoint,
    );
    const hybridObjectThresholdBytes = normalizeHybridObjectThresholdBytes(
      settings.hybridObjectThresholdBytes,
    );
    return {
      settingKey: storageSettingsKey,
      distributedStorageEnabled: storageMode !== 'local',
      storageMode,
      storagePreset,
      hybridObjectThresholdBytes: BigInt(hybridObjectThresholdBytes),
      storageProfileExplicit: settings.storageProfileExplicit ?? false,
      quotaBytes:
        settings.quotaBytes === null ? null : BigInt(settings.quotaBytes),
      endpoint: settings.endpoint,
      region: settings.region,
      bucket: settings.bucket,
      accessKeyId: settings.accessKeyId,
      secretAccessKey: encryptSecretValue(
        settings.secretAccessKey,
        this.masterSecret,
        'storage.secretAccessKey',
      ),
      forcePathStyle: settings.forcePathStyle,
    };
  }

  private mapRow(row: StorageSetting): StorageSettings {
    const rawQuota =
      row.quotaBytes !== null && row.quotaBytes !== undefined
        ? Number(row.quotaBytes)
        : null;
    const rawThreshold =
      row.hybridObjectThresholdBytes !== null &&
      row.hybridObjectThresholdBytes !== undefined
        ? Number(row.hybridObjectThresholdBytes)
        : DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES;
    const storageMode = normalizeStorageMode(
      row.storageMode,
      row.distributedStorageEnabled,
    );
    return {
      distributedStorageEnabled: storageMode !== 'local',
      storageMode,
      storagePreset: normalizeStoragePreset(row.storagePreset, row.endpoint),
      hybridObjectThresholdBytes:
        Number.isSafeInteger(rawThreshold) && rawThreshold > 0
          ? rawThreshold
          : DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
      storageProfileExplicit: Boolean(row.storageProfileExplicit),
      quotaBytes: rawQuota !== null && rawQuota > 0 ? rawQuota : null,
      endpoint: row.endpoint,
      region: row.region,
      bucket: row.bucket,
      accessKeyId: row.accessKeyId,
      secretAccessKey: decryptSecretValue(
        row.secretAccessKey,
        this.masterSecret,
        'storage.secretAccessKey',
      ),
      forcePathStyle: row.forcePathStyle,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
