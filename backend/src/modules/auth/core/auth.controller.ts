import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import {
  AcceptLegalConsentDto,
  EmailVerificationConfirmDto,
  EmailVerificationRequestDto,
  LoginDto,
  OAuthCallbackDto,
  OAuthExchangeDto,
  PasswordResetConfirmDto,
  PasswordResetRequestDto,
  PasswordResetVerifyDto,
  RegisterDto,
  UpdateAuthSettingsDto,
  UpdateCurrentUserDto,
} from './auth.dto';
import { AuthService } from './auth.service';
import {
  PasskeyAuthenticationVerificationDto,
  PasskeyDeleteDto,
  PasskeyOAuthStepUpExchangeDto,
  PasskeyRecoveryCodeDto,
  PasskeyRecoveryCodeGenerateDto,
  PasskeyRegistrationOptionsDto,
  PasskeyRegistrationVerificationDto,
  PasskeyRenameDto,
  PasskeyStepUpPasswordDto,
  PasskeyStepUpVerificationDto,
} from './passkey.dto';
import { PasskeyService } from './passkey.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passkeyService: PasskeyService,
    @Optional() private readonly adminGuard?: AdminGuardService,
  ) {}

  @Get('settings')
  getSettings() {
    return this.authService.getSettings();
  }

  @Patch('settings')
  async updateSettings(
    @Body() dto: UpdateAuthSettingsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    if (this.adminGuard) {
      const session = await this.adminGuard.requirePermission(
        authorization,
        'settings',
        'manage',
      );
      if (typeof this.adminGuard.requireStepUp === 'function') {
        await this.adminGuard.requireStepUp(session, request, 'admin-security');
      }
    }
    return this.authService.updateSettings(dto, authorization);
  }

  @Post('register')
  register(@Body() dto: RegisterDto, @Req() request: Request) {
    return this.authService.register(dto, request);
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto, @Req() request: Request) {
    return this.authService.login(dto, request);
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Headers('authorization') authorization?: string) {
    return this.authService.logout(authorization);
  }

  @Get('me')
  me(@Headers('authorization') authorization?: string) {
    return this.authService.getCurrentUser(authorization);
  }

  @Patch('me')
  updateMe(
    @Body() dto: UpdateCurrentUserDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.authService.updateCurrentUser(dto, authorization);
  }

  @Post('legal-consent')
  @HttpCode(200)
  acceptLegalConsent(
    @Body() dto: AcceptLegalConsentDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.authService.acceptLegalConsent(dto, authorization, request);
  }

  @Post('email-verification/request')
  @HttpCode(200)
  requestEmailVerification(
    @Body() dto: EmailVerificationRequestDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.authService.requestEmailVerification(
      dto,
      authorization,
      request,
    );
  }

  @Post('email-verification/confirm')
  @HttpCode(200)
  confirmEmailVerification(
    @Body() dto: EmailVerificationConfirmDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.authService.confirmEmailVerification(
      dto,
      authorization,
      request,
    );
  }

  @Post('password-reset/request')
  @HttpCode(200)
  requestPasswordReset(
    @Body() dto: PasswordResetRequestDto,
    @Req() request: Request,
  ) {
    return this.authService.requestPasswordReset(dto, request);
  }

  @Post('password-reset/verify')
  @HttpCode(200)
  verifyPasswordReset(
    @Body() dto: PasswordResetVerifyDto,
    @Req() request: Request,
  ) {
    return this.authService.verifyPasswordReset(dto, request);
  }

  @Post('password-reset/confirm')
  @HttpCode(200)
  confirmPasswordReset(
    @Body() dto: PasswordResetConfirmDto,
    @Req() request: Request,
  ) {
    return this.authService.confirmPasswordReset(dto, request);
  }

  @Post('oauth/start')
  @HttpCode(200)
  async startOAuthPost(
    @Query('providerId') providerId?: string,
    @Headers('x-oauth-flow') flowToken?: string,
    @Req() request?: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const result = await this.authService.startOAuthLogin(
      providerId,
      flowToken,
      request,
    );
    if (response && flowToken) {
      setOAuthCookie(response, OAUTH_FLOW_COOKIE, flowToken, 600, request);
    }
    return result;
  }

  @Get('oauth/callback')
  async oauthCallback(@Req() request: Request, @Res() response: Response) {
    const flowToken = readCookieValue(request, OAUTH_FLOW_COOKIE);
    const currentUrl = `${request.protocol}://${request.get('host')}${request.originalUrl}`;
    try {
      const result = await this.authService.handleOAuthCallback(
        currentUrl,
        { flowToken },
        request,
      );
      clearOAuthCookie(response, OAUTH_FLOW_COOKIE, request);
      setOAuthCookie(response, OAUTH_EXCHANGE_COOKIE, result.code, 60, request);
      const target = this.authService.buildOAuthFrontendCallbackUrl(
        result.flow,
      );
      response.redirect(302, target);
    } catch (error) {
      clearOAuthCookie(response, OAUTH_FLOW_COOKIE, request);
      clearOAuthCookie(response, OAUTH_EXCHANGE_COOKIE, request);
      const flow =
        typeof this.authService.resolveOAuthCallbackFlow === 'function'
          ? await this.authService.resolveOAuthCallbackFlow(currentUrl)
          : 'login';
      const target =
        typeof this.authService.buildOAuthFrontendErrorUrl === 'function'
          ? this.authService.buildOAuthFrontendErrorUrl(error, flow)
          : '/login?oauthError=OAUTH_CALLBACK_FAILED';
      response.redirect(302, target);
    }
  }

  @Post('oauth/callback')
  @HttpCode(200)
  async completeFrontendOAuthCallback(
    @Body() dto: OAuthCallbackDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const flowToken =
      dto.flowToken || readCookieValue(request, OAUTH_FLOW_COOKIE);
    const result = await this.authService.completeFrontendOAuthCallback(
      dto.callbackUrl,
      request,
      flowToken,
    );
    if (response) {
      clearOAuthCookie(response, OAUTH_FLOW_COOKIE, request);
      if ('flow' in result && result.flow === 'step-up') {
        setOAuthCookie(
          response,
          OAUTH_EXCHANGE_COOKIE,
          result.code,
          60,
          request,
        );
      }
    }
    return result;
  }

  @Post('oauth/exchange')
  @HttpCode(200)
  async exchangeOAuth(
    @Body() dto: OAuthExchangeDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const code = dto.code || readCookieValue(request, OAUTH_EXCHANGE_COOKIE);
    const flowToken =
      dto.flowToken || readCookieValue(request, OAUTH_FLOW_COOKIE);
    if (response) {
      clearOAuthCookie(response, OAUTH_EXCHANGE_COOKIE, request);
      clearOAuthCookie(response, OAUTH_FLOW_COOKIE, request);
    }
    return this.authService.exchangeOAuthCode({ code, flowToken }, request);
  }

  @Post('passkeys/registration-options')
  createPasskeyRegistrationOptions(
    @Body() dto: PasskeyRegistrationOptionsDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.createRegistrationOptions(
      dto,
      authorization,
      request,
    );
  }

  @Post('passkeys/registration-verification')
  verifyPasskeyRegistration(
    @Body() dto: PasskeyRegistrationVerificationDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.verifyRegistration(dto, authorization, request);
  }

  @Post('security/reauth/oauth-start')
  @HttpCode(200)
  async startOAuthStepUp(
    @Query('providerId') providerId?: string,
    @Query('purpose') purpose?: 'manage-authenticators' | 'admin-security',
    @Headers('authorization') authorization?: string,
    @Headers('x-oauth-flow') flowToken?: string,
    @Req() request?: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const resolvedPurpose =
      purpose === 'admin-security' ? 'admin-security' : 'manage-authenticators';
    const result = await this.authService.startOAuthStepUp(
      providerId,
      authorization,
      flowToken,
      request,
      resolvedPurpose,
    );
    if (response && flowToken) {
      setOAuthCookie(response, OAUTH_FLOW_COOKIE, flowToken, 600, request);
    }
    return result;
  }

  @Post('security/reauth/oauth-exchange')
  @HttpCode(200)
  async exchangeOAuthStepUp(
    @Body() dto: PasskeyOAuthStepUpExchangeDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const code = dto.code || readCookieValue(request, OAUTH_EXCHANGE_COOKIE);
    if (response) {
      clearOAuthCookie(response, OAUTH_EXCHANGE_COOKIE, request);
      clearOAuthCookie(response, OAUTH_FLOW_COOKIE, request);
    }
    return this.authService.exchangeOAuthStepUpCode(
      { code, purpose: dto.purpose },
      authorization,
      request,
    );
  }

  @Post('passkeys/authentication-options')
  createPasskeyAuthenticationOptions(@Req() request: Request) {
    return this.passkeyService.createAuthenticationOptions(request);
  }

  @Post('passkeys/authentication-verification')
  verifyPasskeyAuthentication(
    @Body() dto: PasskeyAuthenticationVerificationDto,
    @Req() request: Request,
  ) {
    return this.passkeyService.verifyAuthentication(dto, request);
  }

  @Get('passkeys')
  listPasskeys(@Headers('authorization') authorization?: string) {
    return this.passkeyService.listPasskeys(authorization);
  }

  @Patch('passkeys/:id')
  renamePasskey(
    @Param('id') id: string,
    @Body() dto: PasskeyRenameDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.renamePasskey(id, dto, authorization, request);
  }

  @Delete('passkeys/:id')
  deletePasskey(
    @Param('id') id: string,
    @Body() dto: PasskeyDeleteDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.deletePasskey(id, dto, authorization, request);
  }

  @Get('security/methods')
  getAuthenticationMethodStatus(
    @Headers('authorization') authorization?: string,
  ) {
    return this.passkeyService.getAuthenticationMethodStatus(authorization);
  }

  @Post('security/reauth/password')
  reauthenticateWithPassword(
    @Body() dto: PasskeyStepUpPasswordDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.reauthenticateWithPassword(
      dto,
      authorization,
      request,
    );
  }

  @Post('security/reauth/passkey-options')
  createPasskeyStepUpOptions(
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.createPasskeyStepUpOptions(
      authorization,
      request,
    );
  }

  @Post('security/reauth/passkey-verification')
  verifyPasskeyStepUp(
    @Body() dto: PasskeyStepUpVerificationDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.verifyPasskeyStepUp(dto, authorization, request);
  }

  @Post('security/reauth/recovery-code')
  reauthenticateWithRecoveryCode(
    @Body() dto: PasskeyRecoveryCodeDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.reauthenticateWithRecoveryCode(
      dto,
      authorization,
      request,
    );
  }

  @Post('security/recovery-codes')
  generateRecoveryCodes(
    @Body() dto: PasskeyRecoveryCodeGenerateDto,
    @Headers('authorization') authorization?: string,
    @Req() request?: Request,
  ) {
    return this.passkeyService.generateRecoveryCodes(
      dto,
      authorization,
      request,
    );
  }
}

const OAUTH_FLOW_COOKIE = 'icedr_oauth_flow';
const OAUTH_EXCHANGE_COOKIE = 'icedr_oauth_exchange';

function isSecureCookieRequest(request?: Request) {
  return Boolean(request?.secure);
}

function readCookieValue(request: Request | undefined, name: string) {
  const header = request?.headers?.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim()) || undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function setOAuthCookie(
  response: Response,
  name: string,
  value: string,
  maxAgeSeconds: number,
  request?: Request,
) {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/api/auth',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecureCookieRequest(request)) {
    attributes.push('Secure');
  }
  response.append('Set-Cookie', attributes.join('; '));
}

function clearOAuthCookie(response: Response, name: string, request?: Request) {
  const attributes = [
    `${name}=`,
    'Path=/api/auth',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureCookieRequest(request)) {
    attributes.push('Secure');
  }
  response.append('Set-Cookie', attributes.join('; '));
}
