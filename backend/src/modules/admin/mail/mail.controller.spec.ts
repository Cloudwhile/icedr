import {
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { SettingsService } from '../settings/settings.service';
import { SetupAuthorizationService } from '../setup/setup-authorization.service';
import { SetupOperationService } from '../setup/setup-operation.service';
import { MailDiagnosticsService } from './mail-diagnostics.service';
import { MailSettingsController, SetupMailController } from './mail.controller';
import { MailService } from './mail.service';

describe('MailSettingsController', () => {
  const createController = () => {
    const settingsService = {
      getMailSettings: jest.fn(),
      toMailResponse: jest.fn((value: unknown) => value),
      updateMailSettings: jest.fn(),
    } as unknown as SettingsService;
    const verifyTransportSettings = jest.fn().mockResolvedValue({ ok: true });
    const sendTestMessage = jest.fn().mockResolvedValue({ enabled: true });
    const resolveSettingsForDiagnostics = jest.fn().mockResolvedValue({
      enabled: true,
      host: 'smtp.mx.cloudflare.net',
      fromEmail: 'noreply@example.com',
    });
    const mailService = {
      verifyTransportSettings,
      sendTestMessage,
      resolveSettingsForDiagnostics,
    } as unknown as MailService;
    const adminGuard = {
      requirePermission: jest.fn().mockResolvedValue(undefined),
      requireAdminSession: jest
        .fn()
        .mockResolvedValue({ user: { id: 'admin-1' } }),
      requireStepUp: jest.fn().mockResolvedValue(undefined),
    } as unknown as AdminGuardService;
    const diagnose = jest.fn().mockResolvedValue({
      checkedAt: new Date(0).toISOString(),
      checks: [],
      effectiveEhloDomain: 'example.com',
      envelopeDomain: 'example.com',
      fromDomain: 'example.com',
    });
    const diagnosticsService = {
      diagnose,
    } as unknown as MailDiagnosticsService;

    const controller = new MailSettingsController(
      settingsService,
      mailService,
      adminGuard,
      diagnosticsService,
    );

    return {
      controller,
      verifyTransportSettings,
      sendTestMessage,
      resolveSettingsForDiagnostics,
      diagnose,
    };
  };

  it('resolves test email locale from Accept-Language header and forwards draft payload', async () => {
    const { controller, sendTestMessage } = createController();
    const draft = {
      host: 'smtp.mx.cloudflare.net',
      port: 465,
      securityMode: 'tls' as const,
    };

    await controller.testSettings(
      { recipientEmail: 'ops@example.com', draft },
      'Bearer token',
      'zh-CN,zh;q=0.9,en;q=0.8',
    );

    expect(sendTestMessage).toHaveBeenCalledWith('ops@example.com', {
      locale: 'zh',
      draft,
    });
  });

  it('sets RFC 9110 Retry-After response header when test attempts exceed the rate limit', async () => {
    const { controller } = createController();
    const setHeader = jest.fn();
    const res = { setHeader } as unknown as Response;

    for (let i = 0; i < 5; i += 1) {
      await controller.testSettings(
        { recipientEmail: 'ops@example.com' },
        'Bearer token',
        'en-US',
        res,
      );
    }

    let caught: unknown;
    try {
      await controller.testSettings(
        { recipientEmail: 'ops@example.com' },
        'Bearer token',
        'en-US',
        res,
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
    expect(setHeader).toHaveBeenCalledWith(
      'Retry-After',
      expect.stringMatching(/^\d+$/),
    );
  });

  it('supports transport verify and read-only deliverability diagnostics endpoints', async () => {
    const {
      controller,
      verifyTransportSettings,
      resolveSettingsForDiagnostics,
      diagnose,
    } = createController();

    await controller.verifySettings(
      { draft: { host: 'smtp.resend.com', port: 465, securityMode: 'tls' } },
      'Bearer token',
    );
    expect(verifyTransportSettings).toHaveBeenCalledWith({
      host: 'smtp.resend.com',
      port: 465,
      securityMode: 'tls',
    });

    await controller.diagnoseSettings(
      { draft: { fromEmail: 'noreply@example.com' } },
      'Bearer token',
    );
    expect(resolveSettingsForDiagnostics).toHaveBeenCalledWith({
      fromEmail: 'noreply@example.com',
    });
    expect(diagnose).toHaveBeenCalledTimes(1);
  });
});

describe('SetupMailController', () => {
  const createController = () => {
    const assertSetupOpen = jest.fn();
    const getMailSettings = jest.fn();
    const updateMailSettings = jest.fn();
    const settingsService = {
      assertSetupOpen,
      getMailSettings,
      updateMailSettings,
    } as unknown as SettingsService;
    const sendTestMessage = jest.fn();
    const verifyTransportSettings = jest.fn();
    const mailService = {
      sendTestMessage,
      verifyTransportSettings,
    } as unknown as MailService;
    const requireToken = jest.fn(() => {
      throw new UnauthorizedException('Setup bootstrap token is required');
    });
    const setupAuthorization = {
      requireToken,
    } as unknown as SetupAuthorizationService;
    const runExclusive = jest.fn(
      (_operation: string, _payload: unknown, action: () => Promise<unknown>) =>
        action(),
    );
    const controller = new SetupMailController(
      settingsService,
      mailService,
      setupAuthorization,
      { runExclusive } as unknown as SetupOperationService,
    );

    return {
      assertSetupOpen,
      controller,
      getMailSettings,
      requireToken,
      runExclusive,
      sendTestMessage,
      verifyTransportSettings,
      updateMailSettings,
    };
  };

  it.each([
    ['read', (controller: SetupMailController) => controller.getSettings()],
    [
      'update',
      (controller: SetupMailController) => controller.updateSettings({}),
    ],
    [
      'verify',
      (controller: SetupMailController) => controller.verifySettings({}),
    ],
    [
      'test',
      (controller: SetupMailController) =>
        controller.testSettings({
          recipientEmail: 'admin@example.com',
        }),
    ],
  ])(
    'rejects setup mail %s before touching business services',
    async (_name, run) => {
      const context = createController();

      await expect(run(context.controller)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(context.requireToken).toHaveBeenCalledWith(undefined);
      expect(context.assertSetupOpen).not.toHaveBeenCalled();
      expect(context.getMailSettings).not.toHaveBeenCalled();
      expect(context.updateMailSettings).not.toHaveBeenCalled();
      expect(context.verifyTransportSettings).not.toHaveBeenCalled();
      expect(context.sendTestMessage).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'mail-settings',
      (controller: SetupMailController) => controller.updateSettings({}),
    ],
    [
      'mail-verify',
      (controller: SetupMailController) => controller.verifySettings({}),
    ],
    [
      'mail-test',
      (controller: SetupMailController) =>
        controller.testSettings({ recipientEmail: 'admin@example.com' }),
    ],
  ])('serializes setup %s writes', async (operation, run) => {
    const context = createController();
    context.requireToken.mockImplementation(() => undefined);

    await run(context.controller);

    expect(context.runExclusive).toHaveBeenCalledWith(
      operation,
      expect.any(Object),
      expect.any(Function),
    );
  });
});
