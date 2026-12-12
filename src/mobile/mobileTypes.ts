import type { Decision, MessageConfirmationMode, ModelAvailability } from '../lib/appApi';
import { isAllowedExternalUrl } from '../components/ChannelIcons';
import {
  DEFAULT_PERSONALITY_MODE,
  type PersonalityMode,
} from '../../shared/conversation';

export interface HistoryTurn {
  role: 'user' | 'model';
  text: string;
  at?: number;
}

export interface WhatsAppAutoReplyLogItem {
  id: string;
  at: number;
  sender: string;
  incoming: string;
  reply: string;
  status: 'sent' | 'prepared' | 'failed' | 'skipped';
  note: string;
  detectedLang?: string;
  wordCount?: number;
  responseTimeMs?: number;
}

export type WhatsAppReplySpeed = 'instant' | 'balanced' | 'thoughtful';
export type WhatsAppToneStyle = PersonalityMode | 'mirror' | 'casual';
export type WhatsAppReplyLength = 'short' | 'match' | 'detailed';
export type WhatsAppHumorLevel = 'off' | 'light' | 'fun';

export interface WhatsAppIncomingMessageItem {
  id: string;
  at: number;
  pkg: string;
  sender: string;
  isGroup: boolean;
  message: string;
  hasImage?: boolean;
  textStatus: 'none' | 'pending' | 'sent' | 'prepared' | 'failed' | 'skipped';
  textReply?: string;
  note?: string;
}

export interface WhatsAppScheduleConfig {
  enabled: boolean;
  nightEnabled: boolean;
  nightStart: string;
  nightEnd: string;
  nightAction: 'quiet_reply' | 'dnd_skip';
  nightMessage: string;
  officeEnabled: boolean;
  officeStart: string;
  officeEnd: string;
  officeAction: 'professional_reply' | 'custom_reply';
  officeMessage: string;
  customDndEnabled: boolean;
  customDndStart: string;
  customDndEnd: string;
  customDndAction: 'dnd_skip' | 'custom_reply';
  customDndMessage: string;
}

export interface WhatsAppQuickTemplate {
  id: string;
  triggerKeywords: string;
  replyText: string;
  enabled: boolean;
}

export interface WhatsAppContactOverride {
  displayName: string;
  paused?: boolean;
  draftOnly?: boolean;
  category?: string;
  customNote?: string;
}

export interface WhatsAppContactRules {
  savedContactStyle: 'warm_friendly' | 'normal' | 'professional';
  unknownBehavior: 'cautious' | 'draft_only' | 'ignore' | 'normal';
  spamGuardEnabled: boolean;
  overrides: Record<string, WhatsAppContactOverride>;
}

export interface WhatsAppAnalytics {
  todayDate?: string;
  totalReplied: number;
  todayReplied: number;
  skippedCount: number;
  failedCount: number;
  avgLatencyMs: number;
  lastLatencyMs: number;
  needsReviewCount: number;
  retryQueueCount: number;
  languageCounts: Record<string, number>;
}

export interface WhatsAppAutoReplyState {
  enabled: boolean;
  aiMaxEnabled?: boolean;
  ccDraftModeEnabled?: boolean;
  paused?: boolean;
  pausedUntil?: number;
  autoSend: boolean;
  includeGroups: boolean;
  notificationReplyEnabled?: boolean;
  directReplyEnabled?: boolean;
  backgroundServiceEnabled?: boolean;
  autoDetectEnabled?: boolean;
  duplicateProtectionEnabled?: boolean;
  replySpeed?: WhatsAppReplySpeed;
  languageAutoDetect?: boolean;
  catchUpMissedEnabled?: boolean;
  incomingCaptureEnabled?: boolean;
  dailyDigestEnabled?: boolean;
  dailyDigestText?: string;
  retryQueueCount?: number;
  conversationRuleMode?: 'all' | 'only_selected' | 'except_selected';
  selectedConversations?: string[];
  notificationAccessGranted: boolean;
  listenerConnected?: boolean;
  directReplyAccessGranted?: boolean;
  accessibilityConnected?: boolean;
  keyConfigured?: boolean;
  batteryOptimizationIgnored: boolean;
  foregroundServiceRunning?: boolean;
  smartMemoryEnabled?: boolean;
  adaptiveToneEnabled?: boolean;
  memoryContactsCount?: number;
  personalityMode?: WhatsAppToneStyle;
  personalityCustomPrompt?: string;
  replyLength?: WhatsAppReplyLength;
  humorLevel?: WhatsAppHumorLevel;
  analytics?: WhatsAppAnalytics;
  schedule?: WhatsAppScheduleConfig;
  quickTemplates?: WhatsAppQuickTemplate[];
  contactRules?: WhatsAppContactRules;
  logs: WhatsAppAutoReplyLogItem[];
  incomingMessages?: WhatsAppIncomingMessageItem[];
}

