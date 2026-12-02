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
  '/api/queue',
  '/api/worker',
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

function isExternalSharePath(normalizedPath: string) {
  return (
    normalizedPath.startsWith('/share/s/') ||
    normalizedPath.startsWith('/api/shares/')
  );
}

function buildAppContentSecurityPolicy(
  production: boolean,
  connectOrigins: string[] = [],
) {
  const safeOrigins = connectOrigins
    .map((origin) => origin.trim())
    .filter((origin) => /^https?:\/\/[^\s;'"]+$/.test(origin));
  const connectSources = [
    "'self'",
    'blob:',
    'https:',
    ...(production ? [] : ['http:']),
    ...new Set(safeOrigins),
  ].join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    `connect-src ${connectSources}`,
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function createSecurityHeadersMiddleware(
  production: boolean,
  options: { connectOrigins?: string[] } = {},
) {
  const appCsp = buildAppContentSecurityPolicy(
    production,
    options.connectOrigins,
  );
  return (request: Request, response: Response, next: NextFunction) => {
    const requestPath = request.path || request.url.split('?', 1)[0] || '/';
    const normalizedPath = requestPath.toLowerCase();
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', appCsp);
    const externalShare = isExternalSharePath(normalizedPath);
    response.setHeader(
      'Referrer-Policy',
      externalShare ? 'no-referrer' : 'strict-origin-when-cross-origin',
    );
    if (externalShare) {
      response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    response.setHeader(
      'Cross-Origin-Opener-Policy',
      'same-origin-allow-popups',
    );
    response.setHeader(
      'Permissions-Policy',
      'camera=(), geolocation=(), microphone=()',
    );

    // Rely strictly on Express request.secure (governed by app.set('trust proxy', ...))
    // so spoofable X-Forwarded-Proto headers cannot force HSTS over plaintext HTTP (RFC 6797 §7.2).
    if (production && request.secure) {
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
