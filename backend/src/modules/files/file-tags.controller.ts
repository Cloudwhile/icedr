import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuardService } from '../../common/security/admin-guard.service';
import { createRequestAuditMetadata } from '../../common/security/audit-metadata';
import {
  CreateFileTagDto,
  ListFileTagsQueryDto,
  MergeFileTagDto,
  UpdateFileNodeTagsDto,
  UpdateFileTagDto,
} from './file-tags.dto';
import { toPublicFileNode } from './file-node-public-response';
import { FileTagsService } from './file-tags.service';

@ApiTags('file-tags')
@Controller('file-tags')
export class FileTagsController {
  constructor(
    private readonly fileTagsService: FileTagsService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  private getTagAccess(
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
  async listTags(
    @Query() query: ListFileTagsQueryDto = {},
    @Headers('authorization') authorization?: string,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'read',
    );
    return this.fileTagsService.listTags(query, this.getTagAccess(session));
  }

  @Post()
  async createTag(
    @Body() dto: CreateFileTagDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileTagsService.createTag(dto, {
      ...this.getTagAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Patch(':id')
  async updateTag(
    @Param('id') id: string,
    @Body() dto: UpdateFileTagDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileTagsService.updateTag(id, dto, {
      ...this.getTagAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Delete(':id')
  async deleteTag(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileTagsService.deleteTag(id, {
      ...this.getTagAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Post(':id/merge')
  @HttpCode(HttpStatus.OK)
  async mergeTag(
    @Param('id') id: string,
    @Body() dto: MergeFileTagDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    return this.fileTagsService.mergeTag(id, dto, {
      ...this.getTagAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Put('nodes/:nodeId')
  async updateNodeTags(
    @Param('nodeId') nodeId: string,
    @Body() dto: UpdateFileNodeTagsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    const session = await this.adminGuard.requirePermission(
      authorization,
      'file',
      'write',
    );
    const updated = await this.fileTagsService.updateNodeTags(nodeId, dto, {
      ...this.getTagAccess(session),
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(updated);
  }
}