export interface BackgroundStatus {
  notificationAccessGranted: boolean;
  listenerConnected?: boolean;
  accessibilityAccessGranted?: boolean;
  accessibilityConnected?: boolean;
  batteryOptimizationIgnored: boolean;
  floatingControlsAllowed: boolean;
  liveServiceRunning: boolean;
  foregroundServiceRunning?: boolean;
  keyConfigured?: boolean;
  autoReplyPaused?: boolean;
  autoReplyPausedUntil?: number;
  autoReplyActive: boolean;
  directReplyActive?: boolean;
  notificationReplyEnabled?: boolean;
  autoDetectEnabled?: boolean;
  duplicateProtectionEnabled?: boolean;
  backgroundServiceEnabled?: boolean;
  speechRecognizerAvailable: boolean;
  micPermissionGranted: boolean;
  internetConnected?: boolean;
}

export interface DeviceSnapshot {
  batteryPercent: number;
  charging: boolean;
  networkType: string;
  connected: boolean;
  storageFreeGb: number;
  storageTotalGb: number;
  ramFreeMb: number;
  ramTotalMb: number;
  deviceModel: string;
  androidVersion: string;
}

export interface PermissionStatus {
  microphone: boolean;
  camera?: boolean;
  contacts: boolean;
  notifications: boolean;
  notificationAccess: boolean;
  accessibilityAccess?: boolean;
  speechRecognition?: boolean;
  foregroundService?: boolean;
  backgroundOperation?: boolean;
  overlay: boolean;
  batteryUnrestricted: boolean;
  internetAccess?: boolean;
  runtimeAllGranted: boolean;
  allSystemGranted: boolean;
}

export interface AutoReplyPatch {
  enabled?: boolean;
  aiMaxEnabled?: boolean;
  ccDraftModeEnabled?: boolean;
  autoSend?: boolean;
  includeGroups?: boolean;
  notificationReplyEnabled?: boolean;
  directReplyEnabled?: boolean;
  backgroundServiceEnabled?: boolean;
  autoDetectEnabled?: boolean;
  duplicateProtectionEnabled?: boolean;
  replySpeed?: WhatsAppReplySpeed;
  languageAutoDetect?: boolean;
  catchUpMissedEnabled?: boolean;
  incomingCaptureEnabled?: boolean;
  dailyDigestEnabled?: boolean;
  pausedUntil?: number;
  pauseMinutes?: number;
  ruleMode?: 'all' | 'only_selected' | 'except_selected';
  selectedConversations?: string[];
  smartMemoryEnabled?: boolean;
  adaptiveToneEnabled?: boolean;
  personalityMode?: WhatsAppToneStyle;
  personalityCustomPrompt?: string;
  replyLength?: WhatsAppReplyLength;
  humorLevel?: WhatsAppHumorLevel;
  schedule?: WhatsAppScheduleConfig;
  quickTemplates?: WhatsAppQuickTemplate[];
  contactRules?: WhatsAppContactRules;
  overrideContact?: string;
  overridePaused?: boolean;
  overrideDraftOnly?: boolean;
  overrideCategory?: string;
  overrideNote?: string;
}

