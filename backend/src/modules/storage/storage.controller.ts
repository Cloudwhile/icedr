import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../common/security/audit-metadata';
import {
  CreateStorageMigrationTaskDto,
  RetryStorageMigrationTaskDto,
  type StorageMigrationResultStatus,
} from './storage-migration.dto';
import { StorageMigrationService } from './storage-migration.service';
import {
  ActivateStoragePolicyDto,
  CreateStoragePolicyDto,
  TestStoragePolicyDto,
  UpdateStorageMountDto,
  UpdateStoragePolicyDto,
} from './storage-policies.dto';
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
    @Optional() private readonly migrationService?: StorageMigrationService,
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

  @Get('placement')
  async getPlacementSummary(
    @Query('workspaceId') workspaceId?: string,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.storageService.getPlacementSummary(
      workspaceId?.trim() || undefined,
    );
  }

  @Get('policies')
  async listPolicies(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.storageService.listPolicies();
  }

  @Post('policies')
  @HttpCode(HttpStatus.CREATED)
  async createPolicy(
    @Body() dto: CreateStoragePolicyDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.createPolicy(
      dto,
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Patch('policies/:policyId')
  async updatePolicy(
    @Param('policyId') policyId: string,
    @Body() dto: UpdateStoragePolicyDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.updatePolicy(
      policyId,
      dto,
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Post('policies/:policyId/activate')
  @HttpCode(HttpStatus.OK)
  async activatePolicy(
    @Param('policyId') policyId: string,
    @Body() dto: ActivateStoragePolicyDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.activatePolicy(
      policyId,
      dto ?? {},
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Delete('policies/:policyId')
  async deletePolicy(
    @Param('policyId') policyId: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.deletePolicy(
      policyId,
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Post('policies/test')
  @HttpCode(HttpStatus.OK)
  async testPolicy(
    @Body() dto: TestStoragePolicyDto,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'storage', 'manage');
    return this.storageService.testPolicy(dto);
  }

  @Get('mounts')
  async listMounts(
    @Query('workspaceId') workspaceId = 'workspace-default',
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.storageService.listMounts(
      workspaceId.trim() || 'workspace-default',
    );
  }

  @Get('mounts/effective')
  async getEffectiveMount(
    @Query('workspaceId') workspaceId = 'workspace-default',
    @Query('nodeId') nodeId?: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'read',
    );
    return this.storageService.resolveEffectiveSummaryForNode(
      workspaceId.trim() || 'workspace-default',
      nodeId?.trim() || null,
      {
        actorUserId: session?.user?.id,
        enforceNodeAccess: true,
      },
    );
  }

  @Put('mounts/workspace/:workspaceId')
  async setWorkspaceMount(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateStorageMountDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.setWorkspaceMount(
      workspaceId,
      dto ?? {},
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Put('mounts/folder/:nodeId')
  async setFolderMount(
    @Param('nodeId') nodeId: string,
    @Body() dto: UpdateStorageMountDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.storageService.setFolderMount(
      nodeId,
      dto ?? {},
      session?.user?.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Get('migrations')
  async listMigrationTasks(
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('workspaceId') workspaceId?: string,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.requireMigrationService().listTasks({
      limit: this.parseOptionalPositiveInt(limit, 'limit'),
      offset: this.parseOptionalNonNegativeInt(offset, 'offset'),
      workspaceId,
    });
  }

  @Post('migrations')
  @HttpCode(HttpStatus.CREATED)
  async createMigrationTask(
    @Body() dto: CreateStorageMigrationTaskDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.requireMigrationService().createTask(
      dto,
      session.user.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Get('migrations/:taskId')
  async getMigrationTask(
    @Param('taskId') taskId: string,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.requireMigrationService().getTask(taskId);
  }

  @Get('migrations/:taskId/results')
  async listMigrationTaskResults(
    @Param('taskId') taskId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Headers('authorization') authorization?: string,
  ) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    let parsedStatus: StorageMigrationResultStatus | undefined;
    if (status !== undefined && status.trim() !== '') {
      const normalized = status.trim();
      if (
        normalized !== 'migrated' &&
        normalized !== 'skipped' &&
        normalized !== 'failed'
      ) {
        throw new BadRequestException(
          'status must be migrated, skipped, or failed',
        );
      }
      parsedStatus = normalized;
    }
    return this.requireMigrationService().listResults(taskId, {
      limit: this.parseOptionalPositiveInt(limit, 'limit'),
      offset: this.parseOptionalNonNegativeInt(offset, 'offset'),
      status: parsedStatus,
    });
  }

  @Post('migrations/:taskId/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelMigrationTask(
    @Param('taskId') taskId: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.requireMigrationService().cancelTask(
      taskId,
      session.user.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Post('migrations/:taskId/retry')
  @HttpCode(HttpStatus.CREATED)
  async retryMigrationTask(
    @Param('taskId') taskId: string,
    @Body() dto: RetryStorageMigrationTaskDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.requireMigrationService().retryTask(
      taskId,
      dto ?? {},
      session.user.id,
      createRequestAuditMetadata(session, request),
    );
  }

  private requireMigrationService() {
    if (!this.migrationService) {
      throw new ServiceUnavailableException(
        'Storage migration service is unavailable',
      );
    }
    return this.migrationService;
  }

  private parseOptionalPositiveInt(value: string | undefined, name: string) {
    if (value === undefined || value.trim() === '') return undefined;
    const normalized = value.trim();
    if (!/^\d+$/.test(normalized)) {
      throw new BadRequestException(`${name} must be a positive integer`);
    }
    const parsed = Number.parseInt(normalized, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new BadRequestException(`${name} must be a positive integer`);
    }
    return parsed;
  }

  private parseOptionalNonNegativeInt(value: string | undefined, name: string) {
    if (value === undefined || value.trim() === '') return undefined;
    const normalized = value.trim();
    if (!/^\d+$/.test(normalized)) {
      throw new BadRequestException(`${name} must be a non-negative integer`);
    }
    const parsed = Number.parseInt(normalized, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new BadRequestException(`${name} must be a non-negative integer`);
    }
    return parsed;
  }
}
