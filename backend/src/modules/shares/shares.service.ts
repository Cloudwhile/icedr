import { randomBytes, randomInt } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileNodesService } from '../files/file-nodes.service';
import { MailService } from '../admin/mail/mail.service';
import { BootstrapStateService } from '../admin/setup/bootstrap-state.service';
import type {
  DownloadIntentPurpose,
  PreviewIntentResponse,
} from '../files/file-nodes.dto';
import { WorkspacesService } from '../admin/workspaces/workspaces.service';
import type { AuditActor } from '../logs/audit-events';
import type { AuthUserResponse } from '../auth/core/auth.dto';
import {
  SendShareEmailCodeDto,
  ShareAccessIdentityType,
  ShareAccessSession,
  VerifyShareEmailCodeDto,
} from './share-access.dto';
import type {
  CreateShareDto,
  ExternalShareDetailResponse,
  ExternalShareMetadataResponse,
  ShareContentSummary,
  ShareDetailResponse,
  SharePolicyDto,
  ShareResponse,
} from './shares.dto';
import { ShareContentService } from './share-content.service';
import type { ShareCreatorAccess } from './share-content.types';
import { createShareError, SHARE_ERROR_CODES } from './share-errors';
import { SharesRepository } from './shares.repository';
import { ShareAbuseProtectionService } from './share-abuse-protection.service';
import { ShareDownloadService } from './share-download.service';
import {
  createSharePreviewCapability,
  readSharePreviewCapability,
} from './share-preview-capability';
import {
  applyDynamicWorkspaceSharePolicy,
  assertValidShareAccessPolicy,
  getPolicyWaitSeconds,
  isShareExpired,
  MAX_SHARE_WAIT_SECONDS,
  normalizePolicyDomains,
  normalizePolicyEmailAllowlist,
  resolveShareDownloadDecision,
  resolveShareExpiresAtMs,
  toSharePolicyAuditMetadata,
} from './share-download-policy';
import { resolveShareRateLimitProfile } from './share-rate-limit-policy';
import {
  maskShareToken,
  sanitizeShareAuditMetadata,
} from './share-audit-privacy';

type AuditMetadata = Record<string, unknown>;
type VisitorAuditMetadata = AuditMetadata & {
  ip?: string;
  userAgent?: string;
};
type AccountAuditUser = Pick<
  AuthUserResponse,
  'avatarUrl' | 'displayName' | 'email' | 'id'
> & {
  emailVerified?: boolean;
};
type ShareMetadataResponse = Omit<ShareResponse, 'contentSummary'> & {
  contentSummary: ShareContentSummary | null;
  items?: never;
};
type SharedPreviewResponse = Pick<
  PreviewIntentResponse,
  | 'capability'
  | 'error'
  | 'legacyPreviewStatus'
  | 'lifecycle'
  | 'nodeId'
  | 'previewType'
  | 'renderMode'
  | 'status'
> & {
  previewId: string;
  shareToken: string;
  statusUrl: string;
};
@Injectable()
export class SharesService {
  constructor(
    private readonly sharesRepository: SharesRepository,
    private readonly fileNodesService: FileNodesService,
    private readonly shareDownloads: ShareDownloadService,
    private readonly workspacesService: WorkspacesService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
    private readonly abuseProtection: ShareAbuseProtectionService,
    private readonly shareContent: ShareContentService,
    private readonly bootstrapState: BootstrapStateService,
  ) {}

  async createShare(
    dto: CreateShareDto,
    auditMetadata: AuditMetadata = {},
    access: ShareCreatorAccess = {},
  ) {
    const scope = await this.shareContent.resolveCreateScope(dto, access);
    const policyDto = await this.applyWorkspaceSharePolicy(scope.dto);
    const share = await this.sharesRepository.create(
      {
        ...scope.dto,
        expiresDays: policyDto.expiresDays,
        policy: policyDto.policy,
      },
      access.actorUserId,
      scope.members,
    );
    await this.sharesRepository.recordAudit(
      'share.created',
      share.token,
      auditMetadata,
      { actor: 'workspace' },
    );
    return this.shareContent.withContent(this.toPublicShare(share));
  }

  async sendEmailAccessCode(
    token: string,
    dto: SendShareEmailCodeDto,
    visitor: VisitorAuditMetadata = {},
    locale: 'en' | 'zh' = 'en',
  ) {
    await this.bootstrapState.requireCompleted();
    const share = await this.requireActiveShare(token, visitor);
    if (share.downloadPolicy.requiresAuthenticatedAccount) {
      throw createShareError(SHARE_ERROR_CODES.ACCOUNT_REQUIRED);
    }
    const rateLimitProfile = this.getShareRateLimitProfile(share);
    const auditMetadata = this.getEmailAccessAuditMetadata(dto.email, visitor);
    await this.abuseProtection.assertEmailVerificationNotLocked({
      metadata: auditMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.emailVerify,
      shareToken: share.token,
    });
    await this.abuseProtection.consume({
      metadata: auditMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.emailCode,
      scope: 'email-code',
      shareToken: share.token,
    });
    await this.assertEmailAllowedAndAudit(share, dto.email, auditMetadata);
    const code = this.createEmailCode();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    await this.mailService.sendShareAccessCode({
      email: dto.email,
      code,
      expiresAt,
      shareTitle: share.title,
      locale,
    });
    await this.sharesRepository.createEmailAccessCode({
      token,
      email: dto.email,
      code,
      expiresAt,
      visitor,
    });
    await this.sharesRepository.recordAudit(
      'share.access_code_sent',
      token,
      auditMetadata,
    );

    return {
      delivery: 'email',
      expiresAt,
      configured: true,
    };
  }

