import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createAuditEvent, type AuditActor } from '../logs/audit-events';
import { resolveShareVisitorHashSecret } from '../../common/security/share-visitor-hash-secret';
import {
  canWorkspaceRole,
  resolveEffectiveWorkspaceRole,
} from '../../common/security/permission-policy';
import { PrismaService } from '../../database/prisma.service';
import {
  Prisma,
  type ShareAccessSession as StoredShareAccessSession,
  type ShareEmailCode,
  type ShareLink,
} from '../../generated/prisma/client';
import type {
  NormalizedCreateShareDto,
  ShareContentMemberSnapshot,
  ShareCreatorAccess,
} from './share-content.types';
import type {
  ShareAnalyticsResponse,
  SharePolicy,
  ShareResponse,
} from './shares.dto';
import {
  ShareAccessIdentityType,
  ShareAccessSession,
} from './share-access.dto';
import {
  isShareExpired,
  resolveEffectiveShareExpiry,
  resolveShareDownloadPolicy,
  resolveShareExpiresAtMs,
  type ShareDownloadPolicyDecision,
} from './share-download-policy';
import {
  hashShareVisitorValue,
  matchesShareVisitorFingerprint,
  type ShareVisitorFingerprint,
} from './share-visitor-fingerprint';
import {
  defaultShareAuditPrivacyPolicy,
  maskShareToken,
  parseShareAuditPrivacyPolicy,
  sanitizeShareAuditMetadata,
  type ShareAuditPrivacyPolicy,
} from './share-audit-privacy';
import { retryPrismaSerializableTransaction } from '../../common/database/serializable-transaction-retry';
import {
  ShareDownloadIntentRepository,
  type CreateShareDownloadIntentInput,
  type OpenShareDownloadIntentInput,
  type UpdateShareDownloadIntentClaimInput,
} from './share-download-intent.repository';
import type { ShareDownloadIntentRecord } from './share-download-intent.mapper';

export {
  mapShareDownloadIntentRecord,
  type ShareDownloadIntentRecord,
} from './share-download-intent.mapper';

export type { ShareVisitorFingerprint } from './share-visitor-fingerprint';

type StoredShare = ShareResponse & {
  creatorUserId: string | null;
};

export type ShareStatus = 'active' | 'revoked' | 'expired' | 'exhausted';
export type ShareRiskLevel = 'normal' | 'attention' | 'high';
export type ShareManagementResponse = ShareResponse & {
  creatorName: string;
  creatorUserId: string | null;
  status: ShareStatus;
  visitCount: number;
  downloadCount: number;
  lastAccessAt: string | null;
  riskLevel: ShareRiskLevel;
};

export type ShareAuditAction =
  | 'share.created'
  | 'share.viewed'
  | 'share.renewed'
  | 'share.revoked'
  | 'share.download_intent_created'
  | 'share.download_started'
  | 'share.preview_requested'
  | 'share.access_code_sent'
  | 'share.access_session_created'
  | 'share.access_code_failed'
  | 'share.access_code_locked'
  | 'share.access_denied'
  | 'share.rate_limited';

export type ShareAuditEventSummary = {
  action: ShareAuditAction;
  createdAt: string;
  metadata: Record<string, unknown>;
};

type CreateEmailCodeInput = {
  token: string;
  email: string;
  code: string;
  expiresAt: string;
  visitor?: ShareVisitorFingerprint;
};

type CreateAccessSessionInput = {
  sessionId: string;
  shareToken: string;
  identityType: ShareAccessIdentityType;
  email?: string;
  availableAt: string;
  waitSeconds: number;
  downloadLimit: string;
  speedLimit: ShareAccessSession['speedLimit'];
  policyDecision: ShareDownloadPolicyDecision;
  expiresAt: string;
  visitor?: ShareVisitorFingerprint;
};

