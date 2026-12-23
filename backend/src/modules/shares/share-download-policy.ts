import { BadRequestException } from '@nestjs/common';
import type { WorkspaceShareSettings } from '../admin/workspaces/share-settings.dto';
import type { ShareAccessIdentityType } from './share-access.dto';
import type { SharePolicy, SharePolicyDto, ShareResponse } from './shares.dto';

const sharePolicyDomainPattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const sharePolicyEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_SHARE_WAIT_SECONDS = 1800;

export type ShareDownloadSpeedLimit = {
  value: number;
  unit: 'KiB/s' | 'MiB/s';
} | null;

export type ShareDownloadRule = {
  identityType: ShareAccessIdentityType;
  waitSeconds: number;
  speedLimit: ShareDownloadSpeedLimit;
  bypassWait: boolean;
  bypassSpeedLimit: boolean;
};

export type ShareDownloadPolicy = {
  requiresAccessSession: boolean;
  requiresPasscode: boolean;
  requiresEmailVerification: boolean;
  requiresAuthenticatedAccount: boolean;
  policyDomainConflict?: boolean;
  allowedDomain: string;
  allowedDomains: string[];
  emailAllowlist: string[];
  maxDownloads: number;
  maxViews: number;
  downloadLimit: string;
  rateLimitProfile: string;
  rules: Record<ShareAccessIdentityType, ShareDownloadRule>;
};

export type ShareDownloadPolicyDecision = ShareDownloadRule & {
  downloadLimit: string;
  maxDownloads: number;
  remainingDownloads: number | null;
  requiresAccessSession: boolean;
  requiresPasscode: boolean;
  requiresEmailVerification: boolean;
  requiresAuthenticatedAccount: boolean;
};

export function resolveShareDownloadPolicy(
  policy: SharePolicyDto & { passcodeHash?: string },
): ShareDownloadPolicy {
  const waitSeconds = getPolicyWaitSeconds(policy);
  const visitorSpeedLimit = getPolicySpeedLimit(policy);
  const allowedDomains = normalizePolicyDomains(
    policy.allowedDomain,
    policy.allowedDomains,
  );
  const allowedDomain = allowedDomains[0] ?? '';
  const emailAllowlist = normalizePolicyEmailAllowlist(policy.emailAllowlist);
  const downloadLimit = policy.downloadLimit?.trim() ?? '';
  const maxDownloads = resolveMaxDownloads(policy);
  const maxViews = Math.max(0, Math.trunc(policy.maxViews ?? 0));
  const requiresPasscode = Boolean(
    policy.requirePasscode ||
    policy.passcodeHash ||
    (typeof policy.passcode === 'string' && policy.passcode.trim().length > 0),
  );
  const requiresAuthenticatedAccount = Boolean(
    policy.requiresAuthenticatedAccount,
  );
  const requiresEmailVerification =
    !requiresAuthenticatedAccount &&
    (Boolean(policy.requireEmailVerification) ||
      allowedDomains.length > 0 ||
      emailAllowlist.length > 0);
  const requiresAccessSession =
    requiresPasscode ||
    requiresAuthenticatedAccount ||
    requiresEmailVerification ||
    waitSeconds > 0 ||
    maxDownloads > 0;

  return {
    requiresAccessSession,
    requiresPasscode,
    requiresEmailVerification,
    requiresAuthenticatedAccount,
    allowedDomain,
    allowedDomains,
    emailAllowlist,
    maxDownloads,
    maxViews,
    downloadLimit,
    rateLimitProfile: policy.rateLimitProfile?.trim() ?? '',
    rules: {
      anonymous: createRule('anonymous', waitSeconds, visitorSpeedLimit, {
        bypassWait: false,
        bypassSpeedLimit: false,
      }),
      passcode: createRule('passcode', waitSeconds, visitorSpeedLimit, {
        bypassWait: false,
        bypassSpeedLimit: false,
      }),
      email: createRule('email', waitSeconds, visitorSpeedLimit, {
        bypassWait: false,
        bypassSpeedLimit: false,
      }),
      ica: createRule('ica', 0, null, {
        bypassWait: true,
        bypassSpeedLimit: true,
      }),
      workspace: createRule('workspace', 0, null, {
        bypassWait: true,
        bypassSpeedLimit: true,
      }),
    },
  };
}

