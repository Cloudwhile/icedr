import {
  ArgumentsHost,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { AUTH_UNAUTHORIZED_CODES } from '../security/auth-unauthorized-error';
import { HttpStandardsExceptionFilter } from './http-standards.filter';

describe('HttpStandardsExceptionFilter', () => {
  function createHost() {
    const headers: Record<string, string> = {};
    const response = {
      getHeader: jest.fn((name: string) => headers[name]),
      setHeader: jest.fn((name: string, value: string) => {
        headers[name] = value;
      }),
    };
    const host = {
      getType: () => 'http',
      switchToHttp: () => ({
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;
    return { headers, host, response };
  }

  beforeEach(() => {
    jest
      .spyOn(BaseExceptionFilter.prototype, 'catch')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sets RFC 6750 error="invalid_token" for invalid or expired bearer sessions', () => {
    const filter = new HttpStandardsExceptionFilter();

    for (const code of [
      AUTH_UNAUTHORIZED_CODES.SESSION_INVALID,
      AUTH_UNAUTHORIZED_CODES.SESSION_EXPIRED,
    ]) {
      const { headers, host } = createHost();
      filter.catch(
        new UnauthorizedException({ code, message: 'Bad token' }),
        host,
      );
      expect(headers['WWW-Authenticate']).toBe(
        'Bearer realm="ICEDR", error="invalid_token"',
      );
    }
  });

  it('omits error="invalid_token" when bearer credentials are simply absent', () => {
    const filter = new HttpStandardsExceptionFilter();
    const { headers, host } = createHost();

    filter.catch(
      new UnauthorizedException({
        code: AUTH_UNAUTHORIZED_CODES.SESSION_REQUIRED,
        message: 'Auth required',
      }),
      host,
    );

    expect(headers['WWW-Authenticate']).toBe('Bearer realm="ICEDR"');
  });

  it('normalizes Prisma P2003 foreign key errors to 404 NotFoundException', () => {
    const filter = new HttpStandardsExceptionFilter();
    const { host } = createHost();
    const superCatch = jest.spyOn(BaseExceptionFilter.prototype, 'catch');

    filter.catch(
      { code: 'P2003', message: 'Foreign key constraint failed' },
      host,
    );

    expect(superCatch).toHaveBeenCalledTimes(1);
    const normalized = superCatch.mock.calls[0]?.[0] as {
      getStatus?: () => number;
    };
    expect(normalized.getStatus?.()).toBe(HttpStatus.NOT_FOUND);
  });
});
