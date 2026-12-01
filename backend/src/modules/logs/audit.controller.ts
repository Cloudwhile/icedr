import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminGuardService } from '../../common/security/admin-guard.service';
import type {
  AuditActor,
  AuditResourceType,
  AuditResult,
  AuditSortBy,
  AuditSortDirection,
} from './audit-events';
import { AuditService } from './audit.service';

type AuditEventsQuery = {
  scope?: 'all' | 'system' | 'workspace';
  workspaceId?: string;
  shareToken?: string;
  nodeId?: string;
  actor?: AuditActor;
  action?: string;
  result?: AuditResult;
  resourceType?: AuditResourceType;
  ipAddress?: string;
  query?: string;
  createdFrom?: string;
  createdTo?: string;
  sortBy?: AuditSortBy;
  sortDirection?: AuditSortDirection;
  limit?: string;
  offset?: string;
};

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(
    private readonly auditService: AuditService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Get('events')
  async listEvents(
    @Headers('authorization') authorization?: string,
    @Query() query: AuditEventsQuery = {},
  ) {
    await this.adminGuard.requirePermission(authorization, 'audit', 'read');
    return this.auditService.listEvents({
      ...query,
      limit: parseAuditQueryInt(query.limit, 'limit', 1),
      offset: parseAuditQueryInt(query.offset, 'offset', 0),
    });
  }
}

function parseAuditQueryInt(
  raw: string | undefined,
  field: 'limit' | 'offset',
  min: number,
): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) {
    throw new BadRequestException(
      `${field} must be an integer greater than or equal to ${min}`,
    );
  }
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < min) {
    throw new BadRequestException(
      `${field} must be an integer greater than or equal to ${min}`,
    );
  }
  return value;
}
