import {
  Body,
  Controller,
  Delete,
  Get,
  Head,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
  Headers,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuditActor } from '../logs/audit-events';
import {
  createRequestAuditMetadata,
  createVisitorAuditMetadata,
} from '../../common/security/audit-metadata';
import { AdminGuardService } from '../../common/security/admin-guard.service';
import {
  applyDownloadErrorHeaders,
  writeDownloadHeadResponse,
  writeDownloadResponse,
} from '../../common/http/download-response';
import type { AuthUserResponse } from '../auth/core/auth.dto';
import {
  SendShareEmailCodeDto,
  VerifyShareEmailCodeDto,
  VerifySharePasscodeDto,
} from './share-access.dto';
import {
  BatchRevokeSharesDto,
  CreateShareDownloadIntentDto,
  CreateShareDto,
  RenewShareDto,
} from './shares.dto';
import { SharesService } from './shares.service';

@ApiTags('shares')
@Controller('shares')
export class SharesController {
  constructor(
    private readonly sharesService: SharesService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  private getShareAccess(
    session: Awaited<ReturnType<AdminGuardService['requireSession']>>,
  ) {
    return {
      actorDisplayName:
        session.user.displayName || session.user.email || session.user.id,
      actorRole: session.user.role,
      actorUserId: session.user.id,
      ...(session.user.workspaceRoles !== undefined
        ? { workspaceRoles: session.user.workspaceRoles }
        : {}),
    };
  }

  @Post()
  async createShare(
    @Body() dto: CreateShareDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'share',
      'write',
    );
    return this.sharesService.createShare(
      dto,
      createRequestAuditMetadata(session, request),
      this.getShareAccess(session),
    );
  }

