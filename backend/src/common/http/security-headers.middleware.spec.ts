import type { NextFunction, Request, Response } from 'express';
import { createSecurityHeadersMiddleware } from './security-headers.middleware';

describe('createSecurityHeadersMiddleware', () => {
  function runMiddleware(
    production: boolean,
    req: Partial<Request>,
  ): Record<string, string> {
    const headers: Record<string, string> = {};
    const middleware = createSecurityHeadersMiddleware(production);
    const response = {
      setHeader: (name: string, value: string) => {
        headers[name] = value;
      },
    } as unknown as Response;
    const next = jest.fn() as unknown as NextFunction;
    middleware(
      {
        headers: {},
        method: 'GET',
        path: '/',
        secure: false,
        url: '/',
        ...req,
      } as Request,
      response,
      next,
    );
    expect(next).toHaveBeenCalledTimes(1);
    return headers;
  }

  it('sets strict script-src CSP and ignores spoofed X-Forwarded-Proto when request.secure is false', () => {
    const headers = runMiddleware(true, {
      headers: { 'x-forwarded-proto': 'https' },
      path: '/api/auth/me',
      secure: false,
    });

    expect(headers['Content-Security-Policy']).toContain("script-src 'self'");
    expect(headers['Content-Security-Policy']).toContain("object-src 'none'");
    expect(headers['Content-Security-Policy']).toContain("base-uri 'none'");
    expect(headers['Content-Security-Policy']).toContain(
      "frame-ancestors 'none'",
    );
    expect(headers['Strict-Transport-Security']).toBeUndefined();
    expect(headers['Cache-Control']).toBe('no-store');
  });

  it('emits HSTS when production request.secure is true and X-Robots-Tag on external share routes', () => {
    const headers = runMiddleware(true, {
      path: '/share/s/tok-1',
      secure: true,
    });

    expect(headers['Strict-Transport-Security']).toContain('max-age=31536000');
    expect(headers['Referrer-Policy']).toBe('no-referrer');
    expect(headers['X-Robots-Tag']).toBe('noindex, nofollow, noarchive');
  });

  it('sets Cache-Control: no-store on queue and worker endpoints', () => {
    expect(
      runMiddleware(true, { path: '/api/queue/profile' })['Cache-Control'],
    ).toBe('no-store');
    expect(
      runMiddleware(true, { path: '/api/worker/capabilities' })[
        'Cache-Control'
      ],
    ).toBe('no-store');
  });

  it('defaults all authenticated /api/* endpoints to Cache-Control: no-store while exempting public cacheable paths', () => {
    expect(
      runMiddleware(true, { path: '/api/file-tags' })['Cache-Control'],
    ).toBe('no-store');
    expect(
      runMiddleware(true, {
        path: '/api/workspaces/workspace-default/members',
      })['Cache-Control'],
    ).toBe('no-store');
    expect(
      runMiddleware(true, { path: '/api/site/settings/public' })[
        'Cache-Control'
      ],
    ).toBe('public, max-age=60');
  });
});
