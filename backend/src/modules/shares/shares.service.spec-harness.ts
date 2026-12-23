import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import { HttpException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Readable } from 'stream';
import { PrismaService } from '../../database/prisma.service';
import {
  createTransferTaskLifecycle,
  type TransferTaskLifecycle,
} from '../../common/transfers/transfer-task-state';
import type { FileNodeResponse } from '../files/file-nodes.dto';
import { FileNodesService } from '../files/file-nodes.service';
import { resolveFilePreviewCapability } from '../files/file-preview-policy';
import { MailService } from '../admin/mail/mail.service';
import { BootstrapStateService } from '../admin/setup/bootstrap-state.service';
import { StorageService } from '../storage/storage.service';
import { WorkspacesService } from '../admin/workspaces/workspaces.service';
import type {
  CreateShareDto,
  ShareAnalyticsResponse,
  SharePolicy,
  ShareResponse,
} from './shares.dto';
import type {
  NormalizedCreateShareDto,
  ShareContentMemberSnapshot,
  ShareCreatorAccess,
} from './share-content.types';
import { ShareContentRepository } from './share-content.repository';
import { ShareContentService } from './share-content.service';
import type { ShareAccessSession } from './share-access.dto';
import { ShareAbuseProtectionService } from './share-abuse-protection.service';
import {
  ShareDownloadCommitRepository,
  type CommitShareDownloadIntentInput,
} from './share-download-commit.repository';
import { ShareDownloadService } from './share-download.service';
import type { ShareErrorCode } from './share-errors';
import {
  ShareRateLimitExceededError,
  type ShareRateLimitRepository,
} from './share-rate-limit.repository';
import { SharesRepository } from './shares.repository';
import { SharesService } from './shares.service';
import {
  isShareExpired,
  resolveEffectiveShareExpiry,
  resolveShareDownloadPolicy,
  resolveShareExpiresAtMs,
} from './share-download-policy';

export const createDto = (): CreateShareDto => ({
  title: 'ICEDR Roadmap.docx',
  mode: 'single-file',
  owner: 'Mina',
  rootItemIds: ['roadmap'],
  allowedItemIds: ['roadmap'],
  dynamicRootId: null,
  allowDownload: true,
  allowPreview: true,
  expiresDays: 7,
  remark: 'partner review',
  policy: {
    waitValue: 0,
    waitUnit: 'seconds',
    speedValue: 512,
    speedUnit: 'KB/s',
    expiresValue: 7,
    expiresUnit: 'days',
    downloadLimit: '',
    allowedDomain: '',
    emailAllowlist: [],
    maxDownloads: 0,
    maxViews: 0,
    rateLimitProfile: '',
  },
});

export function createNode(
  input: Omit<FileNodeResponse, 'previewCapability'>,
): FileNodeResponse {
  return { ...input, previewCapability: resolveFilePreviewCapability(input) };
}

type StoredIntent = {
  consumedAt: string | null;
  claimedAt: string | null;
  claimToken: string | null;
  createdAt: string;
  downloadId: string;
  expiresAt: string;
  failureCode: 'DOWNLOAD_FAILED' | null;
  filename: string;
  identityType: 'anonymous' | 'passcode' | 'email' | 'ica';
  actorUserId?: string;
  email?: string;
  method: 'stream' | 'manifest';
  nodeId: string;
  purpose: 'download' | 'preview';
  token: string;
  useCount: number;
  updatedAt: string;
  lifecycle: TransferTaskLifecycle;
};

type StoredSpecShare = ShareResponse & {
  creatorUserId: string | null;
};

export class SharesRepositorySpecDouble {
  private readonly shares = new Map<string, StoredSpecShare>();
  private readonly contentMembers = new Map<
    string,
    ShareContentMemberSnapshot[]
  >();
  private readonly emailCodes = new Map<
    string,
    {
      code: string;
      consumedAt: string | null;
      email: string;
      expiresAt: string;
      shareToken: string;
    }
  >();
  private readonly accessSessions = new Map<
    string,
    ShareAccessSession & { visitor?: { ip?: string; userAgent?: string } }
  >();
  private readonly downloadIntents = new Map<string, StoredIntent>();
  private claimSequence = 0;
  private readonly userNames = new Map<string, string>();
  private readonly tokenMutationQueues = new Map<string, Promise<void>>();
  readonly auditEvents: Array<{
    action: string;
    createdAt: string;
    target: string;
    metadata: Record<string, unknown>;
  }> = [];

  setCreatorDisplayName(userId: string, displayName: string) {
    this.userNames.set(userId, displayName);
  }

