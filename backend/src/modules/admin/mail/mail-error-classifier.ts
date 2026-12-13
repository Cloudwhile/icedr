import {
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';

export type MailDiagnosticErrorCode =
  | 'MAIL_HOST_BLOCKED'
  | 'MAIL_PLAINTEXT_PUBLIC_FORBIDDEN'
  | 'MAIL_DNS_FAILED'
  | 'MAIL_CONNECTION_TIMEOUT'
  | 'MAIL_CONNECTION_REFUSED'
  | 'MAIL_TLS_HANDSHAKE_FAILED'
  | 'MAIL_TLS_CERT_INVALID'
  | 'MAIL_AUTH_FAILED'
  | 'MAIL_SENDER_REJECTED'
  | 'MAIL_RECIPIENT_REJECTED'
  | 'MAIL_POLICY_REJECTED'
  | 'MAIL_DELIVERY_FAILED';

export type MailDiagnosticStage =
  | 'dns'
  | 'connect'
  | 'tls'
  | 'ehlo'
  | 'auth'
  | 'mail_from'
  | 'rcpt_to'
  | 'data'
  | 'delivery';

export type ClassifiedSmtpError = {
  code: MailDiagnosticErrorCode;
  stage: MailDiagnosticStage;
  message: string;
  smtpCode?: number;
};

type NodemailerErrorLike = {
  code?: unknown;
  command?: unknown;
  message?: unknown;
  responseCode?: unknown;
  errno?: unknown;
};

const tlsCertErrorCodes = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'HOSTNAME_MISMATCH',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_UNTRUSTED',
  'CERT_REVOKED',
]);

const tlsHandshakeErrorCodes = new Set([
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_TLS_PROTOCOL_VERSION',
  'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION',
  'ERR_SSL_HANDSHAKE_FAILURE',
  'EPROTO',
  'ESOCKET',
]);

const dnsErrorCodes = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_NODATA',
  'EAI_NONAME',
  'EDNS',
]);

