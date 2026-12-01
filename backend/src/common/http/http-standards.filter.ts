import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Response } from 'express';

@Catch()
export class HttpStandardsExceptionFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost) {
    const normalized = isPrismaNotFoundError(exception)
      ? new NotFoundException('Requested resource was not found')
      : exception;

    if (host.getType() === 'http' && normalized instanceof HttpException) {
      const response = host.switchToHttp().getResponse<Response>();
      const status = normalized.getStatus();

      if (
        status === Number(HttpStatus.UNAUTHORIZED) &&
        !response.getHeader('WWW-Authenticate')
      ) {
        const payload = normalized.getResponse();
        const code =
          payload && typeof payload === 'object' && 'code' in payload
            ? (payload as { code?: unknown }).code
            : undefined;
        response.setHeader(
          'WWW-Authenticate',
          typeof code === 'string' && code.startsWith('SETUP_BOOTSTRAP_')
            ? 'Setup realm="icedr-setup"'
            : 'Bearer realm="ICEDR"',
        );
      }

      if (
        status === Number(HttpStatus.TOO_MANY_REQUESTS) &&
        !response.getHeader('Retry-After')
      ) {
        const retryAfter = extractRetryAfter(normalized.getResponse());
        if (retryAfter !== null) {
          response.setHeader('Retry-After', String(retryAfter));
        }
      }

      if (
        status === Number(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE) &&
        !response.getHeader('Content-Range') &&
        'contentRange' in normalized &&
        typeof (normalized as { contentRange?: unknown }).contentRange ===
          'string'
      ) {
        response.setHeader(
          'Content-Range',
          (normalized as { contentRange: string }).contentRange,
        );
      }
    }

    super.catch(normalized, host);
  }
}

function isPrismaNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2025'
  );
}

function extractRetryAfter(payload: unknown): number | null {
  if (payload && typeof payload === 'object' && 'retryAfter' in payload) {
    const candidate = (payload as { retryAfter?: unknown }).retryAfter;
    if (
      typeof candidate === 'number' &&
      Number.isFinite(candidate) &&
      candidate > 0
    ) {
      return Math.ceil(candidate);
    }
  }
  return 60;
}
