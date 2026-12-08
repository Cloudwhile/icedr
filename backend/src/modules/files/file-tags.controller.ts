import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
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
    return this.fileTagsService.listTags(query, {
      actorRole: session.user.role,
      actorUserId: session.user.id,
    });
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
      actorRole: session.user.role,
      actorUserId: session.user.id,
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
      actorRole: session.user.role,
      actorUserId: session.user.id,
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
      actorRole: session.user.role,
      actorUserId: session.user.id,
      auditMetadata: createRequestAuditMetadata(session, request),
    });
  }

  @Post(':id/merge')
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
      actorRole: session.user.role,
      actorUserId: session.user.id,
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
      actorRole: session.user.role,
      actorUserId: session.user.id,
      auditMetadata: createRequestAuditMetadata(session, request),
    });
    return toPublicFileNode(updated);
  }
}