  @Get()
  async listShares(
    @Query('workspaceId') workspaceId?: string,
    @Headers('authorization') authorization?: string,
    @Query()
    query: {
      createdFrom?: string;
      createdTo?: string;
      owner?: string;
      scope?: 'all' | 'mine' | 'workspace';
      status?: 'active' | 'exhausted' | 'expired' | 'expiring' | 'revoked';
    } = {},
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'share',
      'read',
    );
    const access = this.getShareAccess(session);
    const hasFilters = Boolean(
      query.scope ||
      query.status ||
      query.owner ||
      query.createdFrom ||
      query.createdTo,
    );
    if (!hasFilters) {
      return this.sharesService.listShares(workspaceId, access);
    }
    return this.sharesService.listShares(workspaceId, access, {
      createdFrom: query.createdFrom,
      createdTo: query.createdTo,
      owner: query.owner,
      scope: query.scope,
      status: query.status,
    });
  }

  @Post('batch-revoke')
  @HttpCode(HttpStatus.OK)
  async batchRevokeShares(
    @Body() dto: BatchRevokeSharesDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'share',
      'write',
    );
    return this.sharesService.batchRevokeShares(
      dto.tokens,
      createRequestAuditMetadata(session, request),
      this.getShareAccess(session),
    );
  }

  @Patch(':token/renew')
  async renewShare(
    @Param('token') token: string,
    @Body() dto: RenewShareDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'share',
      'write',
    );
    return this.sharesService.renewShare(
      token,
      dto.extendDays,
      createRequestAuditMetadata(session, request),
      this.getShareAccess(session),
    );
  }

  @Get(':token/management')
  async getManagedShare(
    @Param('token') token: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'share',
      'read',
    );
    return this.sharesService.getManagedShare(
      token,
      this.getShareAccess(session),
    );
  }

  @Get(':token/analytics')
  async getShareAnalytics(
    @Param('token') token: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'share',
      'read',
    );
    return this.sharesService.getShareAnalytics(
      token,
      this.getShareAccess(session),
    );
  }

  @Get(':token')
  @Header('Vary', 'Authorization, X-Share-Access-Session')
  async getShare(
    @Param('token') token: string,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-share-access-session') accessSessionId: string | undefined,
    @Req() request: Request,
  ) {
    const audit = await this.resolveShareRequestAudit(authorization, request);
    return this.sharesService.getShare(token, audit.metadata, {
      actor: audit.actor,
      accessSessionId,
      accountUser: audit.user,
    });
  }

  @Delete(':token')
  async revokeShare(
    @Param('token') token: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'share',
      'write',
    );
    return this.sharesService.revokeShare(
      token,
      createRequestAuditMetadata(session, request),
      this.getShareAccess(session),
    );
  }

  @Post(':token/access-sessions/anonymous')
  createAnonymousAccessSession(
    @Param('token') token: string,
    @Req() request: Request,
  ) {
    return this.sharesService.createAnonymousAccessSession(
      token,
      createVisitorAuditMetadata(request),
    );
  }

  @Post(':token/access-sessions/passcode')
  async verifyPasscodeAccessSession(
    @Param('token') token: string,
    @Body() dto: VerifySharePasscodeDto,
    @Headers('authorization') authorization: string | undefined,
    @Req() request: Request,
  ) {
    const audit = await this.resolveShareRequestAudit(authorization, request);
    return this.sharesService.verifyPasscodeAccessSession(
      token,
      dto,
      audit.metadata,
      audit.user,
    );
  }

  @Post(':token/access-sessions/email-code')
  sendEmailAccessCode(
    @Param('token') token: string,
    @Body() dto: SendShareEmailCodeDto,
    @Req() request: Request,
  ) {
    const rawAcceptLanguage: unknown = request?.headers?.['accept-language'];
    const acceptLanguage =
      typeof rawAcceptLanguage === 'string'
        ? rawAcceptLanguage
        : Array.isArray(rawAcceptLanguage) &&
            typeof rawAcceptLanguage[0] === 'string'
          ? rawAcceptLanguage[0]
          : undefined;
    const visitor = createVisitorAuditMetadata(request);
    if (acceptLanguage) {
      return this.sharesService.sendEmailAccessCode(
        token,
        dto,
        visitor,
        resolveShareEmailLocale(acceptLanguage),
      );
    }
    return this.sharesService.sendEmailAccessCode(token, dto, visitor);
  }

  @Post(':token/access-sessions/verify-email')
  verifyEmailAccessCode(
    @Param('token') token: string,
    @Body() dto: VerifyShareEmailCodeDto,
    @Req() request: Request,
  ) {
    return this.sharesService.verifyEmailAccessCode(
      token,
      dto,
      createVisitorAuditMetadata(request),
    );
  }

  @Post(':token/access-sessions/account')
  async createAccountAccessSession(
    @Param('token') token: string,
    @Headers('authorization') authorization: string | undefined,
    @Req() request: Request,
  ) {
    const session = await this.adminGuard.requireSession(authorization);
    return this.sharesService.createVerifiedAccountAccessSession(
      token,
      session.user,
      createRequestAuditMetadata(session, request),
    );
  }

  @Post(':token/items/:nodeId/download-intents')
  @Header('Vary', 'Authorization, X-Share-Access-Session')
  async createDownloadIntent(
    @Param('token') token: string,
    @Param('nodeId') nodeId: string,
    @Body() dto: CreateShareDownloadIntentDto,
    @Headers('x-share-access-session') accessSessionId?: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const audit = await this.resolveShareRequestAudit(authorization, request);
    return this.sharesService.createDownloadIntent(
      token,
      nodeId,
      accessSessionId,
      audit.metadata,
      audit.user,
      dto.purpose ?? 'download',
    );
  }

  @Get(':token/items/:nodeId/download')
  async downloadSharedNode(
    @Param('token') token: string,
    @Param('nodeId') nodeId: string,
    @Query('downloadId') downloadId: string,
    @Headers('range') range: string | undefined,
    @Headers('if-range') ifRange: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      const download = await this.sharesService.downloadSharedNode(
        token,
        nodeId,
        downloadId,
        createVisitorAuditMetadata(request),
        { ifRange, range },
      );
      return writeDownloadResponse(download, request, response);
    } catch (error) {
      applyDownloadErrorHeaders(error, response);
      throw error;
    }
  }

  @Head(':token/items/:nodeId/download')
  async headSharedNode(
    @Param('token') token: string,
    @Param('nodeId') nodeId: string,
    @Query('downloadId') downloadId: string,
    @Headers('range') range: string | undefined,
    @Headers('if-range') ifRange: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      const head = await this.sharesService.headSharedNode(
        token,
        nodeId,
        downloadId,
        createVisitorAuditMetadata(request),
        { ifRange, range },
      );
      writeDownloadHeadResponse(head, response, request);
    } catch (error) {
      applyDownloadErrorHeaders(error, response);
      throw error;
    }
  }

  @Post(':token/items/:nodeId/preview-intents')
  @Header('Vary', 'Authorization, X-Share-Access-Session')
  async createPreviewIntent(
    @Param('token') token: string,
    @Param('nodeId') nodeId: string,
    @Headers('x-share-access-session') accessSessionId?: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const audit = await this.resolveShareRequestAudit(authorization, request);
    return this.sharesService.createPreviewIntent(
      token,
      nodeId,
      accessSessionId,
      audit.metadata,
      audit.user,
    );
  }

  @Get(':token/items/:nodeId/preview/status')
  @Header('Vary', 'Authorization, X-Share-Access-Session')
  async getPreviewStatus(
    @Param('token') token: string,
    @Param('nodeId') nodeId: string,
    @Query('previewId') previewId: string,
    @Headers('x-share-access-session') accessSessionId: string | undefined,
    @Headers('authorization') authorization: string | undefined,
    @Req() request: Request,
  ) {
    const audit = await this.resolveShareRequestAudit(authorization, request);
    return this.sharesService.getPreviewStatus(
      token,
      nodeId,
      previewId,
      accessSessionId,
      audit.metadata,
      audit.user,
    );
  }

  private async resolveShareRequestAudit(
    authorization: string | undefined,
    request?: Request,
  ): Promise<{
    actor: AuditActor;
    metadata: Record<string, unknown>;
    user?: AuthUserResponse;
  }> {
    if (!authorization) {
      return {
        actor: 'visitor',
        metadata: createVisitorAuditMetadata(request),
      };
    }

    try {
      const session = await this.adminGuard.requireSession(authorization);
      return {
        actor: 'account',
        metadata: createRequestAuditMetadata(session, request),
        user: session.user,
      };
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      return {
        actor: 'visitor',
        metadata: createVisitorAuditMetadata(request),
      };
    }
  }
}

function resolveShareEmailLocale(acceptLanguage?: string): 'en' | 'zh' {
  const normalized = acceptLanguage?.toLowerCase() ?? '';
  return normalized.includes('zh') ? 'zh' : 'en';
}