export function resolveEffectiveShareExpiry(
  share: {
    createdAt: Date | string;
    expiresAt?: string | null;
    expiresDays: number;
    policy?: Partial<
      Pick<
        SharePolicy,
        'expiresAt' | 'expiresUnit' | 'expiresValue' | 'renewedAt'
      >
    > | null;
  },
  workspaceSettings?: Pick<
    WorkspaceShareSettings,
    'allowPermanent' | 'maxExpiresDays'
  > | null,
  nowMs = Date.now(),
): {
  effectiveExpiresAtMs: number | null;
  expired: boolean;
  expiredByPolicy: boolean;
} {
  const baseExpiresAtMs = resolveShareExpiresAtMs(share);
  const baseExpired = baseExpiresAtMs !== null && baseExpiresAtMs <= nowMs;
  if (!workspaceSettings) {
    return {
      effectiveExpiresAtMs: baseExpiresAtMs,
      expired: baseExpired,
      expiredByPolicy: false,
    };
  }

  const createdAtMs =
    share.createdAt instanceof Date
      ? share.createdAt.getTime()
      : new Date(share.createdAt).getTime();
  const renewedAtMs = share.policy?.renewedAt
    ? Date.parse(share.policy.renewedAt)
    : Number.NaN;
  const policyAnchorMs = Number.isFinite(renewedAtMs)
    ? renewedAtMs
    : createdAtMs;

  if (!workspaceSettings.allowPermanent && share.expiresDays <= 0) {
    return {
      effectiveExpiresAtMs: null,
      expired: true,
      expiredByPolicy: true,
    };
  }

  if (
    share.expiresDays > 0 &&
    workspaceSettings.maxExpiresDays > 0 &&
    Number.isFinite(policyAnchorMs)
  ) {
    const policyMaxExpiresAtMs =
      policyAnchorMs + workspaceSettings.maxExpiresDays * 86_400_000;
    const effectiveExpiresAtMs =
      baseExpiresAtMs !== null
        ? Math.min(baseExpiresAtMs, policyMaxExpiresAtMs)
        : policyMaxExpiresAtMs;
    const expired = effectiveExpiresAtMs <= nowMs;
    return {
      effectiveExpiresAtMs,
      expired,
      expiredByPolicy: expired && !baseExpired,
    };
  }

  return {
    effectiveExpiresAtMs: baseExpiresAtMs,
    expired: baseExpired,
    expiredByPolicy: false,
  };
}

export function applyDynamicWorkspaceSharePolicy<T extends ShareResponse>(
  share: T,
  workspaceSettings?: WorkspaceShareSettings | null,
  nowMs = Date.now(),
): {
  share: T;
  expiredByPolicy: boolean;
  policyDomainConflict: boolean;
} {
  if (!workspaceSettings) {
    return { share, expiredByPolicy: false, policyDomainConflict: false };
  }

  const expiry = resolveEffectiveShareExpiry(share, workspaceSettings, nowMs);
  const expiredByPolicy = expiry.expired;

  const shareDomains = normalizePolicyDomains(
    share.policy.allowedDomain,
    share.policy.allowedDomains,
  );
  const workspaceDomains = normalizePolicyDomains(
    undefined,
    workspaceSettings.allowedDomains,
  );
  let effectiveDomains = shareDomains;
  let policyDomainConflict = false;
  if (workspaceSettings.emailRule === 'domains') {
    if (shareDomains.length === 0) {
      effectiveDomains = workspaceDomains;
    } else {
      effectiveDomains = shareDomains.filter((domain) =>
        workspaceDomains.includes(domain),
      );
      if (effectiveDomains.length === 0) {
        policyDomainConflict = true;
      }
    }
  }

  const requiresAuthenticatedAccount =
    Boolean(share.policy.requiresAuthenticatedAccount) ||
    workspaceSettings.anonymousAccess === 'blocked';
  const requireEmailVerification =
    !requiresAuthenticatedAccount &&
    (Boolean(share.policy.requireEmailVerification) ||
      workspaceSettings.anonymousAccess === 'email-required' ||
      effectiveDomains.length > 0);

  const nextPolicy: SharePolicy = {
    ...share.policy,
    allowedDomain: effectiveDomains[0] ?? '',
    allowedDomains: effectiveDomains,
    requireEmailVerification,
    requiresAuthenticatedAccount,
  };
  const nextDownloadPolicy: ShareDownloadPolicy = {
    ...resolveShareDownloadPolicy(nextPolicy),
    ...(policyDomainConflict ? { policyDomainConflict: true } : {}),
  };

  return {
    share: {
      ...share,
      ...(expiry.effectiveExpiresAtMs !== null
        ? { expiresAt: new Date(expiry.effectiveExpiresAtMs).toISOString() }
        : {}),
      policy: nextPolicy,
      downloadPolicy: nextDownloadPolicy,
    },
    expiredByPolicy,
    policyDomainConflict,
  };
}

