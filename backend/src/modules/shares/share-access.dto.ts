import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import type {
  ShareDownloadPolicyDecision,
  ShareDownloadSpeedLimit,
} from './share-download-policy';

export class SendShareEmailCodeDto {
  @IsEmail()
  email!: string;
}

export class VerifyShareEmailCodeDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  @Length(6, 6)
  code!: string;
}

export class VerifySharePasscodeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  passcode!: string;
}

export type ShareAccessIdentityType =
  | 'anonymous'
  | 'passcode'
  | 'email'
  | 'ica'
  | 'workspace';

export type ShareAccessSession = {
  sessionId: string;
  shareToken: string;
  identityType: ShareAccessIdentityType;
  actorUserId?: string;
  email?: string;
  availableAt: string;
  waitSeconds: number;
  downloadLimit: string;
  speedLimit: ShareDownloadSpeedLimit;
  policyDecision: ShareDownloadPolicyDecision;
  expiresAt: string;
};
