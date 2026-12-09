import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

import type {
  PlatformRole,
  WorkspaceRole,
} from '../../../common/security/permission-policy';

export type AuthLocale = 'en' | 'zh';

export const CURRENT_LEGAL_CONSENT_VERSION = '2026-04-01';

export type AuthSettings = {
  localEnabled: boolean;
  localSignupEnabled: boolean;
  oauthEnabled: boolean;
  passkeyEnabled: boolean;
  minimumAuthenticationMethods: number;
  updatedAt: string;
};

export type AuthSettingsResponse = AuthSettings & {
  emailVerificationAvailable?: boolean;
  legalConsentVersion?: string;
  oauthConfigured: boolean;
  passkeyConfigured: boolean;
};

export type AuthUserResponse = {
  id: string;
  email: string;
  displayName: string;
  role: PlatformRole | 'member';
  workspaceRoles?: Record<string, WorkspaceRole>;
  avatarUrl: string | null;
  locale: string | null;
  theme: string | null;
  timezone: string | null;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  legalConsentVersion: string | null;
  legalConsentAcceptedAt: string | null;
  createdAt: string;
};

export type AuthSessionResponse = {
  token: string;
  expiresAt: string;
  user: AuthUserResponse;
};

export type PasswordResetRequestResponse = {
  configured: boolean;
  delivery: 'email';
  expiresAt: string;
};

export type PasswordResetVerifyResponse = {
  verified: true;
  expiresAt: string;
};

export type PasswordResetConfirmResponse = AuthSessionResponse;

export type OAuthStartResponse = {
  authorizationUrl: string;
};

export type OAuthExchangeResponse = AuthSessionResponse;

export type OAuthFrontendCallbackResponse =
  | AuthSessionResponse
  | {
      flow: 'step-up';
      code: string;
    };

export class UpdateAuthSettingsDto {
  @IsBoolean()
  @IsOptional()
  localEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  localSignupEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  oauthEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  passkeyEnabled?: boolean;

  @IsOptional()
  @IsIn([1, 2])
  minimumAuthenticationMethods?: number;
}

export class UpdateCurrentUserDto {
  @IsString()
  @Length(1, 80)
  @IsOptional()
  displayName?: string;

  @IsString()
  @Length(0, 360000)
  @IsOptional()
  avatarUrl?: string | null;

  @IsString()
  @Length(1, 32)
  @IsOptional()
  locale?: string | null;

  @IsIn(['system', 'dark', 'light'])
  @IsOptional()
  theme?: string | null;

  @IsString()
  @Length(1, 80)
  @IsOptional()
  timezone?: string | null;
}

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Length(8, 128)
  password!: string;

  @IsString()
  @Length(1, 80)
  displayName!: string;

  @IsString()
  @Length(1, 64)
  legalConsentVersion!: string;
}

export class AcceptLegalConsentDto {
  @IsString()
  @Length(1, 64)
  version!: string;
}

export class EmailVerificationRequestDto {
  @IsIn(['en', 'zh'])
  @IsOptional()
  locale?: AuthLocale;
}

export class EmailVerificationConfirmDto {
  @IsString()
  @Length(6, 6)
  @Matches(/^[A-Za-z0-9]{6}$/)
  code!: string;
}

export type EmailVerificationRequestResponse = {
  alreadyVerified?: boolean;
  configured: boolean;
  delivery: 'email';
  expiresAt: string;
};

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Length(8, 128)
  password!: string;
}

export class PasswordResetRequestDto {
  @IsEmail()
  email!: string;

  @IsIn(['en', 'zh'])
  @IsOptional()
  locale?: AuthLocale;
}

export class PasswordResetConfirmDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Length(6, 6)
  @Matches(/^[A-Za-z0-9]{6}$/)
  code!: string;

  @IsString()
  @Length(8, 128)
  password!: string;
}

export class PasswordResetVerifyDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Length(6, 6)
  @Matches(/^[A-Za-z0-9]{6}$/)
  code!: string;
}

export class OAuthExchangeDto {
  @IsString()
  @Length(16, 256)
  @IsOptional()
  code?: string;

  @IsString()
  @Length(32, 128)
  @Matches(/^[A-Za-z0-9_-]+$/)
  @IsOptional()
  flowToken?: string;
}

export class OAuthCallbackDto {
  @IsString()
  @Length(1, 2048)
  callbackUrl!: string;

  @IsOptional()
  @IsString()
  @Length(32, 128)
  @Matches(/^[A-Za-z0-9_-]+$/)
  flowToken?: string;
}