@Injectable()
export class SharesRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly downloadIntents: ShareDownloadIntentRepository,
  ) {}

  async create(
    dto: NormalizedCreateShareDto,
    creatorUserId?: string,
    members: ShareContentMemberSnapshot[] = [],
  ): Promise<StoredShare> {
    const token = await this.createUniqueToken();
    const cleanPolicy = this.prepareStoredPolicyOnCreate(token, dto.policy);
    const share: StoredShare = {
      token,
      url: '',
      workspaceId: dto.workspaceId ?? 'workspace-default',
      creatorUserId: creatorUserId?.trim() || null,
      title: dto.title,
      mode: dto.mode,
      owner: dto.owner,
      rootItemIds: [...dto.rootItemIds],
      allowedItemIds: [...dto.allowedItemIds],
      dynamicRootId: dto.dynamicRootId ?? null,
      allowDownload: dto.allowDownload,
      allowPreview: dto.allowPreview,
      expiresDays: dto.expiresDays,
      remark: dto.remark ?? '',
      policy: cleanPolicy,
      downloadPolicy: resolveShareDownloadPolicy(cleanPolicy),
      scopeMode: dto.scopeMode,
      createdAt: new Date().toISOString(),
      revokedAt: null,
    };
    share.url = this.buildShareUrl(share.token);

    const row = await this.prisma.shareLink.create({
      data: {
        token: share.token,
        workspaceId: share.workspaceId,
        creatorUserId: share.creatorUserId,
        title: share.title,
        mode: share.mode,
        ownerName: share.owner,
        rootItemIds: [...share.rootItemIds],
        allowedItemIds: [...share.allowedItemIds],
        dynamicRootId: share.dynamicRootId,
        allowDownload: share.allowDownload,
        allowPreview: share.allowPreview,
        expiresDays: share.expiresDays,
        remark: share.remark,
        policySnapshot: this.toPolicyJson(share.policy),
        scopeMode: share.scopeMode,
        createdAt: new Date(share.createdAt),
        revokedAt: share.revokedAt ? new Date(share.revokedAt) : null,
        contentMembers: {
          create: members.map((member) => ({
            nodeId: member.nodeId,
            role: member.role,
            snapshotParentNodeId: member.snapshotParentNodeId,
            snapshotName: member.snapshotName,
            snapshotKind: member.snapshotKind,
            snapshotMimeType: member.snapshotMimeType,
            snapshotSizeBytes: member.snapshotSizeBytes,
          })),
        },
      },
    });

    return this.mapRow(row);
  }

  async list(
    workspaceId?: string,
    creatorUserId?: string,
  ): Promise<ShareManagementResponse[]> {
    const rows = await this.prisma.shareLink.findMany({
      where:
        workspaceId || creatorUserId
          ? {
              ...(workspaceId ? { workspaceId } : {}),
              ...(creatorUserId ? { creatorUserId } : {}),
            }
          : undefined,
      orderBy: { createdAt: 'desc' },
    });
    const shares = rows.map((row) => this.mapRow(row));
    const [statsByToken, creatorNamesByUserId] = await Promise.all([
      this.getBatchShareStats(shares.map((share) => share.token)),
      this.resolveCreatorNames(shares.map((share) => share.creatorUserId)),
    ]);
    return shares.map((share) =>
      this.toManagementShare(
        share,
        statsByToken.get(share.token) ?? {
          downloadCount: 0,
          lastAccessAt: null,
          visitCount: 0,
        },
        share.creatorUserId
          ? creatorNamesByUserId.get(share.creatorUserId)
          : undefined,
      ),
    );
  }

  async findManagementByToken(
    token: string,
  ): Promise<ShareManagementResponse | null> {
    const share = await this.findByToken(token);
    if (!share) return null;
    const [statsByToken, creatorNamesByUserId] = await Promise.all([
      this.getBatchShareStats([share.token]),
      this.resolveCreatorNames([share.creatorUserId]),
    ]);
    return this.toManagementShare(
      share,
      statsByToken.get(share.token) ?? {
        downloadCount: 0,
        lastAccessAt: null,
        visitCount: 0,
      },
      share.creatorUserId
        ? creatorNamesByUserId.get(share.creatorUserId)
        : undefined,
    );
  }

  async findByToken(token: string): Promise<StoredShare | null> {
    const row = await this.prisma.shareLink.findUnique({ where: { token } });
    return row ? this.mapRow(row) : null;
  }

  async revoke(token: string): Promise<StoredShare | null> {
    const existing = await this.prisma.shareLink.findUnique({
      where: { token },
    });
    if (!existing) return null;
    const row = await this.prisma.shareLink.update({
      where: { token },
      data: { revokedAt: existing.revokedAt ?? new Date() },
    });

    return this.mapRow(row);
  }

  private canManageShareInWorkspace(
    workspaceId: string | null | undefined,
    access?: ShareCreatorAccess,
  ): boolean {
    if (!access) return true;
    const effectiveRole = resolveEffectiveWorkspaceRole({
      actorRole: access.actorRole,
      workspaceId: workspaceId ?? 'workspace-default',
      workspaceRoles: access.workspaceRoles,
    });
    return canWorkspaceRole(effectiveRole, 'share.manage_any');
  }

  async revokeWithAudit(
    token: string,
    auditMetadata: Record<string, unknown> = {},
    options: {
      access?: ShareCreatorAccess;
      actor?: AuditActor;
    } = {},
  ): Promise<{ newlyRevoked: boolean; share: StoredShare } | null> {
    const execute = async (
      client: Pick<Prisma.TransactionClient, 'auditEvent' | 'shareLink'> &
        Partial<
          Pick<
            Prisma.TransactionClient,
            '$executeRaw' | '$queryRaw' | 'workspaceShareSetting'
          >
        >,
    ) => {
      await this.lockShareRow(client, token);
      const existing = await client.shareLink.findUnique({
        where: { token },
      });
      if (
        !existing ||
        (!this.canManageShareInWorkspace(
          existing.workspaceId,
          options.access,
        ) &&
          existing.creatorUserId !== options.access?.actorUserId)
      ) {
        return null;
      }
      if (existing.revokedAt) {
        return {
          newlyRevoked: false,
          share: this.mapRow(existing),
        };
      }
      const row = await client.shareLink.update({
        where: { token },
        data: { revokedAt: new Date() },
      });
      const mapped = this.mapRow(row);
      await this.writeShareAuditInClient(
        client,
        'share.revoked',
        token,
        existing.workspaceId,
        auditMetadata,
        { actor: options.actor ?? 'workspace' },
      );
      return {
        newlyRevoked: true,
        share: mapped,
      };
    };

    if (typeof this.prisma.$transaction === 'function') {
      return this.runSerializableTransaction((tx) => execute(tx));
    }
    return execute(this.prisma);
  }

  async renew(
    token: string,
    input: { expiresDays: number; policy: ShareResponse['policy'] },
  ): Promise<StoredShare | null> {
    const existing = await this.prisma.shareLink.findUnique({
      where: { token },
    });
    if (!existing) return null;
    const row = await this.prisma.shareLink.update({
      where: { token },
      data: {
        expiresDays: input.expiresDays,
        policySnapshot: this.toPolicyJson(input.policy),
      },
    });
    return this.mapRow(row);
  }

  async renewWithAudit(
    token: string,
    input: {
      access?: ShareCreatorAccess;
      actor?: AuditActor;
      auditMetadata?: Record<string, unknown>;
      extendDays: number;
      settings?: { allowPermanent: boolean; maxExpiresDays: number } | null;
    },
  ): Promise<
    | { status: 'not_found' }
    | { status: 'revoked' }
    | { share: StoredShare; status: 'renewed' }
  > {
    const execute = async (
      client: Pick<Prisma.TransactionClient, 'auditEvent' | 'shareLink'> &
        Partial<
          Pick<
            Prisma.TransactionClient,
            '$executeRaw' | '$queryRaw' | 'workspaceShareSetting'
          >
        >,
    ) => {
      await this.lockShareRow(client, token);
      const existingRow = await client.shareLink.findUnique({
        where: { token },
      });
      if (
        !existingRow ||
        (!this.canManageShareInWorkspace(
          existingRow.workspaceId,
          input.access,
        ) &&
          existingRow.creatorUserId !== input.access?.actorUserId)
      ) {
        return { status: 'not_found' as const };
      }
      if (existingRow.revokedAt) {
        return { status: 'revoked' as const };
      }

      const existing = this.mapRow(existingRow);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const previousExpiry = resolveEffectiveShareExpiry(
        existing,
        input.settings,
        nowMs,
      );
      const previousExpiresAtMs = previousExpiry.effectiveExpiresAtMs;
      const previousExpiresAt =
        previousExpiresAtMs === null
          ? null
          : new Date(previousExpiresAtMs).toISOString();

      let nextExpiresDays = 0;
      let nextExpiresAt: string | null = null;
      if (input.extendDays > 0) {
        const baseMs =
          !previousExpiry.expired &&
          previousExpiresAtMs !== null &&
          previousExpiresAtMs > nowMs
            ? previousExpiresAtMs
            : nowMs;
        const rawNextMs = baseMs + input.extendDays * 86_400_000;
        const cappedNextMs =
          input.settings && input.settings.maxExpiresDays > 0
            ? Math.min(
                rawNextMs,
                nowMs + input.settings.maxExpiresDays * 86_400_000,
              )
            : rawNextMs;
        nextExpiresAt = new Date(cappedNextMs).toISOString();
        nextExpiresDays = Math.max(
          1,
          Math.ceil((cappedNextMs - nowMs) / 86_400_000),
        );
      }

      const nextPolicy: SharePolicy = {
        ...existing.policy,
        expiresAt: nextExpiresAt,
        expiresUnit: 'days',
        expiresValue: nextExpiresDays,
        renewedAt: nowIso,
      };
      const updatedRow = await client.shareLink.update({
        where: { token },
        data: {
          expiresDays: nextExpiresDays,
          policySnapshot: this.toPolicyJson(nextPolicy),
        },
      });
      const mapped = this.mapRow(updatedRow);
      await this.writeShareAuditInClient(
        client,
        'share.renewed',
        token,
        existingRow.workspaceId,
        {
          ...(input.auditMetadata ?? {}),
          expiresAt: nextExpiresAt,
          extendDays: input.extendDays,
          previousExpiresAt,
        },
        { actor: input.actor ?? 'workspace' },
      );

      return {
        share: mapped,
        status: 'renewed' as const,
      };
    };

    if (typeof this.prisma.$transaction === 'function') {
      return this.runSerializableTransaction((tx) => execute(tx));
    }
    return execute(this.prisma);
  }

  async recordAudit(
    action: ShareAuditAction,
    shareToken: string,
    metadata: Record<string, unknown> = {},
    options: { actor?: AuditActor } = {},
  ) {
    const share = await this.findByToken(shareToken);
    const workspaceId = share?.workspaceId ?? 'workspace-default';
    const privacy = await this.getWorkspaceAuditPrivacy(workspaceId);
    if (action === 'share.download_intent_created' && !privacy.downloads) {
      return;
    }
    const sanitizedMetadata = sanitizeShareAuditMetadata(metadata, privacy);
    const event = createAuditEvent({
      action,
      actor: this.resolveShareAuditActor(
        action,
        sanitizedMetadata,
        options.actor,
      ),
      target: maskShareToken(shareToken),
      workspaceId,
      shareToken,
      nodeId:
        typeof sanitizedMetadata.nodeId === 'string'
          ? sanitizedMetadata.nodeId
          : undefined,
      metadata: { source: 'shares-service', ...sanitizedMetadata },
    });

    await this.prisma.auditEvent.create({
      data: {
        id: event.id,
        action: event.action,
        actor: event.actor,
        target: event.target,
        workspaceId: event.workspaceId,
        shareToken: event.shareToken,
        nodeId: event.nodeId,
        metadata: event.metadata as Prisma.InputJsonValue,
        createdAt: new Date(event.createdAt),
      },
    });
  }

  async getWorkspaceAuditPrivacy(
    workspaceId: string,
    client: Partial<
      Pick<Prisma.TransactionClient, 'workspaceShareSetting'>
    > = this.prisma,
  ): Promise<ShareAuditPrivacyPolicy> {
    if (
      !client.workspaceShareSetting ||
      typeof client.workspaceShareSetting.findUnique !== 'function'
    ) {
      return defaultShareAuditPrivacyPolicy;
    }
    const row = await client.workspaceShareSetting.findUnique({
      where: { workspaceId },
      select: { auditSettings: true },
    });
    return parseShareAuditPrivacyPolicy(row?.auditSettings);
  }

  async recordUnresolvedAudit(
    action: ShareAuditAction,
    shareTokenHash: string,
    metadata: Record<string, unknown> = {},
  ) {
    const event = createAuditEvent({
      action,
      actor: 'visitor',
      target: `share:${shareTokenHash.slice(0, 16)}`,
      workspaceId: null,
      shareToken: null,
      metadata: {
        source: 'shares-service',
        ...metadata,
        shareTokenHash,
      },
    });

    await this.prisma.auditEvent.create({
      data: {
        id: event.id,
        action: event.action,
        actor: event.actor,
        target: event.target,
        workspaceId: event.workspaceId,
        shareToken: event.shareToken,
        nodeId: event.nodeId,
        metadata: event.metadata as Prisma.InputJsonValue,
        createdAt: new Date(event.createdAt),
      },
    });
  }

  async recordShareViewed(
    shareToken: string,
    maxViews: number,
    metadata: Record<string, unknown> = {},
    options: { actor?: AuditActor } = {},
  ) {
    const normalizedMaxViews = Math.max(0, Math.trunc(maxViews));
    return this.runSerializableTransaction(async (tx) => {
      const lockedShare = await tx.shareLink.findUnique({
        where: { token: shareToken },
        select: {
          createdAt: true,
          expiresDays: true,
          policySnapshot: true,
          revokedAt: true,
          workspaceId: true,
        },
      });
      if (!lockedShare) {
        return {
          viewCount: 0,
          expired: false,
          missingShare: true,
          recorded: false,
          revoked: false,
        };
      }
      const parsedPolicy = lockedShare.policySnapshot
        ? this.parsePolicy(lockedShare.policySnapshot)
        : null;
      if (
        lockedShare.revokedAt ||
        isShareExpired({
          createdAt: lockedShare.createdAt,
          expiresDays: lockedShare.expiresDays,
          policy: parsedPolicy,
        })
      ) {
        return {
          viewCount: 0,
          expired: !lockedShare.revokedAt,
          missingShare: false,
          recorded: false,
          revoked: Boolean(lockedShare.revokedAt),
        };
      }

      const viewCount =
        normalizedMaxViews > 0
          ? await tx.auditEvent.count({
              where: {
                action: 'share.viewed',
                shareToken,
              },
            })
          : 0;
      if (normalizedMaxViews > 0 && viewCount >= normalizedMaxViews) {
        return {
          viewCount,
          expired: false,
          missingShare: false,
          recorded: false,
          revoked: false,
        };
      }

      const privacy = await this.getWorkspaceAuditPrivacy(
        lockedShare.workspaceId,
        tx,
      );
      const sanitizedMetadata = sanitizeShareAuditMetadata(metadata, privacy);
      const event = createAuditEvent({
        action: 'share.viewed',
        actor: this.resolveShareAuditActor(
          'share.viewed',
          sanitizedMetadata,
          options.actor,
        ),
        target: maskShareToken(shareToken),
        workspaceId: lockedShare.workspaceId,
        shareToken,
        nodeId:
          typeof sanitizedMetadata.nodeId === 'string'
            ? sanitizedMetadata.nodeId
            : undefined,
        metadata: { source: 'shares-service', ...sanitizedMetadata },
      });

      await tx.auditEvent.create({
        data: {
          id: event.id,
          action: event.action,
          actor: event.actor,
          target: event.target,
          workspaceId: event.workspaceId,
          shareToken: event.shareToken,
          nodeId: event.nodeId,
          metadata: event.metadata as Prisma.InputJsonValue,
          createdAt: new Date(event.createdAt),
        },
      });

      return {
        viewCount,
        expired: false,
        missingShare: false,
        recorded: true,
        revoked: false,
      };
    });
  }

  private async runSerializableTransaction<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return retryPrismaSerializableTransaction(() =>
      this.prisma.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }),
    );
  }

  async countAuditEvents(action?: ShareAuditAction) {
    return this.prisma.auditEvent.count({
      where: action ? { action } : undefined,
    });
  }

  async countShareAuditEvents(shareToken: string, action: ShareAuditAction) {
    return this.prisma.auditEvent.count({
      where: {
        action,
        shareToken,
      },
    });
  }

  async listRecentShareAuditEvents(
    shareToken: string,
    since: Date,
  ): Promise<ShareAuditEventSummary[]> {
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        shareToken,
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        action: true,
        createdAt: true,
        metadata: true,
      },
    });

    return rows.map((row) => ({
      action: row.action as ShareAuditAction,
      createdAt: row.createdAt.toISOString(),
      metadata: this.parseAuditMetadata(row.metadata),
    }));
  }

  private async lockShareRow(
    client: Partial<
      Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>
    >,
    token: string,
  ): Promise<void> {
    if (typeof this.prisma.isSqlite === 'function' && this.prisma.isSqlite()) {
      if (typeof client.$executeRaw !== 'function') return;
      await client.$executeRaw(Prisma.sql`
        UPDATE share_links SET token = token
        WHERE token = ${token}
      `);
      return;
    }
    if (typeof client.$queryRaw !== 'function') return;
    await client.$queryRaw<Array<{ token: string }>>(Prisma.sql`
      SELECT token FROM share_links
      WHERE token = ${token}
      FOR UPDATE
    `);
  }

  private async writeShareAuditInClient(
    client: Pick<Prisma.TransactionClient, 'auditEvent'> &
      Partial<Pick<Prisma.TransactionClient, 'workspaceShareSetting'>>,
    action: ShareAuditAction,
    shareToken: string,
    workspaceId: string,
    metadata: Record<string, unknown> = {},
    options: { actor?: AuditActor } = {},
  ) {
    const privacy = await this.getWorkspaceAuditPrivacy(workspaceId, client);
    if (action === 'share.download_intent_created' && !privacy.downloads) {
      return;
    }
    const sanitizedMetadata = sanitizeShareAuditMetadata(metadata, privacy);
    const event = createAuditEvent({
      action,
      actor: this.resolveShareAuditActor(
        action,
        sanitizedMetadata,
        options.actor,
      ),
      target: maskShareToken(shareToken),
      workspaceId,
      shareToken,
      nodeId:
        typeof sanitizedMetadata.nodeId === 'string'
          ? sanitizedMetadata.nodeId
          : undefined,
      metadata: { source: 'shares-service', ...sanitizedMetadata },
    });

    await client.auditEvent.create({
      data: {
        id: event.id,
        action: event.action,
        actor: event.actor,
        target: event.target,
        workspaceId: event.workspaceId,
        shareToken: event.shareToken,
        nodeId: event.nodeId,
        metadata: event.metadata as Prisma.InputJsonValue,
        createdAt: new Date(event.createdAt),
      },
    });
  }

  private stripRuntimePolicyFields(policy: SharePolicy): SharePolicy {
    const copy: SharePolicy = { ...policy };
    delete copy.expiresAt;
    delete copy.renewedAt;
    return copy;
  }

  private prepareStoredPolicyOnCreate(
    token: string,
    policy: SharePolicy,
  ): SharePolicy {
    const copy = this.stripRuntimePolicyFields(policy);
    const rawPasscode =
      typeof copy.passcode === 'string' ? copy.passcode.trim() : '';
    delete copy.passcode;
    if (rawPasscode.length > 0) {
      const salt = randomBytes(16).toString('hex');
      copy.passcodeSalt = salt;
      copy.passcodeHash = this.derivePasscodeHash(token, salt, rawPasscode);
      copy.requirePasscode = true;
    } else if (!copy.passcodeHash) {
      delete copy.passcodeSalt;
      delete copy.passcodeHash;
      copy.requirePasscode = false;
    }
    return copy;
  }

  private derivePasscodeHash(
    token: string,
    salt: string,
    passcode: string,
  ): string {
    return scryptSync(
      passcode,
      `icedr-share-passcode:${token}:${salt}`,
      32,
    ).toString('hex');
  }

  verifySharePasscode(
    share: Pick<ShareResponse, 'policy' | 'token'>,
    candidatePasscode: string,
  ): boolean {
    const trimmed = candidatePasscode.trim();
    const expectedHash = share.policy.passcodeHash;
    const salt = share.policy.passcodeSalt;
    if (!trimmed || !expectedHash || !salt) {
      return false;
    }
    const candidateHash = this.derivePasscodeHash(share.token, salt, trimmed);
    return this.matchesHashConstantTime(expectedHash, candidateHash);
  }

  async getShareAnalytics(
    share: ShareResponse,
  ): Promise<ShareAnalyticsResponse> {
    const rows =
      this.prisma.auditEvent &&
      typeof this.prisma.auditEvent.findMany === 'function'
        ? await this.prisma.auditEvent.findMany({
            where: { shareToken: share.token },
            orderBy: { createdAt: 'desc' },
            select: {
              action: true,
              createdAt: true,
              metadata: true,
            },
          })
        : [];

    let views = 0;
    let previews = 0;
    let downloads = 0;
    let sessionsCreated = 0;
    let deniedCount = 0;
    let codeFailedCount = 0;
    let rateLimitedCount = 0;
    const identityBreakdown = {
      anonymous: 0,
      passcode: 0,
      email: 0,
      ica: 0,
    };

    const now = new Date();
    const dayKeys: string[] = [];
    const dailyMap = new Map<
      string,
      { date: string; downloads: number; previews: number; views: number }
    >();
    for (let offset = 6; offset >= 0; offset -= 1) {
      const day = new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth(),
          now.getUTCDate() - offset,
        ),
      );
      const dateKey = day.toISOString().slice(0, 10);
      dayKeys.push(dateKey);
      dailyMap.set(dateKey, {
        date: dateKey,
        downloads: 0,
        previews: 0,
        views: 0,
      });
    }

    for (const row of rows) {
      const dateKey = row.createdAt.toISOString().slice(0, 10);
      const bucket = dailyMap.get(dateKey);
      if (row.action === 'share.viewed') {
        views += 1;
        if (bucket) bucket.views += 1;
      } else if (row.action === 'share.preview_requested') {
        previews += 1;
        if (bucket) bucket.previews += 1;
      } else if (row.action === 'share.download_started') {
        downloads += 1;
        if (bucket) bucket.downloads += 1;
      } else if (row.action === 'share.access_session_created') {
        sessionsCreated += 1;
        const meta = this.parseAuditMetadata(row.metadata);
        const identity = meta.identityType;
        if (identity === 'ica' || identity === 'workspace') {
          identityBreakdown.ica += 1;
        } else if (identity === 'email') {
          identityBreakdown.email += 1;
        } else if (identity === 'passcode') {
          identityBreakdown.passcode += 1;
        } else {
          identityBreakdown.anonymous += 1;
        }
      } else if (row.action === 'share.access_denied') {
        deniedCount += 1;
      } else if (
        row.action === 'share.access_code_failed' ||
        row.action === 'share.access_code_locked'
      ) {
        codeFailedCount += 1;
      } else if (row.action === 'share.rate_limited') {
        rateLimitedCount += 1;
      }
    }

    const maxViews = Math.max(0, Math.trunc(share.policy.maxViews ?? 0));
    const maxDownloads = Math.max(
      0,
      Math.trunc(share.downloadPolicy.maxDownloads ?? 0),
    );
    const conversionRatePercent =
      views > 0
        ? Math.min(100, Math.round((downloads / views) * 1000) / 10)
        : 0;
    const baseRisk = this.getRiskLevel(downloads, views);
    const securityIncidents = deniedCount + codeFailedCount + rateLimitedCount;
    const riskLevel =
      baseRisk === 'high' || securityIncidents >= 10 || rateLimitedCount >= 3
        ? 'high'
        : baseRisk === 'attention' || securityIncidents >= 3
          ? 'attention'
          : 'normal';

    return {
      token: share.token,
      generatedAt: now.toISOString(),
      funnel: {
        views,
        previews,
        downloads,
        sessionsCreated,
        conversionRatePercent,
      },
      quotas: {
        maxViews,
        usedViews: views,
        remainingViews: maxViews > 0 ? Math.max(0, maxViews - views) : null,
        maxDownloads,
        usedDownloads: downloads,
        remainingDownloads:
          maxDownloads > 0 ? Math.max(0, maxDownloads - downloads) : null,
      },
      identityBreakdown,
      security: {
        deniedCount,
        codeFailedCount,
        rateLimitedCount,
        riskLevel,
      },
      protections: {
        requiresPasscode: Boolean(share.downloadPolicy.requiresPasscode),
        requiresEmailVerification: Boolean(
          share.downloadPolicy.requiresEmailVerification,
        ),
        requiresAuthenticatedAccount: Boolean(
          share.downloadPolicy.requiresAuthenticatedAccount,
        ),
        allowedDomains: [...(share.downloadPolicy.allowedDomains ?? [])],
        waitSeconds: share.downloadPolicy.rules.anonymous.waitSeconds,
        hasSpeedLimit: Boolean(share.downloadPolicy.rules.anonymous.speedLimit),
      },
      dailyActivity: dayKeys.map((key) => dailyMap.get(key)!),
    };
  }

  private async resolveCreatorNames(
    creatorUserIds: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const uniqueIds = [
      ...new Set(
        creatorUserIds
          .map((id) => id?.trim())
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const result = new Map<string, string>();
    if (
      uniqueIds.length === 0 ||
      !this.prisma.user ||
      typeof this.prisma.user.findMany !== 'function'
    ) {
      return result;
    }
    const users = await this.prisma.user.findMany({
      where: { id: { in: uniqueIds } },
      select: { displayName: true, email: true, id: true },
    });
    for (const user of users) {
      const label = user.displayName?.trim() || user.email?.trim();
      if (label) {
        result.set(user.id, label);
      }
    }
    return result;
  }

  private resolveShareAuditActor(
    action: ShareAuditAction,
    metadata: Record<string, unknown>,
    explicitActor?: AuditActor,
  ): AuditActor {
    if (explicitActor) return explicitActor;
    if (
      action === 'share.created' ||
      action === 'share.renewed' ||
      action === 'share.revoked'
    ) {
      return 'workspace';
    }
    if (
      metadata.identityType === 'ica' ||
      typeof metadata.actorUserId === 'string'
    ) {
      return 'account';
    }
    return 'visitor';
  }

  async createEmailAccessCode(input: CreateEmailCodeInput) {
    const normalizedEmail = this.normalizeEmail(input.email);
    const now = new Date();
    const createData = {
      id: `sec_${randomBytes(12).toString('base64url')}`,
      shareToken: input.token,
      email: normalizedEmail,
      emailDomain: this.getEmailDomain(normalizedEmail),
      codeHash: this.hashShareSecret(input.token, normalizedEmail, input.code),
      expiresAt: new Date(input.expiresAt),
      requestIpHash: hashShareVisitorValue(this.config, input.visitor?.ip),
      userAgentHash: hashShareVisitorValue(
        this.config,
        input.visitor?.userAgent,
      ),
    };
    const createInClient = async (
      client: Pick<Prisma.TransactionClient, 'shareEmailCode'>,
    ) => {
      if (typeof client.shareEmailCode.updateMany === 'function') {
        await client.shareEmailCode.updateMany({
          where: {
            shareToken: input.token,
            email: normalizedEmail,
            consumedAt: null,
          },
          data: {
            consumedAt: now,
            updatedAt: now,
          },
        });
      }
      return client.shareEmailCode.create({ data: createData });
    };
    const row =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => createInClient(tx))
        : await createInClient(this.prisma);
    return this.mapEmailCode(row);
  }

  async consumeEmailAccessCode(input: {
    token: string;
    email: string;
    code: string;
    maxAttempts: number;
  }) {
    const normalizedEmail = this.normalizeEmail(input.email);
    const maxAttempts = Math.max(0, Math.trunc(input.maxAttempts));
    const execute = async (
      client: Pick<Prisma.TransactionClient, 'shareEmailCode'>,
    ) => {
      const now = new Date();
      const row = await client.shareEmailCode.findFirst({
        where: {
          shareToken: input.token,
          email: normalizedEmail,
        },
        orderBy: { createdAt: 'desc' },
      });
      if (
        !row ||
        row.consumedAt ||
        row.expiresAt.getTime() <= now.getTime() ||
        (maxAttempts > 0 && row.attemptCount >= maxAttempts)
      ) {
        return null;
      }

      const codeHash = this.hashShareSecret(
        input.token,
        normalizedEmail,
        input.code,
      );
      if (!this.matchesHashConstantTime(row.codeHash, codeHash)) {
        await client.shareEmailCode.updateMany({
          where: {
            id: row.id,
            consumedAt: null,
            expiresAt: { gt: now },
            ...(maxAttempts > 0 ? { attemptCount: { lt: maxAttempts } } : {}),
          },
          data: { attemptCount: { increment: 1 }, updatedAt: now },
        });
        return null;
      }

      const consumedAt = new Date();
      const result = await client.shareEmailCode.updateMany({
        where: {
          id: row.id,
          consumedAt: null,
          expiresAt: { gt: consumedAt },
          ...(maxAttempts > 0 ? { attemptCount: { lt: maxAttempts } } : {}),
        },
        data: { consumedAt, updatedAt: consumedAt },
      });
      if (result.count !== 1) return null;
      return this.mapEmailCode({ ...row, consumedAt, updatedAt: consumedAt });
    };

    if (typeof this.prisma.$transaction === 'function') {
      return this.runSerializableTransaction((tx) => execute(tx));
    }
    return execute(this.prisma);
  }

  async createAccessSession(
    input: CreateAccessSessionInput,
  ): Promise<ShareAccessSession> {
    const normalizedEmail = input.email
      ? this.normalizeEmail(input.email)
      : null;
    const row = await this.prisma.shareAccessSession.create({
      data: {
        id: input.sessionId,
        shareToken: input.shareToken,
        identityType: input.identityType,
        email: normalizedEmail,
        emailDomain: normalizedEmail
          ? this.getEmailDomain(normalizedEmail)
          : null,
        availableAt: new Date(input.availableAt),
        waitSeconds: input.waitSeconds,
        downloadLimit: input.downloadLimit,
        speedLimit: input.speedLimit
          ? (input.speedLimit as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        policyDecision: input.policyDecision,
        expiresAt: new Date(input.expiresAt),
        requestIpHash: hashShareVisitorValue(this.config, input.visitor?.ip),
        userAgentHash: hashShareVisitorValue(
          this.config,
          input.visitor?.userAgent,
        ),
      },
    });
    return this.mapAccessSession(row);
  }

  async findAccessSession(
    sessionId: string,
    visitor?: ShareVisitorFingerprint,
  ) {
    const row = await this.prisma.shareAccessSession.findUnique({
      where: { id: sessionId },
    });
    return row && matchesShareVisitorFingerprint(this.config, row, visitor)
      ? this.mapAccessSession(row)
      : null;
  }

  async createShareDownloadIntent(
    input: CreateShareDownloadIntentInput,
  ): Promise<ShareDownloadIntentRecord> {
    return this.downloadIntents.create(input);
  }

  async findShareDownloadIntent(input: OpenShareDownloadIntentInput) {
    return this.downloadIntents.find(input);
  }

  async claimShareDownloadIntent(input: OpenShareDownloadIntentInput) {
    return this.downloadIntents.claim(input);
  }

  async failShareDownloadIntentClaim(
    input: UpdateShareDownloadIntentClaimInput,
  ) {
    return this.downloadIntents.failClaim(input);
  }

  async releaseShareDownloadIntentClaim(
    input: UpdateShareDownloadIntentClaimInput,
  ) {
    return this.downloadIntents.releaseClaim(input);
  }

  async pruneExpiredTransientShareState(now = new Date()) {
    const [emailCodes, accessSessions, downloadIntents] = await Promise.all([
      this.prisma.shareEmailCode.deleteMany({
        where: { expiresAt: { lte: now } },
      }),
      this.prisma.shareAccessSession.deleteMany({
        where: { expiresAt: { lte: now } },
      }),
      this.downloadIntents.pruneExpired(now),
    ]);
    return {
      emailCodes: emailCodes.count,
      accessSessions: accessSessions.count,
      downloadIntents,
    };
  }

  private async createUniqueToken() {
    let token = this.createToken();
    while (await this.findByToken(token)) {
      token = this.createToken();
    }
    return token;
  }

  private createToken() {
    return `s_${randomBytes(18).toString('base64url')}`;
  }

  private buildShareUrl(token: string) {
    const baseUrl =
      this.config.get<string>('share.publicBaseUrl') ??
      'http://localhost:13000/share/s';
    return `${baseUrl.replace(/\/$/, '')}/${token}`;
  }

  private mapRow(row: ShareLink): StoredShare {
    const policy = this.parsePolicy(row.policySnapshot);
    const expiresAtMs = resolveShareExpiresAtMs({
      createdAt: row.createdAt,
      expiresDays: row.expiresDays,
      policy,
    });
    return {
      token: row.token,
      url: this.buildShareUrl(row.token),
      workspaceId: row.workspaceId,
      creatorUserId: row.creatorUserId,
      title: row.title,
      mode: row.mode as ShareResponse['mode'],
      owner: row.ownerName,
      rootItemIds: this.parseJsonArray(row.rootItemIds),
      allowedItemIds: this.parseJsonArray(row.allowedItemIds),
      dynamicRootId: row.dynamicRootId,
      allowDownload: row.allowDownload,
      allowPreview: row.allowPreview,
      expiresDays: row.expiresDays,
      expiresAt:
        expiresAtMs === null ? null : new Date(expiresAtMs).toISOString(),
      remark: row.remark ?? '',
      policy,
      downloadPolicy: resolveShareDownloadPolicy(policy),
      scopeMode: row.scopeMode as ShareResponse['scopeMode'],
      createdAt: row.createdAt.toISOString(),
      revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    };
  }

  private async getBatchShareStats(tokens: string[]) {
    const stats = new Map<
      string,
      { downloadCount: number; lastAccessAt: string | null; visitCount: number }
    >();
    if (tokens.length === 0) return stats;
    const accessActions = [
      'share.viewed',
      'share.download_intent_created',
      'share.download_started',
      'share.preview_requested',
    ];
    if (typeof this.prisma.auditEvent.groupBy === 'function') {
      const grouped = await this.prisma.auditEvent.groupBy({
        by: ['shareToken', 'action'],
        where: {
          shareToken: { in: tokens },
          action: { in: accessActions },
        },
        _count: { _all: true },
        _max: { createdAt: true },
      });
      for (const row of grouped) {
        if (!row.shareToken) continue;
        const entry = stats.get(row.shareToken) ?? {
          downloadCount: 0,
          lastAccessAt: null,
          visitCount: 0,
        };
        if (row.action === 'share.viewed') {
          entry.visitCount += row._count._all;
        } else if (row.action === 'share.download_started') {
          entry.downloadCount += row._count._all;
        }
        const maxCreatedAt = row._max.createdAt?.toISOString() ?? null;
        if (
          maxCreatedAt &&
          (!entry.lastAccessAt || maxCreatedAt > entry.lastAccessAt)
        ) {
          entry.lastAccessAt = maxCreatedAt;
        }
        stats.set(row.shareToken, entry);
      }
      return stats;
    }

    const rows = await this.prisma.auditEvent.findMany({
      where: {
        shareToken: { in: tokens },
        action: { in: accessActions },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        action: true,
        createdAt: true,
        shareToken: true,
      },
    });
    for (const row of rows) {
      if (!row.shareToken) continue;
      const entry = stats.get(row.shareToken) ?? {
        downloadCount: 0,
        lastAccessAt: null,
        visitCount: 0,
      };
      if (row.action === 'share.viewed') entry.visitCount += 1;
      if (row.action === 'share.download_started') entry.downloadCount += 1;
      const createdAt = row.createdAt.toISOString();
      if (!entry.lastAccessAt || createdAt > entry.lastAccessAt) {
        entry.lastAccessAt = createdAt;
      }
      stats.set(row.shareToken, entry);
    }
    return stats;
  }

  private toManagementShare(
    share: StoredShare,
    stats: {
      downloadCount: number;
      lastAccessAt: string | null;
      visitCount: number;
    },
    resolvedCreatorName?: string,
  ): ShareManagementResponse {
    const { creatorUserId, ...publicShare } = share;
    const sanitizedPolicy: SharePolicy = { ...publicShare.policy };
    delete sanitizedPolicy.passcode;
    delete sanitizedPolicy.passcodeHash;
    delete sanitizedPolicy.passcodeSalt;
    return {
      ...publicShare,
      policy: sanitizedPolicy,
      creatorName: resolvedCreatorName?.trim() || share.owner,
      creatorUserId,
      status: this.getShareStatus(share, stats),
      visitCount: stats.visitCount,
      downloadCount: stats.downloadCount,
      lastAccessAt: stats.lastAccessAt,
      riskLevel: this.getRiskLevel(stats.downloadCount, stats.visitCount),
    };
  }

  private getShareStatus(
    share: StoredShare,
    stats?: { downloadCount: number; visitCount: number },
  ): ShareStatus {
    if (share.revokedAt) return 'revoked';
    if (isShareExpired(share)) return 'expired';
    if (stats) {
      const maxDownloads = share.downloadPolicy.maxDownloads ?? 0;
      const maxViews = share.policy.maxViews ?? 0;
      if (
        (maxDownloads > 0 && stats.downloadCount >= maxDownloads) ||
        (maxViews > 0 && stats.visitCount >= maxViews)
      ) {
        return 'exhausted';
      }
    }
    return 'active';
  }

  private getRiskLevel(
    downloadCount: number,
    visitCount: number,
  ): ShareRiskLevel {
    if (downloadCount >= 50 || visitCount >= 200) return 'high';
    if (downloadCount >= 10 || visitCount >= 50) return 'attention';
    return 'normal';
  }

  private mapEmailCode(row: ShareEmailCode) {
    return {
      id: row.id,
      shareToken: row.shareToken,
      email: row.email,
      emailDomain: row.emailDomain,
      expiresAt: row.expiresAt.toISOString(),
      consumedAt: row.consumedAt ? row.consumedAt.toISOString() : null,
      attemptCount: row.attemptCount,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapAccessSession(row: StoredShareAccessSession): ShareAccessSession {
    const identityType = row.identityType as ShareAccessIdentityType;
    const speedLimit = this.parseSpeedLimit(row.speedLimit);
    return {
      sessionId: row.id,
      shareToken: row.shareToken,
      identityType,
      ...(row.email ? { email: row.email } : {}),
      availableAt: row.availableAt.toISOString(),
      waitSeconds: row.waitSeconds,
      downloadLimit: row.downloadLimit,
      speedLimit,
      policyDecision: this.parsePolicyDecision(row.policyDecision, {
        downloadLimit: row.downloadLimit,
        identityType,
        speedLimit,
        waitSeconds: row.waitSeconds,
      }),
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  private parseSpeedLimit(value: Prisma.JsonValue) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const record = value as Record<string, unknown>;
    const rawUnit = record.unit;
    const speedValue = record.value;
    if (
      (rawUnit !== 'KB/s' &&
        rawUnit !== 'MB/s' &&
        rawUnit !== 'KiB/s' &&
        rawUnit !== 'MiB/s') ||
      typeof speedValue !== 'number' ||
      !Number.isFinite(speedValue)
    ) {
      return null;
    }
    const unit = rawUnit === 'MB/s' || rawUnit === 'MiB/s' ? 'MiB/s' : 'KiB/s';
    return {
      value: speedValue,
      unit,
    } satisfies ShareAccessSession['speedLimit'];
  }

  private parsePolicyDecision(
    value: Prisma.JsonValue,
    fallback: Pick<
      ShareDownloadPolicyDecision,
      'downloadLimit' | 'identityType' | 'speedLimit' | 'waitSeconds'
    >,
  ): ShareDownloadPolicyDecision {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return this.createFallbackPolicyDecision(fallback);
    }
    const record = value as Record<string, unknown>;
    return {
      identityType: this.parseIdentityType(
        record.identityType,
        fallback.identityType,
      ),
      waitSeconds: this.parseNonNegativeInteger(
        record.waitSeconds,
        fallback.waitSeconds,
      ),
      speedLimit: this.parseSpeedLimit(record.speedLimit as Prisma.JsonValue),
      bypassWait: record.bypassWait === true,
      bypassSpeedLimit: record.bypassSpeedLimit === true,
      downloadLimit:
        typeof record.downloadLimit === 'string'
          ? record.downloadLimit
          : fallback.downloadLimit,
      maxDownloads: this.parseNonNegativeInteger(record.maxDownloads, 0),
      remainingDownloads:
        record.remainingDownloads === null
          ? null
          : this.parseNonNegativeInteger(record.remainingDownloads, 0),
      requiresAccessSession: record.requiresAccessSession === true,
      requiresPasscode: record.requiresPasscode === true,
      requiresEmailVerification: record.requiresEmailVerification === true,
      requiresAuthenticatedAccount:
        record.requiresAuthenticatedAccount === true,
    };
  }

  private createFallbackPolicyDecision(
    fallback: Pick<
      ShareDownloadPolicyDecision,
      'downloadLimit' | 'identityType' | 'speedLimit' | 'waitSeconds'
    >,
  ): ShareDownloadPolicyDecision {
    return {
      identityType: fallback.identityType,
      waitSeconds: fallback.waitSeconds,
      speedLimit: fallback.speedLimit,
      bypassWait: false,
      bypassSpeedLimit: false,
      downloadLimit: fallback.downloadLimit,
      maxDownloads: 0,
      remainingDownloads: null,
      requiresAccessSession: true,
      requiresPasscode: fallback.identityType === 'passcode',
      requiresEmailVerification: fallback.identityType === 'email',
      requiresAuthenticatedAccount: false,
    };
  }

  private parseIdentityType(
    value: unknown,
    fallback: ShareAccessIdentityType,
  ): ShareAccessIdentityType {
    return value === 'anonymous' ||
      value === 'passcode' ||
      value === 'email' ||
      value === 'ica' ||
      value === 'workspace'
      ? value
      : fallback;
  }

  private parseNonNegativeInteger(value: unknown, fallback: number) {
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.trunc(value))
      : fallback;
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  private getEmailDomain(email: string) {
    return email.split('@').at(-1) ?? '';
  }

  private hashShareSecret(token: string, email: string, code: string) {
    return createHmac('sha256', resolveShareVisitorHashSecret(this.config))
      .update(`share-email-code:${token}:${email}:${code.trim()}`)
      .digest('hex');
  }

  private matchesHashConstantTime(expectedHex: string, candidateHex: string) {
    const expected = Buffer.from(expectedHex, 'utf8');
    const candidate = Buffer.from(candidateHex, 'utf8');
    if (expected.length !== candidate.length) return false;
    return timingSafeEqual(expected, candidate);
  }

  private parseJsonArray(value: unknown) {
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === 'string');
    }
    if (typeof value !== 'string') return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  }

  private parsePolicy(value: unknown): ShareResponse['policy'] {
    return typeof value === 'string'
      ? (JSON.parse(value) as ShareResponse['policy'])
      : (value as ShareResponse['policy']);
  }

  private parseAuditMetadata(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    if (typeof value === 'string') {
      try {
        return JSON.parse(value) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return {};
  }

  private toPolicyJson(policy: ShareResponse['policy']): Prisma.InputJsonValue {
    return {
      allowedDomain: policy.allowedDomain,
      ...(Array.isArray(policy.allowedDomains)
        ? { allowedDomains: [...policy.allowedDomains] }
        : {}),
      ...(policy.requireEmailVerification !== undefined
        ? { requireEmailVerification: policy.requireEmailVerification }
        : {}),
      ...(policy.requiresAuthenticatedAccount !== undefined
        ? {
            requiresAuthenticatedAccount: policy.requiresAuthenticatedAccount,
          }
        : {}),
      ...(policy.requirePasscode !== undefined
        ? { requirePasscode: policy.requirePasscode }
        : {}),
      ...(policy.passcodeHash ? { passcodeHash: policy.passcodeHash } : {}),
      ...(policy.passcodeSalt ? { passcodeSalt: policy.passcodeSalt } : {}),
      downloadLimit: policy.downloadLimit,
      emailAllowlist: [...(policy.emailAllowlist ?? [])],
      ...(policy.expiresAt !== undefined
        ? { expiresAt: policy.expiresAt }
        : {}),
      expiresUnit: policy.expiresUnit,
      expiresValue: policy.expiresValue,
      maxDownloads: policy.maxDownloads ?? 0,
      maxViews: policy.maxViews ?? 0,
      rateLimitProfile: policy.rateLimitProfile ?? '',
      ...(policy.renewedAt !== undefined
        ? { renewedAt: policy.renewedAt }
        : {}),
      speedUnit: policy.speedUnit,
      speedValue: policy.speedValue,
      waitUnit: policy.waitUnit,
      waitValue: policy.waitValue,
    };
  }
}