export interface NativeState {
  model: string;
  liveModel: string;
  quality: 'low' | 'balanced' | 'high';
  language: 'hi-IN' | 'bn-IN' | 'en-IN' | 'en-US' | 'auto';
  spokenReplies: boolean;
  voiceSpeed?: number;
  incomingVoiceRecognition?: boolean;
  keyConfigured: boolean;
  keyVerified: boolean;
  keyLast4?: string;
  providerErrorCode?: string;
  ttsAvailable?: boolean;
  version?: string;
  floatingControlsAllowed?: boolean;
  voiceName?: string;
  speakingStyle?: 'natural' | 'anime';
  personalityMode?: PersonalityMode;
  voicePitch?: number;
  dndManual?: boolean;
  fallbackAllowed?: boolean;
  proactivity?: 'quiet' | 'balanced' | 'lively';
  backgroundModel?: string;
  whatsappAutoReplyEnabled?: boolean;
  whatsappAiMaxEnabled?: boolean;
  whatsappCcDraftModeEnabled?: boolean;
  whatsappAutoReplyPaused?: boolean;
  whatsappAutoReplyPausedUntil?: number;
  whatsappAutoSend?: boolean;
  whatsappAutoReplyGroups?: boolean;
  whatsappNotificationReplyEnabled?: boolean;
  whatsappDirectReplyEnabled?: boolean;
  whatsappAutoDetectEnabled?: boolean;
  whatsappDuplicateProtectionEnabled?: boolean;
  whatsappBackgroundServiceEnabled?: boolean;
  whatsappReplySpeed?: WhatsAppReplySpeed;
  whatsappLanguageAutoDetect?: boolean;
  whatsappCatchUpMissed?: boolean;
  whatsappIncomingCaptureEnabled?: boolean;
  whatsappReplyLength?: WhatsAppReplyLength;
  whatsappHumorLevel?: WhatsAppHumorLevel;
  notificationAccessGranted?: boolean;
  directReplyAccessGranted?: boolean;
  batteryOptimizationIgnored?: boolean;
  speechRecognizerAvailable?: boolean;
  internetConnected?: boolean;
  history: HistoryTurn[];
}

