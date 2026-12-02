export type EnvironmentVariables = Record<string, string | undefined>;

const setupOwnedProductionEnv = [
  'DATABASE_HOST',
  'DATABASE_PORT',
  'DATABASE_DBNAME',
  'DATABASE_USER',
  'DATABASE_PASSWORD',
  'REDIS_HOST',
  'REDIS_PORT',
  'REDIS_DBNAME',
  'S3_ENDPOINT',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'PUBLIC_SHARE_BASE_URL',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USERNAME',
  'SMTP_PASSWORD',
  'SMTP_FROM_EMAIL',
] as const;

const publicApiBaseUrlEnv = [
  'API_PUBLIC_BASE_URL',
  'VITE_API_BASE_URL',
  'NEXT_PUBLIC_API_BASE_URL',
] as const;

const browserApiBaseUrlEnv = [
  'VITE_API_BASE_URL',
  'NEXT_PUBLIC_API_BASE_URL',
] as const;

const forbiddenProductionBooleans = [
  'ALLOW_DEV_MEMORY_STORE',
  'SEED_DEMO_DATA',
] as const;

const urlEnv = [
  'API_CORS_ORIGIN',
  'API_PUBLIC_BASE_URL',
  'MINIO_METRICS_ENDPOINT',
  'S3_METRICS_ENDPOINT',
  'S3_ENDPOINT',
  'S3_PUBLIC_ENDPOINT',
  'PUBLIC_SHARE_BASE_URL',
  'ICA_OAUTH_ISSUER_URL',
  'ICA_OAUTH_REDIRECT_URI',
] as const;

const publicUrlEnv = [
  'API_CORS_ORIGIN',
  'API_PUBLIC_BASE_URL',
  'VITE_API_BASE_URL',
  'NEXT_PUBLIC_API_BASE_URL',
  'PUBLIC_SHARE_BASE_URL',
  'S3_PUBLIC_ENDPOINT',
  'ICA_OAUTH_ISSUER_URL',
  'ICA_OAUTH_REDIRECT_URI',
] as const;

const portEnv = [
  'API_PORT',
  'PORT',
  'DATABASE_PORT',
  'REDIS_PORT',
  'SMTP_PORT',
] as const;

const placeholderEnv = [
  ...setupOwnedProductionEnv,
  ...publicApiBaseUrlEnv,
  'SHARE_EMAIL_PROVIDER',
  'SHARE_VISITOR_HASH_SECRET',
  'AUTH_SECURITY_SECRET',
  'SETUP_BOOTSTRAP_TOKEN',
] as const;

const shareRateLimitMaxEnv = [
  'SHARE_RATE_LIMIT_VIEW_MAX',
  'SHARE_RATE_LIMIT_EMAIL_CODE_MAX',
  'SHARE_RATE_LIMIT_EMAIL_VERIFY_MAX',
  'SHARE_RATE_LIMIT_DOWNLOAD_INTENT_MAX',
  'SHARE_RATE_LIMIT_DOWNLOAD_MAX',
] as const;

const shareRateLimitDurationEnv = [
  'SHARE_RATE_LIMIT_WINDOW_SECONDS',
  'SHARE_RATE_LIMIT_VIEW_WINDOW_SECONDS',
  'SHARE_RATE_LIMIT_EMAIL_CODE_WINDOW_SECONDS',
  'SHARE_RATE_LIMIT_EMAIL_VERIFY_WINDOW_SECONDS',
  'SHARE_RATE_LIMIT_EMAIL_VERIFY_LOCK_SECONDS',
  'SHARE_RATE_LIMIT_DOWNLOAD_INTENT_WINDOW_SECONDS',
  'SHARE_RATE_LIMIT_DOWNLOAD_WINDOW_SECONDS',
] as const;

const shareRateLimitProfiles = new Set(['default', 'strict', 'relaxed']);
const maxShareRateLimitValue = 2_147_483_647;

const genericPlaceholders = new Set([
  '...',
  '<value>',
  'changeme',
  'change-me',
  'replace-me',
  'your-provider',
  'your-value',
  'example',
  'example-value',
]);

const sensitivePlaceholders = new Set([
  'password',
  'secret',
  'token',
  'key',
  'admin',
  'user',
  'test',
  '123456',
]);

export function getAppEnv(env: EnvironmentVariables = process.env) {
  return (env.APP_ENV ?? env.NODE_ENV ?? 'development').trim().toLowerCase();
}

