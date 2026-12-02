import { randomBytes } from 'crypto';
import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { UpdateWorkspaceShareSettingsDto } from './share-settings.dto';
import { WorkspaceShareSettingsRepository } from './workspace-share-settings.repository';
import { WorkspacesRepository } from './workspaces.repository';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly shareSettingsRepository: WorkspaceShareSettingsRepository,
    @Optional() private readonly workspacesRepository?: WorkspacesRepository,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  listWorkspaces() {
    return this.workspacesRepository?.list() ?? Promise.resolve([]);
  }

  async getShareSettings(workspaceId: string) {
    await this.assertWorkspaceExists(workspaceId);
    return this.shareSettingsRepository.get(workspaceId);
  }

  async updateShareSettings(
    workspaceId: string,
    dto: UpdateWorkspaceShareSettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    await this.assertWorkspaceExists(workspaceId);
    const saved = await this.shareSettingsRepository.upsert(workspaceId, dto);
    if (
      this.prisma?.auditEvent &&
      typeof this.prisma.auditEvent.create === 'function'
    ) {
      try {
        await this.prisma.auditEvent.create({
          data: {
            id: `audit_${randomBytes(12).toString('base64url')}`,
            action: 'system.share_policy_updated',
            actor: actorUserId ? 'account' : 'workspace',
            target: workspaceId,
            workspaceId,
            metadata: {
              ...(auditMetadata ?? {}),
              ...(actorUserId ? { actorUserId } : {}),
              allowPermanent: saved.allowPermanent,
              anonymousAccess: saved.anonymousAccess,
              defaultExpiresDays: saved.defaultExpiresDays,
              emailRule: saved.emailRule,
              maxExpiresDays: saved.maxExpiresDays,
              result: 'success',
            },
          },
        });
      } catch {
        // Non-fatal audit logging failure
      }
    }
    return saved;
  }

  async validateShareSettings(
    workspaceId: string,
    dto: UpdateWorkspaceShareSettingsDto,
  ) {
    await this.assertWorkspaceExists(workspaceId);
    return this.shareSettingsRepository.validateUpdate(workspaceId, dto);
  }

  private async assertWorkspaceExists(workspaceId: string) {
    if (!this.workspacesRepository) return;
    const workspace = await this.workspacesRepository.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }
  }
}