export function resolveShareDownloadDecision({
  downloadCount,
  identityType,
  share,
}: {
  downloadCount: number;
  identityType: ShareAccessIdentityType;
  share: Pick<ShareResponse, 'downloadPolicy' | 'policy'>;
}): ShareDownloadPolicyDecision {
  const policy =
    share.downloadPolicy ?? resolveShareDownloadPolicy(share.policy);
  const rule = policy.rules[identityType] ?? policy.rules.anonymous;
  const remainingDownloads =
    policy.maxDownloads > 0
      ? Math.max(0, policy.maxDownloads - Math.max(0, downloadCount))
      : null;

  return {
    ...rule,
    downloadLimit: policy.downloadLimit,
    maxDownloads: policy.maxDownloads,
    remainingDownloads,
    requiresAccessSession: policy.requiresAccessSession,
    requiresPasscode: Boolean(policy.requiresPasscode),
    requiresEmailVerification: policy.requiresEmailVerification,
    requiresAuthenticatedAccount: policy.requiresAuthenticatedAccount,
  };
}

export function toSharePolicyAuditMetadata(
  decision: ShareDownloadPolicyDecision,
) {
  return {
    identityType: decision.identityType,
    waitSeconds: decision.waitSeconds,
    speedLimit: decision.speedLimit,
    bypassWait: decision.bypassWait,
    bypassSpeedLimit: decision.bypassSpeedLimit,
    downloadLimit: decision.downloadLimit,
    maxDownloads: decision.maxDownloads,
    remainingDownloads: decision.remainingDownloads,
    requiresAccessSession: decision.requiresAccessSession,
    requiresPasscode: Boolean(decision.requiresPasscode),
    requiresEmailVerification: decision.requiresEmailVerification,
    requiresAuthenticatedAccount: decision.requiresAuthenticatedAccount,
  };
}

export function getPolicyWaitSeconds(policy: SharePolicyDto) {
  const value = Math.max(0, Math.trunc(policy.waitValue ?? 0));
  return policy.waitUnit === 'minutes' ? value * 60 : value;
}

export function resolveMaxDownloads(policy: SharePolicyDto) {
  const explicit = Math.max(0, Math.trunc(policy.maxDownloads ?? 0));
  if (explicit > 0) return explicit;
  const parsed = Number.parseInt(policy.downloadLimit || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function createRule(
  identityType: ShareAccessIdentityType,
  waitSeconds: number,
  speedLimit: ShareDownloadSpeedLimit,
  flags: { bypassWait: boolean; bypassSpeedLimit: boolean },
): ShareDownloadRule {
  return {
    identityType,
    waitSeconds,
    speedLimit,
    bypassWait: flags.bypassWait,
    bypassSpeedLimit: flags.bypassSpeedLimit,
  };
}

function getPolicySpeedLimit(policy: SharePolicyDto): ShareDownloadSpeedLimit {
  const value = Math.max(0, Math.trunc(policy.speedValue ?? 0));
  const unit =
    policy.speedUnit === 'MB/s' || policy.speedUnit === 'MiB/s'
      ? 'MiB/s'
      : 'KiB/s';
  return value > 0 ? { value, unit } : null;
}

export function speedLimitToBytesPerSecond(
  speedLimit: ShareDownloadSpeedLimit,
): number | null {
  if (
    !speedLimit ||
    !Number.isFinite(speedLimit.value) ||
    speedLimit.value <= 0
  ) {
    return null;
  }
  const unit = String(speedLimit.unit);
  return unit === 'MiB/s' || unit === 'MB/s'
    ? Math.floor(speedLimit.value * 1024 * 1024)
    : Math.floor(speedLimit.value * 1024);
}

export function normalizePolicyDomain(domain?: string | null) {
  if (!domain) return '';
  const normalized = domain.trim().toLowerCase().replace(/^@+/, '');
  return normalized;
}

export function normalizePolicyDomains(
  allowedDomain?: string | null,
  allowedDomains?: unknown,
) {
  const result: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== 'string') return;
    const normalized = normalizePolicyDomain(value);
    if (normalized && !result.includes(normalized)) {
      result.push(normalized);
    }
  };
  if (Array.isArray(allowedDomains)) {
    allowedDomains.forEach(push);
  }
  push(allowedDomain);
  return result;
}

