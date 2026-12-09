import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  Query,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminGuardService } from '../../common/security/admin-guard.service';
import { createAttachmentContentDisposition } from '../../common/security/file-name-policy';
import type {
  AuditActor,
  AuditExportFormat,
  AuditResourceType,
  AuditResult,
  AuditRiskLevel,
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
  riskLevel?: AuditRiskLevel;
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

type AuditExportQuery = Omit<AuditEventsQuery, 'limit' | 'offset'> & {
  format?: AuditExportFormat;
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

  @Get('events/export')
  async exportEvents(
    @Headers('authorization') authorization: string | undefined,
    @Query() query: AuditExportQuery = {},
    @Res() response: Response,
  ) {
    await this.adminGuard.requirePermission(authorization, 'audit', 'read');
    const { format = 'csv', ...filters } = query;
    const exported = await this.auditService.exportEvents(filters, format);
    response.setHeader('Content-Type', exported.contentType);
    response.setHeader(
      'Content-Disposition',
      createAttachmentContentDisposition(exported.filename),
    );
    response.setHeader('Cache-Control', 'no-store');
    response.status(200).send(exported.body);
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