export function isProductionEnv(env: EnvironmentVariables = process.env) {
  return (
    getAppEnv(env) === 'production' || normalize(env.NODE_ENV) === 'production'
  );
}

export function validateProductionEnv(env: EnvironmentVariables = process.env) {
  if (!isProductionEnv(env)) return;

  const errors: string[] = [];

  for (const name of forbiddenProductionBooleans) {
    if (readBooleanFlag(env[name])) {
      errors.push(`${name} must not be true in production`);
    }
  }

  if (normalize(env.SHARE_EMAIL_PROVIDER) === 'dev-log') {
    errors.push('SHARE_EMAIL_PROVIDER=dev-log is not allowed in production');
  }

  for (const name of placeholderEnv) {
    const value = env[name];
    if (hasValue(value) && isPlaceholderValue(name, value)) {
      errors.push(`${name} must not use an example or placeholder value`);
    }
  }

  for (const name of urlEnv) {
    const value = env[name];
    if (hasValue(value) && !isHttpUrl(value)) {
      errors.push(`${name} must be a valid HTTP(S) URL`);
    }
  }

  for (const name of browserApiBaseUrlEnv) {
    const value = env[name];
    if (hasValue(value) && !isHttpUrl(value) && !isSameOriginApiBase(value)) {
      errors.push(`${name} must be /api or a valid HTTP(S) URL`);
    }
  }

  for (const name of publicUrlEnv) {
    const value = env[name];
    if (hasValue(value) && isLocalhostUrl(value)) {
      errors.push(`${name} must not point to localhost in production`);
    } else if (
      hasValue(value) &&
      (name === 'API_CORS_ORIGIN' ||
        name === 'API_PUBLIC_BASE_URL' ||
        name === 'PUBLIC_SHARE_BASE_URL') &&
      isHttpUrl(value) &&
      !isHttpsUrl(value)
    ) {
      errors.push(`${name} must use https in production`);
    }
  }

  if (
    hasValue(env.API_TRUST_PROXY) &&
    ['true', 'yes', 'on'].includes(normalize(env.API_TRUST_PROXY))
  ) {
    errors.push(
      'API_TRUST_PROXY must not be boolean true in production; set a hop count (e.g. 1) or trusted subnet (e.g. loopback)',
    );
  }

  for (const name of portEnv) {
    const value = env[name];
    if (hasValue(value) && !isPort(value)) {
      errors.push(`${name} must be a valid TCP port`);
    }
  }

  if (
    hasValue(env.SHARE_RATE_LIMIT_PROFILE) &&
    !shareRateLimitProfiles.has(normalize(env.SHARE_RATE_LIMIT_PROFILE))
  ) {
    errors.push('SHARE_RATE_LIMIT_PROFILE must be default, strict, or relaxed');
  }

  for (const name of shareRateLimitMaxEnv) {
    const value = env[name];
    if (hasValue(value) && !isIntegerInRange(value, 0)) {
      errors.push(
        `${name} must be an integer between 0 and ${maxShareRateLimitValue}`,
      );
    }
  }

  for (const name of shareRateLimitDurationEnv) {
    const value = env[name];
    if (hasValue(value) && !isIntegerInRange(value, 1)) {
      errors.push(
        `${name} must be an integer between 1 and ${maxShareRateLimitValue}`,
      );
    }
  }

  if (hasValue(env.SMTP_FROM_EMAIL) && !isEmailAddress(env.SMTP_FROM_EMAIL)) {
    errors.push('SMTP_FROM_EMAIL must be a valid email address');
  }
  if (hasValue(env.SMTP_REPLY_TO) && !isEmailAddress(env.SMTP_REPLY_TO)) {
    errors.push('SMTP_REPLY_TO must be a valid email address');
  }

  if (!hasValue(env.AUTH_SECURITY_SECRET)) {
    errors.push('AUTH_SECURITY_SECRET is required in production');
  } else if (env.AUTH_SECURITY_SECRET.trim().length < 32) {
    errors.push('AUTH_SECURITY_SECRET must be at least 32 characters');
  }

  if (!hasValue(env.SHARE_VISITOR_HASH_SECRET)) {
    errors.push('SHARE_VISITOR_HASH_SECRET is required in production');
  } else if (env.SHARE_VISITOR_HASH_SECRET.trim().length < 32) {
    errors.push('SHARE_VISITOR_HASH_SECRET must be at least 32 characters');
  } else if (
    hasValue(env.AUTH_SECURITY_SECRET) &&
    env.SHARE_VISITOR_HASH_SECRET.trim() === env.AUTH_SECURITY_SECRET.trim()
  ) {
    errors.push(
      'SHARE_VISITOR_HASH_SECRET must differ from AUTH_SECURITY_SECRET',
    );
  }

  if (hasValue(env.SETUP_BOOTSTRAP_TOKEN)) {
    const setupToken = env.SETUP_BOOTSTRAP_TOKEN.trim();
    if (Buffer.byteLength(setupToken, 'utf8') < 32) {
      errors.push('SETUP_BOOTSTRAP_TOKEN must be at least 32 bytes');
    }
    if (
      hasValue(env.AUTH_SECURITY_SECRET) &&
      setupToken === env.AUTH_SECURITY_SECRET.trim()
    ) {
      errors.push(
        'SETUP_BOOTSTRAP_TOKEN must differ from AUTH_SECURITY_SECRET',
      );
    }
    if (
      hasValue(env.SHARE_VISITOR_HASH_SECRET) &&
      setupToken === env.SHARE_VISITOR_HASH_SECRET.trim()
    ) {
      errors.push(
        'SETUP_BOOTSTRAP_TOKEN must differ from SHARE_VISITOR_HASH_SECRET',
      );
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid production environment: ${errors.join('; ')}`);
  }
}

function hasValue(value: string | undefined): value is string {
  return Boolean(value?.trim());
}

function normalize(value: string | undefined) {
  return value?.trim().toLowerCase() ?? '';
}

function readBooleanFlag(value: string | undefined) {
  return ['1', 'true', 'yes', 'on'].includes(normalize(value));
}

function isPlaceholderValue(name: string, value: string) {
  const normalized = normalize(value);
  if (genericPlaceholders.has(normalized)) return true;
  if (normalized.includes('<') || normalized.includes('>')) return true;
  if (normalized.startsWith('your-') || normalized.startsWith('replace-')) {
    return true;
  }
  if (hasExampleHostname(value)) return true;
  if (isSensitiveName(name) && sensitivePlaceholders.has(normalized)) {
    return true;
  }
  return false;
}

function isSensitiveName(name: string) {
  return (
    name.includes('PASSWORD') ||
    name.includes('SECRET') ||
    name.includes('TOKEN') ||
    name.includes('ACCESS_KEY') ||
    name.endsWith('_USER') ||
    name.endsWith('_USERNAME')
  );
}

function hasExampleHostname(value: string) {
  const normalized = normalize(value);
  let domain = normalized;
  if (normalized.includes('@')) {
    domain = normalized.split('@').pop() ?? '';
  } else {
    try {
      const url = new URL(value);
      domain = url.hostname.toLowerCase();
    } catch {
      domain = normalized;
    }
  }
  return isExampleDomain(domain);
}

function isExampleDomain(domain: string) {
  return ['example.com', 'example.net', 'example.org'].some(
    (exampleDomain) =>
      domain === exampleDomain || domain.endsWith(`.${exampleDomain}`),
  );
}

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function isHttpsUrl(value: string) {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function isSameOriginApiBase(value: string) {
  return value.trim().replace(/\/+$/, '') === '/api';
}

function isLocalhostUrl(value: string) {
  try {
    const url = new URL(value);
    return isLocalhostHostname(url.hostname);
  } catch {
    return isLocalhostHostname(normalize(value));
  }
}

function isLocalhostHostname(hostname: string) {
  const normalized = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    /^127(?:\.\d{1,3}){3}$/.test(normalized) ||
    normalized === '0.0.0.0' ||
    normalized === '::' ||
    normalized === '0:0:0:0:0:0:0:0' ||
    normalized === '::1' ||
    normalized === '0:0:0:0:0:0:0:1'
  );
}

function isPort(value: string) {
  if (!/^\d+$/.test(value.trim())) return false;
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isIntegerInRange(value: string, minimum: number) {
  if (!/^\d+$/.test(value.trim())) return false;
  const next = Number(value);
  return (
    Number.isSafeInteger(next) &&
    next >= minimum &&
    next <= maxShareRateLimitValue
  );
}

function isEmailAddress(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}
