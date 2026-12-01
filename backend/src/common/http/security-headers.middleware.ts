import type { NextFunction, Request, Response } from 'express';

const sensitiveApiPrefixes = [
  '/api/auth',
  '/api/setup',
  '/api/shares',
  '/api/admin',
  '/api/audit',
  '/api/mail',
  '/api/identity',
  '/api/site/settings',
  '/api/file-nodes',
  '/api/transfers',
  '/api/storage',
  '/api/workspaces',
];

function isSensitiveApiPath(path: string) {
  const normalized = path.toLowerCase();
  return sensitiveApiPrefixes.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function createSecurityHeadersMiddleware(production: boolean) {
  return (request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.setHeader(
      'Cross-Origin-Opener-Policy',
      'same-origin-allow-popups',
    );
    response.setHeader(
      'Permissions-Policy',
      'camera=(), geolocation=(), microphone=()',
    );

    const forwardedProto = request.headers['x-forwarded-proto'];
    const isHttps =
      request.secure ||
      (typeof forwardedProto === 'string' &&
        forwardedProto.split(',')[0]?.trim().toLowerCase() === 'https');

    if (production && isHttps) {
      response.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }

    const requestPath = request.path || request.url.split('?', 1)[0] || '/';
    if (isSensitiveApiPath(requestPath)) {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Pragma', 'no-cache');
    }

    if (
      request.method.toUpperCase() === 'POST' &&
      requestPath.toLowerCase() === '/api/auth/logout'
    ) {
      response.setHeader('Clear-Site-Data', '"cache", "cookies"');
    }

    next();
  };
}