  create(
    dto: NormalizedCreateShareDto,
    creatorUserId?: string,
    members: ShareContentMemberSnapshot[] = [],
  ) {
    const token = `s_${Math.random().toString(36).slice(2, 14)}`;
    const cleanPolicy: SharePolicy = { ...dto.policy };
    delete cleanPolicy.expiresAt;
    delete cleanPolicy.renewedAt;
    const rawPasscode =
      typeof cleanPolicy.passcode === 'string'
        ? cleanPolicy.passcode.trim()
        : '';
    delete cleanPolicy.passcode;
    if (rawPasscode.length > 0) {
      const salt = randomBytes(16).toString('hex');
      cleanPolicy.passcodeSalt = salt;
      cleanPolicy.passcodeHash = scryptSync(
        rawPasscode,
        `icedr-share-passcode:${token}:${salt}`,
        32,
      ).toString('hex');
      cleanPolicy.requirePasscode = true;
    } else if (!cleanPolicy.passcodeHash) {
      delete cleanPolicy.passcodeSalt;
      delete cleanPolicy.passcodeHash;
      cleanPolicy.requirePasscode = false;
    }
    const createdAt = new Date().toISOString();
    const expiresAtMs = resolveShareExpiresAtMs({
      createdAt,
      expiresDays: dto.expiresDays,
      policy: cleanPolicy,
    });
    const share: StoredSpecShare = {
      token,
      url: `http://localhost:13000/share/s/${token}`,
      workspaceId: dto.workspaceId ?? 'workspace-default',
      creatorUserId: creatorUserId?.trim() || null,
      title: dto.title,
      mode: dto.mode,
      owner: dto.owner,
      rootItemIds: dto.rootItemIds,
      allowedItemIds: dto.allowedItemIds,
      dynamicRootId: dto.dynamicRootId ?? null,
      allowDownload: dto.allowDownload,
      allowPreview: dto.allowPreview,
      expiresDays: dto.expiresDays,
      expiresAt:
        expiresAtMs === null ? null : new Date(expiresAtMs).toISOString(),
      remark: dto.remark,
      policy: cleanPolicy,
      downloadPolicy: resolveShareDownloadPolicy(cleanPolicy),
      scopeMode: dto.scopeMode,
      createdAt,
      revokedAt: null,
    };
    this.shares.set(token, share);
    this.contentMembers.set(
      token,
      members.map((member) => ({ ...member })),
    );
    return share;
  }

  listMembers(token: string) {
    return Promise.resolve(
      (this.contentMembers.get(token) ?? []).map((member) => ({ ...member })),
    );
  }

  findMember(token: string, nodeId: string) {
    return Promise.resolve(
      this.contentMembers
        .get(token)
        ?.find((member) => member.nodeId === nodeId) ?? null,
    );
  }

  createMembersIfMissing(token: string, members: ShareContentMemberSnapshot[]) {
    const existing = this.contentMembers.get(token) ?? [];
    const existingIds = new Set(existing.map((member) => member.nodeId));
    const additions = members.filter(
      (member) => !existingIds.has(member.nodeId),
    );
    this.contentMembers.set(token, [
      ...existing,
      ...additions.map((member) => ({ ...member })),
    ]);
    return Promise.resolve({ count: additions.length });
  }

  findByToken(token: string) {
    return this.shares.get(token) ?? null;
  }

  revoke(token: string) {
    const share = this.shares.get(token);
    if (!share) return null;
    const revoked = {
      ...share,
      revokedAt: share.revokedAt ?? new Date().toISOString(),
    };
    this.shares.set(token, revoked);
    return revoked;
  }

  private runTokenMutation<T>(
    token: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.tokenMutationQueues.get(token) ?? Promise.resolve();
    const result = previous.then(() => operation());
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.tokenMutationQueues.set(token, settled);
    void settled.then(() => {
      if (this.tokenMutationQueues.get(token) === settled) {
        this.tokenMutationQueues.delete(token);
      }
    });
    return result;
  }

  async revokeWithAudit(
    token: string,
    auditMetadata: Record<string, unknown> = {},
    options: { access?: ShareCreatorAccess } = {},
  ) {
    return this.runTokenMutation(token, async () => {
      const share = this.shares.get(token);
      const isAdmin =
        !options.access ||
        options.access.actorRole === 'admin' ||
        options.access.actorRole === 'owner';
      if (
        !share ||
        (!isAdmin && share.creatorUserId !== options.access?.actorUserId)
      ) {
        return null;
      }
      if (share.revokedAt) {
        return { newlyRevoked: false, share };
      }
      const revoked = {
        ...share,
        revokedAt: new Date().toISOString(),
      };
      await this.recordAudit('share.revoked', token, auditMetadata);
      this.shares.set(token, revoked);
      return { newlyRevoked: true, share: revoked };
    });
  }

  renew(
    token: string,
    input: { expiresDays: number; policy: ShareResponse['policy'] },
  ) {
    const share = this.shares.get(token);
    if (!share) return null;
    const expiresAtMs = resolveShareExpiresAtMs({
      createdAt: share.createdAt,
      expiresDays: input.expiresDays,
      policy: input.policy,
    });
    const renewed: StoredSpecShare = {
      ...share,
      expiresDays: input.expiresDays,
      expiresAt:
        expiresAtMs === null ? null : new Date(expiresAtMs).toISOString(),
      policy: input.policy,
      downloadPolicy: resolveShareDownloadPolicy(input.policy),
    };
    this.shares.set(token, renewed);
    return renewed;
  }

