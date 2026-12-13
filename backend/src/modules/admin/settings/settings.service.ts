import { assertOAuthStoreUnchanged } from './settings-oauth-write-policy';
import { randomBytes } from 'crypto';
import { isIP } from 'node:net';
import { parse as parseDomain } from 'tldts';
import {
  normalizeMailAuthMethod,
  normalizeMailProviderPreset,
} from '../mail/mail-provider-presets';
import {
  assertSmtpHostNotBlocked,
  assertSmtpPortAndSecurityMode,
  hasAsciiControlChars,
  isMailSecurityMode,
  isPrivateOrLoopbackAddress,
  normalizeEhloDomain,
  normalizeRfcEmailAddress,
  normalizeSmtpHost,
  resolveMailSecurityMode,
} from '../mail/mail-rfc-validation';
import {
  decryptSecretValue,
  encryptSecretValue,
} from '../../../common/security/secret-cipher';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { normalizeSafePostgresHost } from '../../../database/database-url';
import { PrismaService } from '../../../database/prisma.service';
import {
  assertOAuthEmailDomainsValid,
  assertOAuthSettingsValid,
} from './settings-oauth-validation';
import { StorageService } from '../../storage/storage.service';
import { AuthRepository } from '../../auth/core/auth.repository';
import { assertAccountHasLogin } from '../../auth/core/authentication-method-reader';
import {
  assertPasskeyRpIdChangeSafe,
  readPasskeyRpId,
} from '../../auth/core/passkey-settings-policy';
import {
  AdminSettingsResponse,
  DatabaseProfile,
  JsonRecord,
  MailSettings,
  MailSettingsResponse,
  OAuthProviderListResponse,
  OAuthSettings,
  OAuthSettingsResponse,
  PasskeySettings,
  PublicSiteSettings,
  SetupAccessState,
  SetupStatusResponse,
  TranslationSettings,
  UpdateMailSettingsDto,
  UpdateOAuthSettingsDto,
  UpdatePasskeySettingsDto,
  UpdateSiteSettingsDto,
  UpsertTranslationBundleDto,
  VerifyDatabaseDto,
} from './settings.dto';
import {
  applyOAuthProviderActivationRule,
  createOAuthProviderId,
  defaultOAuthDisplayName,
  defaultOAuthProfileForProviderKey,
  defaultOAuthProviderKeyForProfile,
  defaultOAuthSecurityPolicy,
  mergeOAuthProviderSettings,
  normalizeOAuthProviderKey,
  normalizeOAuthProviderProfile,
  normalizeOAuthProviderSettings,
  normalizeOAuthStore,
  oauthProviderMode,
  oauthProviderReady,
  selectPrimaryOAuthProvider,
} from './settings-oauth.helpers';
import {
  bootstrapMeta,
  databaseMeta,
  mailMeta,
  oauthMeta,
  passkeyMeta,
  settingsParentMeta,
  SettingsRepository,
  siteMeta,
  translationsMeta,
} from './settings.repository';

type BootstrapSetting = {
  completed: boolean;
  completedAt: string | null;
};

const maxLogoBytes = 256 * 1024;
const maxTranslationBytes = 1024 * 1024;
const logoPattern = /^data:image\/(?:png|jpeg|jpg|webp);base64,[a-z0-9+/=]+$/i;

