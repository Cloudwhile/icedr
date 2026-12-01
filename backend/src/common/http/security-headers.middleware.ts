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
  '/api/system',
  '/api/health',
];

const publicCacheableApiPaths = new Set([
  '/api/site/settings/public',
  '/api/site/settings/public/translations',
]);

function isSensitiveApiPath(path: string) {
  const normalized = path.toLowerCase();
  if (publicCacheableApiPaths.has(normalized)) return false;
  return sensitiveApiPrefixes.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function createSecurityHeadersMiddleware(production: boolean) {
  return (request: Request, response: Response, next: NextFunction) => {
    const requestPath = request.path || request.url.split('?', 1)[0] || '/';
    const normalizedPath = requestPath.toLowerCase();
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    response.setHeader(
      'Referrer-Policy',
      normalizedPath.startsWith('/share/s/') ||
        normalizedPath.startsWith('/api/shares/')
        ? 'no-referrer'
        : 'strict-origin-when-cross-origin',
    );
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

    if (publicCacheableApiPaths.has(normalizedPath)) {
      response.setHeader('Cache-Control', 'public, max-age=60');
    } else if (isSensitiveApiPath(requestPath)) {
      response.setHeader('Cache-Control', 'no-store');
    }

    if (
      request.method.toUpperCase() === 'POST' &&
      normalizedPath === '/api/auth/logout'
    ) {
      response.setHeader('Clear-Site-Data', '"cache", "cookies"');
    }

    next();
  };
}