export interface MobileBridge {
  getState(): string;
  configure(json: string): void;
  checkConnection(json: string): void;
  chat(text: string, id: string): void;
  cancel(): void;
  startLive(id: string): void;
  endLive(): void;
  speak(text: string): void;
  stopSpeech(): void;
  clearHistory(): void;
  clearKey(): void;
  openSettings(): void;
  mobileAction(id: string, name: string, args: string): void;
  openFloatingSettings(): void;
  cancelMobileAction(id: string): void;
  getMobileSettings?(): string;
  saveMobileSettings?(json: string): void;
  getMemories?(): string;
  saveMemories?(json: string): void;
  openUrl?(url: string): void;
  testModel?(json: string): void;
  checkModelsAvailability?(): void;
  startVoiceInput?(langHint: string): void;
  stopVoiceInput?(): void;
  setWakeWordConfig?(enabled: boolean, phrase: string, sensitivity: number, language: string): void;
  configureWhatsAppAutoReply?(json: string): void;
  getWhatsAppAutoReplyState?(): string;
  clearWhatsAppAutoReplyLog?(): void;
  deleteWhatsAppAutoReplyLog?(id: string): void;
  resendWhatsAppAutoReplyLog?(id: string, sender: string, incomingText: string, pkg: string): void;
  clearWhatsAppContactMemory?(): void;
  clearWhatsAppIncomingMessages?(): void;
  catchUpWhatsAppBacklog?(): void;
  replyToWhatsAppMessageNow?(incomingId: string, sender: string, incomingText: string, pkg: string): void;
  approveWhatsAppDraft?(incomingId: string, customReplyText: string): void;
  toggleWhatsAppChatPause?(sender: string, paused: boolean): void;
  toggleWhatsAppChatDraft?(sender: string, draftOnly: boolean): void;
  sendWhatsAppDailyDigestNow?(): void;
  exportWhatsAppBackupJson?(): string;
  exportAiMaxBackupFile?(): void;
  openWhatsAppChat?(pkg: string, sender: string): void;
  openNotificationAccessSettings?(): void;
  openAccessibilitySettings?(): void;
  openBatteryOptimizationSettings?(): void;
  openSpeechRecognitionSettings?(): void;
  testAiVoice?(sampleText: string): void;
  minimizeToBackground?(): void;
  getBackgroundStatus?(): string;
  getDeviceSnapshot?(): string;
  getPermissionStatus?(): string;
  requestFullPermissions?(): void;
  requestCameraAndMicPermissions?(): void;
  analyzeVisionImage?(id: string, payloadJson: string): void;
  getCodingStudioState?(): string;
  saveCodingStudioState?(json: string): void;
  codingChat?(id: string, payloadJson: string): void;
  cancelCodingChat?(): void;
  startCodingVoiceInput?(langHint: string): void;
  stopCodingVoiceInput?(): void;
  codingSpeak?(text: string): void;
  stopCodingSpeech?(): void;
  startCodingLive?(id: string, contextJson: string): void;
  exportCodingFile?(filename: string, mimeType: string, data: string, isBase64: boolean): void;
  terminalAiPlan?(id: string, payloadJson: string): void;
  terminalDiscoverPackage?(id: string, manager: string, query: string, packageName: string): void;
  launchTermuxCommand?(command: string): boolean;
  runTermuxShellCommand?(id: string, command: string, workdir: string): void;
  runTermuxApiCommand?(id: string, apiCommand: string, argsJson: string): void;
  execNativeShell?(id: string, command: string, workdir: string): void;
  isTermuxInstalled?(): boolean;
  isTermuxApiInstalled?(): boolean;
  getTermuxEnvironmentInfo?(): string;
  requestTermuxPermission?(): void;
  verifySha256Hex?(candidateText: string, expectedDigestHex: string): boolean;
  isBiometricAvailable?(): boolean;
  authenticateBiometric?(): void;
  vibrateLight?(): void;
  saveStudioSecret?(service: string, secretValue: string): boolean;
  hasStudioSecret?(service: string): boolean;
  listStudioSecrets?(): string;
  deleteStudioSecret?(service: string): boolean;
  studioProxyFetch?(payloadJson: string): string;
  getProviderApiKeysState?(): string;
  saveProviderApiKey?(service: string, secretValue: string): boolean;
  deleteProviderApiKey?(service: string): boolean;
  markProviderKeyNeeded?(service: string, needed: boolean): void;
  readClipboardText?(): string;
  testProviderApiKey?(id: string, service: string, candidateKey: string): void;
  saveVoiceProfile?(json: string): boolean;
  getVoiceProfile?(): string;
  clearVoiceProfile?(): void;
}

export type ProviderApiKeyId =
  | 'google_places'
  | 'youtube_data'
  | 'foursquare'
  | 'unsplash'
  | 'pexels'
  | 'pixabay'
  | 'giphy'
  | 'tenor';

export interface ProviderApiKeyState {
  configured: boolean;
  last4: string;
  needed: boolean;
  testStatus: '' | 'working' | 'invalid';
  testReason: string;
}

export type ProviderApiKeyStatesMap = Record<ProviderApiKeyId, ProviderApiKeyState>;