  async renewWithAudit(
    token: string,
    input: {
      access?: ShareCreatorAccess;
      auditMetadata?: Record<string, unknown>;
      extendDays: number;
      settings?: { allowPermanent: boolean; maxExpiresDays: number } | null;
    },
  ) {
    return this.runTokenMutation(token, async () => {
      const share = this.shares.get(token);
      const isAdmin =
        !input.access ||
        input.access.actorRole === 'admin' ||
        input.access.actorRole === 'owner';
      if (
        !share ||
        (!isAdmin && share.creatorUserId !== input.access?.actorUserId)
      ) {
        return { status: 'not_found' as const };
      }
      if (share.revokedAt) {
        return { status: 'revoked' as const };
      }
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const previousExpiry = resolveEffectiveShareExpiry(
        share,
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
        ...share.policy,
        expiresAt: nextExpiresAt,
        expiresUnit: 'days',
        expiresValue: nextExpiresDays,
        renewedAt: nowIso,
      };
      await this.recordAudit('share.renewed', token, {
        ...(input.auditMetadata ?? {}),
        expiresAt: nextExpiresAt,
        extendDays: input.extendDays,
        previousExpiresAt,
      });
      const renewed: StoredSpecShare = {
        ...share,
        expiresDays: nextExpiresDays,
        expiresAt: nextExpiresAt,
        policy: nextPolicy,
        downloadPolicy: resolveShareDownloadPolicy(nextPolicy),
      };
      this.shares.set(token, renewed);
      return { share: renewed, status: 'renewed' as const };
    });
  }

  private toManagementSpecShare(share: StoredSpecShare) {
    const matchingEvents = this.auditEvents.filter(
      (event) => event.target === share.token,
    );
    const visitCount = matchingEvents.filter(
      (event) => event.action === 'share.viewed',
    ).length;
    const downloadCount = matchingEvents.filter(
      (event) => event.action === 'share.download_started',
    ).length;
    const accessTimestamps = matchingEvents
      .filter((event) =>
        [
          'share.viewed',
          'share.download_intent_created',
          'share.download_started',
          'share.preview_requested',
        ].includes(event.action),
      )
      .map((event) => event.createdAt);
    const lastAccessAt = accessTimestamps.sort().at(-1) ?? null;
    const maxDownloads = share.downloadPolicy.maxDownloads ?? 0;
    const maxViews = share.policy.maxViews ?? 0;
    const exhausted =
      (maxDownloads > 0 && downloadCount >= maxDownloads) ||
      (maxViews > 0 && visitCount >= maxViews);
    const creatorName =
      (share.creatorUserId
        ? this.userNames.get(share.creatorUserId)
        : undefined) ?? share.owner;

    const sanitizedPolicy: SharePolicy = { ...share.policy };
    delete sanitizedPolicy.passcode;
    delete sanitizedPolicy.passcodeHash;
    delete sanitizedPolicy.passcodeSalt;

    return {
      ...share,
      policy: sanitizedPolicy,
      creatorName,
      creatorUserId: share.creatorUserId,
      downloadCount,
      lastAccessAt,
      riskLevel: 'normal' as const,
      status: share.revokedAt
        ? ('revoked' as const)
        : isShareExpired(share)
          ? ('expired' as const)
          : exhausted
            ? ('exhausted' as const)
            : ('active' as const),
      visitCount,
    };
  }

  findManagementByToken(token: string) {
    const share = this.shares.get(token);
    return Promise.resolve(share ? this.toManagementSpecShare(share) : null);
  }

  verifySharePasscode(
    share: Pick<ShareResponse, 'policy' | 'token'>,
    candidatePasscode: string,
  ): boolean {
    const trimmed = candidatePasscode.trim();
    const expectedHash = share.policy.passcodeHash;
    const salt = share.policy.passcodeSalt;
    if (!trimmed || !expectedHash || !salt) return false;
    const candidateHash = scryptSync(
      trimmed,
      `icedr-share-passcode:${share.token}:${salt}`,
      32,
    ).toString('hex');
    const expected = Buffer.from(expectedHash, 'utf8');
    const candidate = Buffer.from(candidateHash, 'utf8');
    return (
      expected.length === candidate.length &&
      timingSafeEqual(expected, candidate)
    );
  }

