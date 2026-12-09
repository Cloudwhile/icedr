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
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../../common/security/audit-metadata';
import {
  TestMailSettingsDto,
  UpdateMailSettingsDto,
} from '../settings/settings.dto';
import { SettingsService } from '../settings/settings.service';
import {
  setupTokenHeader,
  SetupAuthorizationService,
} from '../setup/setup-authorization.service';
import { SetupOperationService } from '../setup/setup-operation.service';
import { SetupRateLimitService } from '../setup/setup-rate-limit.service';
import { MailService } from './mail.service';

const mailTestWindowMs = 5 * 60 * 1000;
const mailTestMaxAttempts = 5;

@ApiTags('mail')
@Controller('mail/settings')
export class MailSettingsController {
  private readonly testAttempts = new Map<string, number[]>();

  constructor(
    private readonly settingsService: SettingsService,
    private readonly mailService: MailService,
    private readonly adminGuard: AdminGuardService,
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

  @Post('test')
  @HttpCode(HttpStatus.OK)
  async testSettings(
    @Body() dto: TestMailSettingsDto,
    @Headers('authorization') authorization?: string,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    this.assertMailTestRateLimit(actor?.user?.id ?? 'admin');
    return this.mailService.sendTestMessage(dto.recipientEmail);
  }

  private assertMailTestRateLimit(actorKey: string) {
    const now = Date.now();
    const recent = (this.testAttempts.get(actorKey) ?? []).filter(
      (timestamp) => now - timestamp < mailTestWindowMs,
    );
    if (recent.length >= mailTestMaxAttempts) {
      const oldest = recent[0] ?? now;
      const retryAfter = Math.max(
        1,
        Math.ceil((oldest + mailTestWindowMs - now) / 1000),
      );
      throw new HttpException(
        {
          code: 'MAIL_TEST_RATE_LIMITED',
          message:
            'Too many SMTP test emails requested; please wait before trying again',
          retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.testAttempts.set(actorKey, recent);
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

  @Post('test')
  @HttpCode(HttpStatus.OK)
  async testSettings(
    @Body() dto: TestMailSettingsDto,
    @Headers(setupTokenHeader) setupToken?: string,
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
    return this.setupOperation.runExclusive('mail-test', dto, async () => {
      await this.settingsService.assertSetupOpen();
      return this.mailService.sendTestMessage(dto.recipientEmail);
    });
  }
}