  async verifyEmailAccessCode(
    token: string,
    dto: VerifyShareEmailCodeDto,
    visitor: VisitorAuditMetadata = {},
  ) {
    await this.bootstrapState.requireCompleted();
    const share = await this.requireActiveShare(token, visitor);
    if (share.downloadPolicy.requiresAuthenticatedAccount) {
      throw createShareError(SHARE_ERROR_CODES.ACCOUNT_REQUIRED);
    }
    const rateLimitProfile = this.getShareRateLimitProfile(share);
    const auditMetadata = this.getEmailAccessAuditMetadata(dto.email, visitor);
    await this.assertEmailAllowedAndAudit(share, dto.email, auditMetadata);
    await this.abuseProtection.assertEmailVerificationNotLocked({
      metadata: auditMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.emailVerify,
      shareToken: share.token,
    });
    const pending = await this.sharesRepository.consumeEmailAccessCode({
      token,
      email: dto.email,
      code: dto.code,
      maxAttempts: rateLimitProfile.emailVerify.max,
    });
    if (!pending) {
      await this.abuseProtection.recordEmailVerificationFailure({
        metadata: auditMetadata,
        profileName: rateLimitProfile.name,
        rule: rateLimitProfile.emailVerify,
        shareToken: share.token,
      });
      throw new ForbiddenException('Email access code is invalid or expired');
    }
    await this.abuseProtection.clearEmailVerificationState({
      metadata: auditMetadata,
      shareToken: share.token,
    });

    const session = await this.createAccessSession(
      share,
      'email',
      dto.email,
      visitor,
    );
    await this.sharesRepository.recordAudit(
      'share.access_session_created',
      token,
      {
        actorEmail: dto.email,
        actorName: dto.email,
        identityType: 'email',
        email: dto.email,
        visitorEmail: dto.email,
        policyDecision: toSharePolicyAuditMetadata(session.policyDecision),
        ...visitor,
      },
    );
    return session;
  }

  async createVerifiedAccountAccessSession(
    token: string,
    user: AccountAuditUser,
    visitor: VisitorAuditMetadata = {},
  ) {
    await this.bootstrapState.requireCompleted();
    const share = await this.requireActiveShare(token, {
      ...visitor,
      actorUserId: user.id,
    });
    const auditMetadata = {
      ...this.getAccountAuditMetadata(user),
      ...visitor,
    };
    const rateLimitProfile = this.getShareRateLimitProfile(share);
    await this.abuseProtection.consume({
      metadata: auditMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.view,
      scope: 'access-session',
      shareToken: share.token,
    });
    if (user.emailVerified !== true) {
      await this.recordAccessIdentityDenied(
        share,
        'email_unverified',
        auditMetadata,
      );
      throw createShareError(SHARE_ERROR_CODES.ACCOUNT_EMAIL_UNVERIFIED);
    }
    await this.assertEmailAllowedAndAudit(share, user.email, auditMetadata);
    const session = await this.createAccessSession(
      share,
      'ica',
      user.email,
      visitor,
    );
    await this.sharesRepository.recordAudit(
      'share.access_session_created',
      token,
      {
        ...auditMetadata,
        identityType: 'ica',
        policyDecision: toSharePolicyAuditMetadata(session.policyDecision),
      },
      { actor: 'account' },
    );
    return session;
  }

  async createAnonymousAccessSession(
    token: string,
    visitor: VisitorAuditMetadata = {},
  ) {
    await this.bootstrapState.requireCompleted();
    const share = await this.requireActiveShare(token, visitor);
    if (share.downloadPolicy.requiresAuthenticatedAccount) {
      throw createShareError(SHARE_ERROR_CODES.ACCOUNT_REQUIRED);
    }
    if (share.downloadPolicy.requiresEmailVerification) {
      throw new ForbiddenException(
        'Email verification is required for this share',
      );
    }
    const rateLimitProfile = this.getShareRateLimitProfile(share);
    await this.abuseProtection.consume({
      metadata: visitor,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.view,
      scope: 'access-session',
      shareToken: share.token,
    });
    const session = await this.createAccessSession(
      share,
      'anonymous',
      undefined,
      visitor,
    );
    await this.sharesRepository.recordAudit(
      'share.access_session_created',
      token,
      {
        identityType: 'anonymous',
        policyDecision: toSharePolicyAuditMetadata(session.policyDecision),
        ...visitor,
      },
      { actor: 'visitor' },
    );
    return session;
  }