export interface MobileExtendedSettings {
  autoStart: boolean;
  animations: boolean;
  proactivity: 'quiet' | 'balanced' | 'lively';
  backgroundModel: string;
  wakeWordEnabled: boolean;
  wakePhrase: string;
  micDeviceId: string;
  sensitivity: number;
  speakTaskUpdates: 'all' | 'important' | 'none';
  showTaskHud: boolean;
  maxSteps: number;
  conflictWaitSec: number;
  messageConfirmation: MessageConfirmationMode;
  permissions: Record<string, Decision>;
  awayAfterMin: number;
  awayCheckin: boolean;
  returnGreeting: boolean;
  autoDndFullscreen: boolean;
  autoDndMeetings: boolean;
  autoDndRecording: boolean;
  qualityAuto: boolean;
  realism: number;
  eyeFollowCursor: boolean;
  clothEnabled: boolean;
  clothLooseness: number;
  characterShine: number;
  companionEnabled: boolean;
  companionMode: 'passive' | 'interactive' | 'focus' | 'hidden' | 'gaming';
  companionScale: number;
  fullscreenBehavior: 'hide' | 'notifications_only' | 'always' | 'game_aware';
  interactionLevel: 'minimal' | 'normal' | 'playful';
  walkAround: boolean;
  alwaysOnTop: boolean;
  hideAndPeek: boolean;
  iconPlay: boolean;
  standOut: number;
  debugView: boolean;
  verboseLogs: boolean;
  onboardingComplete: boolean;
  uiHidden?: boolean;
  trustedRecipients?: string[];
  themeMode: 'dark' | 'light';
  themeColor?: MobileThemeAccent;
  appLockEnabled?: boolean;
  appLockPin?: string;
  biometricLockEnabled?: boolean;
  whatsappChannelUrl?: string;
}

export type MobileThemeAccent =
  | 'obsidian'
  | 'charcoal'
  | 'violet'
  | 'crimson'
  | 'emerald'
  | 'celestial'
  | 'gold'
  | 'rose';

export const DEFAULT_MOBILE_PERMISSIONS: Record<string, Decision> = {
  LAUNCH_APP: 'allow',
  BROWSE_WEB: 'allow',
  CONTROL_INPUT: 'ask',
  READ_CONTACTS: 'allow',
  SEND_MESSAGE: 'ask',
  NETWORK_API: 'allow',
  PURCHASE: 'ask',
  ACCOUNT_CHANGE: 'ask',
  POWER_CONTROL: 'ask',
  SCREEN_CAPTURE: 'allow',
  CLIPBOARD: 'allow',
  ACCESS_MICROPHONE: 'allow',
  DEVICE_INFO: 'allow',
  SYSTEM_CONTROL: 'allow',
};

export const DEFAULT_EXTENDED_SETTINGS: MobileExtendedSettings = {
  autoStart: false,
  animations: true,
  proactivity: 'balanced',
  backgroundModel: 'auto',
  wakeWordEnabled: false,
  wakePhrase: 'hey dark mask',
  micDeviceId: '',
  sensitivity: 60,
  speakTaskUpdates: 'important',
  showTaskHud: true,
  maxSteps: 30,
  conflictWaitSec: 5,
  messageConfirmation: 'always_confirm',
  permissions: { ...DEFAULT_MOBILE_PERMISSIONS },
  awayAfterMin: 10,
  awayCheckin: true,
  returnGreeting: true,
  autoDndFullscreen: true,
  autoDndMeetings: true,
  autoDndRecording: true,
  qualityAuto: false,
  realism: 0.85,
  eyeFollowCursor: true,
  clothEnabled: true,
  clothLooseness: 1.0,
  characterShine: 50,
  companionEnabled: true,
  companionMode: 'interactive',
  companionScale: 1.0,
  fullscreenBehavior: 'game_aware',
  interactionLevel: 'normal',
  walkAround: true,
  alwaysOnTop: true,
  hideAndPeek: true,
  iconPlay: false,
  standOut: 0.65,
  debugView: false,
  verboseLogs: false,
  onboardingComplete: false,
  uiHidden: false,
  trustedRecipients: [],
  themeMode: 'dark',
  themeColor: 'obsidian',
  appLockEnabled: false,
  appLockPin: '',
  biometricLockEnabled: false,
  whatsappChannelUrl: '',
};

export interface MobileModelEntry {
  id: string;
  displayName: string;
  tier: 'fast' | 'balanced' | 'deep';
  description: string;
  vision: boolean;
  tools: boolean;
  liveAudio: boolean;
}

