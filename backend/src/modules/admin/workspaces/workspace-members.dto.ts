import { IsEmail, IsIn, IsOptional, IsString } from 'class-validator';
import {
  PLATFORM_ROLES,
  WORKSPACE_ROLES,
  type PlatformRole,
  type WorkspaceRole,
} from '../../../common/security/permission-policy';

export class UpsertWorkspaceMemberDto {
  @IsString()
  @IsOptional()
  userId?: string;

  @IsEmail()
  @IsOptional()
  email?: string;

  @IsIn(WORKSPACE_ROLES)
  role!: WorkspaceRole;
}

export class UpdateWorkspaceMemberRoleDto {
  @IsIn(WORKSPACE_ROLES)
  role!: WorkspaceRole;
}

export class UpdatePlatformUserRoleDto {
  @IsIn(PLATFORM_ROLES)
  role!: PlatformRole;
}

export type WorkspaceMemberResponse = {
  workspaceId: string;
  userId: string;
  email: string;
  displayName: string;
  platformRole: PlatformRole;
  workspaceRole: WorkspaceRole;
  storageQuotaBytes: number | null;
  personalUsedBytes: number;
  joinedAt: string;
  updatedAt: string;
};

export type AdminPlatformUserResponse = {
  id: string;
  email: string;
  displayName: string;
  role: PlatformRole;
  emailVerified: boolean;
  storageQuotaBytes: number | null;
  personalUsedBytes: number;
  workspaceRoles: Record<string, WorkspaceRole>;
  createdAt: string;
};