  async listShares(
    workspaceId: string | undefined,
    access: ShareCreatorAccess,
    filters: {
      createdFrom?: string;
      createdTo?: string;
      owner?: string;
      scope?: 'all' | 'mine' | 'workspace';
      status?: 'active' | 'exhausted' | 'expired' | 'expiring' | 'revoked';
    } = {},
  ) {
    const isAdmin =
      access.actorRole === 'admin' || access.actorRole === 'owner';
    const effectiveWorkspaceId =
      isAdmin && filters.scope === 'all' ? undefined : workspaceId;
    const effectiveCreatorId =
      !isAdmin || filters.scope === 'mine' ? access.actorUserId : undefined;
    const shares = await this.sharesRepository.list(
      effectiveWorkspaceId,
      effectiveCreatorId,
    );
    const nowMs = Date.now();
    const ownerQuery = filters.owner?.trim().toLowerCase() ?? '';
    const createdFromMs = filters.createdFrom
      ? Date.parse(filters.createdFrom)
      : Number.NaN;
    const createdToMs = filters.createdTo
      ? Date.parse(filters.createdTo)
      : Number.NaN;
    const filtered = shares.filter((share) => {
      if (filters.status) {
        if (filters.status === 'expiring') {
          if (share.status !== 'active') return false;
          const expiresAtMs = resolveShareExpiresAtMs(share);
          if (
            expiresAtMs === null ||
            expiresAtMs <= nowMs ||
            expiresAtMs - nowMs > 7 * 86_400_000
          ) {
            return false;
          }
        } else if (share.status !== filters.status) {
          return false;
        }
      }
      if (ownerQuery && !share.owner.toLowerCase().includes(ownerQuery)) {
        return false;
      }
      const createdAtMs = Date.parse(share.createdAt);
      if (
        Number.isFinite(createdFromMs) &&
        Number.isFinite(createdAtMs) &&
        createdAtMs < createdFromMs
      ) {
        return false;
      }
      if (
        Number.isFinite(createdToMs) &&
        Number.isFinite(createdAtMs) &&
        createdAtMs > createdToMs
      ) {
        return false;
      }
      return true;
    });
    return Promise.all(
      filtered.map((share) => this.shareContent.withContent(share)),
    );
  }

  async getManagedShare(token: string, access: ShareCreatorAccess) {
    const share = await this.sharesRepository.findByToken(token);
    if (
      !share ||
      (access.actorRole !== 'admin' &&
        access.actorRole !== 'owner' &&
        share.creatorUserId !== access.actorUserId)
    ) {
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }
    return this.shareContent.withContent(this.toPublicShare(share), {
      includeItems: true,
      includeSnapshots: true,
    });
  }

  async getShare(
    token: string,
    visitor: VisitorAuditMetadata = {},
    options: {
      accessSessionId?: string;
      accountUser?: AccountAuditUser;
      actor?: AuditActor;
    } = {},
  ): Promise<ExternalShareDetailResponse | ExternalShareMetadataResponse> {
    await this.bootstrapState.requireCompleted();
    const share = await this.requireActiveShare(token, visitor);
    const rateLimitProfile = this.getShareRateLimitProfile(share);
    await this.abuseProtection.consume({
      metadata: visitor,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.view,
      scope: 'view',
      shareToken: share.token,
    });
    const hasContentAccess = await this.hasShareContentAccess(
      share,
      options.accessSessionId,
      options.accountUser,
      visitor,
    );
    if (!hasContentAccess) {
      const hideMetadata = share.downloadPolicy.requiresAuthenticatedAccount;
      return this.toExternalShare({
        ...share,
        ...(hideMetadata ? { title: '', owner: '', remark: '' } : {}),
        rootItemIds: [],
        allowedItemIds: [],
        dynamicRootId: null,
        contentSummary: null,
      });
    }
    const viewRecord = await this.sharesRepository.recordShareViewed(
      token,
      share.policy.maxViews ?? 0,
      visitor,
      { actor: options.actor },
    );
    if (viewRecord.missingShare) {
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }
    if (viewRecord.revoked) {
      throw createShareError(SHARE_ERROR_CODES.REVOKED);
    }
    if (viewRecord.expired) {
      throw createShareError(SHARE_ERROR_CODES.EXPIRED);
    }
    if (!viewRecord.recorded) {
      throw createShareError(SHARE_ERROR_CODES.VIEW_LIMIT_REACHED);
    }
    const content = await this.shareContent.withContent(share, {
      includeItems: true,
    });
    return this.toExternalShare(content);
  }

