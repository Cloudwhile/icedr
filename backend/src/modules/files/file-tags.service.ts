import { randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { FileTag } from '../../generated/prisma/client';
import { getFileNameConflictKey } from '../../common/security/file-name-policy';
import type { FileNodeResponse, FileNodeSpaceScope } from './file-nodes.dto';
import { FileNodesRepository } from './file-nodes.repository';
import { FileNodesService } from './file-nodes.service';
import {
  type CreateFileTagDto,
  type FileTagColor,
  type FileTagResponse,
  type ListFileTagsQueryDto,
  type MergeFileTagDto,
  type UpdateFileNodeTagsDto,
  type UpdateFileTagDto,
  fileTagColors,
  normalizeFileTagColor,
} from './file-tags.dto';

const maxTagNameLength = 40;
const bidiControlPattern = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

function hasDisallowedTagCharacters(value: string): boolean {
  if (bidiControlPattern.test(value)) return true;
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 32 || (code >= 127 && code <= 159)) {
      return true;
    }
  }
  return false;
}

type TagAccessOptions = {
  actorRole?: string;
  actorUserId?: string;
  auditMetadata?: Record<string, unknown>;
};

@Injectable()
export class FileTagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fileNodesService: FileNodesService,
    private readonly fileNodesRepository: FileNodesRepository,
  ) {}

  async listTags(
    query: ListFileTagsQueryDto = {},
    access: TagAccessOptions = {},
  ): Promise<FileTagResponse[]> {
    const workspaceId = query.workspaceId?.trim() || 'workspace-default';
    const spaceScope = this.normalizeSpaceScope(query.spaceScope);
    const { ownerScopeKey, ownerUserId } = this.resolveOwnerScope(
      spaceScope,
      access.actorUserId,
    );

    const tags = await this.prisma.fileTag.findMany({
      where: {
        workspaceId,
        spaceScope,
        ownerScopeKey,
      },
      orderBy: [{ nameKey: 'asc' }, { createdAt: 'asc' }],
    });
    return this.hydrateTagResponses(tags, {
      ownerUserId,
      spaceScope,
      workspaceId,
    });
  }

  async createTag(
    dto: CreateFileTagDto,
    access: TagAccessOptions = {},
  ): Promise<FileTagResponse> {
    const workspaceId = dto.workspaceId?.trim();
    if (!workspaceId) {
      throw new BadRequestException('Workspace ID is required');
    }
    await this.assertWorkspaceExists(workspaceId);
    const spaceScope = this.normalizeSpaceScope(dto.spaceScope);
    const { ownerScopeKey, ownerUserId } = this.resolveOwnerScope(
      spaceScope,
      access.actorUserId,
    );
    const name = this.normalizeTagName(dto.name);
    const nameKey = getFileNameConflictKey(name);
    const color = this.validateTagColor(dto.color);
    const now = new Date();
    const id = `tag_${randomBytes(10).toString('base64url')}`;

    const created = await this.executeTagWrite(async () => {
      const duplicate = await this.prisma.fileTag.findFirst({
        where: {
          workspaceId,
          spaceScope,
          ownerScopeKey,
          nameKey,
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException('Tag name already exists');
      }
      return this.prisma.fileTag.create({
        data: {
          id,
          workspaceId,
          spaceScope,
          ownerScopeKey,
          ownerUserId,
          name,
          nameKey,
          color,
          createdAt: now,
          updatedAt: now,
        },
      });
    });

    await this.fileNodesRepository.recordAudit(
      'file.tag_created',
      created.name,
      {
        metadata: {
          ...access.auditMetadata,
          color: created.color,
          spaceScope,
          tagId: created.id,
          tagName: created.name,
        },
        nodeId: null,
        workspaceId,
      },
    );

    return this.toTagResponse(created, 0);
  }

  async updateTag(
    tagId: string,
    dto: UpdateFileTagDto,
    access: TagAccessOptions = {},
  ): Promise<FileTagResponse> {
    const existing = await this.requireAccessibleTag(tagId, access);
    const nextName =
      dto.name !== undefined ? this.normalizeTagName(dto.name) : existing.name;
    const nextNameKey = getFileNameConflictKey(nextName);
    const nextColor =
      dto.color !== undefined
        ? this.validateTagColor(dto.color)
        : normalizeFileTagColor(existing.color);

    const updated =
      nextName === existing.name && nextColor === existing.color
        ? existing
        : await this.executeTagWrite(async () => {
            if (nextNameKey !== existing.nameKey) {
              const duplicate = await this.prisma.fileTag.findFirst({
                where: {
                  workspaceId: existing.workspaceId,
                  spaceScope: existing.spaceScope,
                  ownerScopeKey: existing.ownerScopeKey,
                  nameKey: nextNameKey,
                  id: { not: existing.id },
                },
                select: { id: true },
              });
              if (duplicate) {
                throw new ConflictException('Tag name already exists');
              }
            }
            return this.prisma.fileTag.update({
              where: { id: existing.id },
              data: {
                name: nextName,
                nameKey: nextNameKey,
                color: nextColor,
                updatedAt: new Date(),
              },
            });
          });

    await this.fileNodesRepository.recordAudit(
      'file.tag_updated',
      updated.name,
      {
        metadata: {
          ...access.auditMetadata,
          color: updated.color,
          previousName: existing.name,
          spaceScope: updated.spaceScope,
          tagId: updated.id,
          tagName: updated.name,
        },
        nodeId: null,
        workspaceId: updated.workspaceId,
      },
    );

    const [hydrated] = await this.hydrateTagResponses([updated], {
      ownerUserId: updated.ownerUserId,
      spaceScope: updated.spaceScope as FileNodeSpaceScope,
      workspaceId: updated.workspaceId,
    });
    return hydrated ?? this.toTagResponse(updated, 0);
  }

  async deleteTag(
    tagId: string,
    access: TagAccessOptions = {},
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.requireAccessibleTag(tagId, access);
    await this.prisma.$transaction(async (tx) => {
      await tx.fileNodeTag.deleteMany({ where: { tagId: existing.id } });
      await tx.fileTag.delete({ where: { id: existing.id } });
    });

    await this.fileNodesRepository.recordAudit(
      'file.tag_deleted',
      existing.name,
      {
        metadata: {
          ...access.auditMetadata,
          spaceScope: existing.spaceScope,
          tagId: existing.id,
          tagName: existing.name,
        },
        nodeId: null,
        workspaceId: existing.workspaceId,
      },
    );

    return { deleted: true, id: existing.id };
  }

  async mergeTag(
    sourceTagId: string,
    dto: MergeFileTagDto,
    access: TagAccessOptions = {},
  ): Promise<FileTagResponse> {
    const trimmedSourceId = sourceTagId.trim();
    const trimmedTargetId = dto.targetTagId?.trim();
    if (!trimmedTargetId) {
      throw new BadRequestException('Target tag ID is required');
    }
    if (trimmedSourceId === trimmedTargetId) {
      throw new BadRequestException('Cannot merge a tag into itself');
    }

    const source = await this.requireAccessibleTag(trimmedSourceId, access);
    const target = await this.requireAccessibleTag(trimmedTargetId, access);
    if (
      source.workspaceId !== target.workspaceId ||
      source.spaceScope !== target.spaceScope ||
      source.ownerScopeKey !== target.ownerScopeKey
    ) {
      throw new BadRequestException(
        'Cannot merge tags across different workspaces or spaces',
      );
    }

    const { movedCount, updatedTarget } = await this.prisma.$transaction(
      async (tx) => {
        const [sourceLinks, targetLinks] = await Promise.all([
          tx.fileNodeTag.findMany({
            where: { tagId: source.id },
            select: { nodeId: true },
          }),
          tx.fileNodeTag.findMany({
            where: { tagId: target.id },
            select: { nodeId: true },
          }),
        ]);
        const targetNodeIds = new Set(targetLinks.map((link) => link.nodeId));
        const nodesToInsert = sourceLinks
          .map((link) => link.nodeId)
          .filter((nodeId) => !targetNodeIds.has(nodeId));

        if (nodesToInsert.length > 0) {
          await tx.fileNodeTag.createMany({
            data: nodesToInsert.map((nodeId) => ({
              nodeId,
              tagId: target.id,
            })),
          });
        }
        await tx.fileNodeTag.deleteMany({ where: { tagId: source.id } });
        await tx.fileTag.delete({ where: { id: source.id } });
        const touched = await tx.fileTag.update({
          where: { id: target.id },
          data: { updatedAt: new Date() },
        });
        return {
          movedCount: nodesToInsert.length,
          updatedTarget: touched,
        };
      },
    );

    await this.fileNodesRepository.recordAudit(
      'file.tag_merged',
      updatedTarget.name,
      {
        metadata: {
          ...access.auditMetadata,
          movedCount,
          sourceTagId: source.id,
          sourceTagName: source.name,
          spaceScope: updatedTarget.spaceScope,
          targetTagId: updatedTarget.id,
          targetTagName: updatedTarget.name,
        },
        nodeId: null,
        workspaceId: updatedTarget.workspaceId,
      },
    );

    const [hydrated] = await this.hydrateTagResponses([updatedTarget], {
      ownerUserId: updatedTarget.ownerUserId,
      spaceScope: updatedTarget.spaceScope as FileNodeSpaceScope,
      workspaceId: updatedTarget.workspaceId,
    });
    return hydrated ?? this.toTagResponse(updatedTarget, 0);
  }

  async updateNodeTags(
    nodeId: string,
    dto: UpdateFileNodeTagsDto,
    access: TagAccessOptions = {},
  ): Promise<FileNodeResponse> {
    const node = await this.fileNodesService.getFileNode(nodeId, {
      actorRole: access.actorRole,
      actorUserId: access.actorUserId,
    });
    if (node.archivedAt) {
      throw new ForbiddenException('File node is archived');
    }

    const rawTagIds = Array.isArray(dto.tagIds) ? dto.tagIds : [];
    const uniqueTagIds = [
      ...new Set(rawTagIds.map((id) => id.trim()).filter(Boolean)),
    ];
    if (uniqueTagIds.length > 32) {
      throw new BadRequestException(
        'A file or folder can have at most 32 tags',
      );
    }

    const ownerScopeKey =
      node.spaceScope === 'personal' ? (node.ownerUserId ?? '') : '';
    const matchingTags =
      uniqueTagIds.length > 0
        ? await this.prisma.fileTag.findMany({
            where: {
              id: { in: uniqueTagIds },
              workspaceId: node.workspaceId,
              spaceScope: node.spaceScope,
              ownerScopeKey,
            },
            orderBy: [{ nameKey: 'asc' }],
          })
        : [];

    if (matchingTags.length !== uniqueTagIds.length) {
      throw new BadRequestException(
        'One or more tags do not belong to this file scope',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.fileNodeTag.deleteMany({ where: { nodeId: node.id } });
      if (uniqueTagIds.length > 0) {
        await tx.fileNodeTag.createMany({
          data: uniqueTagIds.map((tagId) => ({
            nodeId: node.id,
            tagId,
          })),
        });
      }
    });

    await this.fileNodesRepository.recordAudit('file.tags_updated', node.id, {
      metadata: {
        ...access.auditMetadata,
        spaceScope: node.spaceScope,
        tagIds: matchingTags.map((tag) => tag.id),
        tagNames: matchingTags.map((tag) => tag.name),
      },
      nodeId: node.id,
      workspaceId: node.workspaceId,
    });

    const refreshed = await this.fileNodesService.getFileNode(node.id, {
      actorRole: access.actorRole,
      actorUserId: access.actorUserId,
    });
    return {
      ...refreshed,
      tags: matchingTags.map((tag) => ({
        id: tag.id,
        name: tag.name,
        color: normalizeFileTagColor(tag.color),
      })),
    };
  }

  private async requireAccessibleTag(
    tagId: string,
    access: TagAccessOptions,
  ): Promise<FileTag> {
    const trimmed = tagId.trim();
    if (!trimmed) {
      throw new NotFoundException('File tag not found');
    }
    const tag = await this.prisma.fileTag.findUnique({
      where: { id: trimmed },
    });
    if (!tag) {
      throw new NotFoundException('File tag not found');
    }
    if (
      tag.spaceScope === 'personal' &&
      (!access.actorUserId || tag.ownerUserId !== access.actorUserId)
    ) {
      throw new NotFoundException('File tag not found');
    }
    return tag;
  }

  private async hydrateTagResponses(
    tags: FileTag[],
    scope: {
      ownerUserId: string | null;
      spaceScope: FileNodeSpaceScope;
      workspaceId: string;
    },
  ): Promise<FileTagResponse[]> {
    if (tags.length === 0) return [];
    const tagIds = tags.map((tag) => tag.id);
    const activeLinks = await this.prisma.fileNodeTag.findMany({
      where: {
        tagId: { in: tagIds },
        node: {
          workspaceId: scope.workspaceId,
          spaceScope: scope.spaceScope,
          archivedAt: null,
          ...(scope.spaceScope === 'personal'
            ? { ownerUserId: scope.ownerUserId }
            : {}),
        },
      },
      select: {
        tagId: true,
      },
    });
    const countsByTagId = new Map<string, number>();
    for (const link of activeLinks) {
      countsByTagId.set(link.tagId, (countsByTagId.get(link.tagId) ?? 0) + 1);
    }
    return tags.map((tag) =>
      this.toTagResponse(tag, countsByTagId.get(tag.id) ?? 0),
    );
  }

  private toTagResponse(tag: FileTag, itemCount: number): FileTagResponse {
    return {
      id: tag.id,
      workspaceId: tag.workspaceId,
      spaceScope: tag.spaceScope as FileNodeSpaceScope,
      name: tag.name,
      color: normalizeFileTagColor(tag.color),
      itemCount,
      createdAt: tag.createdAt.toISOString(),
      updatedAt: tag.updatedAt.toISOString(),
    };
  }

  private normalizeSpaceScope(value?: string): FileNodeSpaceScope {
    return value === 'personal' ? 'personal' : 'workspace';
  }

  private resolveOwnerScope(
    spaceScope: FileNodeSpaceScope,
    actorUserId?: string,
  ): { ownerScopeKey: string; ownerUserId: string | null } {
    if (spaceScope === 'personal') {
      const userId = actorUserId?.trim();
      if (!userId) {
        throw new ForbiddenException('Personal tags require a user session');
      }
      return {
        ownerScopeKey: userId,
        ownerUserId: userId,
      };
    }
    return {
      ownerScopeKey: '',
      ownerUserId: null,
    };
  }

  private normalizeTagName(raw: string): string {
    if (typeof raw !== 'string') {
      throw new BadRequestException('Tag name is required');
    }
    const normalized = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!normalized) {
      throw new BadRequestException('Tag name is required');
    }
    if (normalized.length > maxTagNameLength) {
      throw new BadRequestException(
        `Tag name cannot exceed ${maxTagNameLength} characters`,
      );
    }
    if (hasDisallowedTagCharacters(normalized)) {
      throw new BadRequestException('Tag name contains invalid characters');
    }
    return normalized;
  }

  private validateTagColor(color?: string): FileTagColor {
    if (color === undefined) return 'blue';
    if (!(fileTagColors as readonly string[]).includes(color)) {
      throw new BadRequestException('Invalid tag color');
    }
    return color as FileTagColor;
  }

  private async assertWorkspaceExists(workspaceId: string) {
    const workspaceModel = (
      this.prisma as unknown as {
        workspace?: {
          findUnique?: (args: {
            select: { id: true };
            where: { id: string };
          }) => Promise<{ id: string } | null>;
        };
      }
    ).workspace;
    if (typeof workspaceModel?.findUnique !== 'function') return;
    const workspace = await workspaceModel.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    });
    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }
  }

  private async executeTagWrite<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Tag name already exists');
      }
      throw error;
    }
  }

  private isUniqueConstraintError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const code = (error as { code?: unknown }).code;
    if (code === 'P2002') return true;
    const message = (error as { message?: unknown }).message;
    return (
      typeof message === 'string' &&
      /UNIQUE constraint failed.*file_tags/i.test(message)
    );
  }
}
