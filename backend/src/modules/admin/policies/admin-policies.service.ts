import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../database/prisma.service';
import { Prisma } from '../../../generated/prisma/client';
import { AuthService } from '../../auth/core/auth.service';
import {
  assertQuotaHierarchyAgainstPolicy,
  assertSafePositiveQuota,
  assertWorkspaceDefaultUserQuotaHierarchy,
} from '../../storage/storage-quota-policy';
import { StorageService } from '../../storage/storage.service';
import { SettingsService } from '../settings/settings.service';
import { assertAccountHasLogin } from '../../auth/core/authentication-method-reader';
import {
  assertPasskeyRpIdChangeSafe,
  readPasskeyRpId,
} from '../../auth/core/passkey-settings-policy';
import { retryPrismaSerializableTransaction } from '../../../common/database/serializable-transaction-retry';
import {
  UpdateAdminAuthPolicyDto,
  UpdateAdminStoragePolicyDto,
} from './admin-policies.dto';

const storageSettingsKey = 'global';

@Injectable()
export class AdminPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly settingsService: SettingsService,
    private readonly storageService: StorageService,
  ) {}

  async updateStoragePolicy(
    dto: UpdateAdminStoragePolicyDto,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const workspaceId = dto.workspaceId.trim();
    if (!workspaceId) {
      throw new BadRequestException('Workspace id is required');
    }
    if (
      dto.quotaBytes === undefined &&
      dto.defaultUserQuotaBytes === undefined
    ) {
      throw new BadRequestException('At least one quota value is required');
    }
    assertSafePositiveQuota(dto.quotaBytes, 'Storage policy quota');
    assertSafePositiveQuota(dto.defaultUserQuotaBytes, 'Default user quota');
    if (dto.quotaBytes !== undefined) {
      await this.storageService.validateSettings({
        quotaBytes: dto.quotaBytes,
      });
    }

    await retryPrismaSerializableTransaction(() =>
      this.prisma.$transaction(
        async (transaction) => {
          const [storageSettings, workspace] = await Promise.all([
            transaction.storageSetting.findUnique({
              where: { settingKey: storageSettingsKey },
              select: { quotaBytes: true },
            }),
            transaction.workspace.findUnique({
              where: { id: workspaceId },
              select: {
                id: true,
                quotaBytes: true,
                defaultUserQuotaBytes: true,
              },
            }),
          ]);
          if (!storageSettings) {
            throw new BadRequestException('Storage settings were not found');
          }
          if (!workspace) {
            throw new NotFoundException('Workspace was not found');
          }
          const quotaBytes = this.resolveQuota(
            dto.quotaBytes,
            storageSettings.quotaBytes,
          );
          const defaultUserQuotaBytes = this.resolveQuota(
            dto.defaultUserQuotaBytes,
            workspace.defaultUserQuotaBytes,
          );
          assertWorkspaceDefaultUserQuotaHierarchy({
            defaultUserQuotaBytes,
            storagePolicyQuotaBytes: quotaBytes,
            workspaceQuotaBytes: workspace.quotaBytes ?? null,
          });
          if (dto.quotaBytes !== undefined && quotaBytes !== null) {
            await assertQuotaHierarchyAgainstPolicy(transaction, {
              overrideWorkspace: {
                defaultUserQuotaBytes,
                workspaceId,
              },
              storagePolicyQuotaBytes: quotaBytes,
            });
          }

          if (dto.quotaBytes !== undefined) {
            await transaction.storageSetting.update({
              where: { settingKey: storageSettingsKey },
              data: { quotaBytes, updatedAt: new Date() },
            });
          }
          if (dto.defaultUserQuotaBytes !== undefined) {
            await transaction.workspace.update({
              where: { id: workspaceId },
              data: { defaultUserQuotaBytes, updatedAt: new Date() },
            });
          }
          await transaction.auditEvent.create({
            data: {
              id: this.createAuditId(),
              action: 'file.quota_updated',
              actor: 'account',
              target: workspaceId,
              workspaceId,
              metadata: {
                ...(auditMetadata ?? {}),
                actorUserId,
                defaultUserQuotaBytes:
                  defaultUserQuotaBytes !== null
                    ? Number(defaultUserQuotaBytes)
                    : null,
                quotaBytes: quotaBytes !== null ? Number(quotaBytes) : null,
                result: 'success',
              },
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );

    const [settings, usage] = await Promise.all([
      this.storageService.getSettings(),
      this.storageService.getUsage(workspaceId),
    ]);
    return { settings, usage };
  }

  async updateAuthPolicy(
    dto: UpdateAdminAuthPolicyDto,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const currentPasskey = await this.settingsService.getPasskeySettings();
    const passkey = dto.passkey
      ? await this.settingsService.validatePasskeySettings(dto.passkey)
      : currentPasskey;
    const auth = await this.authService.validateSettings(dto.auth, { passkey });

    await retryPrismaSerializableTransaction(() =>
      this.prisma.$transaction(
        async (transaction) => {
          if (dto.passkey) {
            const previous = await transaction.setting.findUnique({
              where: {
                parentMeta_meta: { parentMeta: 'system', meta: 'passkey' },
              },
            });
            await assertPasskeyRpIdChangeSafe(
              transaction,
              readPasskeyRpId(previous?.value, currentPasskey.rpId),
              passkey.rpId,
            );
            await transaction.setting.upsert({
              where: {
                parentMeta_meta: { parentMeta: 'system', meta: 'passkey' },
              },
              create: {
                parentMeta: 'system',
                meta: 'passkey',
                value: passkey,
              },
              update: {
                value: passkey,
                updatedAt: new Date(),
              },
            });
          }
          await transaction.authSetting.upsert({
            where: { settingKey: 'global' },
            create: {
              settingKey: 'global',
              localEnabled: auth.localEnabled,
              localSignupEnabled: auth.localSignupEnabled,
              oauthEnabled: auth.oauthEnabled,
              passkeyEnabled: auth.passkeyEnabled,
              minimumAuthenticationMethods: auth.minimumAuthenticationMethods,
            },
            update: {
              localEnabled: auth.localEnabled,
              localSignupEnabled: auth.localSignupEnabled,
              oauthEnabled: auth.oauthEnabled,
              passkeyEnabled: auth.passkeyEnabled,
              minimumAuthenticationMethods: auth.minimumAuthenticationMethods,
              updatedAt: new Date(),
            },
          });
          await assertAccountHasLogin(transaction, actorUserId);
          await transaction.auditEvent.create({
            data: {
              id: this.createAuditId(),
              action: 'system.auth_policy_updated',
              actor: 'account',
              target: 'auth-policy',
              metadata: {
                ...(auditMetadata ?? {}),
                actorUserId,
                localEnabled: auth.localEnabled,
                localSignupEnabled: auth.localSignupEnabled,
                oauthEnabled: auth.oauthEnabled,
                passkeyEnabled: auth.passkeyEnabled,
                minimumAuthenticationMethods: auth.minimumAuthenticationMethods,
                result: 'success',
              },
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );

    const [savedAuth, savedPasskey] = await Promise.all([
      this.authService.getSettings(),
      this.settingsService.getPasskeySettings(),
    ]);
    return { auth: savedAuth, passkey: savedPasskey };
  }

  private createAuditId() {
    return `audit_${randomBytes(12).toString('base64url')}`;
  }

  private resolveQuota(
    value: number | null | undefined,
    current: bigint | null,
  ) {
    return value === undefined
      ? current
      : value === null
        ? null
        : BigInt(value);
  }
}
