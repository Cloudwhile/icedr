import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Optional,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../../common/security/audit-metadata';
import {
  UpdateOAuthSettingsDto,
  UpdatePasskeySettingsDto,
  UpdateSiteSettingsDto,
  UpsertTranslationBundleDto,
  VerifyDatabaseDto,
} from './settings.dto';
import { SettingsService } from './settings.service';
import {
  setupTokenHeader,
  SetupAuthorizationService,
} from '../setup/setup-authorization.service';
import { SetupOperationService } from '../setup/setup-operation.service';
import { SetupRateLimitService } from '../setup/setup-rate-limit.service';

@ApiTags('site')
@Controller('site/settings')
export class SiteSettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Get('public')
  getPublicSettings() {
    return this.settingsService.getPublicSiteSettings();
  }

  @Get('public/translations')
  getPublicTranslations() {
    return this.settingsService.getTranslationSettings();
  }

  @Get()
  async getSettings(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.settingsService.getAdminSettings();
  }

  @Patch()
  async updateSettings(
    @Body() dto: UpdateSiteSettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    return this.settingsService.updateSiteSettings(
      dto,
      actor?.user?.id,
      createRequestAuditMetadata(actor, request),
    );
  }

  @Get('translations')
  async getTranslations(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.settingsService.getTranslationSettings();
  }

  @Post('translations')
  async upsertTranslation(
    @Body() dto: UpsertTranslationBundleDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    return this.settingsService.upsertTranslationBundle(
      dto,
      actor?.user?.id,
      createRequestAuditMetadata(actor, request),
    );
  }
}

@ApiTags('setup')
@Controller('setup')
export class SetupController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly setupAuthorization: SetupAuthorizationService,
    private readonly setupOperation: SetupOperationService,
    @Optional() private readonly setupRateLimit?: SetupRateLimitService,
  ) {}

  @Get('status')
  async getStatus(
    @Headers(setupTokenHeader) setupToken?: string,
    @Req() request?: Request,
  ) {
    if (this.setupRateLimit) {
      await this.setupRateLimit.assertAllowed(request, {
        action: 'setup:status:source',
        limit: 60,
        windowSeconds: 60,
      });
    }
    return this.settingsService.getSetupStatus(
      this.setupAuthorization.inspectToken(setupToken),
    );
  }

  @Post('verify-database')
  @HttpCode(HttpStatus.OK)
  async verifyDatabase(
    @Body() dto: VerifyDatabaseDto,
    @Headers(setupTokenHeader) setupToken?: string,
    @Req() request?: Request,
  ) {
    if (this.setupRateLimit) {
      await this.setupRateLimit.assertAllowed(request, {
        action: 'setup:verify-database:source',
        limit: 12,
        windowSeconds: 900,
      });
    }
    this.setupAuthorization.requireToken(setupToken);
    return this.setupOperation.runExclusive('verify-database', dto, () =>
      this.settingsService.verifyDatabase(dto),
    );
  }
}

const oauthTestWindowMs = 5 * 60 * 1000;
const oauthTestMaxAttempts = 10;

@ApiTags('identity')
@Controller('identity/oauth/settings')
export class OAuthSettingsController {
  private readonly testAttempts = new Map<string, number[]>();

  constructor(
    private readonly settingsService: SettingsService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Get()
  async getSettings(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.settingsService.toOAuthResponse(
      await this.settingsService.getOAuthSettings(),
    );
  }

  @Get('providers')
  async listProviders(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.settingsService.listOAuthProviders();
  }

  @Post('providers/test')
  @HttpCode(HttpStatus.OK)
  async testProvider(
    @Body() dto: UpdateOAuthSettingsDto,
    @Headers('authorization') authorization?: string,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    this.assertOAuthTestRateLimit(actor?.user?.id ?? 'admin');
    return this.settingsService.testOAuthProvider(dto);
  }
  @Post('providers')
  async createProvider(
    @Body() dto: UpdateOAuthSettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(actor, request, 'admin-security');
    }
    return this.settingsService.createOAuthProvider(
      dto,
      actor.user.id,
      createRequestAuditMetadata(actor, request),
    );
  }

  @Patch('providers/:id')
  async updateProvider(
    @Param('id') id: string,
    @Body() dto: UpdateOAuthSettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(actor, request, 'admin-security');
    }
    return this.settingsService.updateOAuthProvider(
      id,
      dto,
      actor.user.id,
      createRequestAuditMetadata(actor, request),
    );
  }

  @Post('providers/:id/activate')
  @HttpCode(HttpStatus.OK)
  async activateProvider(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(actor, request, 'admin-security');
    }
    return this.settingsService.updateOAuthProvider(
      id,
      { enabled: true },
      actor.user.id,
      createRequestAuditMetadata(actor, request),
    );
  }

  @Delete('providers/:id')
  async deleteProvider(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(actor, request, 'admin-security');
    }
    return this.settingsService.deleteOAuthProvider(
      id,
      actor.user.id,
      createRequestAuditMetadata(actor, request),
    );
  }

  @Patch()
  async updateSettings(
    @Body() dto: UpdateOAuthSettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(actor, request, 'admin-security');
    }
    return this.settingsService.updateOAuthSettings(
      dto,
      actor.user.id,
      createRequestAuditMetadata(actor, request),
    );
  }

  private assertOAuthTestRateLimit(actorKey: string) {
    const now = Date.now();
    const recent = (this.testAttempts.get(actorKey) ?? []).filter(
      (timestamp) => now - timestamp < oauthTestWindowMs,
    );
    if (recent.length >= oauthTestMaxAttempts) {
      const oldest = recent[0] ?? now;
      const retryAfter = Math.max(
        1,
        Math.ceil((oldest + oauthTestWindowMs - now) / 1000),
      );
      throw new HttpException(
        {
          code: 'OAUTH_TEST_RATE_LIMITED',
          message:
            'Too many OAuth connection tests requested; please wait before trying again',
          retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.testAttempts.set(actorKey, recent);
  }
}

@ApiTags('auth')
@Controller('auth/passkeys/settings')
export class PasskeySettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Get()
  async getSettings(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.settingsService.getPasskeySettings();
  }

  @Patch()
  async updateSettings(
    @Body() dto: UpdatePasskeySettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(actor, request, 'admin-security');
    }
    return this.settingsService.updatePasskeySettings(
      dto,
      actor?.user?.id,
      createRequestAuditMetadata(actor, request),
    );
  }
}