@Injectable()
export class SettingsService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly repository: SettingsRepository,
    private readonly storageService: StorageService,
    private readonly authRepository: AuthRepository,
  ) {}

  async getSetupStatus(
    setupAccess: SetupAccessState = {
      authorized: false,
      configured: false,
    },
  ): Promise<SetupStatusResponse> {
    const databaseAvailable = await this.databaseReachable();
    const bootstrapCompleted = await this.bootstrapCompleted();
    if (bootstrapCompleted) {
      return {
        databaseAvailable,
        needsSetup: false,
        bootstrapCompleted: true,
      };
    }
    if (!setupAccess.authorized) {
      return {
        databaseAvailable,
        needsSetup: true,
        bootstrapCompleted: false,
        setupAccess,
      };
    }
    return {
      databaseAvailable,
      needsSetup: true,
      bootstrapCompleted: false,
      setupAccess,
      databaseProfile: await this.getDatabaseProfile(),
      site: await this.getPublicSiteSettings(),
      oauth: this.toOAuthResponse(await this.getOAuthSettings()),
      passkey: await this.getPasskeySettings(),
      mail: this.toMailResponse(await this.getMailSettings()),
      storage: await this.storageService.getSettings(),
    };
  }

  async getAdminSettings(): Promise<AdminSettingsResponse> {
    return {
      site: await this.getPublicSiteSettings(),
      databaseProfile: await this.getDatabaseProfile(),
      oauth: this.toOAuthResponse(await this.getOAuthSettings()),
      passkey: await this.getPasskeySettings(),
      mail: this.toMailResponse(await this.getMailSettings()),
      bootstrapCompleted: await this.bootstrapCompleted(),
    };
  }

  async bootstrapCompleted() {
    const bootstrap = await this.repository.get<BootstrapSetting>(
      settingsParentMeta,
      bootstrapMeta,
      { completed: false, completedAt: null },
    );
    return Boolean(bootstrap.completed);
  }

  async assertSetupOpen() {
    if (await this.bootstrapCompleted()) {
      throw new BadRequestException('Setup has already been completed');
    }
  }

  async verifyDatabase(dto: VerifyDatabaseDto = {}) {
    await this.assertSetupOpen();
    const remoteInput = this.normalizeRemoteDatabaseInput(dto);
    if (remoteInput) {
      if (dto.confirm !== true) {
        throw new BadRequestException(
          'Remote database migration requires explicit confirmation',
        );
      }
      const source = await this.prisma.migrateToPostgres(remoteInput);
      const profile = this.toDatabaseProfile(source, true);
      await this.repository.set(settingsParentMeta, databaseMeta, profile);
      return profile;
    }

    if (!(await this.databaseReachable())) {
      throw new ServiceUnavailableException('Database is not reachable');
    }
    const profile = {
      ...this.defaultDatabaseProfile(),
      verified: true,
      verifiedAt: new Date().toISOString(),
    };
    await this.repository.set(settingsParentMeta, databaseMeta, profile);
    return profile;
  }

  async markBootstrapCompleted() {
    return this.repository.set<BootstrapSetting>(
      settingsParentMeta,
      bootstrapMeta,
      { completed: true, completedAt: new Date().toISOString() },
    );
  }

  async getDatabaseProfile(): Promise<DatabaseProfile> {
    const stored = await this.repository.get<DatabaseProfile>(
      settingsParentMeta,
      databaseMeta,
      this.defaultDatabaseProfile(),
    );
    return {
      ...this.defaultDatabaseProfile(),
      ...stored,
      passwordProvided: Boolean(stored.passwordProvided),
    };
  }

  async getPublicSiteSettings(): Promise<PublicSiteSettings> {
    const stored = await this.repository.get<PublicSiteSettings>(
      settingsParentMeta,
      siteMeta,
      this.defaultSiteSettings(),
    );
    return {
      siteName: this.normalizeSiteName(stored.siteName),
      authLogoDataUrl: stored.authLogoDataUrl ?? null,
    };
  }

  async updateSiteSettings(
    dto: UpdateSiteSettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const current = await this.getPublicSiteSettings();
    const next = await this.previewSiteSettings(dto, current);
    const saved = await this.repository.set(
      settingsParentMeta,
      siteMeta,
      next,
      (_tx, previous) => {
        if (previous === null) return;
        const stored = parseSettingsRecord(previous);
        const storedName = this.normalizeSiteName(
          typeof stored.siteName === 'string'
            ? stored.siteName
            : this.defaultSiteSettings().siteName,
        );
        const storedLogo =
          typeof stored.authLogoDataUrl === 'string'
            ? stored.authLogoDataUrl
            : null;
        if (
          storedName !== current.siteName ||
          storedLogo !== current.authLogoDataUrl
        ) {
          throw new ConflictException(
            'Site settings changed concurrently; reload and retry',
          );
        }
      },
    );
    await this.recordAdminSettingsAudit(
      'system.site_settings_updated',
      'site',
      {
        ...(auditMetadata ?? {}),
        actorUserId,
        hasLogo: Boolean(saved.authLogoDataUrl),
        siteName: saved.siteName,
      },
    );
    return saved;
  }

  async validateSiteSettings(dto: UpdateSiteSettingsDto) {
    await this.previewSiteSettings(dto);
  }

  private async previewSiteSettings(
    dto: UpdateSiteSettingsDto,
    base?: PublicSiteSettings,
  ) {
    const current = base ?? (await this.getPublicSiteSettings());
    const next: PublicSiteSettings = {
      siteName: this.normalizeSiteName(dto.siteName ?? current.siteName),
      authLogoDataUrl:
        dto.authLogoDataUrl === undefined
          ? current.authLogoDataUrl
          : this.validateLogo(dto.authLogoDataUrl),
    };
    return next;
  }

  async getTranslationSettings(): Promise<TranslationSettings> {
    const stored = await this.repository.get<TranslationSettings>(
      settingsParentMeta,
      translationsMeta,
      { bundles: [] },
    );
    return {
      bundles: Array.isArray(stored.bundles) ? stored.bundles : [],
    };
  }

  async upsertTranslationBundle(
    dto: UpsertTranslationBundleDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const code = this.normalizeTranslationCode(dto.code);
    const content = this.validateTslnContent(dto.content);
    const language = this.extractTslnLanguage(content);
    const current = await this.getTranslationSettings();
    const nextBundle = {
      code,
      content,
      language,
      updatedAt: new Date().toISOString(),
    };
    const next = {
      bundles: [
        nextBundle,
        ...current.bundles.filter((bundle) => bundle.code !== code),
      ].sort((left, right) => left.code.localeCompare(right.code)),
    };
    await this.repository.set(
      settingsParentMeta,
      translationsMeta,
      next,
      (_tx, previous) => {
        if (previous === null) return;
        const stored = parseSettingsRecord(previous);
        const storedBundles = Array.isArray(stored.bundles)
          ? stored.bundles
          : [];
        if (JSON.stringify(storedBundles) !== JSON.stringify(current.bundles)) {
          throw new ConflictException(
            'Translation bundles changed concurrently; reload and retry',
          );
        }
      },
    );
    await this.recordAdminSettingsAudit('system.translation_updated', code, {
      ...(auditMetadata ?? {}),
      actorUserId,
      code,
      language,
    });
    return nextBundle;
  }

  async getOAuthSettings(providerId?: string): Promise<OAuthSettings> {
    const providers = await this.getOAuthProviderSettings();
    if (providerId) {
      return (
        providers.find((provider) => provider.id === providerId) ??
        this.defaultOAuthSettings({ id: providerId })
      );
    }
    return selectPrimaryOAuthProvider(providers) ?? this.defaultOAuthSettings();
  }

  async getOAuthProviderSettings(): Promise<OAuthSettings[]> {
    const stored = await this.repository.get<JsonRecord>(
      settingsParentMeta,
      oauthMeta,
      {},
    );
    const providers = normalizeOAuthStore(stored, (options) =>
      this.defaultOAuthSettings(options),
    ).providers;
    return providers.map((provider) => this.decryptOAuthProvider(provider));
  }

  async listOAuthProviders(): Promise<OAuthProviderListResponse> {
    const providers = await this.getOAuthProviderSettings();
    const responses = providers.map((provider) =>
      this.toOAuthResponse(provider),
    );
    const activeProvider = selectPrimaryOAuthProvider(providers);
    return {
      activeProvider: activeProvider
        ? this.toOAuthResponse(activeProvider)
        : null,
      configured: responses.some(
        (provider) => provider.enabled && provider.configured,
      ),
      providers: responses,
    };
  }

  async testOAuthProvider(dto: UpdateOAuthSettingsDto) {
    const { testOAuthProviderConnection } =
      await import('../../../extensions/oauth/oauth-provider-adapters.js');
    const providers = await this.getOAuthProviderSettings();
    const providerKey = normalizeOAuthProviderKey(
      dto.providerKey ?? defaultOAuthProviderKeyForProfile(dto.providerProfile),
    );
    const providerProfile = normalizeOAuthProviderProfile(
      dto.providerProfile ?? defaultOAuthProfileForProviderKey(providerKey),
    );
    const current = providers.find((provider) => provider.id === dto.id) ?? {
      ...this.defaultOAuthSettings({ providerKey, providerProfile }),
      clientSecret: '',
    };
    if (dto.id && !providers.some((provider) => provider.id === dto.id)) {
      throw new BadRequestException('OAuth provider was not found');
    }
    const candidate = mergeOAuthProviderSettings(current, {
      ...dto,
      enabled: true,
    });
    this.assertOAuthSettingsValid(candidate);
    return testOAuthProviderConnection(candidate, {
      production: Boolean(this.config.get<boolean>('app.production')),
    });
  }
  async createOAuthProvider(
    dto: UpdateOAuthSettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    assertOAuthEmailDomainsValid(dto.allowedEmailDomains);
    const providerKey = normalizeOAuthProviderKey(
      dto.providerKey ?? defaultOAuthProviderKeyForProfile(dto.providerProfile),
    );
    const profile = normalizeOAuthProviderProfile(
      dto.providerProfile ?? defaultOAuthProfileForProviderKey(providerKey),
    );
    const now = new Date().toISOString();
    const provider = normalizeOAuthProviderSettings(
      {
        ...this.defaultOAuthSettings({
          providerKey,
          providerProfile: profile,
        }),
        ...dto,
        clientSecret: dto.clientSecret ?? '',
        id: dto.id?.trim() || createOAuthProviderId(),
        createdAt: now,
        updatedAt: now,
      },
      this.defaultOAuthSettings({
        providerKey,
        providerProfile: profile,
      }),
    );
    const providers = await this.getOAuthProviderSettings();
    if (providers.some((item) => item.id === provider.id)) {
      throw new BadRequestException('OAuth provider ID already exists');
    }
    this.assertOAuthSettingsValid(provider);
    const nextProviders = applyOAuthProviderActivationRule(
      [...providers, provider],
      provider.enabled ? provider.id : undefined,
    );
    await this.saveOAuthProviders(nextProviders, providers, actorUserId);
    await this.recordAdminSettingsAudit(
      'system.oauth_provider_created',
      provider.id,
      {
        ...(auditMetadata ?? {}),
        actorUserId,
        enabled: provider.enabled,
        providerKey: provider.providerKey,
        providerProfile: provider.providerProfile,
      },
    );
    return this.toOAuthResponse(provider);
  }

  async updateOAuthProvider(
    id: string,
    dto: UpdateOAuthSettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const providerId = id.trim();
    if (!providerId)
      throw new BadRequestException('OAuth provider ID is required');
    const providers = await this.getOAuthProviderSettings();
    const current = providers.find((provider) => provider.id === providerId);
    if (!current) throw new BadRequestException('OAuth provider was not found');
    const next = mergeOAuthProviderSettings(current, dto);
    this.assertOAuthSettingsValid(next);
    const nextProviders = applyOAuthProviderActivationRule(
      providers.map((provider) =>
        provider.id === providerId ? next : provider,
      ),
      next.enabled ? next.id : undefined,
    );
    await this.assertOAuthProviderRemovalSafe(providers, nextProviders);
    await this.saveOAuthProviders(nextProviders, providers, actorUserId);
    await this.recordAdminSettingsAudit(
      'system.oauth_provider_updated',
      next.id,
      {
        ...(auditMetadata ?? {}),
        actorUserId,
        enabled: next.enabled,
        providerKey: next.providerKey,
        providerProfile: next.providerProfile,
      },
    );
    return this.toOAuthResponse(next);
  }

  async deleteOAuthProvider(
    id: string,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const providerId = id.trim();
    if (!providerId)
      throw new BadRequestException('OAuth provider ID is required');
    const providers = await this.getOAuthProviderSettings();
    const nextProviders = providers.filter(
      (provider) => provider.id !== providerId,
    );
    if (nextProviders.length === providers.length) {
      throw new BadRequestException('OAuth provider was not found');
    }
    await this.assertOAuthProviderRemovalSafe(providers, nextProviders);
    await this.saveOAuthProviders(nextProviders, providers, actorUserId);
    await this.recordAdminSettingsAudit(
      'system.oauth_provider_deleted',
      providerId,
      { ...(auditMetadata ?? {}), actorUserId },
    );
    return { ok: true };
  }

  async updateOAuthSettings(
    dto: UpdateOAuthSettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const { next, nextProviders, providers } =
      await this.prepareOAuthSettingsUpdate(dto);
    await this.saveOAuthProviders(nextProviders, providers, actorUserId);
    await this.recordAdminSettingsAudit(
      'system.oauth_provider_updated',
      next.id,
      {
        ...(auditMetadata ?? {}),
        actorUserId,
        enabled: next.enabled,
        providerKey: next.providerKey,
        providerProfile: next.providerProfile,
      },
    );
    return this.toOAuthResponse(next);
  }

  async validateOAuthSettings(dto: UpdateOAuthSettingsDto) {
    const candidate = await this.prepareOAuthSettingsUpdate(dto);
    return (
      selectPrimaryOAuthProvider(candidate.nextProviders) ?? candidate.next
    );
  }

  private async prepareOAuthSettingsUpdate(dto: UpdateOAuthSettingsDto) {
    const providers = await this.getOAuthProviderSettings();
    const current =
      providers.find((provider) => provider.id === dto.id) ??
      selectPrimaryOAuthProvider(providers) ??
      providers[0] ??
      this.defaultOAuthSettings({ id: dto.id?.trim() || 'default' });
    const next = mergeOAuthProviderSettings(current, dto);
    this.assertOAuthSettingsValid(next);
    const remainingProviders = providers.filter(
      (provider) => provider.id !== current.id,
    );
    const nextProviders = applyOAuthProviderActivationRule(
      [...remainingProviders, next],
      next.enabled ? next.id : undefined,
    );
    return { next, nextProviders, providers };
  }

  async getPasskeySettings(): Promise<PasskeySettings> {
    const stored = await this.repository.get<PasskeySettings>(
      settingsParentMeta,
      passkeyMeta,
      this.defaultPasskeySettings(),
    );
    return {
      ...this.defaultPasskeySettings(),
      ...stored,
      rpName: String(stored.rpName ?? this.defaultPasskeySettings().rpName),
      rpId: String(stored.rpId ?? this.defaultPasskeySettings().rpId),
      origin: String(stored.origin ?? this.defaultPasskeySettings().origin),
    };
  }

  async updatePasskeySettings(
    dto: UpdatePasskeySettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const current = await this.getPasskeySettings();
    const next = await this.previewPasskeySettings(dto);
    const saved = await this.repository.set(
      settingsParentMeta,
      passkeyMeta,
      next,
      (tx, previous) =>
        assertPasskeyRpIdChangeSafe(
          tx,
          readPasskeyRpId(previous, current.rpId),
          next.rpId,
        ),
    );
    await this.recordAdminSettingsAudit(
      'system.passkey_settings_updated',
      'passkey',
      {
        ...(auditMetadata ?? {}),
        actorUserId,
        origin: saved.origin,
        rpId: saved.rpId,
        rpName: saved.rpName,
      },
    );
    return saved;
  }

  async validatePasskeySettings(dto: UpdatePasskeySettingsDto) {
    return this.previewPasskeySettings(dto);
  }

  private async previewPasskeySettings(dto: UpdatePasskeySettingsDto) {
    const current = await this.getPasskeySettings();
    const next: PasskeySettings = {
      ...current,
      ...dto,
      rpName: (dto.rpName ?? current.rpName).trim() || 'ICEDR',
      rpId: (dto.rpId ?? current.rpId).trim(),
      origin: (dto.origin ?? current.origin).trim(),
    };
    if (next.rpId || next.origin) {
      return this.assertPasskeySettings(next);
    }
    return next;
  }

  async getMailSettings(): Promise<MailSettings> {
    const stored = await this.repository.get<JsonRecord>(
      settingsParentMeta,
      mailMeta,
      this.defaultMailSettings(),
    );
    const normalized = this.normalizeStoredMailSettings(stored);
    return {
      ...normalized,
      password: normalized.password
        ? decryptSecretValue(
            normalized.password,
            this.secretMasterKey(),
            'mail.password',
          )
        : '',
    };
  }

  async updateMailSettings(
    dto: UpdateMailSettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const current = await this.getMailSettings();
    const next = await this.previewMailSettings(dto, current);
    const encryptedNext: MailSettings = {
      ...next,
      password: next.password
        ? encryptSecretValue(
            next.password,
            this.secretMasterKey(),
            'mail.password',
          )
        : '',
    };
    const savedRaw = await this.repository.set(
      settingsParentMeta,
      mailMeta,
      encryptedNext,
      (_tx, previous) => {
        if (previous === null) return;
        const storedRaw = this.normalizeStoredMailSettings(
          parseSettingsRecord(previous),
        );
        const stored: MailSettings = {
          ...storedRaw,
          password: storedRaw.password
            ? decryptSecretValue(
                storedRaw.password,
                this.secretMasterKey(),
                'mail.password',
              )
            : '',
        };
        if (this.mailTransportChanged(stored, current)) {
          throw new ConflictException(
            'Mail settings changed concurrently; reload and retry',
          );
        }
      },
    );
    const saved: MailSettings = {
      ...savedRaw,
      password: savedRaw.password
        ? decryptSecretValue(
            savedRaw.password,
            this.secretMasterKey(),
            'mail.password',
          )
        : '',
    };
    await this.recordAdminSettingsAudit(
      'system.mail_settings_updated',
      'mail',
      {
        ...(auditMetadata ?? {}),
        actorUserId,
        enabled: saved.enabled,
        providerPreset: saved.providerPreset,
        fromEmail: saved.fromEmail,
        envelopeFrom: saved.envelopeFrom,
        ehloDomain: saved.ehloDomain,
        host: saved.host,
        port: saved.port,
        securityMode: saved.securityMode,
        secure: saved.secure,
        authMethod: saved.authMethod,
      },
    );
    return this.toMailResponse(saved);
  }

  async previewMailSettings(
    dto: UpdateMailSettingsDto = {},
    base?: MailSettings,
  ) {
    const current = base ?? (await this.getMailSettings());
    const resolvedSecurity = resolveMailSecurityMode({
      securityMode: dto.securityMode,
      secure: dto.secure,
      fallbackMode: current.securityMode,
    });
    const nextReplyTo =
      dto.replyTo === undefined
        ? current.replyTo
        : dto.replyTo === null
          ? ''
          : dto.replyTo.trim().toLowerCase();
    const nextEnvelopeFrom =
      dto.envelopeFrom === undefined
        ? current.envelopeFrom
        : dto.envelopeFrom === null
          ? ''
          : dto.envelopeFrom.trim().toLowerCase();
    const nextPassword = dto.clearPassword
      ? ''
      : dto.password === undefined || dto.password === ''
        ? (current.password ?? '')
        : dto.password;
    const rawHost = (dto.host ?? current.host).trim();
    const nextProviderPreset =
      dto.providerPreset !== undefined
        ? normalizeMailProviderPreset(dto.providerPreset, rawHost)
        : current.providerPreset;
    const nextAuthMethod =
      dto.authMethod !== undefined
        ? normalizeMailAuthMethod(dto.authMethod)
        : current.authMethod;
    const next: MailSettings = {
      enabled: dto.enabled ?? current.enabled,
      providerPreset: nextProviderPreset,
      host: rawHost,
      port: dto.port ?? current.port,
      securityMode: resolvedSecurity.securityMode,
      secure: resolvedSecurity.secure,
      username: (dto.username ?? current.username).trim(),
      password: nextPassword,
      authMethod: nextAuthMethod,
      ehloDomain: (dto.ehloDomain ?? current.ehloDomain).trim(),
      fromName: (dto.fromName ?? current.fromName).trim() || 'ICEDR',
      fromEmail: (dto.fromEmail ?? current.fromEmail).trim().toLowerCase(),
      envelopeFrom: nextEnvelopeFrom,
      replyTo: nextReplyTo,
      verifiedAt: current.verifiedAt,
    };

    const validated = this.assertMailSettingsValid(next);
    if (this.mailTransportChanged(current, validated)) {
      validated.verifiedAt = null;
    }
    return validated;
  }

  async markMailVerified(expected?: MailSettings) {
    const current = expected ?? (await this.getMailSettings());
    this.assertMailSettingsValid(current);
    const next: MailSettings = {
      ...current,
      verifiedAt: new Date().toISOString(),
    };
    const encryptedNext: MailSettings = {
      ...next,
      password: next.password
        ? encryptSecretValue(
            next.password,
            this.secretMasterKey(),
            'mail.password',
          )
        : '',
    };
    const savedRaw = await this.repository.set(
      settingsParentMeta,
      mailMeta,
      encryptedNext,
      (_tx, previous) => {
        if (!expected || previous === null) return;
        const storedRaw = this.normalizeStoredMailSettings(
          parseSettingsRecord(previous),
        );
        const stored: MailSettings = {
          ...storedRaw,
          password: storedRaw.password
            ? decryptSecretValue(
                storedRaw.password,
                this.secretMasterKey(),
                'mail.password',
              )
            : '',
        };
        if (
          this.mailTransportChanged(stored, expected) ||
          stored.enabled !== expected.enabled ||
          stored.fromEmail !== expected.fromEmail
        ) {
          throw new ConflictException(
            'Mail settings changed during verification; please test again',
          );
        }
      },
    );
    const saved: MailSettings = {
      ...savedRaw,
      password: savedRaw.password
        ? decryptSecretValue(
            savedRaw.password,
            this.secretMasterKey(),
            'mail.password',
          )
        : '',
    };
    return this.toMailResponse(saved);
  }

  toOAuthResponse(settings: OAuthSettings): OAuthSettingsResponse {
    return {
      id: settings.id,
      enabled: settings.enabled,
      providerKey: settings.providerKey,
      displayName: settings.displayName,
      providerProfile: settings.providerProfile,
      providerMode: oauthProviderMode(settings.providerProfile),
      issuerUrl: settings.issuerUrl,
      authorizationUrl: settings.authorizationUrl,
      tokenUrl: settings.tokenUrl,
      userinfoUrl: settings.userinfoUrl,
      clientId: settings.clientId,
      audience: settings.audience,
      scopes: settings.scopes,
      redirectUri: settings.redirectUri,
      allowSignup: settings.allowSignup,
      linkByVerifiedEmail: settings.linkByVerifiedEmail,
      requireVerifiedEmail: settings.requireVerifiedEmail,
      allowedEmailDomains: settings.allowedEmailDomains,
      createdAt: settings.createdAt,
      updatedAt: settings.updatedAt,
      clientSecretConfigured: Boolean(settings.clientSecret),
      configured: oauthProviderReady(settings),
    };
  }

  oauthConfigured(settings: OAuthSettings) {
    return Boolean(settings.enabled && oauthProviderReady(settings));
  }

  async isOAuthLoginEnabled() {
    if (
      !this.authRepository ||
      typeof this.authRepository.getSettings !== 'function'
    ) {
      return true;
    }
    const auth = await this.authRepository.getSettings();
    return Boolean(auth.oauthEnabled);
  }

  passkeyConfigured(settings: PasskeySettings) {
    return Boolean(settings.rpName && settings.rpId && settings.origin);
  }

  toMailResponse(settings: MailSettings): MailSettingsResponse {
    const safe = { ...settings };
    delete safe.password;
    return {
      ...safe,
      configured: this.mailConfigured(settings),
      passwordConfigured: Boolean(settings.password),
    };
  }

  mailConfigured(settings: MailSettings) {
    const hasAuth = Boolean(settings.username || settings.password);
    if (settings.securityMode === 'none' && hasAuth) {
      return false;
    }
    const hasAuthPair =
      (Boolean(settings.username) && Boolean(settings.password)) ||
      (!settings.username && !settings.password);
    return Boolean(
      settings.enabled &&
      settings.host &&
      settings.port >= 1 &&
      settings.port <= 65535 &&
      settings.fromEmail &&
      hasAuthPair,
    );
  }

  private async databaseReachable() {
    try {
      await this.prisma.$queryRaw`select 1`;
      return true;
    } catch {
      return false;
    }
  }

  private defaultDatabaseProfile(): DatabaseProfile {
    const source = this.prisma.getSource();
    if (source.provider === 'sqlite') {
      return {
        provider: 'sqlite',
        host: 'local',
        port: 0,
        dbName: 'icedr.sqlite',
        user: '',
        passwordProvided: false,
        passwordSource: 'local',
        verified: true,
        verifiedAt: source.verifiedAt,
      };
    }

    return {
      provider: 'postgresql',
      host: this.config.get<string>('database.host') ?? '',
      port: this.config.get<number>('database.port') ?? 5432,
      dbName: this.config.get<string>('database.dbName') ?? '',
      user: this.config.get<string>('database.user') ?? '',
      passwordProvided: Boolean(this.config.get<string>('database.password')),
      passwordSource: source.source,
      verified: false,
      verifiedAt: null,
    };
  }

  private toDatabaseProfile(
    source: ReturnType<PrismaService['getSource']>,
    verified: boolean,
  ): DatabaseProfile {
    if (source.provider === 'sqlite') {
      return this.defaultDatabaseProfile();
    }

    return {
      provider: 'postgresql',
      host: source.host,
      port: source.port,
      dbName: source.dbName,
      user: source.user,
      passwordProvided: Boolean(source.password),
      passwordSource: source.source,
      verified,
      verifiedAt: verified
        ? (source.verifiedAt ?? new Date().toISOString())
        : null,
    };
  }

  private normalizeRemoteDatabaseInput(dto: VerifyDatabaseDto) {
    const hasRemoteValue = Boolean(
      dto.provider ||
      dto.host?.trim() ||
      dto.dbName?.trim() ||
      dto.user?.trim() ||
      dto.password,
    );
    if (!hasRemoteValue) return null;

    const host = dto.host?.trim();
    const dbName = dto.dbName?.trim();
    const user = dto.user?.trim();
    if (!host || !dbName || !user) {
      throw new BadRequestException(
        'Remote database host, database name, and user are required',
      );
    }
    try {
      normalizeSafePostgresHost(host);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error
          ? error.message
          : 'Remote database host is invalid',
      );
    }

    return {
      host,
      port: dto.port || 5432,
      dbName,
      user,
      password: dto.password ?? '',
    };
  }

  private defaultSiteSettings(): PublicSiteSettings {
    return {
      siteName: process.env.SITE_NAME ?? 'ICEDR',
      authLogoDataUrl: null,
    };
  }

  private defaultOAuthSettings(
    options: Partial<OAuthSettings> = {},
  ): OAuthSettings {
    const redirectBase =
      this.config.get<string>('api.corsOrigin') ?? 'http://localhost:13000';
    const providerProfile =
      options.providerProfile ??
      normalizeOAuthProviderProfile(
        this.config.get<OAuthSettings['providerProfile']>(
          'identity.providerProfile',
        ) ?? 'oidc',
      );
    const timestamp = new Date(0).toISOString();
    return {
      id: options.id ?? 'default',
      enabled: false,
      providerKey:
        options.providerKey ??
        defaultOAuthProviderKeyForProfile(providerProfile),
      displayName:
        options.displayName ??
        defaultOAuthDisplayName(
          options.providerKey ??
            defaultOAuthProviderKeyForProfile(providerProfile),
        ),
      providerProfile,
      issuerUrl: this.config.get<string>('identity.issuerUrl') ?? '',
      authorizationUrl: options.authorizationUrl ?? '',
      tokenUrl: options.tokenUrl ?? '',
      userinfoUrl: options.userinfoUrl ?? '',
      clientId: this.config.get<string>('identity.clientId') ?? '',
      clientSecret: '',
      audience: this.config.get<string>('identity.audience') ?? '',
      scopes:
        this.config.get<string>('identity.scopes') ?? 'openid email profile',
      redirectUri:
        this.config.get<string>('identity.redirectUri') ??
        `${redirectBase.replace(/\/$/, '')}/callback`,
      ...defaultOAuthSecurityPolicy(
        options.providerKey ??
          defaultOAuthProviderKeyForProfile(providerProfile),
      ),
      ...(options.allowSignup !== undefined
        ? { allowSignup: options.allowSignup }
        : {}),
      ...(options.linkByVerifiedEmail !== undefined
        ? { linkByVerifiedEmail: options.linkByVerifiedEmail }
        : {}),
      ...(options.requireVerifiedEmail !== undefined
        ? { requireVerifiedEmail: options.requireVerifiedEmail }
        : {}),
      ...(options.allowedEmailDomains
        ? { allowedEmailDomains: options.allowedEmailDomains }
        : {}),
      createdAt: options.createdAt ?? timestamp,
      updatedAt: options.updatedAt ?? timestamp,
    };
  }

  private async saveOAuthProviders(
    providers: OAuthSettings[],
    previousProviders: OAuthSettings[],
    actorUserId?: string,
  ) {
    const encryptedProviders = providers.map((provider) => ({
      ...provider,
      clientSecret: provider.clientSecret
        ? encryptSecretValue(
            provider.clientSecret,
            this.secretMasterKey(),
            'oauth.clientSecret',
          )
        : '',
    }));
    await this.repository.set<JsonRecord>(
      settingsParentMeta,
      oauthMeta,
      {
        providers: encryptedProviders,
      },
      async (tx, previous) => {
        assertOAuthStoreUnchanged(
          previous,
          previousProviders,
          (options) => this.defaultOAuthSettings(options),
          (provider) => this.decryptOAuthProvider(provider),
        );
        if (actorUserId) await assertAccountHasLogin(tx, actorUserId);
      },
    );
  }

  private secretMasterKey() {
    return (
      this.config.get<string>('auth.securitySecret') ??
      process.env.AUTH_SECURITY_SECRET ??
      'icedr-dev-auth-security-secret'
    );
  }

  private decryptOAuthProvider(provider: OAuthSettings): OAuthSettings {
    if (!provider.clientSecret) return provider;
    return {
      ...provider,
      clientSecret: decryptSecretValue(
        provider.clientSecret,
        this.secretMasterKey(),
        'oauth.clientSecret',
      ),
    };
  }

  private async assertOAuthProviderRemovalSafe(
    currentProviders: OAuthSettings[],
    nextProviders: OAuthSettings[],
  ) {
    const currentReady = currentProviders.some(
      (provider) => provider.enabled && oauthProviderReady(provider),
    );
    const nextReady = nextProviders.some(
      (provider) => provider.enabled && oauthProviderReady(provider),
    );
    if (!currentReady || nextReady) return;
    const auth = await this.authRepository.getSettings();
    if (auth.oauthEnabled && !auth.localEnabled && !auth.passkeyEnabled) {
      throw new BadRequestException({
        code: 'AUTH_LAST_LOGIN_METHOD',
        message:
          'The last active OAuth provider cannot be removed while OAuth is the only enabled login method',
      });
    }
  }

  private assertOAuthSettingsValid(settings: OAuthSettings) {
    assertOAuthSettingsValid(
      settings,
      Boolean(this.config.get<boolean>('app.production')),
    );
  }

  private defaultPasskeySettings(): PasskeySettings {
    const origin =
      this.config.get<string>('api.corsOrigin') ?? 'http://localhost:13000';
    let rpId = 'localhost';
    try {
      rpId = new URL(origin).hostname;
    } catch {
      rpId = 'localhost';
    }
    return {
      rpName: process.env.SITE_NAME ?? 'ICEDR',
      rpId,
      origin,
    };
  }

  private defaultMailSettings(): MailSettings {
    const rawSecurityMode = this.config.get<string>('mail.securityMode');
    const configuredSecure = Boolean(this.config.get<boolean>('mail.secure'));
    const securityMode = isMailSecurityMode(rawSecurityMode)
      ? rawSecurityMode
      : configuredSecure
        ? 'tls'
        : 'starttls';
    const host = this.config.get<string>('mail.host') ?? '';
    return {
      enabled: Boolean(this.config.get<boolean>('mail.enabled')),
      providerPreset: normalizeMailProviderPreset(
        this.config.get<string>('mail.providerPreset'),
        host,
      ),
      host,
      port:
        this.config.get<number>('mail.port') ??
        (securityMode === 'tls' ? 465 : 587),
      securityMode,
      secure: securityMode === 'tls',
      username: this.config.get<string>('mail.username') ?? '',
      password: this.config.get<string>('mail.password') ?? '',
      authMethod: normalizeMailAuthMethod(
        this.config.get<string>('mail.authMethod'),
      ),
      ehloDomain: this.config.get<string>('mail.ehloDomain') ?? '',
      fromName: this.config.get<string>('mail.fromName') ?? 'ICEDR',
      fromEmail: this.config.get<string>('mail.fromEmail') ?? '',
      envelopeFrom: this.config.get<string>('mail.envelopeFrom') ?? '',
      replyTo: this.config.get<string>('mail.replyTo') ?? '',
      verifiedAt: null,
    };
  }

  private normalizeSiteName(value: string | undefined) {
    const siteName = (value ?? 'ICEDR').trim();
    if (!siteName) throw new BadRequestException('Site name is required');
    if (/[\r\n]/.test(siteName)) {
      throw new BadRequestException('Site name must not contain line breaks');
    }
    if (siteName.length > 80) {
      throw new BadRequestException('Site name must be 80 characters or fewer');
    }
    return siteName;
  }

  private validateLogo(value: string | null | undefined) {
    if (!value) return null;
    const normalized = value.trim();
    if (!logoPattern.test(normalized)) {
      throw new BadRequestException(
        'Logo must be a PNG, JPEG, or WebP data URL',
      );
    }
    const commaIndex = normalized.indexOf(',');
    const payload = normalized.slice(commaIndex + 1);
    const estimatedBytes = Math.floor((payload.length * 3) / 4);
    if (estimatedBytes > maxLogoBytes) {
      throw new BadRequestException('Logo must be 256KB or smaller');
    }
    return normalized;
  }

  private normalizeTranslationCode(value: string) {
    const code = value.trim();
    if (!/^[a-z]{2,3}_[A-Z0-9]{2,8}$/.test(code)) {
      throw new BadRequestException('Translation locale code is not valid');
    }
    return code;
  }

  private validateTslnContent(value: string) {
    const content = value.replace(/^\uFEFF/, '').trim();
    if (!content) throw new BadRequestException('Translation file is empty');
    if (Buffer.byteLength(content, 'utf8') > maxTranslationBytes) {
      throw new BadRequestException('Translation file must be 1MB or smaller');
    }

    content.split(/\r?\n/).forEach((line, index) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      if (index === 0 && /^language:\s*"([^"]+)"$/.test(trimmed)) return;
      if (!/^"[^"]+"\s*:\s*"[\s\S]*"$/.test(trimmed)) {
        throw new BadRequestException(`Invalid translation line ${index + 1}`);
      }
    });
    this.extractTslnLanguage(content);
    return content;
  }

  private extractTslnLanguage(content: string) {
    const firstMeaningfulLine = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#'));
    const match = firstMeaningfulLine?.match(/^language:\s*"([^"]+)"$/);
    if (!match?.[1]?.trim()) {
      throw new BadRequestException('Translation language header is required');
    }
    return match[1].trim();
  }

  private assertPasskeySettings(settings: PasskeySettings): PasskeySettings {
    if (!settings.rpId || !settings.origin) {
      throw new BadRequestException('Passkey RP ID and origin are required');
    }
    let url: URL;
    try {
      url = new URL(settings.origin);
    } catch {
      throw new BadRequestException('Passkey origin must be a valid URL');
    }
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:') ||
      url.username ||
      url.password ||
      (url.pathname && url.pathname !== '/') ||
      url.search ||
      url.hash
    ) {
      throw new BadRequestException(
        'Passkey origin must contain only scheme, hostname, and optional port',
      );
    }
    const hostname = url.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '');
    const isLocalHost = hostname === 'localhost';
    const isIpHost =
      /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname) ||
      hostname.includes(':') ||
      parseDomain(hostname).isIp === true;
    if (url.protocol !== 'https:' && !isLocalHost) {
      throw new BadRequestException(
        'Passkey origin must use HTTPS outside local development',
      );
    }
    const rpId = settings.rpId
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '');
    const parsedRpId = parseDomain(rpId, { allowPrivateDomains: true });
    const isRpIdIp =
      /^(?:\d{1,3}\.){3}\d{1,3}$/.test(rpId) ||
      rpId.includes(':') ||
      parsedRpId.isIp === true;
    if (
      !rpId ||
      /\s/.test(rpId) ||
      rpId.includes('/') ||
      rpId.includes(':') ||
      isIpHost ||
      isRpIdIp
    ) {
      throw new BadRequestException(
        'Passkey RP ID must be a valid domain name (IP addresses are not allowed by WebAuthn)',
      );
    }
    const isValidRegistrableRpId =
      rpId === 'localhost' ||
      Boolean(parsedRpId.domain) ||
      (!rpId.includes('.') && rpId === hostname);
    const matchesDomain =
      hostname === rpId ||
      (rpId.includes('.') && hostname.endsWith(`.${rpId}`));
    if (!isValidRegistrableRpId || !matchesDomain) {
      throw new BadRequestException(
        'Passkey RP ID must match the origin hostname or a valid registrable parent domain',
      );
    }
    return {
      ...settings,
      rpId,
      origin: url.origin,
    };
  }

  private assertMailSettingsValid(settings: MailSettings): MailSettings {
    if (
      !Number.isInteger(settings.port) ||
      settings.port < 1 ||
      settings.port > 65535
    ) {
      throw new BadRequestException({
        code: 'MAIL_PORT_INVALID',
        message: 'SMTP port must be between 1 and 65535',
      });
    }
    if (hasAsciiControlChars(settings.fromName)) {
      throw new BadRequestException({
        code: 'MAIL_HEADER_INVALID',
        message:
          'SMTP sender name must not contain control characters or line breaks',
      });
    }
    if (settings.fromName.length > 80) {
      throw new BadRequestException({
        code: 'MAIL_HEADER_INVALID',
        message: 'SMTP sender name must be 80 characters or fewer',
      });
    }
    if (
      hasAsciiControlChars(settings.host) ||
      hasAsciiControlChars(settings.fromEmail) ||
      hasAsciiControlChars(settings.envelopeFrom) ||
      hasAsciiControlChars(settings.replyTo) ||
      hasAsciiControlChars(settings.username) ||
      hasAsciiControlChars(settings.ehloDomain)
    ) {
      throw new BadRequestException({
        code: 'MAIL_HEADER_INVALID',
        message:
          'SMTP header and connection fields must not contain control characters or line breaks',
      });
    }
    if (!settings.enabled) {
      return {
        ...settings,
        secure: settings.securityMode === 'tls',
      };
    }
    if (!settings.host) {
      throw new BadRequestException({
        code: 'MAIL_HOST_REQUIRED',
        message: 'SMTP host is required',
      });
    }
    const normalizedHost = normalizeSmtpHost(settings.host);
    assertSmtpHostNotBlocked(normalizedHost);
    assertSmtpPortAndSecurityMode(settings.port, settings.securityMode);

    if (!settings.fromEmail) {
      throw new BadRequestException({
        code: 'MAIL_SENDER_REQUIRED',
        message: 'SMTP sender email is required',
      });
    }
    const normalizedFromEmail = normalizeRfcEmailAddress(
      settings.fromEmail,
      'SMTP sender email',
    );
    const normalizedEnvelopeFrom = settings.envelopeFrom
      ? normalizeRfcEmailAddress(settings.envelopeFrom, 'SMTP envelope sender')
      : '';
    const normalizedReplyTo = settings.replyTo
      ? normalizeRfcEmailAddress(settings.replyTo, 'SMTP reply-to email')
      : '';
    const normalizedEhloDomain = settings.ehloDomain
      ? normalizeEhloDomain(settings.ehloDomain)
      : '';

    const hasUsername = Boolean(settings.username);
    const hasPassword = Boolean(settings.password);
    if (settings.securityMode === 'none' && (hasUsername || hasPassword)) {
      throw new BadRequestException({
        code: 'MAIL_PLAINTEXT_AUTH_FORBIDDEN',
        message:
          'SMTP authentication credentials cannot be used when encryption is disabled (RFC 4954 / RFC 8314)',
      });
    }
    if (hasUsername !== hasPassword) {
      throw new BadRequestException({
        code: 'MAIL_AUTH_PAIR_INCOMPLETE',
        message:
          'SMTP username and password must either both be provided or both left empty for unauthenticated relay',
      });
    }

    const production = Boolean(this.config.get<boolean>('app.production'));
    if (
      production &&
      settings.securityMode === 'none' &&
      isIP(normalizedHost) !== 0 &&
      !isPrivateOrLoopbackAddress(normalizedHost)
    ) {
      throw new BadRequestException({
        code: 'MAIL_PLAINTEXT_PUBLIC_FORBIDDEN',
        message:
          'Unencrypted SMTP (securityMode: none) in production is only permitted for private or loopback relays (RFC 8314)',
      });
    }

    return {
      ...settings,
      host: normalizedHost,
      secure: settings.securityMode === 'tls',
      ehloDomain: normalizedEhloDomain,
      fromEmail: normalizedFromEmail,
      envelopeFrom: normalizedEnvelopeFrom,
      replyTo: normalizedReplyTo,
    };
  }

  mailTransportChanged(current: MailSettings, next: MailSettings) {
    return (
      current.host !== next.host ||
      current.port !== next.port ||
      current.securityMode !== next.securityMode ||
      current.secure !== next.secure ||
      current.username !== next.username ||
      current.password !== next.password ||
      current.authMethod !== next.authMethod ||
      current.ehloDomain !== next.ehloDomain ||
      current.fromName !== next.fromName ||
      current.fromEmail !== next.fromEmail ||
      current.envelopeFrom !== next.envelopeFrom ||
      current.replyTo !== next.replyTo
    );
  }

  private normalizeStoredMailSettings(stored: JsonRecord): MailSettings {
    const defaults = this.defaultMailSettings();
    const readString = (value: unknown, fallback = '') =>
      typeof value === 'string' ? value : fallback;
    const host = readString(stored.host, defaults.host).trim();
    const securityMode = isMailSecurityMode(stored.securityMode)
      ? stored.securityMode
      : typeof stored.secure === 'boolean'
        ? stored.secure
          ? 'tls'
          : 'starttls'
        : defaults.securityMode;
    return {
      ...defaults,
      enabled:
        typeof stored.enabled === 'boolean' ? stored.enabled : defaults.enabled,
      providerPreset: normalizeMailProviderPreset(stored.providerPreset, host),
      host,
      port: Number(stored.port ?? defaults.port),
      securityMode,
      secure: securityMode === 'tls',
      username: readString(stored.username, defaults.username).trim(),
      password: readString(stored.password, defaults.password ?? ''),
      authMethod: normalizeMailAuthMethod(
        stored.authMethod ?? defaults.authMethod,
      ),
      ehloDomain: readString(stored.ehloDomain, defaults.ehloDomain).trim(),
      fromName:
        readString(stored.fromName, defaults.fromName).trim() || 'ICEDR',
      fromEmail: readString(stored.fromEmail, defaults.fromEmail).trim(),
      envelopeFrom: readString(
        stored.envelopeFrom,
        defaults.envelopeFrom,
      ).trim(),
      replyTo: readString(stored.replyTo, defaults.replyTo).trim(),
      verifiedAt:
        typeof stored.verifiedAt === 'string' ? stored.verifiedAt : null,
    };
  }

  private async recordAdminSettingsAudit(
    action: string,
    target: string,
    metadata: Record<string, unknown>,
  ) {
    if (
      !this.prisma?.auditEvent ||
      typeof this.prisma.auditEvent.create !== 'function'
    ) {
      return;
    }
    const actorUserId =
      typeof metadata.actorUserId === 'string' && metadata.actorUserId.trim()
        ? metadata.actorUserId.trim()
        : undefined;
    try {
      await this.prisma.auditEvent.create({
        data: {
          id: `audit_${randomBytes(12).toString('base64url')}`,
          action,
          actor: actorUserId ? 'account' : 'system',
          target,
          workspaceId: null,
          metadata: {
            ...metadata,
            ...(actorUserId ? { actorUserId } : {}),
            result: 'success',
          },
        },
      });
    } catch {
      return;
    }
  }
}

function parseSettingsRecord(value: unknown): JsonRecord {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as JsonRecord;
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as JsonRecord;
      }
    } catch {
      return {};
    }
  }
  return {};
}
