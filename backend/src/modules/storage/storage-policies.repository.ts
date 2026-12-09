import { randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  decryptSecretValue,
  encryptSecretValue,
} from '../../common/security/secret-cipher';
import { retryPrismaSerializableTransaction } from '../../common/database/serializable-transaction-retry';
import { PrismaService } from '../../database/prisma.service';
import { Prisma, type StoragePolicy } from '../../generated/prisma/client';
import {
  STORAGE_POLICY_PROVIDER_TYPES,
  type StoragePolicyProviderType,
  type StoragePolicyRecord,
} from './storage-policies.dto';
import { detectStoragePresetFromEndpoint } from './storage-provider-presets';

export const DEFAULT_LOCAL_STORAGE_POLICY_ID = 'sp_default_local';
export const LEGACY_OBJECT_STORAGE_POLICY_ID = 'sp_legacy_object';
const SECRET_CONTEXT = 'storage.secretAccessKey';

@Injectable()
export class StoragePoliciesRepository implements OnModuleInit {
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

  encryptSecret(value: string) {
    return encryptSecretValue(value, this.masterSecret, SECRET_CONTEXT);
  }

  async onModuleInit() {
    await this.ensureInitialized();
  }

  async ensureInitialized() {
    const count = await this.prisma.storagePolicy.count();
    if (count > 0) {
      const defaultRow = await this.prisma.storagePolicy.findFirst({
        where: { enabled: true, isDefault: true },
      });
      if (!defaultRow) {
        const candidate = await this.prisma.storagePolicy.findFirst({
          where: { enabled: true },
          orderBy: { createdAt: 'asc' },
        });
        if (candidate) {
          await this.prisma.storagePolicy.update({
            where: { id: candidate.id },
            data: { isDefault: true },
          });
        }
      }
      return;
    }

    const legacy = await this.prisma.storageSetting.findUnique({
      where: { settingKey: 'global' },
    });
    const now = new Date();
    const hasConfiguredLegacyObject = Boolean(
      legacy &&
      legacy.endpoint.trim() &&
      legacy.bucket.trim() &&
      legacy.accessKeyId.trim() &&
      legacy.secretAccessKey.trim(),
    );
    const legacyObjectIsDefault = Boolean(
      hasConfiguredLegacyObject &&
      legacy &&
      (legacy.storageMode === 'object' ||
        legacy.storageMode === 'hybrid' ||
        legacy.distributedStorageEnabled),
    );

    await this.prisma.storagePolicy.upsert({
      where: { id: DEFAULT_LOCAL_STORAGE_POLICY_ID },
      update: {},
      create: {
        id: DEFAULT_LOCAL_STORAGE_POLICY_ID,
        name: 'Local Default Storage',
        providerType: 'local',
        enabled: true,
        isDefault: !legacyObjectIsDefault,
        localSubpath: '',
        endpoint: '',
        region: 'us-east-1',
        bucket: '',
        accessKeyId: '',
        secretAccessKey: '',
        forcePathStyle: true,
        quotaBytes:
          legacy && legacy.storageMode === 'local' ? legacy.quotaBytes : null,
        createdAt: legacy?.updatedAt ?? now,
        updatedAt: legacy?.updatedAt ?? now,
      },
    });

    if (
      legacy &&
      (legacy.endpoint.trim() ||
        legacy.bucket.trim() ||
        legacy.accessKeyId.trim() ||
        legacy.storageMode === 'object' ||
        legacy.storageMode === 'hybrid')
    ) {
      const preset = this.normalizeProviderType(
        legacy.storagePreset,
        legacy.endpoint,
      );
      await this.prisma.storagePolicy.upsert({
        where: { id: LEGACY_OBJECT_STORAGE_POLICY_ID },
        update: {},
        create: {
          id: LEGACY_OBJECT_STORAGE_POLICY_ID,
          name: this.defaultObjectPolicyName(preset),
          providerType: preset === 'local' ? 'custom' : preset,
          enabled: hasConfiguredLegacyObject,
          isDefault: legacyObjectIsDefault,
          localSubpath: '',
          endpoint: legacy.endpoint,
          region: legacy.region || 'us-east-1',
          bucket: legacy.bucket,
          accessKeyId: legacy.accessKeyId,
          secretAccessKey: legacy.secretAccessKey,
          forcePathStyle: legacy.forcePathStyle,
          quotaBytes: legacy.quotaBytes,
          createdAt: legacy.updatedAt ?? now,
          updatedAt: legacy.updatedAt ?? now,
        },
      });
    }
  }

