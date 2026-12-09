import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'crypto';
import type { Request } from 'express';
import { MailService } from '../../admin/mail/mail.service';
import {
  detectLoginAnomaly,
  formatFriendlyDeviceLabel,
  resolveGeoLocationFromHeaders,
  type MailAuthMethod,
} from '../../admin/mail/mail-templates';
import { BootstrapStateService } from '../../admin/setup/bootstrap-state.service';
import { extractStrictBearerToken } from '../../../common/security/bearer-token';
import {
  isPlatformAdminRole,
  normalizePlatformRole,
} from '../../../common/security/permission-policy';
import type { PasskeyStepUpPurpose } from './passkey.repository';
import {
  AUTH_UNAUTHORIZED_CODES,
  createAuthUnauthorizedError,
} from '../../../common/security/auth-unauthorized-error';
import { SettingsService } from '../../admin/settings/settings.service';
import type {
  OAuthSettings,
  PasskeySettings,
  SetupAdminDto,
} from '../../admin/settings/settings.dto';
import {
  AcceptLegalConsentDto,
  AuthSessionResponse,
  AuthSettings,
  AuthSettingsResponse,
  AuthUserResponse,
  CURRENT_LEGAL_CONSENT_VERSION,
  EmailVerificationConfirmDto,
  EmailVerificationRequestDto,
  EmailVerificationRequestResponse,
  LoginDto,
  OAuthExchangeDto,
  OAuthExchangeResponse,
  OAuthFrontendCallbackResponse,
  OAuthStartResponse,
  PasswordResetConfirmDto,
  PasswordResetConfirmResponse,
  PasswordResetRequestDto,
  PasswordResetRequestResponse,
  PasswordResetVerifyDto,
  PasswordResetVerifyResponse,
  RegisterDto,
  UpdateAuthSettingsDto,
  UpdateCurrentUserDto,
} from './auth.dto';
import { AuthRepository, StoredAuthUser } from './auth.repository';
import {
  createOAuthProviderAdapter,
  createOAuthRequestState,
  type OAuthProviderSnapshot,
} from '../../../extensions/oauth/oauth-provider-adapters';
import { AuthAuditService, type AuthAuditMethod } from './auth-audit.service';
import {
  hashPassword,
  needsPasswordRehash,
  verifyPasswordHash,
} from './password-security';
import { PasskeyOAuthStepUpExchangeDto } from './passkey.dto';
import { getOAuthIdentityProvider } from '../../../extensions/oauth/oauth-provider-identity';
import { validateAuthMethodConfiguration } from './auth-settings-policy';
import {
  assertOAuthCallbackTarget,
  assertOAuthUserPolicy,
  createOAuthProviderSnapshot,
  oauthProviderSnapshotMatchesSettings,
  requireOAuthFlowToken,
} from './oauth-flow-policy';