  private async hasShareContentAccess(
    share: ShareResponse,
    accessSessionId: string | undefined,
    accountUser: AccountAuditUser | undefined,
    visitor: VisitorAuditMetadata,
  ) {
    if (!share.downloadPolicy.requiresAccessSession) return true;
    if (!accessSessionId && !accountUser) return false;
    try {
      return Boolean(
        await this.resolveShareAccessIdentity(
          share,
          accessSessionId,
          accountUser,
          visitor,
        ),
      );
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  async revokeShare(
    token: string,
    auditMetadata: AuditMetadata = {},
    access?: ShareCreatorAccess,
  ) {
    if (
      access &&
      access.actorRole !== 'admin' &&
      access.actorRole !== 'owner'
    ) {
      const existing = await this.sharesRepository.findByToken(token);
      if (!existing || existing.creatorUserId !== access.actorUserId) {
        throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
      }
    }
    const share = await this.sharesRepository.revoke(token);
    if (!share) throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);

    await this.sharesRepository.recordAudit(
      'share.revoked',
      token,
      auditMetadata,
      { actor: 'workspace' },
    );
    return share;
  }

  async batchRevokeShares(
    tokens: string[],
    auditMetadata: AuditMetadata = {},
    access?: ShareCreatorAccess,
  ) {
    const uniqueTokens = [
      ...new Set(tokens.map((item) => item.trim()).filter(Boolean)),
    ];
    const isAdmin =
      !access || access.actorRole === 'admin' || access.actorRole === 'owner';
    const revoked: ShareResponse[] = [];
    const failed: string[] = [];

    for (const token of uniqueTokens) {
      const existing = await this.sharesRepository.findByToken(token);
      if (
        !existing ||
        (!isAdmin && existing.creatorUserId !== access?.actorUserId)
      ) {
        failed.push(token);
        continue;
      }
      const wasAlreadyRevoked = Boolean(existing.revokedAt);
      const updated = await this.sharesRepository.revoke(token);
      if (!updated) {
        failed.push(token);
        continue;
      }
      if (!wasAlreadyRevoked) {
        await this.sharesRepository.recordAudit(
          'share.revoked',
          token,
          { ...auditMetadata, batch: true },
          { actor: 'workspace' },
        );
      }
      revoked.push(this.toPublicShare(updated));
    }

    return {
      revoked,
      failed,
      revokedCount: revoked.length,
      failedCount: failed.length,
    };
  }

  async renewShare(
    token: string,
    extendDays: number,
    auditMetadata: AuditMetadata = {},
    access?: ShareCreatorAccess,
  ) {
    if (!Number.isInteger(extendDays) || extendDays < 0 || extendDays > 365) {
      throw new BadRequestException(
        'extendDays must be an integer between 0 and 365',
      );
    }
    const existing = await this.sharesRepository.findByToken(token);
    if (
      !existing ||
      (access &&
        access.actorRole !== 'admin' &&
        access.actorRole !== 'owner' &&
        existing.creatorUserId !== access.actorUserId)
    ) {
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }
    if (existing.revokedAt) {
      throw createShareError(SHARE_ERROR_CODES.REVOKED);
    }

    const settings = await this.workspacesService
      ?.getShareSettings(existing.workspaceId ?? 'workspace-default')
      .catch(() => null);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const previousExpiresAtMs = resolveShareExpiresAtMs(existing);
    const previousExpiresAt =
      previousExpiresAtMs === null
        ? null
        : new Date(previousExpiresAtMs).toISOString();

    let nextExpiresDays = 0;
    let nextExpiresAt: string | null = null;
    if (extendDays === 0) {
      if (settings && !settings.allowPermanent) {
        throw new BadRequestException('Permanent share links are not allowed');
      }
    } else {
      if (
        settings &&
        settings.maxExpiresDays > 0 &&
        extendDays > settings.maxExpiresDays
      ) {
        throw new BadRequestException('Share expiry exceeds workspace maximum');
      }
      const baseMs =
        previousExpiresAtMs !== null && previousExpiresAtMs > nowMs
          ? previousExpiresAtMs
          : nowMs;
      const rawNextMs = baseMs + extendDays * 86_400_000;
      const cappedNextMs =
        settings && settings.maxExpiresDays > 0
          ? Math.min(rawNextMs, nowMs + settings.maxExpiresDays * 86_400_000)
          : rawNextMs;
      nextExpiresAt = new Date(cappedNextMs).toISOString();
      nextExpiresDays = Math.max(
        1,
        Math.ceil((cappedNextMs - nowMs) / 86_400_000),
      );
    }

    const updated = await this.sharesRepository.renew(token, {
      expiresDays: nextExpiresDays,
      policy: {
        ...existing.policy,
        expiresAt: nextExpiresAt,
        expiresUnit: 'days',
        expiresValue: nextExpiresDays,
        renewedAt: nowIso,
      },
    });
    if (!updated) {
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }

    await this.sharesRepository.recordAudit(
      'share.renewed',
      token,
      {
        ...auditMetadata,
        expiresAt: nextExpiresAt,
        extendDays,
        previousExpiresAt,
      },
      { actor: 'workspace' },
    );

    return this.shareContent.withContent(this.toPublicShare(updated));
  }

  async createDownloadIntent(
    token: string,
    nodeId: string,
    accessSessionId?: string,
    visitor: VisitorAuditMetadata = {},
    accountUser?: AccountAuditUser,
    purpose: DownloadIntentPurpose = 'download',
  ) {
    await this.bootstrapState.requireCompleted();
    return this.shareDownloads.createDownloadIntent(
      token,
      nodeId,
      accessSessionId,
      visitor,
      accountUser,
      purpose,
    );
  }

  async headSharedNode(
    token: string,
    nodeId: string,
    downloadId: string,
    visitor: VisitorAuditMetadata = {},
    options: { ifRange?: string; range?: string } = {},
  ) {
    await this.bootstrapState.requireCompleted();
    return this.shareDownloads.headSharedNode(
      token,
      nodeId,
      downloadId,
      visitor,
      options,
    );
  }

  async downloadSharedNode(
    token: string,
    nodeId: string,
    downloadId: string,
    visitor: VisitorAuditMetadata = {},
    options: { ifRange?: string; range?: string } = {},
  ) {
    await this.bootstrapState.requireCompleted();
    return this.shareDownloads.downloadSharedNode(
      token,
      nodeId,
      downloadId,
      visitor,
      options,
    );
  }

  async createPreviewIntent(
    token: string,
    nodeId: string,
    accessSessionId?: string,
    visitor: VisitorAuditMetadata = {},
    accountUser?: AccountAuditUser,
  ) {
    await this.bootstrapState.requireCompleted();
    const share = await this.requireActiveShare(token, { ...visitor, nodeId });
    const rateLimitProfile = this.getShareRateLimitProfile(share);
    const requestMetadata = {
      ...(accountUser ? this.getAccountAuditMetadata(accountUser) : {}),
      nodeId,
      ...(accountUser ? { email: accountUser.email, identityType: 'ica' } : {}),
      purpose: 'preview',
      ...visitor,
    };
    await this.abuseProtection.consume({
      dimensions: ['link', 'ip', 'user'],
      metadata: requestMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.downloadIntent,
      scope: 'download-intent',
      shareToken: share.token,
    });
    const accessSession = await this.resolveShareAccessIdentity(
      share,
      accessSessionId,
      accountUser,
      requestMetadata,
    );
    const auditMetadata = {
      ...this.getShareIdentityAuditMetadata(accessSession),
      nodeId,
      identityType: accessSession?.identityType ?? 'anonymous',
      ...visitor,
    };
    await this.abuseProtection.consume({
      dimensions: ['email'],
      metadata: auditMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.downloadIntent,
      scope: 'download-intent',
      shareToken: share.token,
    });
    const node = await this.shareContent.requireNode(share, nodeId, 'preview');
    if (
      (share.policy.maxViews ?? 0) > 0 &&
      typeof this.sharesRepository.countShareAuditEvents === 'function'
    ) {
      const views = await this.sharesRepository.countShareAuditEvents(
        share.token,
        'share.viewed',
      );
      if (views > (share.policy.maxViews ?? 0)) {
        throw createShareError(SHARE_ERROR_CODES.VIEW_LIMIT_REACHED);
      }
    }
    if (!node.previewCapability.supported) {
      throw new BadRequestException('File type is not available for preview');
    }
    const auditPrivacy =
      typeof this.sharesRepository.getWorkspaceAuditPrivacy === 'function'
        ? await this.sharesRepository.getWorkspaceAuditPrivacy(
            share.workspaceId,
          )
        : undefined;
    const sanitizedPreviewAuditMetadata = auditPrivacy
      ? sanitizeShareAuditMetadata(auditMetadata, auditPrivacy)
      : auditMetadata;
    const intent = await this.fileNodesService.createPreviewIntent(nodeId, {
      actorRole: 'admin',
      actorUserId: accessSession?.actorUserId,
      auditMetadata: {
        ...sanitizedPreviewAuditMetadata,
        shareTokenMask: maskShareToken(share.token),
      },
    });
    await this.sharesRepository.recordAudit('share.preview_requested', token, {
      ...auditMetadata,
    });
    const previewId = createSharePreviewCapability(this.configService, {
      artifactPreviewId: intent.previewId,
      nodeId,
      shareToken: share.token,
    });

    return this.toSharedPreviewResponse(intent, share.token, nodeId, previewId);
  }

  async getPreviewStatus(
    token: string,
    nodeId: string,
    previewId: string,
    accessSessionId?: string,
    visitor: VisitorAuditMetadata = {},
    accountUser?: AccountAuditUser,
  ) {
    await this.bootstrapState.requireCompleted();
    const share = await this.requireActiveShare(token, { ...visitor, nodeId });
    const rateLimitProfile = this.getShareRateLimitProfile(share);
    const requestMetadata = {
      ...(accountUser ? this.getAccountAuditMetadata(accountUser) : {}),
      nodeId,
      ...(accountUser ? { email: accountUser.email, identityType: 'ica' } : {}),
      purpose: 'preview',
      ...visitor,
    };
    await this.abuseProtection.consume({
      dimensions: ['link', 'ip', 'user'],
      metadata: requestMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.view,
      scope: 'preview-status',
      shareToken: share.token,
    });
    const accessSession = await this.resolveShareAccessIdentity(
      share,
      accessSessionId,
      accountUser,
      requestMetadata,
    );
    const auditMetadata = {
      ...this.getShareIdentityAuditMetadata(accessSession),
      nodeId,
      identityType: accessSession?.identityType ?? 'anonymous',
      ...visitor,
    };
    await this.abuseProtection.consume({
      dimensions: ['email'],
      metadata: auditMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.view,
      scope: 'preview-status',
      shareToken: share.token,
    });
    await this.shareContent.requireNode(share, nodeId, 'preview');
    const artifactPreviewId = readSharePreviewCapability(this.configService, {
      capability: previewId,
      nodeId,
      shareToken: share.token,
    });
    if (!artifactPreviewId) {
      throw new NotFoundException('Preview intent not found');
    }
    const status = await this.fileNodesService.getPreviewStatus(
      nodeId,
      artifactPreviewId,
      {
        actorRole: 'admin',
        ...(accessSession?.actorUserId
          ? { actorUserId: accessSession.actorUserId }
          : {}),
      },
    );
    return this.toSharedPreviewResponse(status, share.token, nodeId, previewId);
  }

  private toSharedPreviewResponse(
    intent: PreviewIntentResponse,
    shareToken: string,
    nodeId: string,
    previewId: string,
  ): SharedPreviewResponse {
    return {
      capability: intent.capability,
      error: intent.error,
      legacyPreviewStatus: intent.legacyPreviewStatus,
      lifecycle: intent.lifecycle,
      nodeId,
      previewId,
      previewType: intent.previewType,
      renderMode: intent.renderMode,
      shareToken,
      status: intent.status,
      statusUrl: this.getSharePreviewStatusUrl(shareToken, nodeId, previewId),
    };
  }

  private getSharePreviewStatusUrl(
    token: string,
    nodeId: string,
    previewId: string,
  ) {
    return `/api/shares/${encodeURIComponent(token)}/items/${encodeURIComponent(nodeId)}/preview/status?previewId=${encodeURIComponent(previewId)}`;
  }

  private async requireActiveShare(
    token: string,
    visitor: VisitorAuditMetadata = {},
  ) {
    const share = await this.sharesRepository.findByToken(token);
    if (!share) {
      await this.abuseProtection.consumeLookup({
        metadata: visitor,
        shareToken: token,
      });
      await this.abuseProtection.recordDenied({
        metadata: visitor,
        reason: 'not_found',
        resolved: false,
        shareToken: token,
      });
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }
    if (share.revokedAt) {
      await this.abuseProtection.consumeLookup({
        metadata: visitor,
        resolved: true,
        shareToken: token,
      });
      await this.abuseProtection.recordDenied({
        metadata: visitor,
        reason: 'revoked',
        resolved: true,
        shareToken: token,
      });
      throw createShareError(SHARE_ERROR_CODES.REVOKED);
    }
    if (this.isExpiredShare(share)) {
      await this.abuseProtection.consumeLookup({
        metadata: visitor,
        resolved: true,
        shareToken: token,
      });
      await this.abuseProtection.recordDenied({
        metadata: visitor,
        reason: 'expired',
        resolved: true,
        shareToken: token,
      });
      throw createShareError(SHARE_ERROR_CODES.EXPIRED);
    }
    const workspaceSettings = await this.workspacesService
      ?.getShareSettings(share.workspaceId ?? 'workspace-default')
      .catch(() => null);
    const effective = applyDynamicWorkspaceSharePolicy(
      share,
      workspaceSettings,
    );
    if (effective.expiredByPolicy) {
      await this.abuseProtection.consumeLookup({
        metadata: visitor,
        resolved: true,
        shareToken: token,
      });
      await this.abuseProtection.recordDenied({
        metadata: visitor,
        reason: 'policy_expired',
        resolved: true,
        shareToken: token,
      });
      throw createShareError(SHARE_ERROR_CODES.EXPIRED);
    }
    return effective.share;
  }

  private isExpiredShare(share: ShareResponse) {
    return isShareExpired(share);
  }

  private toPublicShare<T extends ShareResponse>(share: T): ShareResponse {
    const { creatorUserId, ...publicShare } = share as T & {
      creatorUserId?: string | null;
    };
    void creatorUserId;
    return publicShare;
  }

  private toExternalShare(
    share: ShareMetadataResponse,
  ): ExternalShareMetadataResponse;
  private toExternalShare(
    share: ShareDetailResponse,
  ): ExternalShareDetailResponse;
  private toExternalShare(
    share: ShareMetadataResponse | ShareDetailResponse,
  ): ExternalShareMetadataResponse | ExternalShareDetailResponse {
    const expiresAtMs = resolveShareExpiresAtMs(share);
    const externalShare: ExternalShareMetadataResponse = {
      token: share.token,
      url: share.url,
      title: share.title,
      mode: share.mode,
      owner: share.owner,
      rootItemIds: share.rootItemIds,
      allowedItemIds: share.allowedItemIds,
      dynamicRootId: share.dynamicRootId,
      allowDownload: share.allowDownload,
      allowPreview: share.allowPreview,
      expiresDays: share.expiresDays,
      expiresAt:
        expiresAtMs === null ? null : new Date(expiresAtMs).toISOString(),
      remark: share.remark,
      policy: {
        waitValue: share.policy.waitValue,
        waitUnit: share.policy.waitUnit,
        speedValue: share.policy.speedValue,
        speedUnit: share.policy.speedUnit,
        expiresValue: share.policy.expiresValue,
        expiresUnit: share.policy.expiresUnit,
        downloadLimit: share.policy.downloadLimit,
      },
      downloadPolicy: {
        requiresAccessSession: share.downloadPolicy.requiresAccessSession,
        requiresEmailVerification:
          share.downloadPolicy.requiresEmailVerification,
        requiresAuthenticatedAccount:
          share.downloadPolicy.requiresAuthenticatedAccount,
        maxDownloads: share.downloadPolicy.maxDownloads,
        downloadLimit: share.downloadPolicy.downloadLimit,
        rules: share.downloadPolicy.rules,
      },
      scopeMode: share.scopeMode,
      contentSummary: share.contentSummary,
      createdAt: share.createdAt,
      revokedAt: share.revokedAt,
    };
    if ('items' in share && share.items) {
      return {
        ...externalShare,
        contentSummary: share.contentSummary,
        items: share.items,
      };
    }
    return externalShare;
  }

  private async resolveShareAccessIdentity(
    share: ShareResponse,
    accessSessionId?: string,
    accountUser?: AccountAuditUser,
    visitor: VisitorAuditMetadata = {},
  ): Promise<ShareAccessSession | null> {
    if (accountUser) {
      try {
        if (accountUser.emailVerified !== true) {
          await this.recordAccessIdentityDenied(
            share,
            'email_unverified',
            visitor,
          );
          throw createShareError(SHARE_ERROR_CODES.ACCOUNT_EMAIL_UNVERIFIED);
        }
        await this.assertEmailAllowedAndAudit(
          share,
          accountUser.email,
          visitor,
        );
        return this.createAccountAccessIdentity(share, accountUser);
      } catch (error) {
        if (
          share.downloadPolicy.requiresAuthenticatedAccount ||
          !accessSessionId
        ) {
          throw error;
        }
      }
    }
    if (share.downloadPolicy.requiresAuthenticatedAccount) {
      await this.recordAccessIdentityDenied(share, 'account_required', visitor);
      throw createShareError(SHARE_ERROR_CODES.ACCOUNT_REQUIRED);
    }
    if (share.downloadPolicy.requiresAccessSession || accessSessionId) {
      if (!accessSessionId) {
        await this.recordAccessIdentityDenied(
          share,
          'access_session_required',
          visitor,
        );
        throw createShareError(SHARE_ERROR_CODES.ACCESS_SESSION_REQUIRED);
      }
      const session = await this.sharesRepository.findAccessSession(
        accessSessionId,
        visitor,
      );
      if (
        !session ||
        session.shareToken !== share.token ||
        new Date(session.expiresAt).getTime() <= Date.now()
      ) {
        await this.recordAccessIdentityDenied(
          share,
          'access_session_invalid',
          visitor,
          accessSessionId,
        );
        throw createShareError(SHARE_ERROR_CODES.ACCESS_SESSION_INVALID);
      }
      if (
        share.downloadPolicy.requiresEmailVerification &&
        session.identityType === 'anonymous'
      ) {
        await this.recordAccessIdentityDenied(
          share,
          'email_verification_required',
          visitor,
          accessSessionId,
        );
        throw createShareError(SHARE_ERROR_CODES.ACCESS_SESSION_REQUIRED);
      }
      if (share.downloadPolicy.requiresEmailVerification) {
        if (!session.email) {
          await this.recordAccessIdentityDenied(
            share,
            'access_session_invalid',
            visitor,
            accessSessionId,
          );
          throw createShareError(SHARE_ERROR_CODES.ACCESS_SESSION_INVALID);
        }
        await this.assertEmailAllowedAndAudit(share, session.email, visitor);
      }
      if (new Date(session.availableAt).getTime() > Date.now()) {
        await this.recordAccessIdentityDenied(
          share,
          'access_session_wait',
          visitor,
          accessSessionId,
        );
        throw createShareError(SHARE_ERROR_CODES.ACCESS_WAITING);
      }
      return session;
    }
    return null;
  }

  private createAccountAccessIdentity(
    share: ShareResponse,
    user: AccountAuditUser,
  ): ShareAccessSession {
    const policyDecision = resolveShareDownloadDecision({
      downloadCount: 0,
      identityType: 'ica',
      share,
    });
    return {
      sessionId: `auth_${user.id}`,
      shareToken: share.token,
      identityType: 'ica',
      actorUserId: user.id,
      email: user.email,
      availableAt: new Date().toISOString(),
      waitSeconds: policyDecision.waitSeconds,
      downloadLimit: policyDecision.downloadLimit,
      speedLimit: policyDecision.speedLimit,
      policyDecision,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
  }

  private recordAccessIdentityDenied(
    share: ShareResponse,
    reason: string,
    metadata: VisitorAuditMetadata,
    accessSessionId?: string,
  ) {
    return this.abuseProtection.recordDenied({
      ...(accessSessionId ? { identifiers: { accessSessionId } } : {}),
      metadata,
      reason,
      resolved: true,
      shareToken: share.token,
    });
  }

  private assertEmailAllowed(share: ShareResponse, email: string) {
    if (share.downloadPolicy.policyDomainConflict) {
      throw new ForbiddenException('Email domain is not allowed');
    }
    const normalizedEmail = email.trim().toLowerCase();
    const allowlist = normalizePolicyEmailAllowlist(
      share.policy.emailAllowlist,
    );
    if (allowlist.length > 0 && !allowlist.includes(normalizedEmail)) {
      throw new ForbiddenException('Email address is not allowed');
    }
    const allowedDomains = normalizePolicyDomains(
      share.policy.allowedDomain,
      share.policy.allowedDomains,
    );
    if (allowedDomains.length === 0) return;
    const emailDomain = normalizedEmail.split('@').pop() ?? '';
    if (!allowedDomains.includes(emailDomain)) {
      throw new ForbiddenException('Email domain is not allowed');
    }
  }

  private async assertEmailAllowedAndAudit(
    share: ShareResponse,
    email: string,
    metadata: VisitorAuditMetadata,
  ) {
    try {
      this.assertEmailAllowed(share, email);
    } catch (error) {
      await this.abuseProtection.recordDenied({
        metadata,
        reason: 'email_not_allowed',
        resolved: true,
        shareToken: share.token,
      });
      throw error;
    }
  }

  private createEmailCode() {
    return String(randomInt(100000, 1000000));
  }

  private async applyWorkspaceSharePolicy(dto: CreateShareDto) {
    const settings = await this.workspacesService.getShareSettings(
      dto.workspaceId ?? 'workspace-default',
    );
    assertValidShareAccessPolicy(dto.policy);

    const isPermanent = dto.expiresDays === 0;
    if (isPermanent && !settings.allowPermanent) {
      throw new BadRequestException('Permanent share links are not allowed');
    }
    if (!isPermanent && dto.expiresDays > settings.maxExpiresDays) {
      throw new BadRequestException('Share expiry exceeds workspace maximum');
    }

    let resolvedExpiresDays = isPermanent
      ? 0
      : dto.expiresDays || settings.defaultExpiresDays;
    let resolvedExpiresValue = dto.policy.expiresValue;
    let resolvedExpiresUnit = dto.policy.expiresUnit;

    if (isPermanent) {
      resolvedExpiresValue = 0;
      resolvedExpiresUnit = 'days';
    } else if (dto.policy.expiresUnit === 'hours') {
      const hours = Math.max(1, Math.trunc(dto.policy.expiresValue || 1));
      if (hours > settings.maxExpiresDays * 24) {
        throw new BadRequestException('Share expiry exceeds workspace maximum');
      }
      resolvedExpiresValue = hours;
      resolvedExpiresDays = Math.max(1, Math.ceil(hours / 24));
    } else {
      resolvedExpiresValue = resolvedExpiresDays;
      resolvedExpiresUnit = 'days';
    }

    const requestedDomains = normalizePolicyDomains(
      dto.policy.allowedDomain,
      dto.policy.allowedDomains,
    );
    let effectiveDomains = requestedDomains;
    if (settings.emailRule === 'domains') {
      if (requestedDomains.length === 0) {
        effectiveDomains = [...settings.allowedDomains];
      } else if (
        requestedDomains.some(
          (domain) => !settings.allowedDomains.includes(domain),
        )
      ) {
        throw new BadRequestException(
          'Share email domain is not allowed by workspace policy',
        );
      }
    }

    const requiresAuthenticatedAccount =
      Boolean(dto.policy.requiresAuthenticatedAccount) ||
      settings.anonymousAccess === 'blocked';
    const requireEmailVerification =
      !requiresAuthenticatedAccount &&
      (Boolean(dto.policy.requireEmailVerification) ||
        settings.anonymousAccess === 'email-required' ||
        effectiveDomains.length > 0);

    const policy: SharePolicyDto = {
      ...dto.policy,
      allowedDomain: effectiveDomains[0] ?? '',
      allowedDomains: effectiveDomains,
      requireEmailVerification,
      requiresAuthenticatedAccount,
      downloadLimit: dto.policy.downloadLimit?.trim() ?? '',
      emailAllowlist: normalizePolicyEmailAllowlist(dto.policy.emailAllowlist),
      expiresUnit: resolvedExpiresUnit,
      expiresValue: resolvedExpiresValue,
      maxDownloads: Math.max(0, Math.trunc(dto.policy.maxDownloads ?? 0)),
      maxViews: Math.max(0, Math.trunc(dto.policy.maxViews ?? 0)),
      rateLimitProfile: dto.policy.rateLimitProfile?.trim() ?? '',
    };
    const waitSeconds = getPolicyWaitSeconds(policy);
    if (waitSeconds > MAX_SHARE_WAIT_SECONDS) {
      throw new BadRequestException(
        `Share wait duration cannot exceed ${MAX_SHARE_WAIT_SECONDS} seconds`,
      );
    }
    if (!isPermanent) {
      const shareDurationSeconds =
        resolvedExpiresUnit === 'hours'
          ? resolvedExpiresValue * 3600
          : resolvedExpiresDays * 86400;
      if (waitSeconds >= shareDurationSeconds) {
        throw new BadRequestException(
          'Share wait duration must be shorter than share expiry',
        );
      }
    }

    return {
      ...dto,
      expiresDays: resolvedExpiresDays,
      policy,
    };
  }

  private async createAccessSession(
    share: ShareResponse,
    identityType: ShareAccessIdentityType,
    email?: string,
    visitor: VisitorAuditMetadata = {},
  ): Promise<ShareAccessSession> {
    const policyDecision = resolveShareDownloadDecision({
      downloadCount: 0,
      identityType,
      share,
    });
    const session: ShareAccessSession = {
      sessionId: `sas_${randomBytes(12).toString('base64url')}`,
      shareToken: share.token,
      identityType,
      email,
      availableAt: new Date(
        Date.now() + policyDecision.waitSeconds * 1000,
      ).toISOString(),
      waitSeconds: policyDecision.waitSeconds,
      downloadLimit: policyDecision.downloadLimit,
      speedLimit: policyDecision.speedLimit,
      policyDecision,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
    return this.sharesRepository.createAccessSession({ ...session, visitor });
  }

  private getAccountAuditMetadata(user: AccountAuditUser) {
    return {
      actorAvatarUrl: user.avatarUrl,
      actorDisplayName: user.displayName,
      actorEmail: user.email,
      actorName: user.displayName || user.email || user.id,
      actorUserId: user.id,
    };
  }

  private getShareIdentityAuditMetadata(
    identity?: {
      actorUserId?: string | null;
      email?: string;
      identityType?: ShareAccessIdentityType;
    } | null,
  ) {
    const actorUserId = identity?.actorUserId?.trim();
    const actorMetadata = actorUserId ? { actorUserId } : {};
    const normalizedEmail = identity?.email?.trim();
    if (identity?.identityType === 'ica' && !normalizedEmail) {
      return {
        ...actorMetadata,
        actorName: 'ICEDR account',
        identityType: identity.identityType,
      };
    }
    if (!normalizedEmail) return actorMetadata;
    return {
      ...actorMetadata,
      actorEmail: normalizedEmail,
      actorName: normalizedEmail,
      visitorEmail: normalizedEmail,
    };
  }

  private getEmailAccessAuditMetadata(
    email: string,
    visitor: VisitorAuditMetadata,
  ) {
    const normalizedEmail = email.trim().toLowerCase();
    return {
      actorEmail: normalizedEmail,
      actorName: normalizedEmail,
      email: normalizedEmail,
      visitorEmail: normalizedEmail,
      ...visitor,
    };
  }

  private getShareRateLimitProfile(share: ShareResponse) {
    return resolveShareRateLimitProfile(share.policy, this.configService);
  }
}
