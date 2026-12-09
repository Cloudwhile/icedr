import { ForbiddenException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { AuthRepository } from '../../modules/auth/core/auth.repository';
import type { PasskeyStepUpPurpose } from '../../modules/auth/core/passkey.repository';
import { BootstrapStateService } from '../../modules/admin/setup/bootstrap-state.service';
import { extractStrictBearerToken } from './bearer-token';
import {
  canAccessResource,
  canWorkspaceRole,
  formatPermission,
  isPlatformAdminRole,
  type PermissionAction,
  type PermissionResource,
  type WorkspaceCapability,
  type WorkspaceRole,
} from './permission-policy';
import {
  AUTH_UNAUTHORIZED_CODES,
  createAuthUnauthorizedError,
} from './auth-unauthorized-error';

export const STEP_UP_TOKEN_HEADER = 'x-step-up-token';

type SessionLike = Awaited<ReturnType<AdminGuardService['requireSession']>>;

@Injectable()
export class AdminGuardService {
  constructor(
    private readonly authRepository: AuthRepository,
    private readonly bootstrapState: BootstrapStateService,
  ) {}

  async requireAdminSession(authorization?: string) {
    return this.requirePermission(authorization, 'settings', 'manage');
  }

  async requirePermission(
    authorization: string | undefined,
    resource: PermissionResource,
    action: PermissionAction,
  ) {
    const session = await this.requireSession(authorization);
    if (action !== 'read') {
      await this.assertAuthenticationMethodPolicy(session.user.id);
    }
    if (!canAccessResource(session.user.role, resource, action)) {
      throw new ForbiddenException(
        `${formatPermission(resource, action)} permission is required`,
      );
    }
    return session;
  }

  async requireStepUp(
    session: Pick<SessionLike, 'tokenHash' | 'user'>,
    requestOrToken: Request | string | undefined,
    purpose: PasskeyStepUpPurpose = 'admin-security',
  ) {
    const rawToken = this.extractStepUpToken(requestOrToken);
    if (!rawToken) {
      throw new ForbiddenException({
        code: AUTH_UNAUTHORIZED_CODES.REAUTH_REQUIRED,
        purpose,
        message: 'Recent security re-authentication is required',
      });
    }
    const tokenHash = this.hashToken(rawToken);
    const valid =
      typeof this.authRepository.findValidStepUpToken === 'function'
        ? await this.authRepository.findValidStepUpToken(
            tokenHash,
            session.user.id,
            session.tokenHash,
            purpose,
          )
        : null;
    if (!valid) {
      throw new ForbiddenException({
        code: AUTH_UNAUTHORIZED_CODES.REAUTH_REQUIRED,
        purpose,
        message: 'Recent security re-authentication is required',
      });
    }
    return valid;
  }

  async resolveWorkspaceRole(
    session: Pick<SessionLike, 'user'>,
    workspaceId: string,
  ): Promise<WorkspaceRole | null> {
    if (isPlatformAdminRole(session.user.role)) {
      return 'manager';
    }
    const cachedRole = session.user.workspaceRoles?.[workspaceId];
    if (cachedRole) return cachedRole;
    if (typeof this.authRepository.findWorkspaceMemberRole === 'function') {
      return this.authRepository.findWorkspaceMemberRole(
        workspaceId,
        session.user.id,
      );
    }
    return null;
  }

  async requireWorkspaceCapability(
    authorization: string | undefined,
    workspaceId: string,
    capability: WorkspaceCapability,
  ) {
    const session = await this.requireSession(authorization);
    if (capability !== 'node.read') {
      await this.assertAuthenticationMethodPolicy(session.user.id);
    }
    const workspaceRole = await this.resolveWorkspaceRole(session, workspaceId);
    if (!canWorkspaceRole(workspaceRole, capability)) {
      throw new ForbiddenException({
        code: 'WORKSPACE_PERMISSION_DENIED',
        capability,
        workspaceId,
        message: `Workspace permission ${capability} is required`,
      });
    }
    return { session, workspaceRole };
  }

  async requireSession(authorization?: string) {
    await this.bootstrapState.requireCompleted();
    const token = this.extractBearerToken(authorization);
    if (!token) {
      throw createAuthUnauthorizedError(
        AUTH_UNAUTHORIZED_CODES.SESSION_REQUIRED,
      );
    }
    const session = await this.authRepository.findSessionByTokenHash(
      this.hashToken(token),
    );
    if (!session) {
      throw createAuthUnauthorizedError(
        AUTH_UNAUTHORIZED_CODES.SESSION_INVALID,
      );
    }
    if (new Date(session.expiresAt).getTime() < Date.now()) {
      await this.authRepository.deleteSessionByTokenHash(session.tokenHash);
      throw createAuthUnauthorizedError(
        AUTH_UNAUTHORIZED_CODES.SESSION_EXPIRED,
      );
    }
    return session;
  }

  private async assertAuthenticationMethodPolicy(userId: string) {
    const status =
      await this.authRepository.getAuthenticationMethodStatus(userId);
    if (!status.compliant) {
      throw new ForbiddenException({
        code: 'AUTH_METHOD_POLICY_REQUIRED',
        message:
          'Add another authentication method before continuing this operation',
        methodCount: status.methodCount,
        minimumAuthenticationMethods: status.minimumAuthenticationMethods,
      });
    }
  }

  private extractStepUpToken(requestOrToken: Request | string | undefined) {
    if (typeof requestOrToken === 'string') {
      return requestOrToken.trim() || null;
    }
    const raw = requestOrToken?.headers?.[STEP_UP_TOKEN_HEADER];
    if (typeof raw === 'string') return raw.trim() || null;
    if (Array.isArray(raw)) return raw[0]?.trim() || null;
    return null;
  }

  private extractBearerToken(authorization?: string) {
    return extractStrictBearerToken(authorization);
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}
