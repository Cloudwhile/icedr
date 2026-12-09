import { randomBytes } from 'crypto';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  decryptSecretValue,
  encryptSecretValue,
} from '../../../common/security/secret-cipher';
import { PrismaService } from '../../../database/prisma.service';
import { Prisma } from '../../../generated/prisma/client';
import { retryPrismaSerializableTransaction } from '../../../common/database/serializable-transaction-retry';
import {
  isPlatformAdminRole,
  normalizePlatformRole,
  normalizeWorkspaceRole,
  type PermissionRole,
  type WorkspaceRole,
} from '../../../common/security/permission-policy';
import type { PasskeyStepUpPurpose } from './passkey.repository';
import { AuthSettings, AuthUserResponse } from './auth.dto';
import type {
  OAuthEmailSource,
  OAuthProviderSnapshot,
} from '../../../extensions/oauth/oauth-provider-adapters';
import {
  assertAccountHasLogin,
  readAuthenticationMethodStatus,
} from './authentication-method-reader';

import { AuthRepositoryMapper } from './auth.repository-mappers';
import type {
  AuthSettingsRow,
  UserRow,
  OAuthUserRow,
  AuthSessionRow,
  PasswordResetRow,
  StoredAuthUser,
  StoredOAuthUser,
  StoredAuthSession,
  StoredPasswordReset,
  SetupAdminEmailState,
  StoredOAuthState,
  StoredOAuthExchangeCode,
} from './auth.repository-models';
export type {
  StoredAuthUser,
  SetupAdminEmailState,
  StoredOAuthUser,
  StoredAuthSession,
  StoredPasswordReset,
  StoredOAuthState,
  StoredOAuthExchangeCode,
} from './auth.repository-models';

const authSettingsKey = 'global';
const localIdentityProvider = 'local';

export const defaultAuthSettings: AuthSettings = {
  localEnabled: true,
  localSignupEnabled: false,
  oauthEnabled: false,
  passkeyEnabled: false,
  minimumAuthenticationMethods: 1,
  updatedAt: new Date(0).toISOString(),
};

@Injectable()
export class AuthRepository implements OnModuleInit {
  private readonly mapper = new AuthRepositoryMapper();
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private getSecretKey() {
    return (
      this.config?.get<string>('auth.securitySecret') ??
      process.env.AUTH_SECURITY_SECRET ??
      'icedr-dev-auth-security-secret'
    );
  }

  async onModuleInit() {
    await this.migrateLegacyAuthUsers();
    await this.prisma.authSetting.upsert({
      where: { settingKey: authSettingsKey },
      update: {},
      create: {
        settingKey: authSettingsKey,
        localEnabled: defaultAuthSettings.localEnabled,
        localSignupEnabled: defaultAuthSettings.localSignupEnabled,
        oauthEnabled: defaultAuthSettings.oauthEnabled,
        passkeyEnabled: defaultAuthSettings.passkeyEnabled,
        minimumAuthenticationMethods:
          defaultAuthSettings.minimumAuthenticationMethods,
      },
    });
  }

  async getSettings(): Promise<AuthSettings> {
    const result = await this.query<AuthSettingsRow>(
      'select * from auth_settings where setting_key = $1 limit 1',
      [authSettingsKey],
    );

    if (result.rows[0]) return this.mapper.mapSettingsRow(result.rows[0]);
    return this.updateSettings(defaultAuthSettings);
  }

