import {
  Body,
  Controller,
  Delete,
  Get,
  Head,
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
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AdminGuardService } from '../../common/security/admin-guard.service';
import {
  applyDownloadErrorHeaders,
  writeDownloadHeadResponse,
  writeDownloadResponse,
} from '../../common/http/download-response';
import {
  createRequestAuditMetadata,
  createVisitorAuditMetadata,
} from '../../common/security/audit-metadata';
import {
  BatchFileNodeIdsDto,
  BatchMoveFileNodesDto,
  CompleteUploadPartDto,
  CompleteUploadDto,
  CopyFileNodeDto,
  CreateDownloadIntentDto,
  CreateFolderDto,
  CreateUploadIntentDto,
  ListFileNodesQueryDto,
  MoveFileNodeDto,
  RenameFileNodeDto,
  RestoreFileNodeDto,
  SearchFileNodesQueryDto,
  UpdateFilePolicyDto,
  UpdateFileNodeContentDto,
  UpdateFileNodeStateDto,
} from './file-nodes.dto';
import { matchesIfNoneMatchHeader } from './file-content-etag';
import { toPublicFileNode } from './file-node-public-response';
import { FileNodesService } from './file-nodes.service';
import { UpdateFileNodeTagsDto } from './file-tags.dto';
import { FileTagsService } from './file-tags.service';

@ApiTags('file-nodes')
@Controller('file-nodes')
export class FileNodesController {
  constructor(
    private readonly fileNodesService: FileNodesService,
    private readonly adminGuard: AdminGuardService,
    @Optional() private readonly fileTagsService?: FileTagsService,
  ) {}

  private getSessionActor(
    session: Awaited<ReturnType<AdminGuardService['requireSession']>>,
  ) {
    return session.user.displayName || session.user.email || session.user.id;
  }

  private getFileAccess(
    session: Awaited<ReturnType<AdminGuardService['requireSession']>>,
  ) {
    return {
      actorRole: session.user.role,
      actorUserId: session.user.id,
      ...(session.user.workspaceRoles !== undefined
        ? { workspaceRoles: session.user.workspaceRoles }
        : {}),
    };
  }

  @Get()
  async listFileNodes(
    @Headers('authorization') authorization?: string,
    @Query() query: ListFileNodesQueryDto = {},
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    const nodes = await this.fileNodesService.listFileNodes(
      query.workspaceId,
      query.parentNodeId,
      {
        ...this.getFileAccess(session),
        ownerUserId:
          query.spaceScope === 'personal' ? session.user.id : undefined,
        spaceScope: query.spaceScope,
        state: query.state,
        ...(query.tagId ? { tagId: query.tagId } : {}),
        ...(query.tagged !== undefined ? { tagged: query.tagged } : {}),
      },
    );
    return nodes.map(toPublicFileNode);
  }

