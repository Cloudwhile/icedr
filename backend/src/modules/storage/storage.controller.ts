import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../common/security/audit-metadata';
import { RunBlobReconcileDto } from './storage-reconcile.dto';
import {
  UpdateStorageSettingsDto,
  UpdateUserStorageQuotaDto,
  UpdateWorkspaceQuotaDto,
} from './storage-settings.dto';
import { StorageService } from './storage.service';

@ApiTags('storage')
@Controller('storage')
export class StorageController {
  constructor(
    private readonly storageService: StorageService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Get('profile')
  async getProfile(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.storageService.getProfile();
  }

  @Get('settings')
  async getSettings(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.storageService.getSettings();
  }

  @Get('usage')
  async getUsage(
    @Query('workspaceId') workspaceId = 'workspace-default',
    @Query('spaceScope') spaceScope?: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'read',
    );
    return this.storageService.getUsage(workspaceId, {
      spaceScope,
      userId: session.user.id,
    });
  }

  @Get('usage/breakdown')
  async getUsageBreakdown(
    @Query('workspaceId') workspaceId = 'workspace-default',
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.storageService.getUsageBreakdown(workspaceId);
  }

  @Patch('usage/quota')
  async updateWorkspaceQuota(
    @Body() dto: UpdateWorkspaceQuotaDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.updateWorkspaceQuota(
      dto,
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Patch('usage/user-quota')
  async updateUserStorageQuota(
    @Body() dto: UpdateUserStorageQuotaDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.updateUserStorageQuota(
      dto,
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Get('reconcile/tasks')
  async listReconcileTasks(
    @Query('limit') limit?: string,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    let parsedLimit: number | undefined;
    if (limit !== undefined && limit.trim() !== '') {
      const normalized = limit.trim();
      if (!/^\d+$/.test(normalized)) {
        throw new BadRequestException('limit must be a positive integer');
      }
      parsedLimit = Number.parseInt(normalized, 10);
      if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
        throw new BadRequestException('limit must be a positive integer');
      }
    }
    return this.storageService.listReconcileTasks(parsedLimit);
  }

  @Post('reconcile')
  @HttpCode(HttpStatus.OK)
  async reconcileObjects(
    @Body() dto: RunBlobReconcileDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.reconcileObjects(
      dto,
      session.user.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Patch('settings')
  async updateSettings(
    @Body() dto: UpdateStorageSettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.updateSettings(
      dto,
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Post('settings/test')
  @HttpCode(HttpStatus.OK)
  async testSettings(
    @Body() dto: UpdateStorageSettingsDto,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'storage', 'manage');
    return this.storageService.testSettings(dto);
  }
}
