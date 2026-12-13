import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Optional,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../../common/security/audit-metadata';
import {
  DiagnoseMailSettingsDto,
  TestMailSettingsDto,
  UpdateMailSettingsDto,
  VerifyMailSettingsDto,
} from '../settings/settings.dto';
import { SettingsService } from '../settings/settings.service';
import {
  setupTokenHeader,
  SetupAuthorizationService,
} from '../setup/setup-authorization.service';
import { SetupOperationService } from '../setup/setup-operation.service';
import { SetupRateLimitService } from '../setup/setup-rate-limit.service';
import { MailDiagnosticsService } from './mail-diagnostics.service';
import type { MailLocale } from './mail-templates';
import { MailService } from './mail.service';

const mailTestWindowMs = 5 * 60 * 1000;
const mailTestMaxAttempts = 5;
const mailVerifyMaxAttempts = 15;
const mailDiagnosticsMaxAttempts = 20;

function resolveMailLocale(
  explicit?: MailLocale,
  acceptLanguage?: string,
): MailLocale {
  if (explicit === 'zh' || explicit === 'en') {
    return explicit;
  }
  const normalized = (acceptLanguage ?? '').toLowerCase();
  if (!normalized) return 'en';
  const zhIndex = normalized.indexOf('zh');
  const enIndex = normalized.indexOf('en');
  if (zhIndex >= 0 && (enIndex < 0 || zhIndex < enIndex)) {
    return 'zh';
  }
  return 'en';
}

@ApiTags('mail')
@Controller('mail/settings')
export class MailSettingsController {
  private readonly rateLimitAttempts = new Map<string, number[]>();

  constructor(
    private readonly settingsService: SettingsService,
    private readonly mailService: MailService,
    private readonly adminGuard: AdminGuardService,
    @Optional() private readonly diagnosticsService?: MailDiagnosticsService,
  ) {}

  @Get()
  async getSettings(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.settingsService.toMailResponse(
      await this.settingsService.getMailSettings(),
    );
  }