const sessionTtlMs = 7 * 24 * 60 * 60 * 1000;
const resetTtlMs = 15 * 60 * 1000;
const resetTtlMinutes = resetTtlMs / 60 / 1000;
const resetCodeLength = 6;
const resetCodeMaxAttempts = 5;
const resetCodeAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const oauthStateTtlMs = 10 * 60 * 1000;
const oauthExchangeTtlMs = 2 * 60 * 1000;
const invalidCredentialsCode = 'AUTH_INVALID_CREDENTIALS';
const setupAdminEmailOccupiedCode = 'SETUP_ADMIN_EMAIL_OCCUPIED';
const invalidCredentialsPasswordHash = `scrypt$N=32768,r=8,p=1$icedr-auth-invalid-salt$${'A'.repeat(86)}`;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly authRepository: AuthRepository,
    private readonly settingsService: SettingsService,
    private readonly config: ConfigService,
    private readonly mailService: MailService,
    private readonly authAuditService: AuthAuditService,
    private readonly bootstrapState: BootstrapStateService,
  ) {}

  async getSettings(): Promise<AuthSettingsResponse> {
    await this.bootstrapState.requireCompleted();
    const settings = await this.authRepository.getSettings();
    return this.withConfigState(settings);
  }

  async updateSettings(
    dto: UpdateAuthSettingsDto,
    authorization?: string,
  ): Promise<AuthSettingsResponse> {
    const admin = await this.requireAdminSession(authorization);
    return this.persistAuthSettings(dto, admin.user.id);
  }

  async updateSettingsForSetup(
    dto: UpdateAuthSettingsDto,
  ): Promise<AuthSettingsResponse> {
    if (await this.settingsService.bootstrapCompleted()) {
      throw new ForbiddenException('Setup has already been completed');
    }
    await this.validateSettingsForSetup(dto);
    return this.persistAuthSettings(dto);
  }

  async validateSettings(
    dto: UpdateAuthSettingsDto,
    candidates: {
      oauth?: OAuthSettings;
      passkey?: PasskeySettings;
    } = {},
  ) {
    return this.prepareAuthSettings(dto, candidates);
  }

  async validateSettingsForSetup(
    dto: UpdateAuthSettingsDto,
    candidates: {
      oauth?: OAuthSettings;
      passkey?: PasskeySettings;
    } = {},
  ) {
    if (await this.settingsService.bootstrapCompleted()) {
      throw new ForbiddenException('Setup has already been completed');
    }
    const settings = await this.prepareAuthSettings(dto, candidates);
    if (!settings.localEnabled)
      throw new BadRequestException({
        code: 'AUTH_LAST_LOGIN_METHOD',
        message:
          'Keep password login enabled until the administrator has enrolled another login method',
      });
  }

  private async persistAuthSettings(
    dto: UpdateAuthSettingsDto,
    actorUserId?: string,
  ): Promise<AuthSettingsResponse> {
    const next = await this.prepareAuthSettings(dto);
    return this.withConfigState(
      await this.authRepository.updateSettings(next, actorUserId),
    );
  }

  private async prepareAuthSettings(
    dto: UpdateAuthSettingsDto,
    candidates: {
      oauth?: OAuthSettings;
      passkey?: PasskeySettings;
    } = {},
  ) {
    const current = await this.authRepository.getSettings();
    const next: AuthSettings = {
      ...current,
      ...dto,
      updatedAt: new Date().toISOString(),
    };
    await validateAuthMethodConfiguration(
      next,
      this.settingsService,
      candidates,
    );
    return next;
  }

  async register(
    dto: RegisterDto,
    request?: Request,
  ): Promise<AuthSessionResponse> {
    const settings = await this.assertLocalAuthEnabled();
    if (!settings.localSignupEnabled) {
      throw new ForbiddenException({
        code: 'AUTH_LOCAL_SIGNUP_DISABLED',
        message: 'Public local registration is disabled',
      });
    }
    const consentVersion = dto.legalConsentVersion?.trim();
    if (consentVersion !== CURRENT_LEGAL_CONSENT_VERSION) {
      throw new BadRequestException({
        code: 'AUTH_LEGAL_CONSENT_REQUIRED',
        message: 'Current user agreement and privacy policy must be accepted',
      });
    }
    await this.assertAuthRateLimit({
      action: 'auth-register',
      scope: this.requestIp(request),
      limit: 10,
      windowSeconds: 300,
    });
    const email = this.normalizeEmail(dto.email);
    const displayName = dto.displayName.trim();
    if (!displayName) throw new BadRequestException('Display name is required');

    const existing = await this.findAnyUserByEmail(email);
    if (existing) throw new ConflictException('Email is already registered');

    const now = new Date();
    const user = await this.authRepository.createUser({
      email,
      displayName,
      passwordHash: await this.hashPassword(dto.password),
      role: 'user',
      emailVerifiedAt: null,
      legalConsentVersion: consentVersion,
      legalConsentAcceptedAt: now,
    });
    const session = await this.createSession(user);
    await this.recordAuthAudit('auth.registered', session.user, {
      metadata: { legalConsentVersion: consentVersion },
      method: 'local',
      request,
    });
    await this.notifyRegistrationWelcome(session.user);
    return session;
  }

  async createSetupAdmin(
    dto: SetupAdminDto | RegisterDto,
    request?: Request,
  ): Promise<AuthSessionResponse> {
    const email = this.normalizeEmail(dto.email);
    const displayName = dto.displayName.trim();
    if (!displayName) throw new BadRequestException('Display name is required');
    const now = new Date();
    const existing = await this.resolveSetupAdmin(email);
    const user = existing
      ? await this.promoteExistingSetupAdmin(
          existing,
          dto.password,
          displayName,
          now,
        )
      : await this.authRepository.createUser({
          email,
          displayName,
          passwordHash: await this.hashPassword(dto.password),
          role: 'owner',
          emailVerifiedAt: now,
          legalConsentVersion: CURRENT_LEGAL_CONSENT_VERSION,
          legalConsentAcceptedAt: now,
        });
    const session = await this.createSession(user);
    await this.recordAuthAudit('auth.registered', session.user, {
      metadata: { legalConsentVersion: CURRENT_LEGAL_CONSENT_VERSION },
      method: 'setup',
      request,
    });
    return session;
  }

  async validateSetupAdmin(dto: SetupAdminDto | RegisterDto) {
    const email = this.normalizeEmail(dto.email);
    const displayName = dto.displayName.trim();
    if (!displayName) throw new BadRequestException('Display name is required');
    const existing = await this.resolveSetupAdmin(email);
    if (
      existing &&
      !(await this.verifyPassword(dto.password, existing.passwordHash))
    ) {
      throw new UnauthorizedException(
        'Existing administrator password does not match',
      );
    }
  }

  async login(dto: LoginDto, request?: Request): Promise<AuthSessionResponse> {
    await this.assertLocalAuthEnabled();
    const email = this.normalizeEmail(dto.email);
    await this.assertAuthRateLimit({
      action: 'auth-login-ip',
      scope: this.requestIp(request),
      limit: 20,
      windowSeconds: 60,
    });
    await this.assertAuthRateLimit({
      action: 'auth-login-email',
      scope: email,
      limit: 10,
      windowSeconds: 300,
    });
    const user = await this.authRepository.findUserByEmail(email);

    if (!user) {
      await this.verifyPassword(dto.password, invalidCredentialsPasswordHash);
      await this.authAuditService.record('auth.login_failed', null, {
        method: 'local',
        result: 'failure',
        request,
        metadata: { stage: 'credentials' },
      });
      throw this.invalidCredentialsException();
    }

    if (!(await this.verifyPassword(dto.password, user.passwordHash))) {
      await this.authAuditService.record('auth.login_failed', user, {
        method: 'local',
        result: 'failure',
        request,
        metadata: { stage: 'credentials' },
      });
      throw this.invalidCredentialsException();
    }

    if (
      needsPasswordRehash(user.passwordHash) &&
      typeof this.authRepository.updateUserPassword === 'function'
    ) {
      try {
        const upgradedHash = await this.hashPassword(dto.password);
        await this.authRepository.updateUserPassword(user.id, upgradedHash);
      } catch (error) {
        this.logger.warn(
          `Password hash upgrade skipped: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      }
    }

    const session = await this.createSession(user);
    const previousLogin = await this.readPreviousLogin(session.user.id);
    await this.recordAuthAudit('auth.login', session.user, {
      method: 'local',
      request,
    });
    await this.notifyLogin(session.user, request, 'local', previousLogin);
    return session;
  }

  async logout(authorization?: string) {
    const token = this.extractBearerToken(authorization);
    if (token) {
      const tokenHash = this.hashToken(token);
      let sessionEmail: string | null = null;
      let sessionUserId: string | null = null;
      if (typeof this.authRepository.findSessionByTokenHash === 'function') {
        try {
          const existing =
            await this.authRepository.findSessionByTokenHash(tokenHash);
          sessionEmail = existing?.user.email ?? null;
          sessionUserId = existing?.user.id ?? null;
        } catch {
          sessionEmail = null;
          sessionUserId = null;
        }
      }
      await this.authRepository.deleteSessionByTokenHash(tokenHash);
      if (
        sessionUserId &&
        typeof this.authRepository.revokeEphemeralUserAccessArtifacts ===
          'function'
      ) {
        await this.authRepository
          .revokeEphemeralUserAccessArtifacts(sessionUserId)
          .catch(() => undefined);
      }
      if (
        sessionEmail &&
        typeof this.authRepository.revokeShareAccessSessionsForEmail ===
          'function'
      ) {
        await this.authRepository
          .revokeShareAccessSessionsForEmail(sessionEmail)
          .catch(() => undefined);
      }
    }
    return { ok: true };
  }

  async getCurrentUser(authorization?: string): Promise<AuthUserResponse> {
    return (await this.requireSession(authorization)).user;
  }

  async updateCurrentUser(
    dto: UpdateCurrentUserDto,
    authorization?: string,
  ): Promise<AuthUserResponse> {
    const session = await this.requireSession(authorization);
    const displayName = dto.displayName?.trim();
    if (dto.displayName !== undefined && !displayName) {
      throw new BadRequestException('Display name is required');
    }

    return this.authRepository.updateUserProfile(session.user.id, {
      avatarUrl:
        dto.avatarUrl === undefined
          ? undefined
          : this.validateAvatarUrl(dto.avatarUrl),
      displayName,
      locale: this.normalizeNullableString(dto.locale),
      theme: this.normalizeNullableString(dto.theme),
      timezone: this.normalizeNullableString(dto.timezone),
    });
  }

  async requireAdminSession(authorization?: string) {
    const session = await this.requireSession(authorization);
    if (session.user.role !== 'admin' && session.user.role !== 'owner') {
      throw new ForbiddenException('Administrator access is required');
    }
    return session;
  }

  async acceptLegalConsent(
    dto: AcceptLegalConsentDto,
    authorization?: string,
    request?: Request,
  ): Promise<AuthUserResponse> {
    const session = await this.requireSession(authorization);
    const version = dto.version.trim();
    if (version !== CURRENT_LEGAL_CONSENT_VERSION) {
      throw new BadRequestException({
        code: 'AUTH_LEGAL_CONSENT_VERSION_INVALID',
        message:
          'Provided legal consent version does not match the current policy',
      });
    }
    const updated = await this.authRepository.recordLegalConsent(
      session.user.id,
      version,
      new Date(),
    );
    await this.authAuditService.recordSuccess(
      'auth.legal_consent_accepted',
      updated,
      {
        metadata: { legalConsentVersion: version },
        method: 'local',
        request,
      },
    );
    return this.toUserResponse(updated);
  }

  async requestEmailVerification(
    dto: EmailVerificationRequestDto,
    authorization?: string,
    request?: Request,
  ): Promise<EmailVerificationRequestResponse> {
    const session = await this.requireSession(authorization);
    if (session.user.emailVerified) {
      return {
        alreadyVerified: true,
        configured: true,
        delivery: 'email',
        expiresAt: new Date().toISOString(),
      };
    }
    await this.assertMailConfiguredForAuth();
    await this.assertAuthRateLimit({
      action: 'auth-email-verify-request-ip',
      scope: this.requestIp(request),
      limit: 10,
      windowSeconds: 300,
    });
    await this.assertAuthRateLimit({
      action: 'auth-email-verify-request-user',
      scope: session.user.id,
      limit: 5,
      windowSeconds: 300,
    });
    const code = this.createPasswordResetCode();
    const expiresAtDate = new Date(Date.now() + resetTtlMs);
    const expiresAt = expiresAtDate.toISOString();
    await this.authRepository.createEmailVerificationChallenge({
      userId: session.user.id,
      email: session.user.email,
      codeHash: this.hashEmailVerificationCode(session.user.id, code),
      expiresAt: expiresAtDate,
    });
    await this.mailService.sendEmailVerificationCode({
      email: session.user.email,
      code,
      expiresAt,
      expiresInMinutes: resetTtlMinutes,
      locale: this.resolvePasswordResetLocale(session.user.locale, dto.locale),
      ipAddress: this.requestIp(request),
      deviceName: request?.get('user-agent')?.trim() || undefined,
    });
    return {
      configured: true,
      delivery: 'email',
      expiresAt,
    };
  }

  async confirmEmailVerification(
    dto: EmailVerificationConfirmDto,
    authorization?: string,
    request?: Request,
  ): Promise<AuthUserResponse> {
    const session = await this.requireSession(authorization);
    if (session.user.emailVerified) {
      return this.toUserResponse(session.user);
    }
    await this.assertAuthRateLimit({
      action: 'auth-email-verify-confirm-ip',
      scope: this.requestIp(request),
      limit: 15,
      windowSeconds: 300,
    });
    await this.assertAuthRateLimit({
      action: 'auth-email-verify-confirm-user',
      scope: session.user.id,
      limit: 10,
      windowSeconds: 300,
    });
    const challenge =
      await this.authRepository.findLatestEmailVerificationChallenge(
        session.user.id,
      );
    if (
      !challenge ||
      challenge.usedAt ||
      challenge.expiresAt.getTime() < Date.now() ||
      challenge.attemptCount >= resetCodeMaxAttempts
    ) {
      throw new UnauthorizedException({
        code: 'AUTH_EMAIL_VERIFICATION_CODE_INVALID',
        message: 'Email verification code is invalid or expired',
      });
    }
    const expectedHash = this.hashEmailVerificationCode(
      session.user.id,
      this.normalizePasswordResetCode(dto.code),
    );
    if (!this.tokenHashesEqual(expectedHash, challenge.challenge)) {
      await this.authRepository.incrementEmailVerificationAttempts(
        challenge.id,
        resetCodeMaxAttempts,
      );
      throw new UnauthorizedException({
        code: 'AUTH_EMAIL_VERIFICATION_CODE_INVALID',
        message: 'Email verification code is invalid or expired',
      });
    }
    const consumed =
      await this.authRepository.consumeEmailVerificationChallenge(
        challenge.id,
        resetCodeMaxAttempts,
      );
    if (!consumed) {
      throw new UnauthorizedException({
        code: 'AUTH_EMAIL_VERIFICATION_CODE_INVALID',
        message: 'Email verification code is invalid or expired',
      });
    }
    const verifiedUser = await this.authRepository.markEmailVerified(
      session.user.id,
      new Date(),
    );
    await this.authAuditService.recordSuccess(
      'auth.email_verified',
      verifiedUser,
      { method: 'local', request },
    );
    await this.notifyUserEvent(verifiedUser, 'email-verified');
    return this.toUserResponse(verifiedUser);
  }

  async requestPasswordReset(
    dto: PasswordResetRequestDto,
    request?: Request,
  ): Promise<PasswordResetRequestResponse> {
    await this.assertLocalAuthEnabled();
    await this.assertMailConfiguredForAuth();
    const email = this.normalizeEmail(dto.email);
    await this.assertAuthRateLimit({
      action: 'auth-password-reset-request-ip',
      scope: this.requestIp(request),
      limit: 10,
      windowSeconds: 300,
    });
    await this.assertAuthRateLimit({
      action: 'auth-password-reset-request-email',
      scope: email,
      limit: 5,
      windowSeconds: 300,
    });
    const expiresAt = new Date(Date.now() + resetTtlMs).toISOString();
    const user = await this.authRepository.findUserByEmail(email);

    if (user) {
      const code = this.createPasswordResetCode();
      await this.authRepository.createPasswordReset({
        tokenHash: this.hashPasswordResetCode(user.id, code),
        userId: user.id,
        expiresAt,
      });
      void Promise.resolve(
        this.mailService.sendPasswordReset({
          email,
          code,
          expiresAt,
          expiresInMinutes: resetTtlMinutes,
          locale: this.resolvePasswordResetLocale(user.locale, dto.locale),
          ipAddress: this.requestIp(request),
          deviceName: request?.get('user-agent')?.trim() || undefined,
        }),
      ).catch((error: unknown) => {
        this.logger.warn(
          `Password reset mail failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      });
    }

    return {
      configured: true,
      delivery: 'email',
      expiresAt,
    };
  }

  async confirmPasswordReset(
    dto: PasswordResetConfirmDto,
    request?: Request,
  ): Promise<PasswordResetConfirmResponse> {
    await this.assertLocalAuthEnabled();
    const email = this.normalizeEmail(dto.email);
    await this.assertAuthRateLimit({
      action: 'auth-password-reset-verify-ip',
      scope: this.requestIp(request),
      limit: 15,
      windowSeconds: 300,
    });
    await this.assertAuthRateLimit({
      action: 'auth-password-reset-verify-email',
      scope: email,
      limit: 10,
      windowSeconds: 300,
    });
    const reset = await this.validatePasswordResetCode(dto);
    if (typeof this.authRepository.consumePasswordReset === 'function') {
      const consumed = await this.authRepository.consumePasswordReset(
        reset.tokenHash,
        resetCodeMaxAttempts,
      );
      if (!consumed) {
        throw this.invalidPasswordResetCodeException();
      }
    } else {
      await this.authRepository.markPasswordResetUsed(reset.tokenHash);
    }

    const updatedUser = await this.authRepository.updateUserPassword(
      reset.user.id,
      await this.hashPassword(dto.password),
    );
    await this.authRepository.deleteSessionsForUser(updatedUser.id);
    if (
      typeof this.authRepository.revokeShareAccessSessionsForEmail ===
      'function'
    ) {
      await this.authRepository
        .revokeShareAccessSessionsForEmail(updatedUser.email)
        .catch(() => undefined);
    }
    const session = await this.createSession(updatedUser);
    await this.recordAuthAudit('auth.password_reset_completed', session.user, {
      method: 'local',
      request,
    });
    await this.notifySecurityEvent(session.user, 'password-changed', request);
    return session;
  }

  async verifyPasswordReset(
    dto: PasswordResetVerifyDto,
    request?: Request,
  ): Promise<PasswordResetVerifyResponse> {
    await this.assertLocalAuthEnabled();
    const email = this.normalizeEmail(dto.email);
    await this.assertAuthRateLimit({
      action: 'auth-password-reset-verify-ip',
      scope: this.requestIp(request),
      limit: 15,
      windowSeconds: 300,
    });
    await this.assertAuthRateLimit({
      action: 'auth-password-reset-verify-email',
      scope: email,
      limit: 10,
      windowSeconds: 300,
    });
    const reset = await this.validatePasswordResetCode(dto);
    return {
      verified: true,
      expiresAt: reset.expiresAt,
    };
  }

  async startOAuthLogin(
    providerId?: string,
    flowToken?: string,
    request?: Request,
  ): Promise<OAuthStartResponse> {
    await this.bootstrapState.requireCompleted();
    await this.assertAuthRateLimit({
      action: 'auth-oauth-start',
      scope: this.requestIp(request),
      limit: 30,
      windowSeconds: 60,
    });
    const settings = await this.authRepository.getSettings();
    if (!settings.oauthEnabled) {
      throw new ForbiddenException('OAuth login is disabled');
    }
    return this.createOAuthStart(providerId, {
      flow: 'login',
      userId: null,
      sessionTokenHash: this.hashToken(requireOAuthFlowToken(flowToken)),
      purpose: null,
    });
  }

  async startOAuthStepUp(
    providerId?: string,
    authorization?: string,
    flowToken?: string,
    request?: Request,
    purpose: PasskeyStepUpPurpose = 'manage-authenticators',
  ): Promise<OAuthStartResponse> {
    const session = await this.requireSession(authorization);
    await this.assertAuthRateLimit({
      action: 'auth-oauth-stepup-start',
      scope: `${session.user.id}:${this.requestIp(request)}`,
      limit: 20,
      windowSeconds: 60,
    });
    const settings = await this.authRepository.getSettings();
    if (!settings.oauthEnabled) {
      throw new ForbiddenException('OAuth login is disabled');
    }
    const linked = await this.authRepository.listOAuthIdentityProviders(
      session.user.id,
    );
    const providers = await this.settingsService.getOAuthProviderSettings();
    const provider = providers.find(
      (item) =>
        (!providerId || item.id === providerId) &&
        item.providerProfile === 'oidc' &&
        this.settingsService.oauthConfigured(item) &&
        linked.includes(getOAuthIdentityProvider(item)),
    );
    if (!provider)
      throw new ForbiddenException({
        code: 'AUTH_REAUTH_METHOD_UNAVAILABLE',
        message: 'No linked OIDC provider is available for reauthentication',
      });
    const browserFlowHash = flowToken
      ? this.hashToken(requireOAuthFlowToken(flowToken))
      : undefined;
    return this.createOAuthStart(provider.id, {
      flow: 'step-up',
      userId: session.user.id,
      sessionTokenHash: session.tokenHash,
      browserFlowHash,
      purpose,
    });
  }

  async handleOAuthCallback(
    currentUrl: string,
    browserFlow?: { flowToken?: string },
    request?: Request,
  ) {
    await this.bootstrapState.requireCompleted();
    await this.assertAuthRateLimit({
      action: 'auth-oauth-callback',
      scope: this.requestIp(request),
      limit: 30,
      windowSeconds: 60,
    });
    if (!(await this.authRepository.getSettings()).oauthEnabled) {
      throw new ForbiddenException('OAuth login is disabled');
    }
    let url: URL;
    try {
      url = new URL(currentUrl);
    } catch {
      throw new BadRequestException('OAuth callback URL is invalid');
    }
    const stateValues = url.searchParams.getAll('state');
    if (stateValues.length !== 1 || !stateValues[0]) {
      throw new UnauthorizedException('OAuth state is required');
    }
    if (url.searchParams.getAll('code').length > 1) {
      throw new BadRequestException('OAuth callback contains duplicate code');
    }
    const state = stateValues[0];
    const storedState = await this.authRepository.findOAuthState(state);
    if (
      !storedState ||
      storedState.usedAt ||
      new Date(storedState.expiresAt).getTime() < Date.now()
    ) {
      throw new UnauthorizedException('OAuth state is invalid');
    }
    if (storedState.flow !== 'login' && storedState.flow !== 'step-up') {
      throw new UnauthorizedException('OAuth state flow is invalid');
    }
    if (storedState.flow === 'login') {
      if (
        !browserFlow?.flowToken ||
        !this.tokenHashesEqual(
          this.hashToken(requireOAuthFlowToken(browserFlow.flowToken)),
          storedState.sessionTokenHash ?? '',
        )
      ) {
        throw new UnauthorizedException('OAuth browser flow does not match');
      }
    } else if (storedState.providerSnapshot?.browserFlowHash) {
      if (
        !browserFlow?.flowToken ||
        !this.tokenHashesEqual(
          this.hashToken(requireOAuthFlowToken(browserFlow.flowToken)),
          storedState.providerSnapshot.browserFlowHash,
        )
      ) {
        throw new UnauthorizedException('OAuth browser flow does not match');
      }
    }

    const oauth = await this.resolveOAuthStateProvider(
      storedState.providerSnapshot,
      storedState.redirectUri,
    );
    if (storedState.flow === 'step-up' && oauth.providerProfile !== 'oidc') {
      throw new ForbiddenException({
        code: 'AUTH_REAUTH_METHOD_UNAVAILABLE',
        message: 'OAuth reauthentication requires an OIDC provider',
      });
    }
    assertOAuthCallbackTarget(url, storedState.redirectUri);
    const claimed = await this.authRepository.markOAuthStateUsed(state);
    if (!claimed) {
      throw new UnauthorizedException('OAuth state is invalid');
    }
    const oauthAdapter = this.createOAuthProviderAdapter(oauth);
    const oauthUser = await oauthAdapter.exchangeCode({
      oauth,
      redirectUri: storedState.redirectUri,
      url,
      state,
      codeVerifier: storedState.codeVerifier,
      nonce: storedState.providerSnapshot?.nonce,
      reauthenticate: storedState.flow === 'step-up',
    });

    assertOAuthUserPolicy(oauth, oauthUser);
    let user = await this.authRepository.findUserByProviderIdentity(
      oauthUser.provider,
      oauthUser.subject,
    );
    if (storedState.flow === 'step-up') {
      if (!user || user.id !== storedState.userId) {
        throw new UnauthorizedException(
          'OAuth reauthentication identity does not match the current account',
        );
      }
      const exchangeCode = this.createToken('oauth_stepup');
      await this.authRepository.createOAuthExchangeCode({
        codeHash: this.hashToken(exchangeCode),
        userId: user.id,
        flow: 'step-up',
        sessionTokenHash: storedState.sessionTokenHash,
        purpose: storedState.purpose,
        expiresAt: new Date(Date.now() + oauthExchangeTtlMs).toISOString(),
      });
      return {
        flow: 'step-up' as const,
        code: exchangeCode,
        user: this.toUserResponse(user),
      };
    }
    if (!user) {
      const normalizedEmail = this.normalizeEmail(oauthUser.email);
      const existingUser =
        oauthUser.emailSource === 'provider'
          ? await this.findAnyUserByEmail(normalizedEmail)
          : null;
      if (existingUser) {
        if (!oauth.linkByVerifiedEmail || !oauthUser.emailVerified) {
          throw new ConflictException(
            'An account already exists for this email and automatic linking is not allowed',
          );
        }
        if (isPlatformAdminRole(existingUser.role)) {
          throw new ConflictException(
            'Administrator accounts cannot be linked automatically by email',
          );
        }
        user = await this.authRepository.linkOAuthIdentity({
          userId: existingUser.id,
          provider: oauthUser.provider,
          subject: oauthUser.subject,
          emailSource: oauthUser.emailSource,
          emailVerified: Boolean(oauthUser.emailVerified),
          neutralizeUnverifiedLocal: true,
        });
        await this.notifySecurityEvent(
          this.toUserResponse(user),
          'oauth-linked',
          request,
          {
            authMethod: 'oauth',
            providerName: oauth.displayName?.trim() || oauthUser.provider,
          },
        );
      } else {
        if (oauth.allowSignup === false) {
          throw new ForbiddenException(
            'OAuth account provisioning is disabled',
          );
        }
        user = await this.authRepository.createOAuthUser({
          provider: oauthUser.provider,
          subject: oauthUser.subject,
          email: normalizedEmail,
          emailSource: oauthUser.emailSource,
          emailVerified: Boolean(oauthUser.emailVerified),
          displayName: oauthUser.displayName,
        });
      }
    }
    const userResponse = this.toUserResponse(user);

    const exchangeCode = this.createToken('oauth');
    await this.authRepository.createOAuthExchangeCode({
      codeHash: this.hashToken(exchangeCode),
      userId: user.id,
      sessionTokenHash: storedState.sessionTokenHash,
      expiresAt: new Date(Date.now() + oauthExchangeTtlMs).toISOString(),
    });
    return {
      flow: 'login' as const,
      code: exchangeCode,
      user: userResponse,
    };
  }

  async exchangeOAuthStepUpCode(
    dto: PasskeyOAuthStepUpExchangeDto,
    authorization?: string,
    request?: Request,
  ) {
    const session = await this.requireSession(authorization);
    await this.assertAuthRateLimit({
      action: 'auth-oauth-stepup-exchange',
      scope: `${session.user.id}:${this.requestIp(request)}`,
      limit: 10,
      windowSeconds: 60,
    });
    if (!(await this.authRepository.getSettings()).oauthEnabled) {
      throw new ForbiddenException('OAuth login is disabled');
    }
    const rawCode = dto.code?.trim();
    if (!rawCode) {
      throw new UnauthorizedException({
        code: 'AUTH_REAUTH_FAILED',
        message: 'OAuth reauthentication failed',
      });
    }
    const purpose = dto.purpose ?? 'manage-authenticators';
    const token = this.createToken('stepup');
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const consumed = await this.authRepository.consumeOAuthStepUpExchangeCode({
      codeHash: this.hashToken(rawCode),
      userId: session.user.id,
      sessionTokenHash: session.tokenHash,
      stepUpTokenHash: this.hashToken(token),
      stepUpExpiresAt: expiresAt,
      ...(purpose !== 'manage-authenticators' ? { purpose } : {}),
    });
    if (!consumed) {
      await this.authAuditService.record(
        'auth.reauthentication_failed',
        session.user,
        {
          method: 'oauth',
          result: 'failure',
          request,
          metadata: { stage: 'oauth-exchange' },
        },
      );
      throw new UnauthorizedException({
        code: 'AUTH_REAUTH_FAILED',
        message: 'OAuth reauthentication failed',
      });
    }
    await this.authAuditService.recordSuccess(
      'auth.reauthentication_succeeded',
      session.user,
      { method: 'oauth', request },
    );
    return { token, expiresAt, method: 'oauth' as const, purpose };
  }

  async completeFrontendOAuthCallback(
    callbackUrl: string,
    request?: Request,
    flowToken?: string,
  ): Promise<OAuthFrontendCallbackResponse> {
    const result = await this.handleOAuthCallback(
      callbackUrl,
      { flowToken },
      request,
    );
    if (result.flow === 'step-up') {
      return { flow: result.flow, code: result.code };
    }
    return this.exchangeOAuthCode(
      { code: result.code, flowToken: requireOAuthFlowToken(flowToken) },
      request,
    );
  }

  async exchangeOAuthCode(
    dto: OAuthExchangeDto,
    request?: Request,
  ): Promise<OAuthExchangeResponse> {
    await this.bootstrapState.requireCompleted();
    await this.assertAuthRateLimit({
      action: 'auth-oauth-exchange',
      scope: this.requestIp(request),
      limit: 20,
      windowSeconds: 60,
    });
    if (!(await this.authRepository.getSettings()).oauthEnabled) {
      throw new ForbiddenException('OAuth login is disabled');
    }
    const rawCode = dto.code?.trim();
    if (!rawCode) {
      throw new UnauthorizedException('OAuth exchange code is invalid');
    }
    const codeHash = this.hashToken(rawCode);
    const token = this.createToken('sess');
    const expiresAt = new Date(Date.now() + sessionTtlMs).toISOString();
    const code = await this.authRepository.consumeOAuthLoginExchangeCode(
      codeHash,
      this.hashToken(requireOAuthFlowToken(dto.flowToken)),
      { tokenHash: this.hashToken(token), expiresAt },
    );
    if (!code) {
      throw new UnauthorizedException('OAuth exchange code is invalid');
    }
    const user = await this.authRepository.findUserById(code.userId);
    if (!user) throw new UnauthorizedException('OAuth user is unavailable');
    const session = { token, expiresAt, user: this.toUserResponse(user) };
    const previousLogin = await this.readPreviousLogin(session.user.id);
    await this.recordAuthAudit('auth.login', session.user, {
      method: 'oauth',
      request,
    });
    await this.notifyLogin(session.user, request, 'oauth', previousLogin);
    return session;
  }

  buildOAuthFrontendCallbackUrl(flow: 'login' | 'step-up' = 'login') {
    const origin =
      this.config.get<string>('api.corsOrigin') ?? 'http://localhost:13000';
    const url = new URL(
      flow === 'step-up' ? '/settings' : '/login',
      origin.replace(/\/$/, ''),
    );
    if (flow === 'step-up') {
      url.searchParams.set('tab', 'security');
      url.searchParams.set('oauthStepUp', '1');
    } else {
      url.searchParams.set('oauthCallback', '1');
    }
    return url.toString();
  }

  buildOAuthFrontendErrorUrl(
    error: unknown,
    flow: 'login' | 'step-up' = 'login',
  ) {
    const origin =
      this.config.get<string>('api.corsOrigin') ?? 'http://localhost:13000';
    const url = new URL(
      flow === 'step-up' ? '/settings' : '/login',
      origin.replace(/\/$/, ''),
    );
    if (flow === 'step-up') {
      url.searchParams.set('tab', 'security');
    }
    url.searchParams.set('oauthError', this.resolveOAuthErrorCode(error));
    return url.toString();
  }

  async resolveOAuthCallbackFlow(
    currentUrl: string,
  ): Promise<'login' | 'step-up'> {
    try {
      const url = new URL(currentUrl);
      const state = url.searchParams.get('state')?.trim();
      if (!state) return 'login';
      const stored = await this.authRepository.findOAuthState(state);
      return stored?.flow === 'step-up' ? 'step-up' : 'login';
    } catch {
      return 'login';
    }
  }

  private async createOAuthStart(
    providerId?: string,
    binding?: {
      flow: 'login' | 'step-up';
      userId: string | null;
      sessionTokenHash: string;
      browserFlowHash?: string;
      purpose: string | null;
    },
  ): Promise<OAuthStartResponse> {
    const settings = await this.authRepository.getSettings();
    if (!settings.oauthEnabled) {
      throw new ForbiddenException('OAuth login is disabled');
    }
    const oauth = await this.settingsService.getOAuthSettings(providerId);
    if (!this.settingsService.oauthConfigured(oauth)) {
      throw new ServiceUnavailableException('OAuth is not configured');
    }
    const { codeChallenge, codeVerifier, nonce, state } =
      await createOAuthRequestState();
    const redirectUri = this.resolveOAuthRedirectUri(oauth);
    const authorizationUrl = await this.createOAuthProviderAdapter(
      oauth,
    ).buildAuthorizationUrl({
      oauth,
      redirectUri,
      state,
      codeChallenge,
      nonce,
      reauthenticate: binding?.flow === 'step-up',
    });
    await this.authRepository.createOAuthState({
      state,
      flow: binding?.flow ?? 'login',
      shareToken: null,
      userId: binding?.userId ?? null,
      sessionTokenHash: binding?.sessionTokenHash ?? null,
      purpose: binding?.purpose ?? null,
      codeVerifier,
      redirectUri,
      providerSnapshot: {
        ...createOAuthProviderSnapshot(oauth, redirectUri),
        ...(nonce ? { nonce } : {}),
        ...(binding?.browserFlowHash
          ? { browserFlowHash: binding.browserFlowHash }
          : {}),
      },
      expiresAt: new Date(Date.now() + oauthStateTtlMs).toISOString(),
    });
    return { authorizationUrl: authorizationUrl.toString() };
  }

  private async promoteExistingSetupAdmin(
    existing: StoredAuthUser,
    password: string,
    displayName: string,
    now: Date,
  ) {
    if (!(await this.verifyPassword(password, existing.passwordHash))) {
      throw new UnauthorizedException(
        'Existing administrator password does not match',
      );
    }
    return this.authRepository.promoteLocalUser({
      userId: existing.id,
      email: existing.email,
      displayName,
      role: 'owner',
      emailVerifiedAt: existing.emailVerifiedAt
        ? new Date(existing.emailVerifiedAt)
        : now,
      legalConsentVersion:
        existing.legalConsentVersion ?? CURRENT_LEGAL_CONSENT_VERSION,
      legalConsentAcceptedAt: existing.legalConsentAcceptedAt
        ? new Date(existing.legalConsentAcceptedAt)
        : now,
    });
  }

  private createOAuthProviderAdapter(oauth: OAuthSettings) {
    return createOAuthProviderAdapter(oauth, {
      production: this.production,
    });
  }

  private async resolveOAuthStateProvider(
    providerSnapshot: OAuthProviderSnapshot | null,
    redirectUri: string,
  ): Promise<OAuthSettings> {
    const currentSettings = await this.settingsService.getOAuthSettings(
      providerSnapshot?.id,
    );
    if (!this.settingsService.oauthConfigured(currentSettings)) {
      throw new UnauthorizedException('OAuth state provider is invalid');
    }
    if (!providerSnapshot) {
      return { ...currentSettings, redirectUri };
    }
    if (
      !providerSnapshot.enabled ||
      !oauthProviderSnapshotMatchesSettings(providerSnapshot, {
        ...currentSettings,
        redirectUri: this.resolveOAuthRedirectUri(currentSettings),
      })
    ) {
      throw new UnauthorizedException('OAuth state provider is invalid');
    }
    return {
      ...currentSettings,
      ...providerSnapshot,
      clientSecret: currentSettings.clientSecret,
      redirectUri: providerSnapshot.redirectUri || redirectUri,
    };
  }

  private resolveOAuthRedirectUri(oauth: { redirectUri: string }) {
    if (oauth.redirectUri) return oauth.redirectUri;
    const base = (
      this.config.get<string>('api.publicBaseUrl') ??
      'http://127.0.0.1:13001/api'
    ).replace(/\/$/, '');
    return `${base}/auth/oauth/callback`;
  }

  private async assertLocalAuthEnabled() {
    await this.bootstrapState.requireCompleted();
    const settings = await this.authRepository.getSettings();
    if (!settings.localEnabled) {
      throw new ForbiddenException('Local authentication is disabled');
    }
    return settings;
  }

  private async assertMailConfiguredForAuth() {
    if (
      typeof this.settingsService.getMailSettings !== 'function' ||
      typeof this.settingsService.mailConfigured !== 'function'
    ) {
      return;
    }
    const mailSettings = await this.settingsService.getMailSettings();
    if (!this.settingsService.mailConfigured(mailSettings)) {
      throw new ServiceUnavailableException({
        code: 'MAIL_NOT_CONFIGURED',
        message: 'Mail delivery is not configured',
      });
    }
  }

  private resolveOAuthErrorCode(error: unknown) {
    if (error && typeof error === 'object' && 'getResponse' in error) {
      const response = (error as { getResponse: () => unknown }).getResponse();
      if (
        response &&
        typeof response === 'object' &&
        'code' in response &&
        typeof (response as { code?: unknown }).code === 'string'
      ) {
        return (response as { code: string }).code;
      }
    }
    if (error instanceof ConflictException) return 'OAUTH_ACCOUNT_CONFLICT';
    if (error instanceof ForbiddenException) return 'OAUTH_ACCESS_DENIED';
    if (error instanceof UnauthorizedException) return 'OAUTH_STATE_INVALID';
    return 'OAUTH_CALLBACK_FAILED';
  }

  private invalidCredentialsException() {
    return new UnauthorizedException({
      statusCode: 401,
      code: invalidCredentialsCode,
      message: 'Invalid email or password',
      error: 'Unauthorized',
    });
  }

  private invalidPasswordResetCodeException() {
    return new UnauthorizedException('Password reset code is invalid');
  }

  private async validatePasswordResetCode(dto: {
    email: string;
    code: string;
  }) {
    const email = this.normalizeEmail(dto.email);
    const user = await this.authRepository.findUserByEmail(email);
    if (!user) throw this.invalidPasswordResetCodeException();

    const reset = await this.authRepository.findLatestPasswordResetForUser(
      user.id,
    );
    if (!reset || reset.user.email !== email || reset.usedAt) {
      throw this.invalidPasswordResetCodeException();
    }
    if (new Date(reset.expiresAt).getTime() < Date.now()) {
      throw this.invalidPasswordResetCodeException();
    }
    if (reset.attemptCount >= resetCodeMaxAttempts) {
      throw this.invalidPasswordResetCodeException();
    }

    const codeHash = this.hashPasswordResetCode(
      reset.user.id,
      this.normalizePasswordResetCode(dto.code),
    );
    if (!this.tokenHashesEqual(codeHash, reset.tokenHash)) {
      await this.authRepository.incrementPasswordResetAttempts(reset.tokenHash);
      throw this.invalidPasswordResetCodeException();
    }

    return reset;
  }

  private async resolveSetupAdmin(email: string) {
    const state = await this.authRepository.getSetupAdminEmailState(email);
    if (state.kind === 'occupied') {
      throw new ConflictException({
        code: setupAdminEmailOccupiedCode,
        message:
          'Administrator email is already assigned to an account without local credentials',
      });
    }
    return state.kind === 'local' ? state.user : null;
  }

  private async requireSession(authorization?: string): Promise<{
    tokenHash: string;
    user: AuthUserResponse;
    expiresAt: string;
  }> {
    await this.bootstrapState.requireCompleted();
    const token = this.extractBearerToken(authorization);
    if (!token) {
      throw createAuthUnauthorizedError(
        AUTH_UNAUTHORIZED_CODES.SESSION_REQUIRED,
      );
    }

    const session = await this.authRepository.findSessionByTokenHash(
      this.hashToken(token),
    );
    if (!session) {
      throw createAuthUnauthorizedError(
        AUTH_UNAUTHORIZED_CODES.SESSION_INVALID,
      );
    }
    if (new Date(session.expiresAt).getTime() < Date.now()) {
      await this.authRepository.deleteSessionByTokenHash(session.tokenHash);
      throw createAuthUnauthorizedError(
        AUTH_UNAUTHORIZED_CODES.SESSION_EXPIRED,
      );
    }

    return {
      tokenHash: session.tokenHash,
      user: session.user,
      expiresAt: session.expiresAt,
    };
  }

  private async createSession(
    user: StoredAuthUser | AuthUserResponse,
  ): Promise<AuthSessionResponse> {
    const token = this.createToken('sess');
    const expiresAt = new Date(Date.now() + sessionTtlMs).toISOString();
    await this.authRepository.createSession({
      tokenHash: this.hashToken(token),
      userId: user.id,
      expiresAt,
    });

    return {
      token,
      expiresAt,
      user: this.toUserResponse(user),
    };
  }

  private async recordAuthAudit(
    action: 'auth.login' | 'auth.registered' | 'auth.password_reset_completed',
    user: AuthUserResponse,
    options: {
      metadata?: Record<string, unknown>;
      method: AuthAuditMethod;
      request?: Request;
    },
  ) {
    await this.authAuditService.recordSuccess(action, user, options);
  }

  private async readPreviousLogin(userId: string) {
    if (typeof this.authAuditService?.findLastSuccessfulLogin !== 'function') {
      return null;
    }
    try {
      return await this.authAuditService.findLastSuccessfulLogin(userId);
    } catch {
      return null;
    }
  }

  private async notifyLogin(
    user: AuthUserResponse,
    request?: Request,
    authMethod: MailAuthMethod = 'local',
    previousLogin?: {
      ip?: string;
      userAgent?: string;
      occurredAt: string;
    } | null,
  ) {
    const locale = user.locale === 'zh' ? 'zh' : 'en';
    const currentIp = this.requestIp(request);
    const currentDevice = request?.get('user-agent')?.trim() || '';
    const anomalyReason = previousLogin
      ? detectLoginAnomaly({
          previousIp: previousLogin.ip,
          previousDevice: previousLogin.userAgent,
          currentIp,
          currentDevice,
          locale,
        })
      : null;

    await this.notifySecurityEvent(
      user,
      anomalyReason ? 'unusual-login' : 'login',
      request,
      {
        authMethod,
        anomalyReason: anomalyReason ?? undefined,
        previousIpAddress: previousLogin?.ip,
        previousDeviceName: previousLogin?.userAgent,
      },
    );
  }

  private async notifyRegistrationWelcome(user: AuthUserResponse) {
    if (typeof this.mailService?.sendRegistrationWelcome !== 'function') {
      return;
    }
    try {
      await this.mailService.sendRegistrationWelcome({
        email: user.email,
        displayName: user.displayName,
        locale: user.locale === 'zh' ? 'zh' : 'en',
        registeredAt: new Date().toISOString(),
        requiresEmailVerification: !user.emailVerified,
      });
    } catch (error) {
      this.logger.warn(
        `Registration welcome email skipped: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
  }

  private async notifyUserEvent(
    user: AuthUserResponse,
    event: 'email-verified' | 'profile-updated' | 'sessions-revoked',
  ) {
    if (typeof this.mailService?.sendUserEventNotification !== 'function') {
      return;
    }
    try {
      await this.mailService.sendUserEventNotification({
        email: user.email,
        event,
        locale: user.locale === 'zh' ? 'zh' : 'en',
        occurredAt: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.warn(
        `User event email (${event}) skipped: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
  }

  private async notifySecurityEvent(
    user: AuthUserResponse,
    event: 'login' | 'unusual-login' | 'password-changed' | 'oauth-linked',
    request?: Request,
    extra?: {
      authMethod?: MailAuthMethod;
      anomalyReason?: 'new-ip' | 'new-device' | 'new-ip-and-device';
      previousIpAddress?: string;
      previousDeviceName?: string;
      providerName?: string;
    },
  ) {
    if (typeof this.mailService?.sendSecurityNotification !== 'function') {
      return;
    }
    const locale = user.locale === 'zh' ? 'zh' : 'en';
    const rawUserAgent = request?.get('user-agent')?.trim();
    try {
      await this.mailService.sendSecurityNotification({
        email: user.email,
        event,
        locale,
        occurredAt: new Date().toISOString(),
        deviceName: formatFriendlyDeviceLabel(rawUserAgent, locale),
        ipAddress: this.requestIp(request),
        authMethod: extra?.authMethod,
        location: resolveGeoLocationFromHeaders(
          request ? (name) => request.get(name) : undefined,
        ),
        anomalyReason: extra?.anomalyReason,
        previousIpAddress: extra?.previousIpAddress,
        previousDeviceName: extra?.previousDeviceName,
        providerName: extra?.providerName,
      });
    } catch (error) {
      this.logger.warn(
        `Security notification (${event}) failed: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
  }

  private requestIp(request?: Request) {
    return request?.ip || request?.socket?.remoteAddress || 'unknown';
  }

  private async findAnyUserByEmail(email: string) {
    if (typeof this.authRepository.findAnyUserByEmail === 'function') {
      return this.authRepository.findAnyUserByEmail(email);
    }
    return this.authRepository.findUserByEmail(email);
  }

  private async assertAuthRateLimit(input: {
    action: string;
    scope: string;
    limit: number;
    windowSeconds: number;
  }) {
    if (typeof this.authRepository.assertRateLimit !== 'function') return;
    const secret =
      this.config.get<string>('auth.securitySecret') ||
      'icedr-dev-auth-security-secret';
    const scopeHash = createHmac('sha256', secret)
      .update(`${input.action}:${input.scope}`)
      .digest('hex');
    await this.authRepository.assertRateLimit({
      action: input.action,
      scopeHash,
      limit: input.limit,
      windowSeconds: input.windowSeconds,
    });
  }

  private async withConfigState(
    settings: AuthSettings,
  ): Promise<AuthSettingsResponse> {
    const oauth = await this.settingsService.getOAuthSettings();
    const passkey = await this.settingsService.getPasskeySettings();
    const emailVerificationAvailable =
      typeof this.settingsService.getMailSettings === 'function' &&
      typeof this.settingsService.mailConfigured === 'function'
        ? this.settingsService.mailConfigured(
            await this.settingsService.getMailSettings(),
          )
        : false;
    return {
      ...settings,
      emailVerificationAvailable,
      legalConsentVersion: CURRENT_LEGAL_CONSENT_VERSION,
      oauthConfigured: this.settingsService.oauthConfigured(oauth),
      passkeyConfigured: this.settingsService.passkeyConfigured(passkey),
    };
  }

  private toUserResponse(
    user: StoredAuthUser | AuthUserResponse,
  ): AuthUserResponse {
    const emailVerifiedAt = user.emailVerifiedAt ?? null;
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: normalizePlatformRole(user.role),
      ...(user.workspaceRoles ? { workspaceRoles: user.workspaceRoles } : {}),
      avatarUrl: user.avatarUrl,
      locale: user.locale,
      theme: user.theme,
      timezone: user.timezone,
      emailVerified: Boolean(user.emailVerified ?? emailVerifiedAt),
      emailVerifiedAt,
      legalConsentVersion: user.legalConsentVersion ?? null,
      legalConsentAcceptedAt: user.legalConsentAcceptedAt ?? null,
      createdAt: user.createdAt,
    };
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  private normalizeNullableString(value: string | null | undefined) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed || null;
  }

  private normalizePasswordResetCode(code: string) {
    return code.trim().toUpperCase();
  }

  private resolvePasswordResetLocale(
    userLocale?: string | null,
    requestLocale?: string | null,
  ): 'en' | 'zh' {
    if (userLocale === 'zh' || userLocale === 'en') return userLocale;
    if (requestLocale === 'zh' || requestLocale === 'en') return requestLocale;
    return 'en';
  }

  private extractBearerToken(authorization?: string) {
    return extractStrictBearerToken(authorization);
  }

  private createToken(prefix: string) {
    return `${prefix}_${randomBytes(32).toString('base64url')}`;
  }

  private createPasswordResetCode() {
    return Array.from(
      { length: resetCodeLength },
      () => resetCodeAlphabet[randomInt(resetCodeAlphabet.length)],
    ).join('');
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private validateAvatarUrl(value: string | null | undefined) {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (
      /^data:image\/(?:png|jpeg|jpg|webp);base64,[a-z0-9+/=]+$/i.test(trimmed)
    ) {
      const payload = trimmed.slice(trimmed.indexOf(',') + 1);
      if (Math.floor((payload.length * 3) / 4) > 256 * 1024) {
        throw new BadRequestException('Avatar image must be 256KB or smaller');
      }
      return trimmed;
    }
    throw new BadRequestException(
      'Avatar must be a PNG, JPEG, or WebP data image',
    );
  }

  private hashEmailVerificationCode(userId: string, code: string) {
    const secret =
      this.config.get<string>('auth.securitySecret') ||
      'icedr-dev-auth-security-secret';
    return createHmac('sha256', secret)
      .update(`email-verification:${userId}:${code}`)
      .digest('hex');
  }

  private hashPasswordResetCode(userId: string, code: string) {
    const secret =
      this.config.get<string>('auth.securitySecret') ||
      'icedr-dev-auth-security-secret';
    return createHmac('sha256', secret)
      .update(`password-reset:${userId}:${code}`)
      .digest('hex');
  }

  private tokenHashesEqual(left: string, right: string) {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    return (
      leftBuffer.length === rightBuffer.length &&
      timingSafeEqual(leftBuffer, rightBuffer)
    );
  }

  private async hashPassword(password: string) {
    return hashPassword(password);
  }

  private async verifyPassword(password: string, passwordHash: string) {
    return verifyPasswordHash(password, passwordHash);
  }

  private get production() {
    return Boolean(this.config.get<boolean>('app.production'));
  }
}
