import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export type AnonymousAccessPolicy = 'blocked' | 'email-required' | 'public';
export type EmailRule = 'any' | 'domains';

export class WorkspaceShareAuditSettingsDto {
  @IsBoolean()
  @IsOptional()
  ip?: boolean;

  @IsBoolean()
  @IsOptional()
  userAgent?: boolean;

  @IsBoolean()
  @IsOptional()
  downloads?: boolean;

  @IsBoolean()
  @IsOptional()
  anomaly?: boolean;

  @IsBoolean()
  @IsOptional()
  alerts?: boolean;
}

export class UpdateWorkspaceShareSettingsDto {
  @IsIn(['blocked', 'email-required', 'public'])
  @IsOptional()
  anonymousAccess?: AnonymousAccessPolicy;

  @IsIn(['any', 'domains'])
  @IsOptional()
  emailRule?: EmailRule;

  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @IsOptional()
  allowedDomains?: string[];

  @IsInt()
  @Min(1)
  @Max(365)
  @IsOptional()
  defaultExpiresDays?: number;

  @IsInt()
  @Min(1)
  @Max(365)
  @IsOptional()
  maxExpiresDays?: number;

  @IsBoolean()
  @IsOptional()
  allowPermanent?: boolean;

  @IsObject()
  @ValidateNested()
  @Type(() => WorkspaceShareAuditSettingsDto)
  @IsOptional()
  audit?: WorkspaceShareAuditSettingsDto;
}

export type WorkspaceShareAuditSettings = {
  ip: boolean;
  userAgent: boolean;
  downloads: boolean;
  anomaly: boolean;
  alerts: boolean;
};

export type WorkspaceShareSettings = {
  workspaceId: string;
  anonymousAccess: AnonymousAccessPolicy;
  emailRule: EmailRule;
  allowedDomains: string[];
  defaultExpiresDays: number;
  maxExpiresDays: number;
  allowPermanent: boolean;
  audit: WorkspaceShareAuditSettings;
  updatedAt: string;
};