  @Patch()
  async updateSettings(
    @Body() dto: UpdateMailSettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(actor, request, 'admin-security');
    }
    return this.settingsService.updateMailSettings(
      dto,
      actor?.user?.id,
      createRequestAuditMetadata(actor, request),
    );
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  async verifySettings(
    @Body() dto: VerifyMailSettingsDto = {},
    @Headers('authorization') authorization?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    this.assertMailRateLimit(
      `verify:${actor?.user?.id ?? 'admin'}`,
      mailVerifyMaxAttempts,
      response,
    );
    return this.mailService.verifyTransportSettings(dto?.draft);
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  async testSettings(
    @Body() dto: TestMailSettingsDto,
    @Headers('authorization') authorization?: string,
    @Headers('accept-language') acceptLanguage?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    this.assertMailRateLimit(
      `test:${actor?.user?.id ?? 'admin'}`,
      mailTestMaxAttempts,
      response,
    );
    const locale = resolveMailLocale(dto.locale, acceptLanguage);
    return this.mailService.sendTestMessage(dto.recipientEmail, {
      locale,
      draft: dto.draft,
    });
  }

  @Post('diagnostics')
  @HttpCode(HttpStatus.OK)
  async diagnoseSettings(
    @Body() dto: DiagnoseMailSettingsDto = {},
    @Headers('authorization') authorization?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    this.assertMailRateLimit(
      `diagnostics:${actor?.user?.id ?? 'admin'}`,
      mailDiagnosticsMaxAttempts,
      response,
    );
    const settings = await this.mailService.resolveSettingsForDiagnostics(
      dto?.draft,
    );
    if (!this.diagnosticsService) {
      throw new HttpException(
        {
          code: 'MAIL_DIAGNOSTICS_UNAVAILABLE',
          message: 'Mail diagnostics service is unavailable',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return this.diagnosticsService.diagnose(settings);
  }

  private assertMailRateLimit(
    bucketKey: string,
    maxAttempts: number,
    response?: Response,
  ) {
    const now = Date.now();
    this.pruneExpiredAttempts(now);
    const recent = (this.rateLimitAttempts.get(bucketKey) ?? []).filter(
      (timestamp) => now - timestamp < mailTestWindowMs,
    );
    if (recent.length >= maxAttempts) {
      const oldest = recent[0] ?? now;
      const retryAfter = Math.max(
        1,
        Math.ceil((oldest + mailTestWindowMs - now) / 1000),
      );
      if (response && typeof response.setHeader === 'function') {
        response.setHeader('Retry-After', String(retryAfter));
      }
      throw new HttpException(
        {
          code: 'MAIL_TEST_RATE_LIMITED',
          message:
            'Too many SMTP verification requests; please wait before trying again',
          retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.rateLimitAttempts.set(bucketKey, recent);
  }

  private pruneExpiredAttempts(now: number) {
    for (const [key, timestamps] of this.rateLimitAttempts.entries()) {
      const active = timestamps.filter(
        (timestamp) => now - timestamp < mailTestWindowMs,
      );
      if (active.length === 0) {
        this.rateLimitAttempts.delete(key);
      } else if (active.length !== timestamps.length) {
        this.rateLimitAttempts.set(key, active);
      }
    }
  }
}

@ApiTags('setup')
@Controller('setup/mail')
export class SetupMailController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly mailService: MailService,
    private readonly setupAuthorization: SetupAuthorizationService,
    private readonly setupOperation: SetupOperationService,
    @Optional() private readonly setupRateLimit?: SetupRateLimitService,
  ) {}

  @Get()
  async getSettings(
    @Headers(setupTokenHeader) setupToken?: string,
    @Req() request?: Request,
  ) {
    if (this.setupRateLimit) {
      await this.setupRateLimit.assertAllowed(request, {
        action: 'setup:mail:source',
        limit: 30,
        windowSeconds: 300,
      });
    }
    this.setupAuthorization.requireToken(setupToken);
    await this.settingsService.assertSetupOpen();
    return this.settingsService.toMailResponse(
      await this.settingsService.getMailSettings(),
    );
  }

  @Patch()
  async updateSettings(
    @Body() dto: UpdateMailSettingsDto,
    @Headers(setupTokenHeader) setupToken?: string,
    @Req() request?: Request,
  ) {
    if (this.setupRateLimit) {
      await this.setupRateLimit.assertAllowed(request, {
        action: 'setup:mail:source',
        limit: 30,
        windowSeconds: 300,
      });
    }
    this.setupAuthorization.requireToken(setupToken);
    return this.setupOperation.runExclusive('mail-settings', dto, async () => {
      await this.settingsService.assertSetupOpen();
      return this.settingsService.updateMailSettings(dto);
    });
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  async verifySettings(
    @Body() dto: VerifyMailSettingsDto = {},
    @Headers(setupTokenHeader) setupToken?: string,
    @Req() request?: Request,
  ) {
    if (this.setupRateLimit) {
      await this.setupRateLimit.assertAllowed(request, {
        action: 'setup:mail-verify:source',
        limit: 20,
        windowSeconds: 900,
      });
    }
    this.setupAuthorization.requireToken(setupToken);
    return this.setupOperation.runExclusive('mail-verify', dto, async () => {
      await this.settingsService.assertSetupOpen();
      return this.mailService.verifyTransportSettings(dto?.draft);
    });
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  async testSettings(
    @Body() dto: TestMailSettingsDto,
    @Headers(setupTokenHeader) setupToken?: string,
    @Headers('accept-language') acceptLanguage?: string,
    @Req() request?: Request,
  ) {
    if (this.setupRateLimit) {
      await this.setupRateLimit.assertAllowed(request, {
        action: 'setup:mail-test:source',
        limit: 10,
        windowSeconds: 900,
      });
    }
    this.setupAuthorization.requireToken(setupToken);
    const locale = resolveMailLocale(dto.locale, acceptLanguage);
    return this.setupOperation.runExclusive('mail-test', dto, async () => {
      await this.settingsService.assertSetupOpen();
      return this.mailService.sendTestMessage(dto.recipientEmail, {
        locale,
        draft: dto.draft,
      });
    });
  }
}
