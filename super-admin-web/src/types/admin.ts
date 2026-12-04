export type AdminSectionId =
  | 'overview'
  | 'licenses'
  | 'devices'
  | 'users'
  | 'maintenance'
  | 'themes'
  | 'settings'
  | 'ota'
  | 'builds'
  | 'versions'
  | 'announcements'
  | 'security';

export type LicensePlan = '1d' | '3d' | '7d' | '15d' | '30d' | 'permanent' | 'lifetime' | 'custom';
export type LicenseStatus = 'unused' | 'active' | 'expired' | 'revoked';

export interface LicenseKeyRecord {
  id: string;
  keyCode: string;
  plan: LicensePlan;
  durationDays?: number | null;
  durationHours: number | null; // null = permanent/lifetime
  priceLabel: string;
  status: LicenseStatus;
  assignedUserId: string | null;
  customerLabel: string;
  boundDeviceHash: string | null;
  boundDeviceModel: string | null;
  createdAt: string;
  activatedAt: string | null;
  expiresAt: string | null;
  notes: string;
}

export interface DeviceBindingRecord {
  id: string;
  deviceHash: string;
  deviceModel: string;
  androidVersion: string;
  appVersionName: string;
  appVersionCode: number;
  licenseKey: string;
  userLabel: string;
  status: 'bound' | 'blocked' | 'unbound';
  firstBoundAt: string;
  lastSeenAt: string;
  blockedAttemptCount: number;
}

export type AppUserStatus = 'active' | 'inactive' | 'blocked';
export type SubscriptionStatus = 'active' | 'expired' | 'inactive' | 'permanent';

export interface SubscriptionHistoryEntry {
  id: string;
  userId: string;
  licenseKey: string;
  action:
    | 'assigned'
    | 'extended'
    | 'reduced'
    | 'activated'
    | 'deactivated'
    | 'renewed'
    | 'expiry_edited'
    | 'permanent';
  plan: LicensePlan;
  durationDays: number | null;
  previousExpiresAt: string | null;
  newExpiresAt: string | null;
  actor: string;
  note: string;
  timestamp: string;
}

export interface AppUserRecord {
  id: string;
  displayName: string;
  email?: string;
  contact: string;
  status: AppUserStatus;
  blockReason: string;
  licenseKey: string;
  plan: LicensePlan;
  customDays?: number | null;
  subscriptionStatus?: SubscriptionStatus;
  subscriptionStartAt?: string | null;
  subscriptionExpiresAt?: string | null;
  deviceModel: string;
  appVersion: string;
  joinedAt: string;
  lastActiveAt: string;
}

export interface MaintenanceConfig {
  enabled: boolean;
  title: string;
  message: string;
  allowBypassForOwnerDevices: boolean;
  ownerBypassDeviceIds: string[];
  scheduledStartAt: string;
  scheduledEndAt: string;
  updatedAt: string;
}

export type DarkMaskThemePreset =
  | 'obsidian'
  | 'charcoal'
  | 'violet'
  | 'crimson'
  | 'emerald'
  | 'celestial'
  | 'gold'
  | 'rose';

export interface RemoteThemeConfig {
  forceRemoteTheme: boolean;
  themeMode: 'dark' | 'light';
  preset: DarkMaskThemePreset;
  useCustomPalette: boolean;
  backgroundHex: string;
  surfaceHex: string;
  accentHex: string;
  coreGlowHex: string;
  statusBarHex: string;
  navigationBarHex: string;
  backgroundStyle: 'solid' | 'subtle_radial' | 'grid_mesh';
  updatedAt: string;
}

export interface RemoteAppSettings {
  defaultTextModel: string;
  defaultLiveModel: string;
  defaultVoiceName: string;
  defaultSpeakingStyle: 'natural' | 'anime';
  defaultProactivity: 'quiet' | 'balanced' | 'lively';
  offlineGraceHours: number; // 0 = strict online verification
  enableWhatsAppAutoReply: boolean;
  enableLiveVoice: boolean;
  enableFaceScanner: boolean;
  enableMyraaVision: boolean;
  enableSubscriptionPrompt: boolean;
  mainYoutubeUrl: string;
  gamingYoutubeUrl: string;
  whatsappChannelUrl: string;
  customSystemPromptSuffix: string;
  updatedAt: string;
}

export interface OtaBundleRelease {
  id: string;
  bundleVersion: string;
  minNativeVersionCode: number;
  sha256: string;
  bundleSizeKb: number;
  rolloutPercent: number;
  status: 'active' | 'staged' | 'rolled_back';
  summary: string;
  downloadUrl: string;
  publishedAt: string;
}

export interface ApkBuildJob {
  id: string;
  versionCode: number;
  versionName: string;
  channel: 'release' | 'beta';
  enableOtaUpdater: boolean;
  enableLicenseGate: boolean;
  backendBaseUrl: string;
  releaseNotes: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progressStep: string;
  artifactName: string;
  sha256: string;
  triggeredAt: string;
  completedAt: string | null;
}

export interface ApkVersionRelease {
  id: string;
  versionCode: number;
  versionName: string;
  channel: 'release' | 'beta';
  mandatoryUpdate: boolean;
  minSupportedVersionCode: number;
  apkDownloadUrl: string;
  sha256: string;
  sizeMb: number;
  releaseNotes: string;
  status: 'published' | 'deprecated';
  publishedAt: string;
}

export interface AnnouncementRecord {
  id: string;
  title: string;
  body: string;
  severity: 'info' | 'update' | 'warning';
  audience: 'all' | 'active_license' | 'outdated_apk';
  actionLabel: string;
  actionUrl: string;
  active: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  timestamp: string;
}

export interface SecurityBackendConfig {
  ownerName: string;
  ownerEmail: string;
  requireTwoFactorOnProduction: boolean;
  sessionTimeoutMinutes: number;
  githubRepoSlug: string;
  githubWorkflowFile: string;
  releaseKeystoreConfigured: boolean;
  apiEndpointUrl: string;
  databaseEngine: 'postgresql' | 'firestore';
}

export interface AdminDashboardState {
  licenses: LicenseKeyRecord[];
  devices: DeviceBindingRecord[];
  users: AppUserRecord[];
  subscriptionHistory?: SubscriptionHistoryEntry[];
  maintenance: MaintenanceConfig;
  theme: RemoteThemeConfig;
  remoteSettings: RemoteAppSettings;
  otaBundles: OtaBundleRelease[];
  buildJobs: ApkBuildJob[];
  apkReleases: ApkVersionRelease[];
  announcements: AnnouncementRecord[];
  security: SecurityBackendConfig;
  auditLogs: AuditLogEntry[];
}