export function classifySmtpError(
  error: unknown,
  context: 'verify' | 'send' = 'send',
): ClassifiedSmtpError {
  const err = (
    error && typeof error === 'object' ? error : {}
  ) as NodemailerErrorLike;
  const rawCode =
    typeof err.code === 'string' ? err.code.trim().toUpperCase() : '';
  const rawCommand =
    typeof err.command === 'string' ? err.command.trim().toUpperCase() : '';
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof err.message === 'string'
        ? err.message
        : '';
  const lowerMessage = rawMessage.toLowerCase();
  const responseCode =
    typeof err.responseCode === 'number' &&
    Number.isInteger(err.responseCode) &&
    err.responseCode >= 200 &&
    err.responseCode <= 599
      ? err.responseCode
      : undefined;

  if (dnsErrorCodes.has(rawCode) || lowerMessage.includes('getaddrinfo')) {
    return {
      code: 'MAIL_DNS_FAILED',
      stage: 'dns',
      message: 'SMTP hostname could not be resolved via DNS',
    };
  }

  if (
    rawCode === 'ETIMEDOUT' ||
    rawCode === 'ETIME' ||
    lowerMessage.includes('timeout') ||
    lowerMessage.includes('timed out')
  ) {
    return {
      code: 'MAIL_CONNECTION_TIMEOUT',
      stage: rawCommand === 'CONN' || !rawCommand ? 'connect' : 'delivery',
      message:
        'Timed out waiting for the SMTP server. Check firewall, port, and encryption mode.',
    };
  }

  if (
    rawCode === 'ECONNREFUSED' ||
    rawCode === 'EHOSTUNREACH' ||
    rawCode === 'ENETUNREACH' ||
    rawCode === 'ECONNRESET'
  ) {
    return {
      code: 'MAIL_CONNECTION_REFUSED',
      stage: 'connect',
      message:
        'SMTP server refused or reset the connection. Check host, port, and network reachability.',
    };
  }

  if (
    tlsCertErrorCodes.has(rawCode) ||
    lowerMessage.includes('certificate') ||
    lowerMessage.includes('altname') ||
    lowerMessage.includes('self-signed') ||
    lowerMessage.includes('self signed')
  ) {
    return {
      code: 'MAIL_TLS_CERT_INVALID',
      stage: 'tls',
      message:
        'SMTP server TLS certificate failed verification (hostname mismatch, expired, or untrusted CA).',
    };
  }

  if (
    (tlsHandshakeErrorCodes.has(rawCode) &&
      (rawCode !== 'ESOCKET' ||
        lowerMessage.includes('tls') ||
        lowerMessage.includes('ssl') ||
        lowerMessage.includes('wrong version') ||
        lowerMessage.includes('starttls'))) ||
    rawCommand === 'STARTTLS' ||
    lowerMessage.includes('wrong version number') ||
    lowerMessage.includes('starttls') ||
    lowerMessage.includes('tls') ||
    lowerMessage.includes('ssl') ||
    lowerMessage.includes('protocol version')
  ) {
    return {
      code: 'MAIL_TLS_HANDSHAKE_FAILED',
      stage: 'tls',
      message:
        'TLS or STARTTLS negotiation failed. Verify that the port and encryption mode match your provider.',
      ...(responseCode ? { smtpCode: responseCode } : {}),
    };
  }

  if (
    rawCode === 'EAUTH' ||
    rawCommand.startsWith('AUTH') ||
    responseCode === 535 ||
    responseCode === 534 ||
    responseCode === 530 ||
    responseCode === 538
  ) {
    return {
      code: 'MAIL_AUTH_FAILED',
      stage: 'auth',
      message:
        'SMTP authentication failed. Check username, password/app token, and auth method.',
      ...(responseCode ? { smtpCode: responseCode } : {}),
    };
  }

  if (
    rawCommand === 'MAIL FROM' ||
    (rawCode === 'EENVELOPE' &&
      (lowerMessage.includes('mail from') ||
        lowerMessage.includes('sender') ||
        responseCode === 553))
  ) {
    return {
      code: 'MAIL_SENDER_REJECTED',
      stage: 'mail_from',
      message:
        'SMTP server rejected the sender address. Ensure From/Return-Path is verified and authorized.',
      ...(responseCode ? { smtpCode: responseCode } : {}),
    };
  }

  if (
    rawCommand === 'RCPT TO' ||
    rawCode === 'EENVELOPE' ||
    responseCode === 551 ||
    responseCode === 552
  ) {
    return {
      code: 'MAIL_RECIPIENT_REJECTED',
      stage: 'rcpt_to',
      message: 'SMTP server rejected the recipient address or relay target.',
      ...(responseCode ? { smtpCode: responseCode } : {}),
    };
  }

  if (
    rawCommand === 'EHLO' ||
    rawCommand === 'HELO' ||
    responseCode === 501 ||
    responseCode === 550 ||
    responseCode === 553 ||
    responseCode === 554 ||
    responseCode === 421 ||
    responseCode === 450 ||
    responseCode === 451 ||
    responseCode === 452
  ) {
    return {
      code: 'MAIL_POLICY_REJECTED',
      stage:
        rawCommand === 'EHLO' || rawCommand === 'HELO'
          ? 'ehlo'
          : rawCommand === 'DATA'
            ? 'data'
            : 'delivery',
      message:
        'SMTP server rejected the session or message due to policy, EHLO domain, or rate limits.',
      ...(responseCode ? { smtpCode: responseCode } : {}),
    };
  }

  return {
    code: 'MAIL_DELIVERY_FAILED',
    stage: context === 'verify' ? 'connect' : 'delivery',
    message:
      context === 'verify'
        ? 'Mail transport check failed. Check SMTP settings and try again.'
        : 'Mail delivery failed. Check SMTP settings and try again.',
    ...(responseCode ? { smtpCode: responseCode } : {}),
  };
}

export function toSanitizedMailHttpException(
  error: unknown,
  context: 'verify' | 'send' = 'send',
): HttpException {
  if (error instanceof HttpException) {
    return error;
  }
  const classified = classifySmtpError(error, context);
  if (
    classified.code === 'MAIL_HOST_BLOCKED' ||
    classified.code === 'MAIL_PLAINTEXT_PUBLIC_FORBIDDEN'
  ) {
    return new BadRequestException(classified);
  }
  return new ServiceUnavailableException(classified);
}
