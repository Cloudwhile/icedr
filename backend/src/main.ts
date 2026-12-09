import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { createSecurityHeadersMiddleware } from './common/http/security-headers.middleware';
import { shouldExposeApiDocs } from './common/security/api-exposure-policy';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  const port = config.get<number>('api.port') ?? 3001;
  const host = config.get<string>('api.host') ?? '127.0.0.1';
  const production = config.get<boolean>('app.production') ?? false;

  const corsOrigin =
    config.get<string>('api.corsOrigin') ?? 'http://localhost:13000';
  const apiPublicBaseUrl = config.get<string>('api.publicBaseUrl') ?? '';
  const connectOrigins = [
    corsOrigin,
    apiPublicBaseUrl,
    config.get<string>('storage.endpoint') ?? '',
    config.get<string>('storage.publicEndpoint') ?? '',
  ]
    .map((candidate) => {
      try {
        return new URL(candidate).origin;
      } catch {
        return '';
      }
    })
    .filter(Boolean);

  app.disable('x-powered-by');
  app.set(
    'trust proxy',
    config.get<boolean | number | string>('api.trustProxy') ?? false,
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(createSecurityHeadersMiddleware(production, { connectOrigins }));
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: corsOrigin,
    credentials: true,
    exposedHeaders: [
      'Accept-Ranges',
      'Retry-After',
      'Content-Disposition',
      'ETag',
      'Content-Range',
    ],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
    }),
  );

  if (shouldExposeApiDocs(production)) {
    const documentConfig = new DocumentBuilder()
      .setTitle('ICEDR')
      .setDescription(
        'NestJS monolith for workspace drive, files, shares, and audit logs',
      )
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, documentConfig);
    SwaggerModule.setup('api/docs', app, document);
  }
  configureFrontendStaticAssets(app);

  await app.listen(port, host);
}
void bootstrap();

function configureFrontendStaticAssets(app: NestExpressApplication) {
  const frontendDistDir =
    process.env.FRONTEND_DIST_DIR?.trim() || join(process.cwd(), 'public');
  const indexPath = join(frontendDistDir, 'index.html');
  if (!existsSync(indexPath)) return;

  app.useStaticAssets(frontendDistDir, {
    index: false,
    setHeaders: (response: Response, filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized.includes('/assets/')) {
        response.setHeader(
          'Cache-Control',
          'public, max-age=31536000, immutable',
        );
      } else {
        response.setHeader('Cache-Control', 'no-cache');
      }
    },
  });

  const server = app.getHttpAdapter().getInstance();
  server.get(
    /.*/,
    (request: Request, response: Response, next: NextFunction) => {
      const path = getRequestPath(request);
      if (isApiRequestPath(path)) {
        next();
        return;
      }
      if (isUnprefixedApiRequestPath(path)) {
        response.status(404).json({
          statusCode: 404,
          message: 'Not Found',
          error: 'Not Found',
          code: 'API_ROUTE_NOT_FOUND',
        });
        return;
      }
      if (!requestAcceptsHtml(request)) {
        next();
        return;
      }
      const normalizedPath = path.toLowerCase();
      if (
        normalizedPath === '/callback' ||
        normalizedPath.startsWith('/callback/')
      ) {
        response.setHeader('Cache-Control', 'no-store');
      } else {
        response.setHeader('Cache-Control', 'no-cache');
      }
      if (normalizedPath.startsWith('/share/s/')) {
        response.setHeader('Referrer-Policy', 'no-referrer');
        response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      }
      response.sendFile(indexPath);
    },
  );
}

function getRequestPath(request: Request) {
  return request.path || request.url.split('?', 1)[0] || '/';
}

function isApiRequestPath(path: string) {
  return path === '/api' || path.startsWith('/api/');
}

const unprefixedApiRouteRoots = [
  '/audit',
  '/auth',
  '/file-nodes',
  '/file-tags',
  '/health',
  '/identity',
  '/mail',
  '/queue',
  '/setup',
  '/shares',
  '/site',
  '/storage',
  '/admin/storage-integrity',
  '/system',
  '/transfers',
  '/worker',
  '/workspaces',
];

function isUnprefixedApiRequestPath(path: string) {
  const normalized = path.replace(/\/+$/, '') || '/';
  if (normalized === '/setup' || normalized === '/transfers') return false;
  return unprefixedApiRouteRoots.some(
    (root) => normalized === root || normalized.startsWith(`${root}/`),
  );
}

function requestAcceptsHtml(request: Request) {
  const accept = request.headers.accept;
  if (!accept?.trim()) return true;
  return request.accepts('html') === 'html';
}
