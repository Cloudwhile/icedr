import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";

export type AuditEventResponse = {
  id: string;
  action: string;
  actor: "workspace" | "account" | "visitor" | "system";
  target: string;
  workspaceId: string | null;
  shareToken: string | null;
  nodeId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type AuditEventsPageResponse = {
  items: AuditEventResponse[];
  total: number;
  limit: number;
  offset: number;
};

export type ShareAccessIdentityType =
  | "anonymous"
  | "passcode"
  | "email"
  | "ica"
  | "workspace";

export type ShareAccessSession = {
  sessionId: string;
  shareToken: string;
  identityType: ShareAccessIdentityType;
  email?: string;
  availableAt: string;
  waitSeconds: number;
  downloadLimit: string;
  speedLimit: { value: number; unit: "KB/s" | "MB/s" | "KiB/s" | "MiB/s" } | null;
  policyDecision: ShareDownloadPolicyDecision;
  expiresAt: string;
};

export type ShareDownloadSpeedLimit = {
  value: number;
  unit: "KB/s" | "MB/s" | "KiB/s" | "MiB/s";
} | null;

export type ShareDownloadRule = {
  identityType: ShareAccessIdentityType;
  waitSeconds: number;
  speedLimit: ShareDownloadSpeedLimit;
  bypassWait: boolean;
  bypassSpeedLimit: boolean;
};

export type ShareDownloadPolicy = {
  requiresAccessSession: boolean;
  requiresPasscode?: boolean;
  requiresEmailVerification: boolean;
  requiresAuthenticatedAccount?: boolean;
  allowedDomain: string;
  allowedDomains?: string[];
  emailAllowlist: string[];
  maxDownloads: number;
  maxViews: number;
  downloadLimit: string;
  rateLimitProfile: string;
  rules: Partial<Record<ShareAccessIdentityType, ShareDownloadRule>> & {
    anonymous: ShareDownloadRule;
    email: ShareDownloadRule;
    ica: ShareDownloadRule;
    workspace: ShareDownloadRule;
  };
};

export type ShareDownloadPolicyDecision = ShareDownloadRule & {
  downloadLimit: string;
  maxDownloads: number;
  remainingDownloads: number | null;
  requiresAccessSession: boolean;
  requiresPasscode?: boolean;
  requiresEmailVerification: boolean;
  requiresAuthenticatedAccount?: boolean;
};

export type ShareAnalyticsResponse = {
  token: string;
  generatedAt: string;
  funnel: {
    views: number;
    previews: number;
    downloads: number;
    sessionsCreated: number;
    conversionRatePercent: number;
  };
  quotas: {
    maxViews: number;
    usedViews: number;
    remainingViews: number | null;
    maxDownloads: number;
    usedDownloads: number;
    remainingDownloads: number | null;
  };
  identityBreakdown: {
    anonymous: number;
    passcode: number;
    email: number;
    ica: number;
  };
  security: {
    deniedCount: number;
    codeFailedCount: number;
    rateLimitedCount: number;
    riskLevel: "normal" | "attention" | "high";
  };
  protections: {
    requiresPasscode: boolean;
    requiresEmailVerification: boolean;
    requiresAuthenticatedAccount: boolean;
    allowedDomains: string[];
    waitSeconds: number;
    hasSpeedLimit: boolean;
  };
  dailyActivity: Array<{
    date: string;
    views: number;
    previews: number;
    downloads: number;
  }>;
};

export type IdentityConfigResponse = {
  provider: string;
  protocol: string;
  configured: boolean;
  issuerUrl: string;
  clientId: string;
  audience: string;
  tokenType: string;
  providers?: OAuthPublicProvider[];
};

export type OAuthPublicProvider = {
  id: string;
  provider: string;
  providerKey?: OAuthProviderKey;
  providerProfile: OAuthProviderProfile;
  protocol: string;
  issuerUrl: string;
  clientId: string;
  audience: string;
  tokenType: string;
};

export type AuthSettings = {
  localEnabled: boolean;
  localSignupEnabled?: boolean;
  oauthEnabled: boolean;
  passkeyEnabled: boolean;
  minimumAuthenticationMethods: number;
  oauthConfigured: boolean;
  passkeyConfigured: boolean;
  emailVerificationAvailable?: boolean;
  legalConsentVersion?: string;
  updatedAt: string;
};

export type StorageMode = "local" | "object" | "hybrid";

export type StorageProviderPreset =
  | "aws"
  | "tencent-cos"
  | "aliyun-oss"
  | "cloudflare-r2"
  | "custom";

export type StoragePolicyProviderType = "local" | StorageProviderPreset;

export type StoragePolicyStatus = "default" | "active" | "disabled" | "draft";

export type StoragePolicyItem = {
  id: string;
  name: string;
  providerType: StoragePolicyProviderType;
  enabled: boolean;
  isDefault: boolean;
  localSubpath: string;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  forcePathStyle: boolean;
  quotaBytes: number | null;
  configured: boolean;
  secretAccessKeyConfigured: boolean;
  status: StoragePolicyStatus;
  fileCount: number;
  usedBytes: number;
  mountCount: number;
  localResolvedPath: string | null;
  physicalAvailableBytes: number | null;
  physicalCapacityBytes: number | null;
  createdAt: string;
  updatedAt: string;
};

export type StoragePolicyListResponse = {
  policies: StoragePolicyItem[];
  summary: {
    total: number;
    active: number;
    draft: number;
    mounted: number;
    defaultPolicyId: string | null;
  };
};

export type CreateStoragePolicyInput = {
  name: string;
  providerType: StoragePolicyProviderType;
  enabled?: boolean;
  isDefault?: boolean;
  localSubpath?: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  quotaBytes?: number | null;
};

export type UpdateStoragePolicyInput = Partial<CreateStoragePolicyInput> & {
  clearSecretAccessKey?: boolean;
};

export type TestStoragePolicyInput = UpdateStoragePolicyInput & {
  policyId?: string;
};

export type StoragePolicyTestResponse = {
  ok: true;
  providerType: StoragePolicyProviderType;
  target: string;
  checkedAt: string;
};

export type StorageMountSource = "folder" | "ancestor" | "workspace" | "global";

export type StorageFolderMountItem = {
  nodeId: string;
  name: string;
  path: string;
  workspaceId: string;
  policyId: string;
  policyName: string;
  providerType: StoragePolicyProviderType;
  policyEnabled: boolean;
  updatedAt: string;
};

export type StorageMountListResponse = {
  workspaceId: string;
  globalDefaultPolicy: Pick<
    StoragePolicyItem,
    "id" | "name" | "providerType" | "status"
  > | null;
  workspacePolicyId: string | null;
  effectiveWorkspacePolicy: Pick<
    StoragePolicyItem,
    "id" | "name" | "providerType" | "status"
  > | null;
  folderMounts: StorageFolderMountItem[];
};

export type ResolvedStoragePolicySummary = {
  policyId: string;
  policyName: string;
  providerType: StoragePolicyProviderType;
  source: StorageMountSource;
  mountedNodeId: string | null;
  explicitPolicyId: string | null;
};

export type StorageSettings = {
  distributedStorageEnabled: boolean;
  storageMode?: StorageMode;
  storagePreset?: StorageProviderPreset;
  hybridObjectThresholdBytes?: number;
  quotaBytes: number | null;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  forcePathStyle: boolean;
  physicalAvailableBytes: number | null;
  physicalCapacityBytes: number | null;
  physicalCapacityCheckedAt: string;
  physicalCapacityKnown: boolean;
  physicalCapacityReason: string | null;
  physicalQuotaLimitBytes: number | null;
  storageProvider: StorageMode;
  objectStorageConfigured: boolean;
  secretAccessKeyConfigured: boolean;
  localRoot: string;
  updatedAt: string;
};

export type StorageSettingsInput = Partial<
  Pick<
    StorageSettings,
    | "distributedStorageEnabled"
    | "storageMode"
    | "storagePreset"
    | "hybridObjectThresholdBytes"
    | "endpoint"
    | "region"
    | "bucket"
    | "accessKeyId"
    | "forcePathStyle"
    | "quotaBytes"
  >
> & {
  clearSecretAccessKey?: boolean;
  confirmOrphanedObjects?: boolean;
  secretAccessKey?: string;
};

export type StoragePlacementBucket = {
  fileCount: number;
  fileBytes: number;
  versionCount: number;
  versionBytes: number;
  totalCount: number;
  totalBytes: number;
};

export type StoragePlacementSummary = {
  storageMode: StorageMode;
  storagePreset: StorageProviderPreset;
  hybridObjectThresholdBytes: number;
  objectStorageConfigured: boolean;
  local: StoragePlacementBucket;
  object: StoragePlacementBucket;
  activeUploads: {
    local: number;
    multipart: number;
    total: number;
  };
  eligibleForMigration: {
    localToObjectCount: number;
    localToObjectBytes: number;
    objectToLocalCount: number;
    objectToLocalBytes: number;
    rebalanceToObjectCount: number;
    rebalanceToObjectBytes: number;
    rebalanceToLocalCount: number;
    rebalanceToLocalBytes: number;
    rebalanceTotalCount: number;
    rebalanceTotalBytes: number;
  };
  checkedAt: string;
};

export type StorageMigrationMode =
  | "local-to-object"
  | "object-to-local"
  | "rebalance-hybrid"
  | "policy-to-policy";

export type StorageMigrationTaskStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "canceled";

export type StorageMigrationResultStatus = "migrated" | "skipped" | "failed";

export type StorageMigrationProgress = {
  total: number;
  processed: number;
  migrated: number;
  skipped: number;
  failed: number;
  bytesTransferred: number;
  sourcesDeleted: number;
};

export type StorageMigrationTask = {
  id: string;
  actorUserId: string | null;
  status: StorageMigrationTaskStatus;
  mode: StorageMigrationMode;
  sourcePolicyId?: string | null;
  targetPolicyId?: string | null;
  workspaceId: string | null;
  deleteSource: boolean;
  dryRun: boolean;
  thresholdBytes: number | null;
  batchSize: number;
  concurrency: number;
  progress: StorageMigrationProgress;
  retryOfTaskId: string | null;
  failureCode: string | null;
  failureMessage: string | null;
  snapshotAt: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type StorageMigrationResult = {
  id: string;
  taskId: string;
  sourceResultId: string | null;
  workspaceId: string;
  nodeId: string | null;
  versionId: string | null;
  targetKey: string;
  sourceObjectKey: string;
  targetObjectKey: string | null;
  status: StorageMigrationResultStatus;
  sizeBytes: number;
  checksumValue: string | null;
  sourceDeleted: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  processedAt: string;
};

export type StorageMigrationTaskList = {
  items: StorageMigrationTask[];
  limit: number;
  offset: number;
  total: number;
};

export type StorageMigrationResultList = {
  items: StorageMigrationResult[];
  limit: number;
  offset: number;
  total: number;
};

export type CreateStorageMigrationTaskInput = {
  mode: StorageMigrationMode;
  sourcePolicyId?: string;
  targetPolicyId?: string;
  workspaceId?: string;
  deleteSource?: boolean;
  dryRun?: boolean;
  batchSize?: number;
  concurrency?: number;
};

export type StorageTestResponse = {
  ok: true;
  bucket: string;
  endpoint: string;
  region: string;
  checkedAt: string;
};

export type StorageUsage = {
  workspaceId: string;
  spaceScope: DriveSpaceScope;
  activeBytes: number;
  defaultUserQuotaBytes: number | null;
  usedBytes: number;
  fileCount: number;
  folderCount: number;
  quotaBytes: number | null;
  quotaSource: "defaultUser" | "policy" | "unlimited" | "user" | "workspace";
  storagePolicyQuotaBytes: number | null;
  trashBytes: number;
  trashFileCount: number;
  usagePercent: number | null;
  versionBytes: number;
  versionCount: number;
  workspacePooledUsedBytes?: number;
  workspaceQuotaBytes?: number | null;
  updatedAt: string;
};

export type SystemOverview = {
  apiName: string;
  appPrereleaseLabel: string | null;
  appReleaseChannel: "stable" | "prerelease";
  appVersion: string;
  appVersionTag: string;
  architecture: string;
  loadAverage: number[];
  memoryFreeBytes: number;
  memoryTotalBytes: number;
  memoryUsagePercent: number;
  nodeVersion: string;
  operatingSystem: string;
  osPlatform: string;
  osRelease: string;
  osUptimeSeconds: number;
  processUptimeSeconds: number;
  runtime: string;
  serviceStartedAt: string;
  updatedAt: string;
};

export type SystemUpdateStatus = {
  checkedAt: string;
  currentReleaseChannel: "stable" | "prerelease";
  currentTag: string;
  currentVersion: string;
  error: string | null;
  latestReleaseChannel: "stable" | "prerelease" | null;
  latestTag: string | null;
  latestVersion: string | null;
  releaseUrl: string | null;
  source: string | null;
  updateAvailable: boolean;
};

export type StorageUsageBreakdownBucket = {
  bytes: number;
  count: number;
  id: string;
  label: string;
};

export type StorageUsageTrendPoint = {
  bytes: number;
  count: number;
  date: string;
};

export type StorageUsageBreakdown = {
  byDirectory: StorageUsageBreakdownBucket[];
  byPolicy?: StorageUsageBreakdownBucket[];
  byType: StorageUsageBreakdownBucket[];
  byUser: StorageUsageBreakdownBucket[];
  trend: StorageUsageTrendPoint[];
  updatedAt: string;
  workspaceId: string;
};

export type UserStorageQuota = {
  email: string;
  quotaBytes: number | null;
  updatedAt: string;
  userId: string;
};

export type FilePolicySettings = {
  trashRetentionDays: number;
  versionRetentionCount: number;
  versionRetentionDays: number;
  updatedAt: string;
};

export type PlatformRole = "owner" | "admin" | "user" | "member";
export type WorkspaceRole =
  | "manager"
  | "content_manager"
  | "contributor"
  | "viewer";

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  role: PlatformRole;
  workspaceRoles?: Record<string, WorkspaceRole>;
  avatarUrl: string | null;
  locale: string | null;
  theme: string | null;
  timezone: string | null;
  emailVerified?: boolean;
  emailVerifiedAt?: string | null;
  legalConsentVersion?: string | null;
  legalConsentAcceptedAt?: string | null;
  createdAt: string;
};

export type UpdateCurrentUserInput = Partial<{
  avatarUrl: string | null;
  displayName: string;
  locale: string | null;
  theme: string | null;
  timezone: string | null;
}>;

export type DatabaseProfile = {
  provider: "sqlite" | "postgresql";
  host: string;
  port: number;
  dbName: string;
  user: string;
  passwordProvided: boolean;
  passwordSource: "env" | "setup" | "local";
  verified: boolean;
  verifiedAt: string | null;
};

export type VerifyDatabaseInput = {
  provider?: "postgresql";
  host?: string;
  port?: number;
  dbName?: string;
  user?: string;
  password?: string;
};

export type PublicSiteSettings = {
  siteName: string;
  authLogoDataUrl: string | null;
};

export const defaultPublicSiteSettings: PublicSiteSettings = {
  siteName: "ICEDR",
  authLogoDataUrl: null,
};

export function resolvePublicSiteName(siteName: string) {
  return siteName.trim() || defaultPublicSiteSettings.siteName;
}

export type TranslationBundle = {
  code: string;
  content: string;
  language: string;
  updatedAt: string;
};

export type TranslationSettings = {
  bundles: TranslationBundle[];
};

export type OAuthProviderProfile = "oidc" | "oauth2" | "icetowne-blog";
export type OAuthProviderKey =
  | "google"
  | "github"
  | "microsoft"
  | "gitlab"
  | "oidc"
  | "icetowne-blog";

export type OAuthSettingsInput = {
  id?: string;
  enabled: boolean;
  providerKey: OAuthProviderKey;
  displayName: string;
  providerProfile: OAuthProviderProfile;
  issuerUrl: string;
  authorizationUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  clientId: string;
  audience: string;
  scopes: string;
  redirectUri: string;
  allowSignup: boolean;
  linkByVerifiedEmail: boolean;
  requireVerifiedEmail: boolean;
  allowedEmailDomains: string[];
};

export type OAuthSettingsResponse = Omit<OAuthSettingsInput, "id"> & {
  id: string;
  providerMode: "standard" | "compatibility";
  clientSecretConfigured: boolean;
  configured: boolean;
  createdAt: string;
  updatedAt: string;
};

export type OAuthSettings = OAuthSettingsResponse;

export type OAuthProviderListResponse = {
  activeProvider: OAuthSettings | null;
  configured: boolean;
  providers: OAuthSettings[];
};

export type OAuthConnectionCheck = {
  key: "authorization" | "discovery" | "issuer" | "token" | "userinfo";
  ok: boolean;
  status?: number;
};

export type OAuthConnectionTestResult = {
  ok: boolean;
  checks: OAuthConnectionCheck[];
  testedAt: string;
};
export type PasskeySettings = {
  rpName: string;
  rpId: string;
  origin: string;
};

export type MailSecurityMode = "starttls" | "tls" | "none";

export type MailAuthMethodOption = "auto" | "PLAIN" | "LOGIN" | "CRAM-MD5";

export type MailProviderPreset =
  | "custom"
  | "cloudflare-email"
  | "resend"
  | "aws-ses"
  | "aliyun-dm"
  | "tencent-exmail"
  | "qq-mail"
  | "netease-163"
  | "gmail"
  | "outlook";

export type MailSettings = {
  enabled: boolean;
  providerPreset?: MailProviderPreset;
  host: string;
  port: number;
  securityMode?: MailSecurityMode;
  secure: boolean;
  username: string;
  authMethod?: MailAuthMethodOption;
  ehloDomain?: string;
  fromName: string;
  fromEmail: string;
  envelopeFrom?: string;
  replyTo: string;
  configured: boolean;
  passwordConfigured: boolean;
  verifiedAt: string | null;
};

export type MailSettingsInput = Partial<
  Omit<MailSettings, "configured" | "passwordConfigured" | "verifiedAt">
> & {
  clearPassword?: boolean;
  password?: string;
};

export type MailVerifyResult = {
  ok: true;
  isDraft: boolean;
  host: string;
  port: number;
  securityMode: MailSecurityMode;
  ehloDomain: string;
  authenticated: boolean;
  latencyMs: number;
  verifiedAt: string | null;
};

export type MailTestDeliveryResult = MailSettings & {
  testResult?: {
    isDraft: boolean;
    testedAt: string;
    latencyMs: number;
    messageId: string;
  };
};

export type MailDiagnosticStatus =
  | "pass"
  | "warn"
  | "fail"
  | "info"
  | "unavailable";

export type MailDiagnosticCheckId =
  | "transport-security"
  | "provider-alignment"
  | "envelope-alignment"
  | "ehlo-fqdn"
  | "dns-mx"
  | "dns-spf"
  | "dns-dmarc"
  | "dkim-advisory";

export type MailDiagnosticCheck = {
  id: MailDiagnosticCheckId;
  status: MailDiagnosticStatus;
  code: string;
  summary: string;
  target?: string;
  record?: string;
};

export type MailDiagnosticsReport = {
  checkedAt: string;
  fromDomain: string | null;
  envelopeDomain: string | null;
  effectiveEhloDomain: string;
  checks: MailDiagnosticCheck[];
};

type SetupStatusBase = {
  databaseAvailable: boolean;
};

export type SetupAccessState =
  | { authorized: false; configured: boolean }
  | { authorized: true; configured: true };

export type SetupStatus =
  | (SetupStatusBase & {
      needsSetup: false;
      bootstrapCompleted: true;
    })
  | (SetupStatusBase & {
      needsSetup: true;
      bootstrapCompleted: false;
      setupAccess: { authorized: false; configured: boolean };
    })
  | (SetupStatusBase & {
      needsSetup: true;
      bootstrapCompleted: false;
      setupAccess: { authorized: true; configured: true };
      databaseProfile: DatabaseProfile;
      site: PublicSiteSettings;
      oauth: OAuthSettings;
      passkey: PasskeySettings;
      mail: MailSettings;
      storage: StorageSettings;
    });

export type SetupAuthorizedStatus = Extract<
  SetupStatus,
  { needsSetup: true; setupAccess: { authorized: true } }
>;

export type AdminSettings = {
  site: PublicSiteSettings;
  databaseProfile: DatabaseProfile;
  oauth: OAuthSettings;
  passkey: PasskeySettings;
  mail: MailSettings;
  bootstrapCompleted: boolean;
};

export type CompleteSetupInput = {
  admin: { email: string; password: string; displayName: string };
  site: Partial<PublicSiteSettings>;
  oauth?: Partial<OAuthSettingsInput> & { clientSecret?: string };
  passkey?: Partial<PasskeySettings>;
  mail?: MailSettingsInput;
  storage?: StorageSettingsInput;
  localEnabled: boolean;
  localSignupEnabled?: boolean;
  oauthEnabled: boolean;
  passkeyEnabled: boolean;
  distributedStorageEnabled: boolean;
  storageMode?: StorageMode;
  sharePolicy: Omit<WorkspaceShareSettings, "workspaceId" | "updatedAt">;
};

export type CompleteSetupResponse = {
  session: AuthSession;
  bootstrapCompleted: boolean;
};

export type OAuthStartResponse = {
  authorizationUrl: string;
};

export type PasskeyRecord = {
  id: string;
  name: string;
  transports: string[];
  deviceType: "singleDevice" | "multiDevice";
  backedUp: boolean;
  aaguid: string | null;
  deviceName: string;
  createdAt: string;
  lastUsedAt: string | null;
};

export type PasskeyCeremony<TOptions> = {
  ceremonyId: string;
  expectedOrigin: string;
  options: TOptions;
};

export type AuthenticationMethodStatus = {
  compliant: boolean;
  methodCount: number;
  minimumAuthenticationMethods: number;
  methods: {
    password: boolean;
    oauth: boolean;
    oauthStepUp?: boolean;
    passkey: boolean;
    recoveryCodes: number;
  };
};

export type AuthenticationStepUpPurpose =
  | "manage-authenticators"
  | "admin-security";

export type AuthenticationStepUp = {
  token: string;
  expiresAt: string;
  method: "password" | "passkey" | "oauth" | "recovery";
  purpose?: AuthenticationStepUpPurpose;
};

export type RecoveryCodeSet = {
  codes: string[];
  count: number;
  generatedAt: string;
};

export type AuthSession = {
  token: string;
  expiresAt: string;
  user: AuthUser;
};

export type OAuthFrontendCallbackResponse =
  | AuthSession
  | {
      flow: "step-up";
      code: string;
    };

export type PasswordResetRequestResponse = {
  configured: boolean;
  delivery: "email";
  expiresAt: string;
};

export type PasswordResetVerifyResponse = {
  verified: true;
  expiresAt: string;
};

export type EmailVerificationRequestResponse = {
  alreadyVerified?: boolean;
  configured: boolean;
  delivery: "email";
  expiresAt: string;
};

export type WorkspaceShareSettings = {
  workspaceId: string;
  anonymousAccess: "blocked" | "email-required" | "public";
  emailRule: "any" | "domains";
  allowedDomains: string[];
  defaultExpiresDays: number;
  maxExpiresDays: number;
  allowPermanent: boolean;
  audit: {
    ip: boolean;
    userAgent: boolean;
    downloads: boolean;
    anomaly: boolean;
    alerts: boolean;
  };
  updatedAt: string;
};

export type WorkspaceResponse = {
  id: string;
  name: string;
  rootNodeId: string | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
};

export type PreviewRenderMode =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "docx"
  | "markdown"
  | "text"
  | "metadata"
  | "download-only";

export type PreviewCapabilityReason =
  | "previewable"
  | "folder"
  | "archive"
  | "unknown-type"
  | "too-large"
  | "html-disabled"
  | "missing-object";

export type FilePreviewCapability = {
  supported: boolean;
  renderMode: PreviewRenderMode;
  reason: PreviewCapabilityReason;
  maxPreviewBytes: number | null;
  sanitized: boolean;
  downloadOnly: boolean;
};

export type FileTagColor =
  | "blue"
  | "green"
  | "amber"
  | "red"
  | "purple"
  | "slate";

export type FileTagSummary = {
  id: string;
  name: string;
  color: FileTagColor;
};

export type FileTagItem = FileTagSummary & {
  workspaceId: string;
  spaceScope: DriveSpaceScope;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
};

export type FileNodeResponse = {
  id: string;
  workspaceId: string;
  parentNodeId: string | null;
  name: string;
  kind: "folder" | "doc" | "sheet" | "image" | "video" | "archive" | "other";
  mimeType: string;
  sizeBytes: number | null;
  hasContent: boolean;
  storagePolicyId?: string | null;
  mountedStoragePolicyId?: string | null;
  owner: string;
  ownerUserId: string | null;
  spaceScope: DriveSpaceScope;
  starred: boolean;
  tags?: FileTagSummary[];
  archivedAt: string | null;
  archivedBy: string | null;
  originalParentNodeId: string | null;
  originalPath: string | null;
  previewCapability: FilePreviewCapability;
  createdAt: string;
  updatedAt: string;
};

export type FileNodeListState = "active" | "archived" | "all";
export type DriveSpaceScope = "workspace" | "personal";

export type FileNodeSearchQuery = Partial<{
  workspaceId: string;
  query: string;
  parentNodeId: string | null;
  spaceScope: DriveSpaceScope;
  type: "folder" | "doc" | "sheet" | "image" | "video" | "archive" | "other";
  state: FileNodeListState;
  shared: "shared" | "unshared" | "all";
  starred: boolean;
  tagId: string;
  tagged: boolean;
  createdFrom: string;
  createdTo: string;
  updatedFrom: string;
  updatedTo: string;
  minSizeBytes: number;
  maxSizeBytes: number;
  sortBy: "name" | "createdAt" | "updatedAt" | "sizeBytes";
  sortDirection: "asc" | "desc";
  limit: number;
  offset: number;
}>;

export type FileNodeSearchResponse = FileNodeResponse & {
  path: string;
};

export type FileNodeSearchResultResponse = {
  items: FileNodeSearchResponse[];
  limit: number;
  offset: number;
  total: number;
};

export type FileNodeContentResponse = {
  content: string;
  etag?: string;
  id: string;
  mimeType: string;
  name: string;
  previewBytes?: number;
  totalBytes?: number | null;
  truncated?: boolean;
  updatedAt: string;
};

export type FileNodeDocumentMetaResponse = {
  etag: string;
  id: string;
  mimeType: string;
  name: string;
  sizeBytes: number | null;
  updatedAt: string;
};

export type TransferTaskStatus =
  | "pending"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "expired"
  | "canceled";

export type TransferTaskFailureCode =
  | "TRANSFER_FAILED"
  | "TRANSFER_EXPIRED"
  | "TRANSFER_STALLED"
  | "UPLOAD_FAILED"
  | "UPLOAD_SESSION_EXPIRED"
  | "DOWNLOAD_INTENT_EXPIRED"
  | "DOWNLOAD_FAILED"
  | "PREVIEW_UNSUPPORTED"
  | "PREVIEW_TOO_LARGE"
  | "STORAGE_RECONCILE_FAILED";

export type TransferTaskLifecycle = {
  status: TransferTaskStatus;
  errorCode: TransferTaskFailureCode | null;
  errorMessage: string | null;
  retryable: boolean;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
};

export type TransferResponse = {
  id: string;
  workspaceId: string;
  nodeId: string | null;
  hasContent: boolean;
  name: string;
  type: "upload";
  progress: number;
  status: TransferTaskStatus;
  failureCode: TransferTaskFailureCode | null;
  expiresAt: string | null;
  lifecycle: TransferTaskLifecycle;
  createdAt: string;
  updatedAt: string;
};

export type UploadSessionRecoveryMode = "upload" | "completion-only";

export type UploadSessionRecoveryResponse = {
  chunkSizeBytes: number;
  conflictStrategy: "overwrite" | "rename" | "skip" | "version";
  expiresAt: string | null;
  failureCode: TransferTaskFailureCode | null;
  fileName: string;
  lifecycle: TransferTaskLifecycle;
  mimeType: string;
  parentNodeId: string | null;
  progress: number;
  recoveryMode: UploadSessionRecoveryMode;
  requestedFileName: string;
  sessionId: string;
  sizeBytes: number;
  spaceScope: DriveSpaceScope;
  status: TransferTaskStatus;
  transferId: string;
  uploadedBytes: number;
  uploadedPartIndexes: number[];
  workspaceId: string;
};

export type DownloadIntentResponse = {
  downloadId: string;
  nodeId: string;
  filename: string;
  method: "stream" | "manifest";
  purpose: "download" | "preview";
  availableAt: string;
  expiresAt: string;
  downloadUrl: string;
  lifecycle: TransferTaskLifecycle;
};

export type FileVersionResponse = {
  id: string;
  nodeId: string;
  versionNumber: number;
  sizeBytes: number;
  mimeType: string;
  uploadedBy: string;
  remark: string;
  createdAt: string;
};

export type BatchFileNodeOperationResponse = {
  failed: Array<{ id: string; message: string }>;
  succeeded: FileNodeResponse[];
  summary: {
    failed: number;
    requested: number;
    succeeded: number;
  };
};

export type BatchDownloadIntentResponse = {
  failed: Array<{ id: string; message: string }>;
  succeeded: DownloadIntentResponse[];
  summary: {
    failed: number;
    requested: number;
    succeeded: number;
  };
};