  async listAll(): Promise<StoragePolicyRecord[]> {
    await this.ensureInitialized();
    const rows = await this.prisma.storagePolicy.findMany({
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map((row) => this.mapRow(row));
  }

  async findById(id: string): Promise<StoragePolicyRecord | null> {
    const trimmed = id.trim();
    if (!trimmed) return null;
    const row = await this.prisma.storagePolicy.findUnique({
      where: { id: trimmed },
    });
    return row ? this.mapRow(row) : null;
  }

  async getDefaultPolicy(): Promise<StoragePolicyRecord> {
    await this.ensureInitialized();
    const row =
      (await this.prisma.storagePolicy.findFirst({
        where: { enabled: true, isDefault: true },
        orderBy: { updatedAt: 'desc' },
      })) ??
      (await this.prisma.storagePolicy.findFirst({
        where: { enabled: true },
        orderBy: { createdAt: 'asc' },
      }));
    if (!row) {
      throw new NotFoundException('No active default storage policy exists');
    }
    return this.mapRow(row);
  }

  async create(
    input: Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
    },
  ): Promise<StoragePolicyRecord> {
    await this.ensureInitialized();
    const id = input.id?.trim() || `sp_${randomBytes(9).toString('base64url')}`;
    const now = new Date();
    return retryPrismaSerializableTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          if (input.isDefault) {
            if (!input.enabled) {
              throw new BadRequestException(
                'Default storage policy must be enabled',
              );
            }
            await tx.storagePolicy.updateMany({
              where: { isDefault: true },
              data: { isDefault: false, updatedAt: now },
            });
          }
          const created = await tx.storagePolicy.create({
            data: {
              id,
              name: input.name.trim(),
              providerType: input.providerType,
              enabled: input.enabled,
              isDefault: input.isDefault,
              localSubpath: input.localSubpath,
              endpoint: input.endpoint,
              region: input.region,
              bucket: input.bucket,
              accessKeyId: input.accessKeyId,
              secretAccessKey: encryptSecretValue(
                input.secretAccessKey,
                this.masterSecret,
                SECRET_CONTEXT,
              ),
              forcePathStyle: input.forcePathStyle,
              quotaBytes:
                input.quotaBytes === null ? null : BigInt(input.quotaBytes),
              createdAt: now,
              updatedAt: now,
            },
          });
          return this.mapRow(created);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async update(
    id: string,
    mutate: (
      current: StoragePolicyRecord,
    ) => Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<StoragePolicyRecord> {
    await this.ensureInitialized();
    return retryPrismaSerializableTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.storagePolicy.findUnique({
            where: { id },
          });
          if (!existing) {
            throw new NotFoundException('Storage policy not found');
          }
          const current = this.mapRow(existing);
          const next = mutate(current);
          const now = new Date();

          if (current.isDefault && (!next.enabled || !next.isDefault)) {
            const otherDefault = await tx.storagePolicy.findFirst({
              where: {
                id: { not: id },
                enabled: true,
                isDefault: true,
              },
            });
            if (!otherDefault && !next.isDefault) {
              throw new ConflictException({
                code: 'STORAGE_DEFAULT_POLICY_REQUIRED',
                message:
                  'Cannot disable or unset the global default storage policy without activating another default policy first',
              });
            }
          }

          if (next.isDefault) {
            if (!next.enabled) {
              throw new BadRequestException(
                'Default storage policy must be enabled',
              );
            }
            await tx.storagePolicy.updateMany({
              where: { id: { not: id }, isDefault: true },
              data: { isDefault: false, updatedAt: now },
            });
          }

          const updated = await tx.storagePolicy.update({
            where: { id },
            data: {
              name: next.name.trim(),
              providerType: next.providerType,
              enabled: next.enabled,
              isDefault: next.isDefault,
              localSubpath: next.localSubpath,
              endpoint: next.endpoint,
              region: next.region,
              bucket: next.bucket,
              accessKeyId: next.accessKeyId,
              secretAccessKey: encryptSecretValue(
                next.secretAccessKey,
                this.masterSecret,
                SECRET_CONTEXT,
              ),
              forcePathStyle: next.forcePathStyle,
              quotaBytes:
                next.quotaBytes === null ? null : BigInt(next.quotaBytes),
              updatedAt: now,
            },
          });
          return this.mapRow(updated);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async delete(id: string): Promise<StoragePolicyRecord> {
    await this.ensureInitialized();
    return retryPrismaSerializableTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.storagePolicy.findUnique({ where: { id } });
          if (!existing) {
            throw new NotFoundException('Storage policy not found');
          }
          if (existing.isDefault) {
            throw new ConflictException({
              code: 'STORAGE_DEFAULT_POLICY_PROTECTED',
              message:
                'Cannot delete the global default storage policy; promote another policy to default first',
            });
          }
          const [
            fileStats,
            versionStats,
            activeUploads,
            mountedFolders,
            mountedWorkspaces,
          ] = await Promise.all([
            tx.fileNode.aggregate({
              where: { storagePolicyId: id },
              _count: { _all: true },
              _sum: { sizeBytes: true },
            }),
            tx.fileVersion.aggregate({
              where: { storagePolicyId: id },
              _count: { _all: true },
              _sum: { sizeBytes: true },
            }),
            tx.uploadSession.count({
              where: {
                storagePolicyId: id,
                status: { in: ['running', 'paused'] },
              },
            }),
            tx.fileNode.count({
              where: { mountedStoragePolicyId: id, archivedAt: null },
            }),
            tx.workspace.count({
              where: { storagePolicyId: id },
            }),
          ]);

          const referencedObjects =
            fileStats._count._all + versionStats._count._all;
          const referencedBytes =
            Number(fileStats._sum.sizeBytes ?? 0) +
            Number(versionStats._sum.sizeBytes ?? 0);

          if (
            referencedObjects > 0 ||
            activeUploads > 0 ||
            mountedFolders > 0 ||
            mountedWorkspaces > 0
          ) {
            throw new ConflictException({
              code: 'STORAGE_POLICY_IN_USE',
              objectCount: referencedObjects,
              totalBytes: referencedBytes,
              activeUploads,
              mountCount: mountedFolders + mountedWorkspaces,
              message:
                'Storage policy is still referenced by stored files, active uploads, or directory mounts; unmount and migrate files first',
            });
          }

          await tx.storagePolicy.delete({ where: { id } });
          return this.mapRow(existing);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  private normalizeProviderType(
    preset: string | null | undefined,
    endpoint: string,
  ): StoragePolicyProviderType {
    if (
      preset &&
      (STORAGE_POLICY_PROVIDER_TYPES as readonly string[]).includes(preset)
    ) {
      return preset as StoragePolicyProviderType;
    }
    return detectStoragePresetFromEndpoint(endpoint);
  }

  private defaultObjectPolicyName(preset: StoragePolicyProviderType) {
    switch (preset) {
      case 'aws':
        return 'Amazon S3';
      case 'tencent-cos':
        return 'Tencent Cloud COS';
      case 'aliyun-oss':
        return 'Alibaba Cloud OSS';
      case 'cloudflare-r2':
        return 'Cloudflare R2';
      case 'local':
        return 'Local Default Storage';
      default:
        return 'Custom S3 / MinIO';
    }
  }

  private mapRow(row: StoragePolicy): StoragePolicyRecord {
    const rawQuota =
      row.quotaBytes !== null && row.quotaBytes !== undefined
        ? Number(row.quotaBytes)
        : null;
    const providerType = (
      STORAGE_POLICY_PROVIDER_TYPES as readonly string[]
    ).includes(row.providerType)
      ? (row.providerType as StoragePolicyProviderType)
      : 'custom';
    return {
      id: row.id,
      name: row.name,
      providerType,
      enabled: Boolean(row.enabled),
      isDefault: Boolean(row.isDefault),
      localSubpath: row.localSubpath ?? '',
      endpoint: row.endpoint ?? '',
      region: row.region || 'us-east-1',
      bucket: row.bucket ?? '',
      accessKeyId: row.accessKeyId ?? '',
      secretAccessKey: decryptSecretValue(
        row.secretAccessKey ?? '',
        this.masterSecret,
        SECRET_CONTEXT,
      ),
      forcePathStyle: Boolean(row.forcePathStyle),
      quotaBytes: rawQuota !== null && rawQuota > 0 ? rawQuota : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
