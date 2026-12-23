import { randomBytes, randomInt } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  canWorkspaceRole,
  isPlatformAdminRole,
  resolveEffectiveWorkspaceRole,
} from '../../common/security/permission-policy';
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
  VerifySharePasscodeDto,
} from './share-access.dto';
import type {
  CreateShareDto,
  ExternalShareDetailResponse,
  ExternalShareMetadataResponse,
  ShareAnalyticsResponse,
  ShareContentSummary,
  ShareDetailResponse,
  SharePolicyDto,
  ShareResponse,
} from './shares.dto';
import { ShareContentService } from './share-content.service';
import type { ShareCreatorAccess } from './share-content.types';
import { createShareError, SHARE_ERROR_CODES } from './share-errors';
import {
  SharesRepository,
  type ShareManagementResponse,
} from './shares.repository';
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
  resolveEffectiveShareExpiry,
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
    if (share.downloadPolicy.requiresPasscode) {
      throw createShareError(SHARE_ERROR_CODES.PASSCODE_REQUIRED);
    }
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
    if (share.downloadPolicy.requiresPasscode) {
      throw createShareError(SHARE_ERROR_CODES.PASSCODE_REQUIRED);
    }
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

  async verifyPasscodeAccessSession(
    token: string,
    dto: VerifySharePasscodeDto,
    visitor: VisitorAuditMetadata = {},
    accountUser?: AccountAuditUser,
  ) {
    await this.bootstrapState.requireCompleted();
    const share = await this.requireActiveShare(token, visitor);
    if (!share.downloadPolicy.requiresPasscode) {
      throw new BadRequestException(
        'Passcode is not configured for this share',
      );
    }
    if (share.downloadPolicy.requiresAuthenticatedAccount && !accountUser) {
      throw createShareError(SHARE_ERROR_CODES.ACCOUNT_REQUIRED);
    }
    const rateLimitProfile = this.getShareRateLimitProfile(share);
    const auditMetadata = {
      ...(accountUser ? this.getAccountAuditMetadata(accountUser) : {}),
      ...visitor,
    };
    await this.abuseProtection.assertEmailVerificationNotLocked({
      metadata: auditMetadata,
      profileName: rateLimitProfile.name,
      rule: rateLimitProfile.emailVerify,
      shareToken: share.token,
    });
    const isValid =
      typeof this.sharesRepository.verifySharePasscode === 'function'
        ? this.sharesRepository.verifySharePasscode(share, dto.passcode)
        : false;
    if (!isValid) {
      await this.abuseProtection.recordEmailVerificationFailure({
        metadata: auditMetadata,
        profileName: rateLimitProfile.name,
        rule: rateLimitProfile.emailVerify,
        shareToken: share.token,
      });
      await this.recordAccessIdentityDenied(
        share,
        'passcode_invalid',
        auditMetadata,
      );
      throw createShareError(SHARE_ERROR_CODES.PASSCODE_INVALID);
    }
    await this.abuseProtection.clearEmailVerificationState({
      metadata: auditMetadata,
      shareToken: share.token,
    });

    let identityType: ShareAccessIdentityType = 'passcode';
    let resolvedEmail: string | undefined;
    if (accountUser) {
      if (accountUser.emailVerified !== true) {
        if (share.downloadPolicy.requiresAuthenticatedAccount) {
          await this.recordAccessIdentityDenied(
            share,
            'email_unverified',
            auditMetadata,
          );
          throw createShareError(SHARE_ERROR_CODES.ACCOUNT_EMAIL_UNVERIFIED);
        }
      } else {
        try {
          this.assertEmailAllowed(share, accountUser.email);
          identityType = 'ica';
          resolvedEmail = accountUser.email;
        } catch (error) {
          if (share.downloadPolicy.requiresAuthenticatedAccount) {
            await this.abuseProtection.recordDenied({
              metadata: auditMetadata,
              reason: 'email_not_allowed',
              resolved: true,
              shareToken: share.token,
            });
            throw error;
          }
        }
      }
    }

    const session = await this.createAccessSession(
      share,
      identityType,
      resolvedEmail,
      visitor,
    );
    await this.sharesRepository.recordAudit(
      'share.access_session_created',
      token,
      {
        ...auditMetadata,
        identityType,
        passcodeVerified: true,
        policyDecision: toSharePolicyAuditMetadata(session.policyDecision),
      },
      { actor: identityType === 'ica' ? 'account' : 'visitor' },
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
    const isPlatformAdmin =
      access.actorRole === 'admin' || access.actorRole === 'owner';
    const canManageAny = this.canManageAnySharesInWorkspace(
      workspaceId,
      access,
    );
    const effectiveWorkspaceId =
      isPlatformAdmin && filters.scope === 'all' ? undefined : workspaceId;
    const effectiveCreatorId =
      !canManageAny || filters.scope === 'mine'
        ? access.actorUserId
        : undefined;
    const rawShares = await this.sharesRepository.list(
      effectiveWorkspaceId,
      effectiveCreatorId,
    );
    const nowMs = Date.now();
    const settingsByWorkspace = await this.loadWorkspaceShareSettingsMap(
      rawShares.map((share) => share.workspaceId ?? 'workspace-default'),
    );
    const evaluatedShares = rawShares.map((share) =>
      this.applyManagementEffectiveExpiry(
        share,
        settingsByWorkspace.get(share.workspaceId ?? 'workspace-default'),
        nowMs,
      ),
    );
    const ownerQuery = filters.owner?.trim().toLowerCase() ?? '';
    const createdFromMs = filters.createdFrom
      ? Date.parse(filters.createdFrom)
      : Number.NaN;
    const createdToMs = filters.createdTo
      ? Date.parse(filters.createdTo)
      : Number.NaN;
    const filtered = evaluatedShares
      .filter(({ effectiveExpiresAtMs, share }) => {
        if (filters.status) {
          if (filters.status === 'expiring') {
            if (share.status !== 'active') return false;
            if (
              effectiveExpiresAtMs === null ||
              effectiveExpiresAtMs <= nowMs ||
              effectiveExpiresAtMs - nowMs > 7 * 86_400_000
            ) {
              return false;
            }
          } else if (share.status !== filters.status) {
            return false;
          }
        }
        if (ownerQuery) {
          const creatorCandidate = (
            share.creatorName ?? share.owner
          ).toLowerCase();
          const creatorIdCandidate = share.creatorUserId?.toLowerCase() ?? '';
          if (
            !creatorCandidate.includes(ownerQuery) &&
            creatorIdCandidate !== ownerQuery
          ) {
            return false;
          }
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
      })
      .map(({ share }) => share);
    return Promise.all(
      filtered.map((share) => this.shareContent.withContent(share)),
    );
  }

  async getManagedShare(token: string, access: ShareCreatorAccess) {
    const share =
      typeof this.sharesRepository.findManagementByToken === 'function'
        ? await this.sharesRepository.findManagementByToken(token)
        : await this.sharesRepository.findByToken(token).then((found) =>
            found
              ? ({
                  ...found,
                  creatorName: found.owner,
                  downloadCount: 0,
                  lastAccessAt: null,
                  riskLevel: 'normal' as const,
                  status: found.revokedAt
                    ? ('revoked' as const)
                    : isShareExpired(found)
                      ? ('expired' as const)
                      : ('active' as const),
                  visitCount: 0,
                } satisfies ShareManagementResponse)
              : null,
          );
    if (
      !share ||
      (!this.canManageAnySharesInWorkspace(share.workspaceId, access) &&
        share.creatorUserId !== access.actorUserId)
    ) {
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }
    const workspaceId = share.workspaceId ?? 'workspace-default';
    const settingsByWorkspace = await this.loadWorkspaceShareSettingsMap([
      workspaceId,
    ]);
    const { share: effectiveShare } = this.applyManagementEffectiveExpiry(
      share,
      settingsByWorkspace.get(workspaceId),
    );
    return this.shareContent.withContent(effectiveShare, {
      includeItems: true,
      includeSnapshots: true,
    });
  }

  async getShareAnalytics(
    token: string,
    access: ShareCreatorAccess,
  ): Promise<ShareAnalyticsResponse> {
    const share = await this.sharesRepository.findByToken(token);
    if (
      !share ||
      (!this.canManageAnySharesInWorkspace(share.workspaceId, access) &&
        share.creatorUserId !== access.actorUserId)
    ) {
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }
    const workspaceId = share.workspaceId ?? 'workspace-default';
    const settingsByWorkspace = await this.loadWorkspaceShareSettingsMap([
      workspaceId,
    ]);
    const effective = applyDynamicWorkspaceSharePolicy(
      share,
      settingsByWorkspace.get(workspaceId),
    );
    return this.sharesRepository.getShareAnalytics(effective.share);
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
    if (typeof this.sharesRepository.revokeWithAudit === 'function') {
      const result = await this.sharesRepository.revokeWithAudit(
        token,
        auditMetadata,
        {
          access,
          actor: 'workspace',
        },
      );
      if (!result) throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
      return this.toPublicShare(result.share);
    }

    if (access) {
      const existing = await this.sharesRepository.findByToken(token);
      if (
        !existing ||
        (!this.canManageAnySharesInWorkspace(existing.workspaceId, access) &&
          existing.creatorUserId !== access.actorUserId)
      ) {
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
    return this.toPublicShare(share);
  }

  async batchRevokeShares(
    tokens: string[],
    auditMetadata: AuditMetadata = {},
    access?: ShareCreatorAccess,
  ) {
    const uniqueTokens = [
      ...new Set(tokens.map((item) => item.trim()).filter(Boolean)),
    ];
    const revoked: ShareResponse[] = [];
    const failed: string[] = [];

    for (const token of uniqueTokens) {
      try {
        const result = await this.sharesRepository.revokeWithAudit(
          token,
          { ...auditMetadata, batch: true },
          { access, actor: 'workspace' },
        );
        if (!result) {
          failed.push(token);
          continue;
        }
        revoked.push(this.toPublicShare(result.share));
      } catch {
        const current = await Promise.resolve(
          this.sharesRepository.findByToken(token),
        ).catch(() => null);
        const canAccessCurrent =
          Boolean(current) &&
          (!access ||
            this.canManageAnySharesInWorkspace(current?.workspaceId, access) ||
            current?.creatorUserId === access.actorUserId);
        if (current && canAccessCurrent && current.revokedAt) {
          revoked.push(this.toPublicShare(current));
        } else {
          failed.push(token);
        }
      }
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
        !this.canManageAnySharesInWorkspace(existing.workspaceId, access) &&
        existing.creatorUserId !== access.actorUserId)
    ) {
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }
    if (existing.revokedAt) {
      throw createShareError(SHARE_ERROR_CODES.REVOKED);
    }

    const settings = this.workspacesService
      ? await this.workspacesService.getShareSettings(
          existing.workspaceId ?? 'workspace-default',
        )
      : null;

    if (extendDays === 0) {
      if (settings && !settings.allowPermanent) {
        throw new BadRequestException('Permanent share links are not allowed');
      }
    } else if (
      settings &&
      settings.maxExpiresDays > 0 &&
      extendDays > settings.maxExpiresDays
    ) {
      throw new BadRequestException('Share expiry exceeds workspace maximum');
    }

    const result = await this.sharesRepository.renewWithAudit(token, {
      access,
      actor: 'workspace',
      auditMetadata,
      extendDays,
      settings,
    });
    if (result.status === 'not_found') {
      throw createShareError(SHARE_ERROR_CODES.NOT_FOUND);
    }
    if (result.status === 'revoked') {
      throw createShareError(SHARE_ERROR_CODES.REVOKED);
    }

    return this.toPublicShare(result.share);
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
      internalSystemAccess: true,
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
        internalSystemAccess: true,
        ...(accessSession?.actorUserId
          ? { actorUserId: accessSession.actorUserId }
          : {}),
      },
    );
    return this.toSharedPreviewResponse(status, share.token, nodeId, previewId);
  }

  private canManageAnySharesInWorkspace(
    workspaceId: string | undefined,
    access: ShareCreatorAccess,
  ) {
    if (isPlatformAdminRole(access.actorRole)) return true;
    if (!workspaceId) return false;
    const workspaceRole = resolveEffectiveWorkspaceRole({
      actorRole: access.actorRole,
      workspaceId,
      workspaceRoles: access.workspaceRoles,
    });
    return canWorkspaceRole(workspaceRole, 'share.manage_any');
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

  private async loadWorkspaceShareSettingsMap(workspaceIds: string[]) {
    const uniqueWorkspaceIds = [...new Set(workspaceIds.filter(Boolean))];
    const entries = await Promise.all(
      uniqueWorkspaceIds.map(async (id) => {
        if (!this.workspacesService?.getShareSettings) {
          return [id, null] as const;
        }
        try {
          const settings = await this.workspacesService.getShareSettings(id);
          return [id, settings] as const;
        } catch (error) {
          if (error instanceof NotFoundException) {
            return [id, null] as const;
          }
          throw error;
        }
      }),
    );
    return new Map(entries);
  }

  private applyManagementEffectiveExpiry<
    T extends Pick<
      ShareManagementResponse,
      | 'createdAt'
      | 'expiresAt'
      | 'expiresDays'
      | 'policy'
      | 'revokedAt'
      | 'status'
    >,
  >(
    share: T,
    workspaceSettings:
      | Awaited<ReturnType<WorkspacesService['getShareSettings']>>
      | null
      | undefined,
    nowMs = Date.now(),
  ): { effectiveExpiresAtMs: number | null; share: T } {
    const expiry = resolveEffectiveShareExpiry(share, workspaceSettings, nowMs);
    const nextStatus =
      share.revokedAt || share.status === 'revoked'
        ? ('revoked' as const)
        : expiry.expired || share.status === 'expired'
          ? ('expired' as const)
          : share.status;
    const nextExpiresAt =
      expiry.effectiveExpiresAtMs !== null
        ? new Date(expiry.effectiveExpiresAtMs).toISOString()
        : (share.expiresAt ?? null);
    return {
      effectiveExpiresAtMs: expiry.effectiveExpiresAtMs,
      share: {
        ...share,
        expiresAt: nextExpiresAt,
        status: nextStatus,
      },
    };
  }

  private isExpiredShare(share: ShareResponse) {
    return isShareExpired(share);
  }

  private toPublicShare<T extends ShareResponse>(share: T): ShareResponse {
    const { creatorUserId, ...publicShare } = share as T & {
      creatorUserId?: string | null;
    };
    void creatorUserId;
    const sanitizedPolicy = { ...publicShare.policy };
    delete sanitizedPolicy.passcode;
    delete sanitizedPolicy.passcodeHash;
    delete sanitizedPolicy.passcodeSalt;
    return {
      ...publicShare,
      policy: sanitizedPolicy,
    };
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
        requiresPasscode: Boolean(share.downloadPolicy.requiresPasscode),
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
    if (accountUser && !share.downloadPolicy.requiresPasscode) {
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
    if (share.downloadPolicy.requiresAuthenticatedAccount && !accountUser) {
      await this.recordAccessIdentityDenied(share, 'account_required', visitor);
      throw createShareError(SHARE_ERROR_CODES.ACCOUNT_REQUIRED);
    }
    if (share.downloadPolicy.requiresAccessSession || accessSessionId) {
      if (!accessSessionId) {
        if (share.downloadPolicy.requiresPasscode) {
          await this.recordAccessIdentityDenied(
            share,
            'passcode_required',
            visitor,
          );
          throw createShareError(SHARE_ERROR_CODES.PASSCODE_REQUIRED);
        }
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
        share.downloadPolicy.requiresPasscode &&
        session.identityType !== 'passcode' &&
        !session.policyDecision?.requiresPasscode
      ) {
        await this.recordAccessIdentityDenied(
          share,
          'passcode_required',
          visitor,
          accessSessionId,
        );
        throw createShareError(SHARE_ERROR_CODES.PASSCODE_REQUIRED);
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

    const rawPasscode = dto.policy.passcode?.trim() ?? '';
    const requirePasscode = Boolean(rawPasscode || dto.policy.requirePasscode);

    const policy: SharePolicyDto = {
      allowedDomain: effectiveDomains[0] ?? '',
      allowedDomains: effectiveDomains,
      ...(rawPasscode ? { passcode: rawPasscode } : {}),
      requirePasscode,
      requireEmailVerification,
      requiresAuthenticatedAccount,
      downloadLimit: dto.policy.downloadLimit?.trim() ?? '',
      emailAllowlist: normalizePolicyEmailAllowlist(dto.policy.emailAllowlist),
      expiresUnit: resolvedExpiresUnit,
      expiresValue: resolvedExpiresValue,
      maxDownloads: Math.max(0, Math.trunc(dto.policy.maxDownloads ?? 0)),
      maxViews: Math.max(0, Math.trunc(dto.policy.maxViews ?? 0)),
      rateLimitProfile: dto.policy.rateLimitProfile?.trim() ?? '',
      speedUnit: dto.policy.speedUnit,
      speedValue: dto.policy.speedValue,
      waitUnit: dto.policy.waitUnit,
      waitValue: dto.policy.waitValue,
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
