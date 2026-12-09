import { Body, Controller, Headers, Put, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../../common/security/audit-metadata';
import {
  UpdateAdminAuthPolicyDto,
  UpdateAdminStoragePolicyDto,
} from './admin-policies.dto';
import { AdminPoliciesService } from './admin-policies.service';

@ApiTags('admin')
@Controller('admin')
export class AdminPoliciesController {
  constructor(
    private readonly policies: AdminPoliciesService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Put('storage-policy')
  async updateStoragePolicy(
    @Body() dto: UpdateAdminStoragePolicyDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'storage',
      'manage',
    );
    return this.policies.updateStoragePolicy(
      dto,
      session.user.id,
      createRequestAuditMetadata(session, request),
    );
  }

  @Put('auth-policy')
  async updateAuthPolicy(
    @Body() dto: UpdateAdminAuthPolicyDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requireAdminSession(authorization);
    if (typeof this.adminGuard.requireStepUp === 'function') {
      await this.adminGuard.requireStepUp(session, request, 'admin-security');
    }
    return this.policies.updateAuthPolicy(
      dto,
      session.user.id,
      createRequestAuditMetadata(session, request),
    );
  }
}