  async updateSettings(
    settings: AuthSettings,
    actorUserId?: string,
  ): Promise<AuthSettings> {
    if (actorUserId)
      return retryPrismaSerializableTransaction(() =>
        this.prisma.$transaction(
          async (tx) => {
            const data = {
              localEnabled: settings.localEnabled,
              localSignupEnabled: Boolean(settings.localSignupEnabled),
              oauthEnabled: settings.oauthEnabled,
              passkeyEnabled: settings.passkeyEnabled,
              minimumAuthenticationMethods:
                settings.minimumAuthenticationMethods,
              updatedAt: new Date(),
            };
            await tx.authSetting.upsert({
              where: { settingKey: authSettingsKey },
              create: { settingKey: authSettingsKey, ...data },
              update: data,
            });
            await assertAccountHasLogin(tx, actorUserId);
            return settings;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      );
    const result = await this.query<AuthSettingsRow>(
      `
        insert into auth_settings (
          setting_key,
          local_enabled,
          local_signup_enabled,
          oauth_enabled,
          passkey_enabled,
          minimum_authentication_methods,
          updated_at
        )
        values ($1, $2, $3, $4, $5, $6, now())
        on conflict (setting_key) do update set
          local_enabled = excluded.local_enabled,
          local_signup_enabled = excluded.local_signup_enabled,
          oauth_enabled = excluded.oauth_enabled,
          passkey_enabled = excluded.passkey_enabled,
          minimum_authentication_methods = excluded.minimum_authentication_methods,
          updated_at = excluded.updated_at
        returning *
      `,
      [
        authSettingsKey,
        settings.localEnabled,
        Boolean(settings.localSignupEnabled),
        settings.oauthEnabled,
        settings.passkeyEnabled,
        settings.minimumAuthenticationMethods,
      ],
    );

    return this.mapper.mapSettingsRow(result.rows[0]);
  }

  async findUserByEmail(email: string): Promise<StoredAuthUser | null> {
    const state = await this.getSetupAdminEmailState(email);
    return state.kind === 'local' ? state.user : null;
  }

  async findAnyUserByEmail(email: string): Promise<AuthUserResponse | null> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { meta: true },
    });
    return user ? this.mapper.mapPrismaUser(user) : null;
  }

  async assertRateLimit(input: {
    action: string;
    scopeHash: string;
    limit: number;
    windowSeconds: number;
  }) {
    if (input.limit <= 0) return;
    const now = new Date();
    const cutoff = new Date(now.getTime() - input.windowSeconds * 1000);

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const incremented = await this.prisma.authRateLimit.updateMany({
        where: {
          action: input.action,
          scopeHash: input.scopeHash,
          windowStartedAt: { gte: cutoff },
          count: { lt: input.limit },
        },
        data: { count: { increment: 1 }, updatedAt: now },
      });
      if (incremented.count === 1) return;

      const current = await this.prisma.authRateLimit.findUnique({
        where: {
          action_scopeHash: {
            action: input.action,
            scopeHash: input.scopeHash,
          },
        },
      });
      if (current && current.windowStartedAt >= cutoff) {
        const retryAfter = Math.max(
          1,
          Math.ceil(
            (current.windowStartedAt.getTime() +
              input.windowSeconds * 1000 -
              now.getTime()) /
              1000,
          ),
        );
        throw new HttpException(
          {
            code: 'AUTH_RATE_LIMITED',
            message: 'Authentication request rate limit exceeded',
            retryAfter,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      if (current) {
        const reset = await this.prisma.authRateLimit.updateMany({
          where: {
            id: current.id,
            windowStartedAt: current.windowStartedAt,
          },
          data: { count: 1, windowStartedAt: now, updatedAt: now },
        });
        if (reset.count === 1) return;
        continue;
      }

      try {
        await this.prisma.authRateLimit.create({
          data: {
            id: `rate_${randomBytes(12).toString('base64url')}`,
            action: input.action,
            scopeHash: input.scopeHash,
            count: 1,
            windowStartedAt: now,
            updatedAt: now,
          },
        });
        return;
      } catch (error) {
        if (!this.isUniqueConflict(error)) throw error;
      }
    }

    throw new HttpException(
      {
        code: 'AUTH_RATE_LIMITED',
        message: 'Authentication request rate limit exceeded',
        retryAfter: Math.max(1, input.windowSeconds),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  async getSetupAdminEmailState(email: string): Promise<SetupAdminEmailState> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        identities: {
          orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
          take: 1,
          where: {
            passwordHash: { not: null },
            provider: localIdentityProvider,
          },
        },
        meta: true,
      },
    });
    if (!user) return { kind: 'available' };

    const passwordHash = user?.identities[0]?.passwordHash;
    return passwordHash
      ? {
          kind: 'local',
          user: this.mapper.mapPrismaUserWithPassword(user, passwordHash),
        }
      : { kind: 'occupied' };
  }

  async createUser(input: {
    email: string;
    displayName: string;
    passwordHash: string;
    role?: PermissionRole;
    emailVerifiedAt?: Date | null;
    legalConsentVersion?: string | null;
    legalConsentAcceptedAt?: Date | null;
  }): Promise<StoredAuthUser> {
    const id = `user_${randomBytes(12).toString('base64url')}`;
    const now = new Date();
    const normalizedRole = normalizePlatformRole(input.role);
    const defaultWorkspaceRole: WorkspaceRole = isPlatformAdminRole(
      normalizedRole,
    )
      ? 'manager'
      : 'contributor';
    let user;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        await tx.user.create({
          data: {
            id,
            email: input.email,
            displayName: input.displayName,
            role: normalizedRole,
            emailVerifiedAt: input.emailVerifiedAt ?? null,
            legalConsentVersion: input.legalConsentVersion ?? null,
            legalConsentAcceptedAt: input.legalConsentAcceptedAt ?? null,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userMeta.create({
          data: {
            userId: id,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userIdentity.create({
          data: {
            id: `identity_${randomBytes(12).toString('base64url')}`,
            userId: id,
            provider: localIdentityProvider,
            providerSubject: input.email,
            passwordHash: input.passwordHash,
            createdAt: now,
            updatedAt: now,
          },
        });
        await this.enrollDefaultWorkspaceMember(
          tx,
          id,
          defaultWorkspaceRole,
          now,
        );
        return tx.user.findUnique({
          where: { id },
          include: { meta: true },
        });
      });
    } catch (error) {
      if (this.isUniqueConflict(error)) {
        throw new ConflictException('Email is already registered');
      }
      throw error;
    }
    if (!user) throw new Error('Created user is unavailable');
    const mapped = this.mapper.mapPrismaUserWithPassword(
      user,
      input.passwordHash,
    );
    return {
      ...mapped,
      workspaceRoles: await this.listUserWorkspaceRoles(mapped.id),
    };
  }

  async createOrPromoteLocalUser(input: {
    email: string;
    displayName: string;
    passwordHash: string;
    role: PermissionRole;
  }): Promise<StoredAuthUser> {
    const existing = await this.findUserByEmail(input.email);
    if (!existing) return this.createUser(input);

    const normalizedRole = normalizePlatformRole(input.role);
    await this.prisma.user.update({
      where: { id: existing.id },
      data: {
        displayName: input.displayName,
        role: normalizedRole,
        updatedAt: new Date(),
      },
    });
    if (isPlatformAdminRole(normalizedRole)) {
      await this.enrollDefaultWorkspaceMember(
        this.prisma,
        existing.id,
        'manager',
        new Date(),
        true,
      );
    }
    await this.updateUserPassword(existing.id, input.passwordHash);
    const updated = await this.findUserByEmail(input.email);
    if (!updated) return this.createUser(input);
    return updated;
  }

  async promoteLocalUser(input: {
    userId: string;
    email: string;
    displayName: string;
    role: PermissionRole;
    emailVerifiedAt?: Date | null;
    legalConsentVersion?: string | null;
    legalConsentAcceptedAt?: Date | null;
  }): Promise<StoredAuthUser> {
    const now = new Date();
    const normalizedRole = normalizePlatformRole(input.role);
    await this.prisma.user.update({
      where: { id: input.userId },
      data: {
        displayName: input.displayName,
        role: normalizedRole,
        ...(input.emailVerifiedAt !== undefined
          ? { emailVerifiedAt: input.emailVerifiedAt }
          : {}),
        ...(input.legalConsentVersion !== undefined
          ? { legalConsentVersion: input.legalConsentVersion }
          : {}),
        ...(input.legalConsentAcceptedAt !== undefined
          ? { legalConsentAcceptedAt: input.legalConsentAcceptedAt }
          : {}),
        updatedAt: now,
      },
    });
    if (isPlatformAdminRole(normalizedRole)) {
      await this.enrollDefaultWorkspaceMember(
        this.prisma,
        input.userId,
        'manager',
        now,
        true,
      );
    }
    const updated = await this.findUserByEmail(input.email);
    if (!updated) {
      throw new Error('Promoted local user is unavailable');
    }
    return updated;
  }

  async findUserById(userId: string): Promise<AuthUserResponse | null> {
    const result = await this.query<UserRow>(
      `
        select
          u.*,
          m.avatar_url,
          m.locale,
          m.theme,
          m.timezone
        from users u
        left join user_meta m on m.user_id = u.id
        where u.id = $1
        limit 1
      `,
      [userId],
    );
    if (!result.rows[0]) return null;
    const mapped = this.mapper.mapUserRow(result.rows[0]);
    const workspaceRoles = await this.listUserWorkspaceRoles(mapped.id);
    return Object.keys(workspaceRoles).length > 0
      ? { ...mapped, workspaceRoles }
      : mapped;
  }

  async getAuthenticationMethodStatus(userId: string) {
    return readAuthenticationMethodStatus(this.prisma, userId);
  }

  async listOAuthIdentityProviders(userId: string) {
    const identities = await this.prisma.userIdentity.findMany({
      where: { userId, provider: { not: localIdentityProvider } },
      select: { provider: true },
      distinct: ['provider'],
    });
    return identities.map((identity) => identity.provider);
  }

  async updateUserProfile(
    userId: string,
    input: {
      avatarUrl?: string | null;
      displayName?: string;
      locale?: string | null;
      theme?: string | null;
      timezone?: string | null;
    },
  ): Promise<AuthUserResponse> {
    const current = await this.findUserById(userId);
    if (!current) throw new Error('User is unavailable');

    const displayName = input.displayName ?? current.displayName;
    await this.query(
      `
        update users
        set display_name = $2, updated_at = now()
        where id = $1
      `,
      [userId, displayName],
    );

    await this.query(
      `
        insert into user_meta (
          user_id,
          avatar_url,
          locale,
          theme,
          timezone,
          updated_at
        )
        values ($1, $2, $3, $4, $5, now())
        on conflict (user_id) do update set
          avatar_url = excluded.avatar_url,
          locale = excluded.locale,
          theme = excluded.theme,
          timezone = excluded.timezone,
          updated_at = excluded.updated_at
      `,
      [
        userId,
        input.avatarUrl !== undefined ? input.avatarUrl : current.avatarUrl,
        input.locale !== undefined ? input.locale : current.locale,
        input.theme !== undefined ? input.theme : current.theme,
        input.timezone !== undefined ? input.timezone : current.timezone,
      ],
    );

    const updated = await this.findUserById(userId);
    if (!updated) throw new Error('Updated user is unavailable');
    return updated;
  }

  async findUserByProviderIdentity(
    provider: string,
    subject: string,
  ): Promise<StoredOAuthUser | null> {
    const result = await this.query<OAuthUserRow>(
      `
        select
          u.*,
          m.avatar_url,
          m.locale,
          m.theme,
          m.timezone,
          i.email_source
        from user_identities i
        join users u on u.id = i.user_id
        left join user_meta m on m.user_id = u.id
        where i.provider = $1 and i.provider_subject = $2
        limit 1
      `,
      [provider, subject],
    );
    return result.rows[0] ? this.mapper.mapOAuthUserRow(result.rows[0]) : null;
  }

  async linkOAuthIdentity(input: {
    userId: string;
    provider: string;
    subject: string;
    emailSource: OAuthEmailSource;
    emailVerified?: boolean;
    neutralizeUnverifiedLocal?: boolean;
  }): Promise<StoredOAuthUser> {
    const now = new Date();
    const identity = await this.prisma.$transaction(async (tx) => {
      const upserted = await tx.userIdentity.upsert({
        where: {
          provider_providerSubject: {
            provider: input.provider,
            providerSubject: input.subject,
          },
        },
        update: {},
        create: {
          id: `identity_${randomBytes(12).toString('base64url')}`,
          userId: input.userId,
          provider: input.provider,
          providerSubject: input.subject,
          emailSource: input.emailSource,
          createdAt: now,
          updatedAt: now,
        },
      });
      if (upserted.userId !== input.userId) {
        throw new ConflictException(
          'OAuth identity is already linked to another account',
        );
      }
      if (input.neutralizeUnverifiedLocal) {
        const targetUser = await tx.user.findUnique({
          where: { id: input.userId },
          select: { email: true, emailVerifiedAt: true, role: true },
        });
        if (targetUser && targetUser.emailVerifiedAt === null) {
          await tx.userIdentity.deleteMany({
            where: { userId: input.userId, provider: localIdentityProvider },
          });
          if (typeof tx.authPasskey?.deleteMany === 'function') {
            await tx.authPasskey.deleteMany({
              where: { userId: input.userId },
            });
          }
          if (typeof tx.authRecoveryCode?.deleteMany === 'function') {
            await tx.authRecoveryCode.deleteMany({
              where: { userId: input.userId },
            });
          }
          await tx.authSession.deleteMany({
            where: { userId: input.userId },
          });
          if (typeof tx.authStepUpToken?.deleteMany === 'function') {
            await tx.authStepUpToken.deleteMany({
              where: { userId: input.userId },
            });
          }
          if (typeof tx.authOAuthExchangeCode?.deleteMany === 'function') {
            await tx.authOAuthExchangeCode.deleteMany({
              where: { userId: input.userId },
            });
          }
          const normalizedEmail = targetUser.email?.trim().toLowerCase();
          if (
            normalizedEmail &&
            typeof tx.shareAccessSession?.deleteMany === 'function'
          ) {
            await tx.shareAccessSession.deleteMany({
              where: {
                identityType: 'ica',
                email: normalizedEmail,
              },
            });
          }
          if (input.emailVerified !== false) {
            await tx.user.update({
              where: { id: input.userId },
              data: { emailVerifiedAt: now, updatedAt: now },
            });
          }
        }
      }
      return upserted;
    });
    if (identity.userId !== input.userId) {
      throw new ConflictException(
        'OAuth identity is already linked to another account',
      );
    }
    const user = await this.findUserById(input.userId);
    if (!user) throw new Error('OAuth user is unavailable');
    return { ...user, emailSource: input.emailSource };
  }
  async createOAuthUser(input: {
    provider: string;
    subject: string;
    email: string;
    emailSource: OAuthEmailSource;
    emailVerified?: boolean;
    displayName: string;
  }): Promise<StoredOAuthUser> {
    const id = `user_${randomBytes(12).toString('base64url')}`;
    const now = new Date();
    const markVerified =
      input.emailVerified === true && input.emailSource === 'provider';
    let user;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            id,
            email: input.email,
            displayName: input.displayName,
            role: 'user',
            emailVerifiedAt: markVerified ? now : null,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userMeta.upsert({
          where: { userId: createdUser.id },
          update: {},
          create: {
            userId: createdUser.id,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.userIdentity.create({
          data: {
            id: `identity_${randomBytes(12).toString('base64url')}`,
            userId: createdUser.id,
            provider: input.provider,
            providerSubject: input.subject,
            emailSource: input.emailSource,
            createdAt: now,
            updatedAt: now,
          },
        });
        await this.enrollDefaultWorkspaceMember(
          tx,
          createdUser.id,
          'contributor',
          now,
        );
        return tx.user.findUnique({
          where: { id: createdUser.id },
          include: { meta: true },
        });
      });
    } catch (error) {
      if (this.isUniqueConflict(error)) {
        throw new ConflictException('Email is already registered');
      }
      throw error;
    }
    if (!user) throw new Error('OAuth user is unavailable');
    const workspaceRoles = await this.listUserWorkspaceRoles(user.id);
    return {
      ...this.mapper.mapPrismaUser(user),
      ...(Object.keys(workspaceRoles).length > 0 ? { workspaceRoles } : {}),
      emailSource: input.emailSource,
    };
  }

  async createSession(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }) {
    await this.query(
      `
        insert into auth_sessions (
          token_hash,
          user_id,
          expires_at,
          created_at
        )
        values ($1, $2, $3, now())
      `,
      [input.tokenHash, input.userId, input.expiresAt],
    );
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<StoredAuthSession | null> {
    const result = await this.query<AuthSessionRow>(
      `
        select
          s.token_hash,
          s.expires_at,
          s.created_at as session_created_at,
          u.id as user_id,
          u.email,
          u.display_name,
          u.role,
          u.email_verified_at,
          u.legal_consent_version,
          u.legal_consent_accepted_at,
          u.created_at as user_created_at,
          m.avatar_url,
          m.locale,
          m.theme,
          m.timezone
        from auth_sessions s
        join users u on u.id = s.user_id
        left join user_meta m on m.user_id = u.id
        where s.token_hash = $1
        limit 1
      `,
      [tokenHash],
    );
    if (!result.rows[0]) return null;
    const session = this.mapper.mapSessionRow(result.rows[0]);
    const workspaceRoles = await this.listUserWorkspaceRoles(session.user.id);
    return Object.keys(workspaceRoles).length > 0
      ? {
          ...session,
          user: { ...session.user, workspaceRoles },
        }
      : session;
  }

  async findValidStepUpToken(
    tokenHash: string,
    userId: string,
    sessionTokenHash: string,
    purpose: PasskeyStepUpPurpose,
  ) {
    if (typeof this.prisma.authStepUpToken?.findFirst !== 'function') {
      return null;
    }
    return this.prisma.authStepUpToken.findFirst({
      where: {
        tokenHash,
        userId,
        sessionTokenHash,
        purpose,
        expiresAt: { gt: new Date() },
        usedAt: null,
      },
    });
  }

  async findWorkspaceMemberRole(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceRole | null> {
    if (typeof this.prisma.workspaceMember?.findUnique !== 'function') {
      return null;
    }
    const row = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
      select: { role: true },
    });
    return normalizeWorkspaceRole(row?.role);
  }

  async listUserWorkspaceRoles(
    userId: string,
  ): Promise<Record<string, WorkspaceRole>> {
    if (typeof this.prisma.workspaceMember?.findMany !== 'function') {
      return {};
    }
    const rows = await this.prisma.workspaceMember.findMany({
      where: { userId },
      select: { workspaceId: true, role: true },
    });
    const result: Record<string, WorkspaceRole> = {};
    for (const row of rows) {
      const role = normalizeWorkspaceRole(row.role);
      if (role) result[row.workspaceId] = role;
    }
    return result;
  }

  async deleteSessionByTokenHash(tokenHash: string) {
    await this.query('delete from auth_sessions where token_hash = $1', [
      tokenHash,
    ]);
    if (typeof this.prisma.authStepUpToken?.deleteMany === 'function') {
      await this.prisma.authStepUpToken
        .deleteMany({ where: { sessionTokenHash: tokenHash } })
        .catch(() => undefined);
    }
  }

  async deleteSessionsForUser(userId: string) {
    await this.query('delete from auth_sessions where user_id = $1', [userId]);
    if (typeof this.prisma.authStepUpToken?.deleteMany === 'function') {
      await this.prisma.authStepUpToken
        .deleteMany({ where: { userId } })
        .catch(() => undefined);
    }
    await this.revokeEphemeralUserAccessArtifacts(userId);
  }

  async revokeEphemeralUserAccessArtifacts(userId: string) {
    const now = new Date();
    if (typeof this.prisma.fileDownloadIntent?.updateMany === 'function') {
      await this.prisma.fileDownloadIntent
        .updateMany({
          where: {
            actorUserId: userId,
            consumedAt: null,
            expiresAt: { gt: now },
          },
          data: {
            expiresAt: now,
            updatedAt: now,
          },
        })
        .catch(() => undefined);
    }
    if (typeof this.prisma.previewArtifact?.updateMany === 'function') {
      await this.prisma.previewArtifact
        .updateMany({
          where: {
            actorUserId: userId,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          data: {
            expiresAt: now,
            updatedAt: now,
          },
        })
        .catch(() => undefined);
    }
  }

  private async enrollDefaultWorkspaceMember(
    client: Pick<Prisma.TransactionClient, 'workspace' | 'workspaceMember'>,
    userId: string,
    role: WorkspaceRole,
    now: Date,
    upgradeExisting = false,
  ) {
    if (
      typeof client.workspace?.findUnique !== 'function' ||
      typeof client.workspaceMember?.upsert !== 'function'
    ) {
      return;
    }
    const defaultWorkspace = await client.workspace.findUnique({
      where: { id: 'workspace-default' },
      select: { id: true },
    });
    if (!defaultWorkspace) return;
    await client.workspaceMember.upsert({
      where: {
        workspaceId_userId: {
          workspaceId: 'workspace-default',
          userId,
        },
      },
      update: upgradeExisting ? { role, updatedAt: now } : {},
      create: {
        workspaceId: 'workspace-default',
        userId,
        role,
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  async recordLegalConsent(
    userId: string,
    version: string,
    acceptedAt = new Date(),
  ): Promise<AuthUserResponse> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        legalConsentVersion: version,
        legalConsentAcceptedAt: acceptedAt,
        updatedAt: acceptedAt,
      },
    });
    const updated = await this.findUserById(userId);
    if (!updated) throw new Error('Updated user is unavailable');
    return updated;
  }

  async markEmailVerified(
    userId: string,
    verifiedAt = new Date(),
  ): Promise<AuthUserResponse> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        emailVerifiedAt: verifiedAt,
        updatedAt: verifiedAt,
      },
    });
    const updated = await this.findUserById(userId);
    if (!updated) throw new Error('Updated user is unavailable');
    return updated;
  }

  async createEmailVerificationChallenge(input: {
    userId: string;
    email: string;
    codeHash: string;
    expiresAt: Date;
  }) {
    const now = new Date();
    await this.prisma.authChallenge.updateMany({
      where: {
        flow: 'email-verification',
        userId: input.userId,
        usedAt: null,
      },
      data: { usedAt: now },
    });
    return this.prisma.authChallenge.create({
      data: {
        id: `ev_${randomBytes(12).toString('base64url')}`,
        flow: 'email-verification',
        challenge: input.codeHash,
        userId: input.userId,
        expiresAt: input.expiresAt,
        metadata: { email: input.email },
        createdAt: now,
      },
    });
  }

  async findLatestEmailVerificationChallenge(userId: string) {
    return this.prisma.authChallenge.findFirst({
      where: {
        flow: 'email-verification',
        userId,
        usedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async incrementEmailVerificationAttempts(id: string, maxAttempts = 5) {
    const updated = await this.prisma.authChallenge.updateMany({
      where: { id, usedAt: null, attemptCount: { lt: maxAttempts } },
      data: { attemptCount: { increment: 1 } },
    });
    if (updated.count === 1) {
      await this.prisma.authChallenge.updateMany({
        where: { id, usedAt: null, attemptCount: { gte: maxAttempts } },
        data: { usedAt: new Date() },
      });
    }
  }

  async consumeEmailVerificationChallenge(id: string, maxAttempts = 5) {
    const updated = await this.prisma.authChallenge.updateMany({
      where: {
        id,
        usedAt: null,
        expiresAt: { gt: new Date() },
        attemptCount: { lt: maxAttempts },
      },
      data: { usedAt: new Date() },
    });
    return updated.count === 1;
  }

  async revokeShareAccessSessionsForEmail(email: string) {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    if (typeof this.prisma.shareAccessSession?.deleteMany === 'function') {
      await this.prisma.shareAccessSession.deleteMany({
        where: {
          identityType: 'ica',
          email: normalizedEmail,
        },
      });
    }
  }

  async createPasswordReset(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }) {
    await this.query(
      `
        update auth_password_resets
        set used_at = coalesce(used_at, now())
        where user_id = $1 and used_at is null
      `,
      [input.userId],
    );

    await this.query(
      `
        insert into auth_password_resets (
          token_hash,
          user_id,
          expires_at,
          created_at
        )
        values ($1, $2, $3, now())
      `,
      [input.tokenHash, input.userId, input.expiresAt],
    );
  }

  async findPasswordResetByTokenHash(
    tokenHash: string,
  ): Promise<StoredPasswordReset | null> {
    const result = await this.query<PasswordResetRow>(
      `
        select
          r.token_hash,
          r.expires_at,
          r.used_at,
          r.attempt_count,
          r.created_at as reset_created_at,
          u.id as user_id,
          u.email,
          u.display_name,
          u.role,
          u.email_verified_at,
          u.legal_consent_version,
          u.legal_consent_accepted_at,
          u.created_at as user_created_at,
          m.avatar_url,
          m.locale,
          m.theme,
          m.timezone
        from auth_password_resets r
        join users u on u.id = r.user_id
        left join user_meta m on m.user_id = u.id
        where r.token_hash = $1
        limit 1
      `,
      [tokenHash],
    );
    return result.rows[0]
      ? this.mapper.mapPasswordResetRow(result.rows[0])
      : null;
  }

  async findLatestPasswordResetForUser(
    userId: string,
  ): Promise<StoredPasswordReset | null> {
    const result = await this.query<PasswordResetRow>(
      `
        select
          r.token_hash,
          r.expires_at,
          r.used_at,
          r.attempt_count,
          r.created_at as reset_created_at,
          u.id as user_id,
          u.email,
          u.display_name,
          u.role,
          u.email_verified_at,
          u.legal_consent_version,
          u.legal_consent_accepted_at,
          u.created_at as user_created_at,
          m.avatar_url,
          m.locale,
          m.theme,
          m.timezone
        from auth_password_resets r
        join users u on u.id = r.user_id
        left join user_meta m on m.user_id = u.id
        where r.user_id = $1
          and r.used_at is null
        order by r.created_at desc
        limit 1
      `,
      [userId],
    );
    return result.rows[0]
      ? this.mapper.mapPasswordResetRow(result.rows[0])
      : null;
  }

  async incrementPasswordResetAttempts(tokenHash: string, maxAttempts = 5) {
    const result = await this.query<{
      attempt_count: number | string;
    }>(
      `
        update auth_password_resets
        set attempt_count = attempt_count + 1,
            used_at = case when attempt_count + 1 >= $2 then coalesce(used_at, now()) else used_at end
        where token_hash = $1 and used_at is null and attempt_count < $2
        returning attempt_count
      `,
      [tokenHash, maxAttempts],
    );
    return Number(result.rows[0]?.attempt_count ?? 0);
  }

  async consumePasswordReset(tokenHash: string, maxAttempts = 5) {
    const result = await this.query<{ token_hash: string }>(
      `
        update auth_password_resets
        set used_at = now()
        where token_hash = $1
          and used_at is null
          and expires_at > now()
          and attempt_count < $2
        returning token_hash
      `,
      [tokenHash, maxAttempts],
    );
    return result.rows.length === 1;
  }

  async markPasswordResetUsed(tokenHash: string) {
    await this.query(
      `
        update auth_password_resets
        set used_at = coalesce(used_at, now())
        where token_hash = $1
      `,
      [tokenHash],
    );
  }

  async updateUserPassword(userId: string, passwordHash: string) {
    const now = new Date();
    const user = await this.prisma.$transaction(async (tx) => {
      const targetUser = await tx.user.findUnique({ where: { id: userId } });
      if (!targetUser) return null;
      const identity = await tx.userIdentity.findFirst({
        where: { provider: localIdentityProvider, userId },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      });
      if (identity) {
        await tx.userIdentity.update({
          where: { id: identity.id },
          data: { passwordHash, updatedAt: now },
        });
      } else {
        await tx.userIdentity.upsert({
          where: {
            provider_providerSubject: {
              provider: localIdentityProvider,
              providerSubject: targetUser.email,
            },
          },
          update: {
            passwordHash,
            updatedAt: now,
            userId,
          },
          create: {
            id: `identity_${randomBytes(12).toString('base64url')}`,
            userId,
            provider: localIdentityProvider,
            providerSubject: targetUser.email,
            passwordHash,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      await tx.user.update({
        where: { id: userId },
        data: { updatedAt: now },
      });
      return tx.user.findUnique({
        where: { id: userId },
        include: { meta: true },
      });
    });
    if (!user) throw new Error('Updated password user is unavailable');
    return this.mapper.mapPrismaUserWithPassword(user, passwordHash);
  }

  async createOAuthState(input: {
    state: string;
    flow: StoredOAuthState['flow'];
    shareToken?: string | null;
    userId?: string | null;
    sessionTokenHash?: string | null;
    purpose?: string | null;
    codeVerifier: string;
    redirectUri: string;
    providerSnapshot: OAuthProviderSnapshot;
    expiresAt: string;
  }) {
    const row = await this.prisma.authOAuthState.create({
      data: {
        state: input.state,
        flow: input.flow,
        shareToken: input.shareToken ?? null,
        userId: input.userId ?? null,
        sessionTokenHash: input.sessionTokenHash ?? null,
        purpose: input.purpose ?? null,
        codeVerifier: encryptSecretValue(
          input.codeVerifier,
          this.getSecretKey(),
          'oauth.codeVerifier',
        ),
        redirectUri: input.redirectUri,
        providerSnapshot: input.providerSnapshot,
        expiresAt: new Date(input.expiresAt),
      },
    });
    const mapped = this.mapper.mapPrismaOAuthState(row);
    return {
      ...mapped,
      codeVerifier: decryptSecretValue(
        mapped.codeVerifier,
        this.getSecretKey(),
        'oauth.codeVerifier',
      ),
    };
  }

  async findOAuthState(state: string) {
    const row = await this.prisma.authOAuthState.findUnique({
      where: { state },
    });
    if (!row) return null;
    const mapped = this.mapper.mapPrismaOAuthState(row);
    return {
      ...mapped,
      codeVerifier: decryptSecretValue(
        mapped.codeVerifier,
        this.getSecretKey(),
        'oauth.codeVerifier',
      ),
    };
  }

  async markOAuthStateUsed(state: string) {
    const updated = await this.prisma.authOAuthState.updateMany({
      where: { state, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    return updated.count === 1;
  }

  async createOAuthExchangeCode(input: {
    codeHash: string;
    userId: string;
    flow?: StoredOAuthExchangeCode['flow'];
    sessionTokenHash?: string | null;
    purpose?: string | null;
    expiresAt: string;
  }) {
    const row = await this.prisma.authOAuthExchangeCode.create({
      data: {
        codeHash: input.codeHash,
        userId: input.userId,
        flow: input.flow ?? 'login',
        sessionTokenHash: input.sessionTokenHash ?? null,
        purpose: input.purpose ?? null,
        expiresAt: new Date(input.expiresAt),
      },
    });
    return this.mapper.mapPrismaOAuthExchangeCode(row);
  }

  async consumeOAuthLoginExchangeCode(
    codeHash: string,
    browserBindingHash: string,
    session: { tokenHash: string; expiresAt: string },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const consumed = await tx.authOAuthExchangeCode.updateMany({
        where: {
          codeHash,
          flow: 'login',
          sessionTokenHash: browserBindingHash,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) return null;
      const row = await tx.authOAuthExchangeCode.findUnique({
        where: { codeHash },
      });
      if (!row) throw new Error('OAuth exchange code disappeared');
      await tx.authSession.create({
        data: {
          tokenHash: session.tokenHash,
          userId: row.userId,
          expiresAt: new Date(session.expiresAt),
        },
      });
      return this.mapper.mapPrismaOAuthExchangeCode(row);
    });
  }

  async consumeOAuthStepUpExchangeCode(input: {
    codeHash: string;
    userId: string;
    sessionTokenHash: string;
    stepUpTokenHash: string;
    stepUpExpiresAt: string;
    purpose?: PasskeyStepUpPurpose;
  }) {
    const expectedPurpose = input.purpose ?? 'manage-authenticators';
    return this.prisma.$transaction(async (tx) => {
      const code = await tx.authOAuthExchangeCode.findUnique({
        where: { codeHash: input.codeHash },
      });
      if (
        !code ||
        code.flow !== 'step-up' ||
        code.userId !== input.userId ||
        code.sessionTokenHash !== input.sessionTokenHash ||
        code.purpose !== expectedPurpose ||
        code.usedAt ||
        code.expiresAt.getTime() <= Date.now()
      ) {
        return false;
      }
      const consumed = await tx.authOAuthExchangeCode.updateMany({
        where: { codeHash: input.codeHash, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) return false;
      await tx.authStepUpToken.create({
        data: {
          tokenHash: input.stepUpTokenHash,
          userId: input.userId,
          sessionTokenHash: input.sessionTokenHash,
          method: 'oauth',
          purpose: expectedPurpose,
          expiresAt: new Date(input.stepUpExpiresAt),
        },
      });
      return true;
    });
  }

  private async migrateLegacyAuthUsers() {
    if (this.isSqlite()) return;
    await this.query(`
      do $$
      begin
        if to_regclass('public.auth_users') is not null then
          insert into users (
            id,
            email,
            display_name,
            role,
            created_at,
            updated_at
          )
          select
            id,
            email,
            display_name,
            'user',
            created_at,
            updated_at
          from auth_users
          on conflict (id) do nothing;

          insert into user_meta (
            user_id,
            created_at,
            updated_at
          )
          select
            id,
            created_at,
            updated_at
          from auth_users
          on conflict (user_id) do nothing;

          insert into user_identities (
            id,
            user_id,
            provider,
            provider_subject,
            password_hash,
            created_at,
            updated_at
          )
          select
            'identity_' || id,
            id,
            'local',
            email,
            password_hash,
            created_at,
            updated_at
          from auth_users
          on conflict (provider, provider_subject) do nothing;
        end if;
      end $$;
    `);
  }

  private async query<T>(
    sql: string,
    values: unknown[] = [],
  ): Promise<{ rows: T[] }> {
    const query = this.toPrismaSql(sql, values);
    const returnsRows =
      /^\s*(select|with|insert\b[\s\S]*\breturning\b|update\b[\s\S]*\breturning\b)/i.test(
        sql,
      );
    if (returnsRows) {
      const rows = await this.prisma.$queryRawUnsafe<T[]>(
        query.sql,
        ...query.values,
      );
      return { rows };
    }
    await this.prisma.$executeRawUnsafe(query.sql, ...query.values);
    return { rows: [] };
  }

  private toPrismaSql(sql: string, values: unknown[]) {
    if (!this.isSqlite()) {
      return {
        sql,
        values,
      };
    }

    const sqliteValues: unknown[] = [];
    const sqliteSql = sql
      .replace(/::jsonb/g, '')
      .replace(/::text/g, '')
      .replace(/\bnow\(\)/gi, "strftime('%Y-%m-%dT%H:%M:%fZ','now')")
      .replace(/\$(\d+)/g, (_match, index: string) => {
        sqliteValues.push(values[Number(index) - 1]);
        return '?';
      });

    return {
      sql: sqliteSql,
      values: sqliteValues,
    };
  }

  private isSqlite() {
    return typeof this.prisma.isSqlite === 'function' && this.prisma.isSqlite();
  }

  private isUniqueConflict(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    );
  }
}