export const MOBILE_MODELS: MobileModelEntry[] = [
  {
    id: 'gemini-3.5-flash',
    displayName: 'Gemini 3.5 Flash',
    tier: 'balanced',
    description: 'Default brain. Fast multimodal reasoning for chat and actions',
    vision: true,
    tools: true,
    liveAudio: false,
  },
  {
    id: 'gemini-3.8-flash',
    displayName: 'Gemini 3.8 Flash',
    tier: 'balanced',
    description: 'Newer Flash generation. Stronger visual grounding and tool use',
    vision: true,
    tools: true,
    liveAudio: false,
  },
  {
    id: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash-Lite',
    tier: 'fast',
    description: 'Quickest replies. Used by AUTO for light chat and classification',
    vision: true,
    tools: true,
    liveAudio: false,
  },
  {
    id: 'gemini-3.1-pro-preview',
    displayName: 'Gemini 3.1 Pro (preview)',
    tier: 'deep',
    description: 'Deeper reasoning and complex planning when speed is secondary',
    vision: true,
    tools: true,
    liveAudio: false,
  },
  {
    id: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    tier: 'balanced',
    description: 'Reliable general Gemini brain and fallback workhorse',
    vision: true,
    tools: true,
    liveAudio: false,
  },
  {
    id: 'gemini-3.1-flash-live-preview',
    displayName: 'Gemini 3.1 Flash Live',
    tier: 'fast',
    description: 'Realtime bidirectional voice and Android actions',
    vision: true,
    tools: true,
    liveAudio: true,
  },
  {
    id: 'gemini-2.5-flash-native-audio-preview-12-2025',
    displayName: 'Gemini 2.5 Flash Live',
    tier: 'fast',
    description: 'Fallback realtime native audio session',
    vision: true,
    tools: true,
    liveAudio: true,
  },
];

export const PERMISSION_METADATA: Record<string, { label: string; description: string; risk: 'low' | 'medium' | 'high'; locked?: boolean }> = {
  LAUNCH_APP: { label: 'Open apps', description: 'Launch installed Android apps like WhatsApp, YouTube or Chrome.', risk: 'low' },
  BROWSE_WEB: { label: 'Use the browser', description: 'Open web and YouTube searches in Chrome or your default browser.', risk: 'low' },
  READ_CONTACTS: { label: 'Read contacts', description: 'Look up saved contacts locally to prepare WhatsApp drafts.', risk: 'medium' },
  SEND_MESSAGE: { label: 'Send messages', description: 'Open pre-filled WhatsApp message drafts for a recipient (you tap Send).', risk: 'high' },
  NETWORK_API: { label: 'Public APIs & Gemini', description: 'Contact Google Gemini for replies, model checks and voice calls.', risk: 'low' },
  CONTROL_INPUT: { label: 'Device automation', description: 'Always limited on Android: DARK MASK AI never touches arbitrary screen UI.', risk: 'high', locked: true },
  PURCHASE: { label: 'Purchases & billing', description: 'Never allowed automatically without explicit user action.', risk: 'high', locked: true },
  ACCOUNT_CHANGE: { label: 'Account settings', description: 'System settings open for you to change manually.', risk: 'high', locked: true },
  POWER_CONTROL: { label: 'Device power', description: 'DARK MASK AI cannot restart or shut down your phone.', risk: 'high', locked: true },
  SCREEN_CAPTURE: { label: 'See the screen', description: 'Reserved for desktop mode; Android build has no background screen capture.', risk: 'medium' },
  CLIPBOARD: { label: 'Clipboard', description: 'Read or paste text you explicitly share with DARK MASK AI.', risk: 'medium' },
  ACCESS_MICROPHONE: { label: 'Microphone', description: 'Listen through your microphone during Live voice sessions.', risk: 'medium' },
  DEVICE_INFO: { label: 'Device telemetry', description: 'Read battery %, network type, storage, and SIM count.', risk: 'low' },
  SYSTEM_CONTROL: { label: 'Alarms & system settings', description: 'Open Android Clock alarms/timers and system settings pages.', risk: 'low' },
};

