import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import type { Workspace } from '../../../generated/prisma/client';

export type WorkspaceResponse = {
  id: string;
  name: string;
  rootNodeId: string | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
};

type WorkspaceWithMemberCount = Workspace & {
  _count?: {
    members: number;
  };
};

@Injectable()
export class WorkspacesRepository implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.prisma.workspace.upsert({
      where: { id: 'workspace-default' },
      update: {},
      create: {
        id: 'workspace-default',
        name: 'Default Workspace',
        rootNodeId: null,
        memberCount: 0,
      },
    });
    await this.prisma.workspace
      .updateMany({
        where: { rootNodeId: 'node-root' },
        data: { rootNodeId: null },
      })
      .catch(() => undefined);
  }

  async list() {
    const rows = await this.prisma.workspace.findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        _count: {
          select: {
            members: true,
          },
        },
      },
    });
    return rows.map((row) => this.mapRow(row));
  }

  async findById(id: string) {
    const row = await this.prisma.workspace.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            members: true,
          },
        },
      },
    });
    return row ? this.mapRow(row) : null;
  }

  private mapRow(row: WorkspaceWithMemberCount): WorkspaceResponse {
    const normalizedRootNodeId =
      row.rootNodeId === 'node-root' ? null : (row.rootNodeId ?? null);
    return {
      id: row.id,
      name: row.name,
      rootNodeId: normalizedRootNodeId,
      memberCount: row._count?.members ?? row.memberCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