  getShareAnalytics(share: ShareResponse): Promise<ShareAnalyticsResponse> {
    const matchingEvents = this.auditEvents.filter(
      (event) => event.target === share.token,
    );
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

    for (const event of matchingEvents) {
      const dateKey = event.createdAt.slice(0, 10);
      const bucket = dailyMap.get(dateKey);
      if (event.action === 'share.viewed') {
        views += 1;
        if (bucket) bucket.views += 1;
      } else if (event.action === 'share.preview_requested') {
        previews += 1;
        if (bucket) bucket.previews += 1;
      } else if (event.action === 'share.download_started') {
        downloads += 1;
        if (bucket) bucket.downloads += 1;
      } else if (event.action === 'share.access_session_created') {
        sessionsCreated += 1;
        const identity = event.metadata.identityType;
        if (identity === 'ica' || identity === 'workspace') {
          identityBreakdown.ica += 1;
        } else if (identity === 'email') {
          identityBreakdown.email += 1;
        } else if (identity === 'passcode') {
          identityBreakdown.passcode += 1;
        } else {
          identityBreakdown.anonymous += 1;
        }
      } else if (event.action === 'share.access_denied') {
        deniedCount += 1;
      } else if (
        event.action === 'share.access_code_failed' ||
        event.action === 'share.access_code_locked'
      ) {
        codeFailedCount += 1;
      } else if (event.action === 'share.rate_limited') {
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
    const incidents = deniedCount + codeFailedCount + rateLimitedCount;
    const riskLevel =
      incidents >= 10 ||
      rateLimitedCount >= 3 ||
      downloads >= 50 ||
      views >= 200
        ? 'high'
        : incidents >= 3 || downloads >= 10 || views >= 50
          ? 'attention'
          : 'normal';

    return Promise.resolve({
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
    });
  }

  list(workspaceId?: string, creatorUserId?: string) {
    return [...this.shares.values()]
      .filter(
        (share) =>
          (!workspaceId || share.workspaceId === workspaceId) &&
          (!creatorUserId || share.creatorUserId === creatorUserId),
      )
      .map((share) => this.toManagementSpecShare(share));
  }

  recordAudit(
    action: string,
    target: string,
    metadata: Record<string, unknown> = {},
  ) {
    this.auditEvents.push({
      action,
      createdAt: new Date().toISOString(),
      target,
      metadata,
    });
    return Promise.resolve();
  }

  recordUnresolvedAudit(
    action: string,
    shareTokenHash: string,
    metadata: Record<string, unknown> = {},
  ) {
    this.auditEvents.push({
      action,
      createdAt: new Date().toISOString(),
      target: `share:${shareTokenHash.slice(0, 16)}`,
      metadata: { ...metadata, shareTokenHash },
    });
    return Promise.resolve();
  }

  countAuditEvents(action: string) {
    return Promise.resolve(
      this.auditEvents.filter((event) => event.action === action).length,
    );
  }

  countShareAuditEvents(token: string, action: string) {
    return Promise.resolve(
      this.auditEvents.filter(
        (event) => event.target === token && event.action === action,
      ).length,
    );
  }

  listRecentShareAuditEvents(token: string, since: Date) {
    return Promise.resolve(
      this.auditEvents
        .filter(
          (event) =>
            event.target === token &&
            new Date(event.createdAt).getTime() >= since.getTime(),
        )
        .sort(
          (left, right) =>
            new Date(right.createdAt).getTime() -
            new Date(left.createdAt).getTime(),
        )
        .map((event) => ({
          action: event.action,
          createdAt: event.createdAt,
          metadata: event.metadata,
        })),
    );
  }

  createEmailAccessCode(input: {
    code: string;
    email: string;
    expiresAt: string;
    token: string;
  }) {
    const email = input.email.toLowerCase();
    const key = `${input.token}:${email}`;
    this.emailCodes.set(key, {
      code: input.code,
      consumedAt: null,
      email,
      expiresAt: input.expiresAt,
      shareToken: input.token,
    });
    return Promise.resolve(this.emailCodes.get(key));
  }

  consumeEmailAccessCode(input: {
    code: string;
    email: string;
    maxAttempts: number;
    token: string;
  }) {
    const key = `${input.token}:${input.email.toLowerCase()}`;
    const code = this.emailCodes.get(key);
    if (
      !code ||
      code.consumedAt ||
      code.code !== input.code ||
      new Date(code.expiresAt).getTime() <= Date.now()
    ) {
      return Promise.resolve(null);
    }
    code.consumedAt = new Date().toISOString();
    return Promise.resolve(code);
  }

  createAccessSession(
    input: ShareAccessSession & {
      visitor?: { ip?: string; userAgent?: string };
    },
  ) {
    this.accessSessions.set(input.sessionId, input);
    return Promise.resolve(input);
  }

  findAccessSession(
    sessionId: string,
    visitor?: { ip?: string; userAgent?: string },
  ) {
    const session = this.accessSessions.get(sessionId);
    if (
      !session ||
      (session.visitor?.ip && session.visitor.ip !== visitor?.ip) ||
      (session.visitor?.userAgent &&
        session.visitor.userAgent !== visitor?.userAgent)
    ) {
      return Promise.resolve(null);
    }
    return Promise.resolve(session);
  }

  recordShareViewed(
    token: string,
    maxViews: number,
    metadata: Record<string, unknown> = {},
  ) {
    const share = this.shares.get(token);
    if (!share) {
      return Promise.resolve({
        viewCount: 0,
        expired: false,
        missingShare: true,
        recorded: false,
        revoked: false,
      });
    }
    if (share.revokedAt || isShareExpired(share)) {
      return Promise.resolve({
        viewCount: 0,
        expired: !share.revokedAt,
        missingShare: false,
        recorded: false,
        revoked: Boolean(share.revokedAt),
      });
    }
    const viewCount = this.auditEvents.filter(
      (event) => event.target === token && event.action === 'share.viewed',
    ).length;
    if (maxViews > 0 && viewCount >= maxViews) {
      return Promise.resolve({
        viewCount,
        expired: false,
        missingShare: false,
        recorded: false,
        revoked: false,
      });
    }
    this.auditEvents.push({
      action: 'share.viewed',
      createdAt: new Date().toISOString(),
      target: token,
      metadata,
    });
    return Promise.resolve({
      viewCount,
      expired: false,
      missingShare: false,
      recorded: true,
      revoked: false,
    });
  }

  commit(input: CommitShareDownloadIntentInput) {
    const share = this.shares.get(input.shareToken);
    if (!share) return Promise.resolve({ status: 'share-missing' as const });
    if (share.revokedAt) {
      return Promise.resolve({ status: 'share-revoked' as const });
    }
    if (isShareExpired(share)) {
      return Promise.resolve({ status: 'share-expired' as const });
    }
    const intent = this.findUsableDownloadIntent(
      {
        downloadId: input.downloadId,
        nodeId: input.nodeId,
        token: input.shareToken,
      },
      input.claimToken,
    );
    if (!intent) {
      return Promise.resolve({ status: 'intent-unavailable' as const });
    }
    const shouldCountTransfer =
      intent.purpose === 'download' ||
      (Boolean(input.countPreviewTowardQuota) &&
        intent.purpose === 'preview' &&
        intent.useCount === 0);
    if (shouldCountTransfer) {
      const downloadCount = this.auditEvents.filter(
        (event) =>
          event.target === input.shareToken &&
          event.action === 'share.download_started',
      ).length;
      const metadata = input.metadataForDownloadCount(downloadCount);
      if (!metadata) {
        return Promise.resolve({ status: 'download-limit-reached' as const });
      }
      this.auditEvents.push({
        action: 'share.download_started',
        createdAt: new Date().toISOString(),
        target: input.shareToken,
        metadata,
      });
      if (intent.purpose === 'download') {
        intent.consumedAt = new Date().toISOString();
      }
    }
    intent.useCount += 1;
    intent.claimToken = null;
    intent.claimedAt = null;
    intent.failureCode = null;
    intent.updatedAt = new Date().toISOString();
    intent.lifecycle = createTransferTaskLifecycle({
      status:
        intent.purpose === 'download' || intent.useCount >= 64
          ? 'completed'
          : 'running',
      createdAt: intent.createdAt,
      updatedAt: intent.updatedAt,
      expiresAt: intent.expiresAt,
    });
    return Promise.resolve({ status: 'committed' as const, intent });
  }

  pruneExpiredTransientShareState() {
    return Promise.resolve({
      accessSessions: 0,
      downloadIntents: 0,
      emailCodes: 0,
    });
  }

  createShareDownloadIntent(input: {
    downloadId: string;
    expiresAt: string;
    filename: string;
    identityType: 'anonymous' | 'passcode' | 'email' | 'ica';
    actorUserId?: string;
    email?: string;
    method: 'stream' | 'manifest';
    nodeId: string;
    purpose: 'download' | 'preview';
    token: string;
  }) {
    const createdAt = new Date().toISOString();
    const intent: StoredIntent = {
      ...input,
      claimedAt: null,
      claimToken: null,
      consumedAt: null,
      createdAt,
      failureCode: null,
      useCount: 0,
      updatedAt: createdAt,
      lifecycle: createTransferTaskLifecycle({
        status: 'pending',
        createdAt,
        updatedAt: createdAt,
        expiresAt: input.expiresAt,
      }),
    };
    this.downloadIntents.set(input.downloadId, intent);
    return Promise.resolve(intent);
  }

  claimShareDownloadIntent(input: {
    downloadId: string;
    nodeId: string;
    token: string;
  }) {
    const intent = this.findUsableDownloadIntent(input);
    if (!intent) return Promise.resolve(null);
    const claimToken = `claim-${++this.claimSequence}`;
    const now = new Date().toISOString();
    intent.claimToken = claimToken;
    intent.claimedAt = now;
    intent.failureCode = null;
    intent.updatedAt = now;
    intent.lifecycle = createTransferTaskLifecycle({
      status: 'running',
      createdAt: intent.createdAt,
      updatedAt: now,
      expiresAt: intent.expiresAt,
    });
    return Promise.resolve({ claimToken, intent });
  }

  failShareDownloadIntentClaim(input: {
    claimToken: string;
    downloadId: string;
    nodeId: string;
    token: string;
  }) {
    const intent = this.downloadIntents.get(input.downloadId);
    if (!this.matchesClaim(intent, input)) return Promise.resolve(false);
    intent!.claimToken = null;
    intent!.claimedAt = null;
    intent!.failureCode = 'DOWNLOAD_FAILED';
    intent!.updatedAt = new Date().toISOString();
    intent!.lifecycle = createTransferTaskLifecycle({
      status: 'failed',
      failureCode: intent!.failureCode,
      createdAt: intent!.createdAt,
      updatedAt: intent!.updatedAt,
      expiresAt: intent!.expiresAt,
    });
    return Promise.resolve(true);
  }

  releaseShareDownloadIntentClaim(input: {
    claimToken: string;
    downloadId: string;
    nodeId: string;
    token: string;
  }) {
    const intent = this.downloadIntents.get(input.downloadId);
    if (!this.matchesClaim(intent, input)) return Promise.resolve(false);
    intent!.claimToken = null;
    intent!.claimedAt = null;
    intent!.updatedAt = new Date().toISOString();
    intent!.lifecycle = createTransferTaskLifecycle({
      status:
        intent!.purpose === 'preview' && intent!.useCount > 0
          ? 'running'
          : intent!.failureCode
            ? 'failed'
            : 'pending',
      failureCode: intent!.failureCode,
      createdAt: intent!.createdAt,
      updatedAt: intent!.updatedAt,
      expiresAt: intent!.expiresAt,
    });
    return Promise.resolve(true);
  }

  findShareDownloadIntent(input: {
    downloadId: string;
    nodeId: string;
    token: string;
  }) {
    return Promise.resolve(this.findUsableDownloadIntent(input));
  }

  private matchesClaim(
    intent: StoredIntent | undefined,
    input: {
      claimToken: string;
      nodeId: string;
      token: string;
    },
  ) {
    return Boolean(
      intent &&
      intent.token === input.token &&
      intent.nodeId === input.nodeId &&
      intent.claimToken === input.claimToken &&
      !intent.consumedAt &&
      new Date(intent.expiresAt).getTime() > Date.now(),
    );
  }

  private findUsableDownloadIntent(
    input: { downloadId: string; nodeId: string; token: string },
    expectedClaimToken?: string,
  ) {
    const intent = this.downloadIntents.get(input.downloadId);
    const claimIsActive =
      Boolean(intent?.claimToken) &&
      new Date(intent?.claimedAt ?? 0).getTime() > Date.now() - 30_000;
    if (
      !intent ||
      intent.token !== input.token ||
      intent.nodeId !== input.nodeId ||
      new Date(intent.expiresAt).getTime() <= Date.now() ||
      (intent.purpose === 'download' && intent.consumedAt) ||
      intent.useCount >= (intent.purpose === 'preview' ? 64 : 1) ||
      (expectedClaimToken === undefined
        ? claimIsActive
        : intent.claimToken !== expectedClaimToken)
    ) {
      return null;
    }
    return intent;
  }
}

class ShareRateLimitRepositorySpecDouble {
  private readonly buckets = new Map<
    string,
    { count: number; windowStartedAt: number }
  >();

  consume(input: {
    action: string;
    scopeHash: string;
    limit: number;
    windowSeconds: number;
  }) {
    if (input.limit <= 0) return Promise.resolve();
    const key = this.key(input.action, input.scopeHash);
    const now = Date.now();
    const current = this.buckets.get(key);
    if (
      !current ||
      current.windowStartedAt + input.windowSeconds * 1000 <= now
    ) {
      this.buckets.set(key, { count: 1, windowStartedAt: now });
      return Promise.resolve();
    }
    if (current.count >= input.limit) {
      throw new ShareRateLimitExceededError(
        Math.max(
          1,
          Math.ceil(
            (current.windowStartedAt + input.windowSeconds * 1000 - now) / 1000,
          ),
        ),
      );
    }
    current.count += 1;
    return Promise.resolve();
  }

  increment(input: {
    action: string;
    scopeHash: string;
    windowSeconds: number;
  }) {
    const key = this.key(input.action, input.scopeHash);
    const now = Date.now();
    const current = this.buckets.get(key);
    if (
      !current ||
      current.windowStartedAt + input.windowSeconds * 1000 <= now
    ) {
      this.buckets.set(key, { count: 1, windowStartedAt: now });
      return Promise.resolve(1);
    }
    current.count += 1;
    return Promise.resolve(current.count);
  }

  activate(input: { action: string; scopeHash: string }) {
    this.buckets.set(this.key(input.action, input.scopeHash), {
      count: 1,
      windowStartedAt: Date.now(),
    });
    return Promise.resolve();
  }

  getRetryAfter(input: {
    action: string;
    scopeHash: string;
    durationSeconds: number;
  }) {
    const current = this.buckets.get(this.key(input.action, input.scopeHash));
    if (!current) return Promise.resolve(0);
    return Promise.resolve(
      Math.max(
        0,
        Math.ceil(
          (current.windowStartedAt +
            input.durationSeconds * 1000 -
            Date.now()) /
            1000,
        ),
      ),
    );
  }

  clear(input: { actions: string[]; scopeHashes: string[] }) {
    let deleted = 0;
    for (const action of input.actions) {
      for (const scopeHash of input.scopeHashes) {
        if (this.buckets.delete(this.key(action, scopeHash))) deleted += 1;
      }
    }
    return Promise.resolve(deleted);
  }

  prune() {
    return Promise.resolve(0);
  }

  private key(action: string, scopeHash: string) {
    return `${action}:${scopeHash}`;
  }
}

function fixtureNode(
  id: string,
  input: Partial<Omit<FileNodeResponse, 'id' | 'previewCapability'>> = {},
) {
  return createNode({
    id,
    workspaceId: 'workspace-default',
    parentNodeId: null,
    name: 'ICEDR Roadmap.docx',
    kind: 'doc',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sizeBytes: 284 * 1024,
    objectKey: 'seed/workspace-default/roadmap.docx',
    checksumAlgorithm: null,
    checksumValue: null,
    integrityStatus: 'unknown',
    lastVerifiedAt: null,
    verificationFailureCode: null,
    owner: 'Mina',
    ownerUserId: null,
    spaceScope: 'workspace',
    starred: false,
    archivedAt: null,
    archivedBy: null,
    originalParentNodeId: null,
    originalPath: null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    ...input,
  });
}

export function createSharesServiceHarness() {
  const sentCodes = new Map<string, string>();
  let bootstrapSettingValue: unknown = { completed: true };
  let bootstrapLookupError: Error | null = null;
  const bootstrapSettingFindUnique = jest.fn(() => {
    if (bootstrapLookupError) return Promise.reject(bootstrapLookupError);
    return Promise.resolve(
      bootstrapSettingValue === null ? null : { value: bootstrapSettingValue },
    );
  });
  const bootstrapState = new BootstrapStateService({
    setting: { findUnique: bootstrapSettingFindUnique },
  } as unknown as PrismaService);
  const configValues: Record<string, unknown> = {
    'share.visitorHashSecret':
      'share-visitor-hash-secret-for-service-tests-2026',
  };
  const repository = new SharesRepositorySpecDouble();
  const nodes = new Map(
    [
      fixtureNode('roadmap'),
      fixtureNode('folder-product', {
        name: 'Product',
        kind: 'folder',
        mimeType: 'inode/directory',
        sizeBytes: null,
        objectKey: null,
      }),
      fixtureNode('product-brief', {
        parentNodeId: 'folder-product',
        name: 'Product Brief.txt',
        mimeType: 'text/plain',
        sizeBytes: 1024,
        objectKey: 'seed/workspace-default/product-brief.txt',
      }),
      fixtureNode('personal-b', {
        spaceScope: 'personal',
        ownerUserId: 'user-b',
        name: 'Personal B.txt',
        mimeType: 'text/plain',
        sizeBytes: 128,
        objectKey: 'seed/workspace-default/personal-b.txt',
        owner: 'User B',
      }),
    ].map((node) => [node.id, node]),
  );
  const fileNodesService = {
    listFileNodes: jest.fn(
      (
        workspaceId?: string,
        parentNodeId?: string | null,
        options: {
          ownerUserId?: string | null;
          spaceScope?: string;
          state?: string;
        } = {},
      ) => {
        const spaceScope =
          options.spaceScope === 'personal' ? 'personal' : 'workspace';
        const ownerUserId =
          spaceScope === 'personal' ? options.ownerUserId : undefined;
        const state =
          options.state === 'archived' || options.state === 'all'
            ? options.state
            : 'active';
        return Promise.resolve(
          [...nodes.values()]
            .filter(
              (node) =>
                (!workspaceId || node.workspaceId === workspaceId) &&
                node.spaceScope === spaceScope &&
                (parentNodeId === undefined ||
                  node.parentNodeId === parentNodeId) &&
                (ownerUserId === undefined ||
                  node.ownerUserId === ownerUserId) &&
                (state === 'all' ||
                  (state === 'active' && !node.archivedAt) ||
                  (state === 'archived' && Boolean(node.archivedAt))),
            )
            .sort((left, right) => left.name.localeCompare(right.name)),
        );
      },
    ),
    getFileNode: jest.fn((id: string) => {
      const found = nodes.get(id);
      if (!found)
        return Promise.reject(new NotFoundException('File node not found'));
      return Promise.resolve(found);
    }),
    getFileNodes: jest.fn((ids: string[]) =>
      Promise.resolve(
        ids
          .map((id) => nodes.get(id))
          .filter((node): node is FileNodeResponse => Boolean(node)),
      ),
    ),
    createPreviewIntent: jest.fn((nodeId: string) =>
      Promise.resolve({
        previewId: 'preview-test',
        nodeId,
        actorUserId: null,
        status: 'completed' as const,
        legacyPreviewStatus: 'ready' as const,
        previewType: 'doc' as const,
        renderMode: 'docx' as const,
        statusUrl: `/api/file-nodes/${nodeId}/preview/status`,
        capability: nodes.get('roadmap')!.previewCapability,
        lifecycle: createTransferTaskLifecycle({
          status: 'completed',
          createdAt: new Date(0),
          updatedAt: new Date(0),
        }),
      }),
    ),
    getPreviewStatus: jest.fn((nodeId: string, previewId: string) =>
      Promise.resolve({
        previewId,
        nodeId,
        actorUserId: null,
        status: 'completed' as const,
        legacyPreviewStatus: 'ready' as const,
        previewType: 'doc' as const,
        renderMode: 'docx' as const,
        statusUrl: `/api/file-nodes/${nodeId}/preview/status`,
        capability: nodes.get('roadmap')!.previewCapability,
        lifecycle: createTransferTaskLifecycle({
          status: 'completed',
          createdAt: new Date(0),
          updatedAt: new Date(0),
        }),
      }),
    ),
  } satisfies Pick<
    FileNodesService,
    | 'listFileNodes'
    | 'getFileNode'
    | 'getFileNodes'
    | 'createPreviewIntent'
    | 'getPreviewStatus'
  >;
  const storageService = {
    headObject: jest.fn(() =>
      Promise.resolve({
        acceptRanges: 'bytes' as const,
        contentLength: 4,
        contentRange: null,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        statusCode: 200 as const,
      }),
    ),
    openObjectStream: jest.fn(() =>
      Promise.resolve({
        acceptRanges: 'bytes' as const,
        contentLength: 4,
        contentRange: null,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        statusCode: 200 as const,
        stream: Readable.from(['test']),
      }),
    ),
  } satisfies Pick<StorageService, 'headObject' | 'openObjectStream'>;
  const mailService = {
    sendShareAccessCode: jest.fn(({ email, code }) => {
      sentCodes.set(email, code);
      return Promise.resolve();
    }),
  } satisfies Pick<MailService, 'sendShareAccessCode'>;
  const workspacesService = {
    getShareSettings: jest.fn(() =>
      Promise.resolve({
        workspaceId: 'workspace-default',
        anonymousAccess: 'public' as const,
        emailRule: 'any' as const,
        allowedDomains: [],
        defaultExpiresDays: 7,
        maxExpiresDays: 30,
        allowPermanent: false,
        audit: {
          ip: true,
          userAgent: true,
          downloads: true,
          anomaly: false,
          alerts: false,
        },
        updatedAt: new Date(0).toISOString(),
      }),
    ),
  } satisfies Pick<WorkspacesService, 'getShareSettings'>;
  const configService = {
    get: jest.fn((key: string) => configValues[key]),
  } satisfies Pick<ConfigService, 'get'>;
  const abuseProtection = new ShareAbuseProtectionService(
    new ShareRateLimitRepositorySpecDouble() as unknown as ShareRateLimitRepository,
    repository as unknown as SharesRepository,
    configService as unknown as ConfigService,
  );
  const shareContent = new ShareContentService(
    repository as unknown as ShareContentRepository,
    fileNodesService as unknown as FileNodesService,
  );
  const createService = () => {
    const downloads = new ShareDownloadService(
      repository as unknown as SharesRepository,
      shareContent,
      storageService as unknown as StorageService,
      configService as unknown as ConfigService,
      abuseProtection,
      repository as unknown as ShareDownloadCommitRepository,
    );
    return new SharesService(
      repository as unknown as SharesRepository,
      fileNodesService as unknown as FileNodesService,
      downloads,
      workspacesService as unknown as WorkspacesService,
      mailService as unknown as MailService,
      configService as unknown as ConfigService,
      abuseProtection,
      shareContent,
      bootstrapState,
    );
  };
  const service = createService();

  const createEmailSession = async (token: string) => {
    const email = 'reviewer@example.com';
    await service.sendEmailAccessCode(token, { email });
    const event = repository.auditEvents
      .filter(
        (auditEvent) =>
          auditEvent.action === 'share.access_code_sent' &&
          auditEvent.target === token,
      )
      .at(-1);
    expect(event).toBeDefined();
    const code = sentCodes.get(email);
    expect(code).toBeDefined();
    return service.verifyEmailAccessCode(token, { email, code: code! });
  };
  const expectRateLimited = async (promise: Promise<unknown>) => {
    let caught: unknown;
    try {
      await promise;
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(429);
    return caught as HttpException;
  };
  const expectShareError = async (
    promise: Promise<unknown>,
    code: ShareErrorCode,
  ) => {
    let caught: unknown;
    try {
      await promise;
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpException);
    const exception = caught as HttpException;
    const response = exception.getResponse() as Record<string, unknown>;
    expect(response).toMatchObject({
      code,
      statusCode: exception.getStatus(),
    });
    expect(typeof response.error).toBe('string');
    expect(typeof response.message).toBe('string');
    return exception;
  };

  return {
    abuseProtection,
    bootstrapSettingFindUnique,
    bootstrapState,
    configService,
    configValues,
    createEmailSession,
    createRestartedService: createService,
    expectRateLimited,
    expectShareError,
    fileNodesService,
    mailService,
    nodes,
    repository,
    sentCodes,
    setBootstrapLookupError: (error: Error | null) => {
      bootstrapLookupError = error;
    },
    setBootstrapState: (value: unknown) => {
      bootstrapSettingValue = value;
    },
    service,
    storageService,
    workspacesService,
  };
}

export type SharesServiceHarness = ReturnType<
  typeof createSharesServiceHarness
>;