export const VOICES: Array<[string, string]> = [
  ['Leda', 'youthful'],
  ['Zephyr', 'bright'],
  ['Autonoe', 'bright'],
  ['Laomedeia', 'upbeat'],
  ['Achernar', 'soft'],
  ['Aoede', 'breezy'],
  ['Kore', 'firm'],
  ['Callirrhoe', 'easy-going'],
  ['Vindemiatrix', 'gentle'],
  ['Sulafat', 'warm'],
  ['Puck', 'upbeat (male)'],
  ['Charon', 'informative (male)'],
  ['Fenrir', 'excitable (male)'],
  ['Orus', 'firm (male)'],
];

export const DEFAULT_NATIVE_STATE: NativeState = {
  model: 'gemini-3.5-flash',
  liveModel: 'gemini-3.1-flash-live-preview',
  quality: 'low',
  language: 'hi-IN',
  spokenReplies: false,
  voiceSpeed: 1.0,
  incomingVoiceRecognition: true,
  keyConfigured: false,
  keyVerified: false,
  voiceName: 'Aoede',
  speakingStyle: 'natural',
  personalityMode: DEFAULT_PERSONALITY_MODE,
  voicePitch: 0,
  dndManual: false,
  fallbackAllowed: true,
  whatsappAutoReplyEnabled: true,
  whatsappAiMaxEnabled: true,
  whatsappCcDraftModeEnabled: false,
  whatsappAutoSend: true,
  whatsappNotificationReplyEnabled: true,
  whatsappDirectReplyEnabled: true,
  whatsappAutoDetectEnabled: true,
  whatsappDuplicateProtectionEnabled: true,
  whatsappBackgroundServiceEnabled: true,
  history: [],
};

const EXT_STORAGE_KEY = 'myraa.mobile.ext.v2';
const PREVIEW_STATE_KEY = 'myraa.mobile.preview.state.v2';

export function getMobileBridge(): MobileBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { MyraaNative?: MobileBridge }).MyraaNative;
}

export function loadNativeState(): NativeState {
  const bridge = getMobileBridge();
  if (bridge) {
    try {
      return { ...DEFAULT_NATIVE_STATE, ...JSON.parse(bridge.getState()) };
    } catch {
      return { ...DEFAULT_NATIVE_STATE };
    }
  }
  try {
    const raw = window.localStorage.getItem(PREVIEW_STATE_KEY);
    if (raw) return { ...DEFAULT_NATIVE_STATE, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_NATIVE_STATE };
}

export function savePreviewNativeState(state: NativeState) {
  try {
    window.localStorage.setItem(PREVIEW_STATE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function loadExtendedSettings(): MobileExtendedSettings {
  const bridge = getMobileBridge();
  let parsed: Partial<MobileExtendedSettings> = {};
  if (bridge?.getMobileSettings) {
    try {
      parsed = JSON.parse(bridge.getMobileSettings() || '{}');
    } catch {
      parsed = {};
    }
  } else {
    try {
      const raw = window.localStorage.getItem(EXT_STORAGE_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }
  return {
    ...DEFAULT_EXTENDED_SETTINGS,
    ...parsed,
    permissions: {
      ...DEFAULT_MOBILE_PERMISSIONS,
      ...(parsed.permissions || {}),
    },
  };
}

export function saveExtendedSettings(next: MobileExtendedSettings) {
  const json = JSON.stringify(next);
  const bridge = getMobileBridge();
  if (bridge?.saveMobileSettings) {
    try {
      bridge.saveMobileSettings(json);
    } catch {
      /* ignore */
    }
  }
  try {
    window.localStorage.setItem(EXT_STORAGE_KEY, json);
  } catch {
    /* ignore */
  }
}

export function getModelAvailability(
  modelId: string,
  keyConfigured: boolean,
  availableIds: Set<string> | null,
): ModelAvailability {
  if (!keyConfigured) return 'not_configured';
  if (!availableIds) return 'unverified';
  return availableIds.has(modelId) ? 'available' : 'unavailable';
}

export function openExternalUrl(url: string): boolean {
  if (!isAllowedExternalUrl(url)) return false;
  const bridge = getMobileBridge();
  if (bridge?.openUrl) {
    bridge.openUrl(url);
    return true;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}