export function assertValidShareAccessPolicy(
  policy: Pick<
    SharePolicyDto,
    'allowedDomain' | 'allowedDomains' | 'emailAllowlist' | 'passcode'
  >,
) {
  if (
    typeof policy.passcode === 'string' &&
    policy.passcode.trim().length > 0
  ) {
    const trimmedPasscode = policy.passcode.trim();
    if (
      trimmedPasscode.length < 4 ||
      trimmedPasscode.length > 64 ||
      /[\r\n\0]/.test(trimmedPasscode)
    ) {
      throw new BadRequestException(
        'Share passcode must be between 4 and 64 characters',
      );
    }
  }
  const rawDomains: string[] = [];
  if (typeof policy.allowedDomain === 'string' && policy.allowedDomain.trim()) {
    rawDomains.push(policy.allowedDomain);
  }
  if (Array.isArray(policy.allowedDomains)) {
    for (const entry of policy.allowedDomains) {
      if (typeof entry !== 'string') {
        throw new BadRequestException('Share allowed domain is invalid');
      }
      if (entry.trim()) rawDomains.push(entry);
    }
  }
  for (const rawDomain of rawDomains) {
    const normalized = normalizePolicyDomain(rawDomain);
    if (
      !normalized ||
      normalized.length > 253 ||
      !sharePolicyDomainPattern.test(normalized)
    ) {
      throw new BadRequestException('Share allowed domain is invalid');
    }
  }
  if (Array.isArray(policy.emailAllowlist)) {
    for (const entry of policy.emailAllowlist) {
      if (typeof entry !== 'string') {
        throw new BadRequestException(
          'Share email allowlist contains an invalid email address',
        );
      }
      const normalized = entry.trim().toLowerCase();
      if (!normalized) continue;
      if (!sharePolicyEmailPattern.test(normalized)) {
        throw new BadRequestException(
          'Share email allowlist contains an invalid email address',
        );
      }
    }
  }
}

export function resolveShareExpiresAtMs(share: {
  createdAt: Date | string;
  expiresAt?: string | null;
  expiresDays: number;
  policy?: Partial<
    Pick<SharePolicy, 'expiresAt' | 'expiresUnit' | 'expiresValue'>
  > | null;
}): number | null {
  const expiresDays = Math.trunc(Number(share.expiresDays));
  if (!Number.isFinite(expiresDays) || expiresDays <= 0) {
    return null;
  }
  const explicitIso = share.expiresAt ?? share.policy?.expiresAt ?? null;
  if (typeof explicitIso === 'string' && explicitIso.trim()) {
    const explicitMs = Date.parse(explicitIso);
    if (Number.isFinite(explicitMs)) {
      return explicitMs;
    }
  }
  const createdAtMs =
    share.createdAt instanceof Date
      ? share.createdAt.getTime()
      : new Date(share.createdAt).getTime();
  if (
    share.policy?.expiresUnit === 'hours' &&
    typeof share.policy.expiresValue === 'number' &&
    Number.isFinite(share.policy.expiresValue) &&
    share.policy.expiresValue > 0
  ) {
    return createdAtMs + Math.trunc(share.policy.expiresValue) * 3_600_000;
  }
  return createdAtMs + expiresDays * 86_400_000;
}

export function isShareExpired(
  share: {
    createdAt: Date | string;
    expiresAt?: string | null;
    expiresDays: number;
    policy?: Partial<
      Pick<SharePolicy, 'expiresAt' | 'expiresUnit' | 'expiresValue'>
    > | null;
  },
  nowMs = Date.now(),
) {
  const expiresAtMs = resolveShareExpiresAtMs(share);
  return expiresAtMs !== null && expiresAtMs <= nowMs;
}

export function normalizePolicyEmailAllowlist(emails: unknown) {
  if (!Array.isArray(emails)) return [];
  return [
    ...new Set(
      emails
        .filter((email): email is string => typeof email === 'string')
        .map((email) => email.trim().toLowerCase())
        .filter((email) => sharePolicyEmailPattern.test(email)),
    ),
  ];
}