  @Get('search')
  async searchFileNodes(
    @Query() query: SearchFileNodesQueryDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    const result = await this.fileNodesService.searchFileNodes(query, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
      ownerUserId:
        query.spaceScope === 'personal' ? session.user.id : undefined,
    });
    return {
      ...result,
      items: result.items.map(toPublicFileNode),
    };
  }

  @Get('trash-policy')
  async getTrashPolicy(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.fileNodesService.getFilePolicy();
  }

  @Patch('trash-policy')
  async updateTrashPolicy(
    @Body() dto: UpdateFilePolicyDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'settings',
      'manage',
    );
    return this.fileNodesService.updateFilePolicy(dto, {
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Post('trash/cleanup')
  @HttpCode(HttpStatus.OK)
  async cleanupTrash(
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'settings',
      'manage',
    );
    return this.fileNodesService.cleanupTrash(
      createRequestAuditMetadata(session, request),
    );
  }

  @Post('batch/archive')
  @HttpCode(HttpStatus.OK)
  async batchArchive(
    @Body() dto: BatchFileNodeIdsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const result = await this.fileNodesService.batchArchive(dto, {
      ...this.getFileAccess(session),
      actor: this.getSessionActor(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return {
      ...result,
      succeeded: result.succeeded.map(toPublicFileNode),
    };
  }

  @Post('batch/restore')
  @HttpCode(HttpStatus.OK)
  async batchRestore(
    @Body() dto: BatchFileNodeIdsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const result = await this.fileNodesService.batchRestore(dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return {
      ...result,
      succeeded: result.succeeded.map(toPublicFileNode),
    };
  }

  @Post('batch/move')
  @HttpCode(HttpStatus.OK)
  async batchMove(
    @Body() dto: BatchMoveFileNodesDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const result = await this.fileNodesService.batchMove(dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return {
      ...result,
      succeeded: result.succeeded.map(toPublicFileNode),
    };
  }

  @Post('batch/download-intents')
  async batchDownloadIntents(
    @Body() dto: BatchFileNodeIdsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'download',
    );
    return this.fileNodesService.createBatchDownloadIntents(dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Get('upload-sessions/:sessionId')
  async getUploadSession(
    @Param('sessionId') sessionId: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    return this.fileNodesService.getUploadSession(sessionId, session.user.id);
  }

  @Get(':id')
  async getFileNode(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    const node = await this.fileNodesService.getFileNode(
      id,
      this.getFileAccess(session),
    );
    return toPublicFileNode(node);
  }

  @Put(':id/tags')
  async updateFileNodeTags(
    @Param('id') id: string,
    @Body() dto: UpdateFileNodeTagsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    if (!this.fileTagsService) {
      const node = await this.fileNodesService.getFileNode(
        id,
        this.getFileAccess(session),
      );
      return toPublicFileNode(node);
    }
    const updated = await this.fileTagsService.updateNodeTags(id, dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(updated);
  }

  @Post('upload-intents')
  async createUploadIntent(
    @Body() dto: CreateUploadIntentDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileNodesService.createUploadIntent(dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
      ownerUserId: session.user.id,
    });
  }

  @Post('upload-completions')
  async completeUpload(
    @Body() dto: CompleteUploadDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const node = await this.fileNodesService.completeUpload(
      {
        ...dto,
        owner: this.getSessionActor(session),
      },
      {
        ...this.getFileAccess(session),
        auditMetadata: createRequestAuditMetadata(session, request),
        ownerUserId: session.user.id,
      },
    );
    return toPublicFileNode(node);
  }

  @Post('upload-sessions/:sessionId/parts/:partIndex/upload-intents')
  async createUploadPartIntent(
    @Param('sessionId') sessionId: string,
    @Param('partIndex') partIndex: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileNodesService.createUploadPartIntent(
      sessionId,
      Number(partIndex),
      session.user.id,
    );
  }

  @Post('upload-sessions/:sessionId/parts/:partIndex/completions')
  async completeUploadPart(
    @Param('sessionId') sessionId: string,
    @Param('partIndex') partIndex: string,
    @Body() dto: CompleteUploadPartDto,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileNodesService.completeUploadPart(
      sessionId,
      Number(partIndex),
      dto,
      session.user.id,
    );
  }

  @Put('upload-sessions/:sessionId/chunks/:partIndex')
  async uploadChunk(
    @Param('sessionId') sessionId: string,
    @Param('partIndex') partIndex: string,
    @Req() request: Request,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileNodesService.uploadChunk(
      sessionId,
      Number(partIndex),
      request,
      session.user.id,
    );
  }

  @Post('upload-sessions/:sessionId/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelUploadSession(
    @Param('sessionId') sessionId: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileNodesService.cancelUploadSession(sessionId, {
      auditMetadata: createRequestAuditMetadata(session, request),
      ownerUserId: session.user.id,
    });
  }

  @Post('folders')
  async createFolder(
    @Body() dto: CreateFolderDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const node = await this.fileNodesService.createFolder({
      ...dto,
      ...this.getFileAccess(session),
      owner: this.getSessionActor(session),
      auditMetadata: createRequestAuditMetadata(session, request),
      ownerUserId: session.user.id,
    });
    return toPublicFileNode(node);
  }

  @Patch(':id')
  async renameFileNode(
    @Param('id') id: string,
    @Body() dto: RenameFileNodeDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const node = await this.fileNodesService.renameFileNode(id, dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(node);
  }

  @Post(':id/move')
  @HttpCode(HttpStatus.OK)
  async moveFileNode(
    @Param('id') id: string,
    @Body() dto: MoveFileNodeDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const node = await this.fileNodesService.moveFileNode(id, dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(node);
  }

  @Post(':id/copy')
  async copyFileNode(
    @Param('id') id: string,
    @Body() dto: CopyFileNodeDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const node = await this.fileNodesService.copyFileNode(id, dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(node);
  }

  @Get(':id/content')
  async getFileNodeContent(
    @Param('id') id: string,
    @Query('headOnly') headOnly?: string,
    @Headers('authorization') authorization?: string,
    @Headers('if-none-match') ifNoneMatch?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    const isHeadOnly = headOnly === 'true' || headOnly === '1';
    const result = await this.fileNodesService.getFileNodeContent(id, {
      ...this.getFileAccess(session),
      ...(isHeadOnly ? { headOnly: true } : {}),
    });
    if (response && result.etag) {
      response.setHeader('ETag', result.etag);
      response.setHeader('Cache-Control', 'private, no-cache');
      if (matchesIfNoneMatchHeader(ifNoneMatch, result.etag)) {
        response.status(HttpStatus.NOT_MODIFIED);
        return undefined;
      }
    }
    return result;
  }

  @Patch(':id/content')
  async updateFileNodeContent(
    @Param('id') id: string,
    @Body() dto: UpdateFileNodeContentDto,
    @Headers('authorization') authorization?: string,
    @Headers('if-match') ifMatch?: string,
    @Req() request?: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const result = await this.fileNodesService.updateFileNodeContent(id, dto, {
      ...this.getFileAccess(session),
      actor: this.getSessionActor(session),
      auditMetadata: createRequestAuditMetadata(session, request),
      expectedEtag: ifMatch?.trim() || dto.expectedEtag?.trim(),
    });
    if (response && result.etag) {
      response.setHeader('ETag', result.etag);
    }
    return result;
  }

  @Get(':id/document-meta')
  async getFileNodeDocumentMeta(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    const result = await this.fileNodesService.getFileNodeDocumentMeta(
      id,
      this.getFileAccess(session),
    );
    if (response && result.etag) {
      response.setHeader('ETag', result.etag);
      response.setHeader('Cache-Control', 'private, no-cache');
    }
    return result;
  }

  @Put(':id/document-content')
  async updateFileNodeDocumentContent(
    @Param('id') id: string,
    @Req() request: Request,
    @Headers('authorization') authorization?: string,
    @Headers('if-match') ifMatch?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const result = await this.fileNodesService.updateFileNodeDocumentContent(
      id,
      request,
      {
        ...this.getFileAccess(session),
        actor: this.getSessionActor(session),
        auditMetadata: createRequestAuditMetadata(session, request),
        expectedEtag: ifMatch?.trim() || undefined,
      },
    );
    if (response && result.etag) {
      response.setHeader('ETag', result.etag);
    }
    return result;
  }

  @Patch(':id/state')
  async updateFileNodeState(
    @Param('id') id: string,
    @Body() dto: UpdateFileNodeStateDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const node = await this.fileNodesService.updateFileNodeState(id, dto, {
      ...this.getFileAccess(session),
      actor: this.getSessionActor(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(node);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  async restoreFileNode(
    @Param('id') id: string,
    @Body() dto: RestoreFileNodeDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const node = await this.fileNodesService.restoreFileNode(id, dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(node);
  }

  @Delete(':id')
  async permanentlyDeleteFileNode(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'delete',
    );
    return this.fileNodesService.permanentlyDeleteFileNode(id, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Post(':id/download-intents')
  async createDownloadIntent(
    @Param('id') id: string,
    @Body() dto: CreateDownloadIntentDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'download',
    );
    return this.fileNodesService.createDownloadIntent(id, dto, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Get(':id/download')
  async downloadFileNode(
    @Param('id') id: string,
    @Query('downloadId') downloadId: string,
    @Headers('range') range: string | undefined,
    @Headers('if-range') ifRange: string | undefined,
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ) {
    try {
      const download = await this.fileNodesService.downloadFileNode(
        id,
        downloadId,
        {
          auditMetadata: createVisitorAuditMetadata(request),
          ifRange,
          range,
        },
      );
      return writeDownloadResponse(download, request, response);
    } catch (error) {
      applyDownloadErrorHeaders(error, response);
      throw error;
    }
  }

  @Head(':id/download')
  async headFileNodeDownload(
    @Param('id') id: string,
    @Query('downloadId') downloadId: string,
    @Headers('range') range: string | undefined,
    @Headers('if-range') ifRange: string | undefined,
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ) {
    try {
      const head = await this.fileNodesService.headFileNodeDownload(
        id,
        downloadId,
        {
          auditMetadata: createVisitorAuditMetadata(request),
          ifRange,
          range,
        },
      );
      writeDownloadHeadResponse(head, response, request);
    } catch (error) {
      applyDownloadErrorHeaders(error, response);
      throw error;
    }
  }

  @Post(':id/preview-intents')
  async createPreviewIntent(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    return this.fileNodesService.createPreviewIntent(id, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Get(':id/preview/status')
  async getPreviewStatus(
    @Param('id') id: string,
    @Query('previewId') previewId: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    return this.fileNodesService.getPreviewStatus(
      id,
      previewId,
      this.getFileAccess(session),
    );
  }

  @Get(':id/versions')
  async listFileVersions(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    return this.fileNodesService.listFileVersions(
      id,
      this.getFileAccess(session),
    );
  }

  @Post(':id/versions/:versionId/download-intents')
  async createVersionDownloadIntent(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'download',
    );
    return this.fileNodesService.createVersionDownloadIntent(id, versionId, {
      ...this.getFileAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Get(':id/versions/:versionId/download')
  async downloadFileVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Query('downloadId') downloadId: string,
    @Headers('range') range: string | undefined,
    @Headers('if-range') ifRange: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      const download = await this.fileNodesService.downloadFileVersion(
        id,
        versionId,
        downloadId,
        {
          auditMetadata: createVisitorAuditMetadata(request),
          ifRange,
          range,
        },
      );
      return writeDownloadResponse(download, request, response);
    } catch (error) {
      applyDownloadErrorHeaders(error, response);
      throw error;
    }
  }

  @Head(':id/versions/:versionId/download')
  async headFileVersionDownload(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Query('downloadId') downloadId: string,
    @Headers('range') range: string | undefined,
    @Headers('if-range') ifRange: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      const head = await this.fileNodesService.headFileVersionDownload(
        id,
        versionId,
        downloadId,
        {
          auditMetadata: createVisitorAuditMetadata(request),
          ifRange,
          range,
        },
      );
      writeDownloadHeadResponse(head, response, request);
    } catch (error) {
      applyDownloadErrorHeaders(error, response);
      throw error;
    }
  }

  @Post(':id/versions/:versionId/restore')
  @HttpCode(HttpStatus.OK)
  async restoreFileVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const node = await this.fileNodesService.restoreFileVersion(id, versionId, {
      ...this.getFileAccess(session),
      actor: this.getSessionActor(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(node);
  }
}
