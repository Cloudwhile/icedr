import {
  Body,
  Controller,
  Get,
  Headers,
  Optional,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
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

@ApiTags('mail')
@Controller('mail/settings')
export class MailSettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly mailService: MailService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Get()
  async getSettings(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requireAdminSession(authorization);
    return this.settingsService.toMailResponse(
      await this.settingsService.getMailSettings(),
    );
  }

  @Patch()
  async updateSettings(
    @Body() dto: UpdateMailSettingsDto,
    @Headers('authorization') authorization?: string,
  ) {
    const actor = await this.adminGuard.requireAdminSession(authorization);
    return this.settingsService.updateMailSettings(dto, actor?.user?.id);
  }

  @Post('test')
  async testSettings(
    @Body() dto: TestMailSettingsDto,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requireAdminSession(authorization);
    return this.mailService.sendTestMessage(dto.recipientEmail);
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
