import React, { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Power,
  Volume2,
  Sparkles,
  Compass,
  CircleAlert,
  Mic,
  X,
  Brain,
  Settings as SettingsIcon,
  Send,
  ChevronDown,
  Check,
  KeyRound,
  Loader2,
  ExternalLink,
  ShieldCheck,
  ArrowLeft,
  ArrowRight,
  PartyPopper,
  Upload,
  EyeOff,
  Minimize2,
  Sun,
  Moon,
  LayoutGrid,
  BatteryCharging,
  Wifi,
  Clock,
  SlidersHorizontal,
  History,
  PauseCircle,
  Lock,
  Unlock,
  Eye,
  Code2,
  MessageSquare,
  Home,
  MoreHorizontal,
  Fingerprint,
  Pin,
  PinOff,
  Search,
  CheckCircle2,
} from 'lucide-react';
import { motion, AnimatePresence, MotionConfig, useReducedMotion } from 'motion/react';
import {
  BRAND_NAME,
  DEVELOPER_CREDIT,
  FOUNDER_YOUTUBE_URL,
  WHATSAPP_GROUP_1_URL,
  WHATSAPP_GROUP_2_URL,
  WhatsAppBrandIcon,
  YOUTUBE_CHANNEL_URL,
  YouTubeBrandIcon,
  isAllowedExternalUrl,
  isValidWhatsAppChannelUrl,
} from '../components/ChannelIcons';
import darkMaskLogo from '../assets/images/dark_mask_logo_1795772669254.jpg';
import { MyraaAudioSession, type LiveState } from '../lib/audio';
import { MyraaCoreVisualizer, type MyraaEmotion } from '../components/MyraaCoreVisualizer';
import {
  CREATOR_OWNER_RESPONSE,
  OWNER_GAMING_YOUTUBE_URL,
  OWNER_MAIN_YOUTUBE_URL,
  OWNER_WHATSAPP_CHANNEL_URL,
  SUBSCRIPTION_DECLINED_REPLY,
  SUBSCRIPTION_PROMPT_QUESTION,
  detectAlreadySubscribedProactive,
  detectCreatorOwnerIntent,
  detectDateTimeIntent,
  detectOwnerChannelIntent,
  detectSenderBehavior,
  detectSmartIntent,
  detectSubscriptionResponse,
  formatLocalDateTimeAnswer,
  getOwnerChannelUrl,
  isWritingRequest,
  mergeTranscriptionChunk,
} from '../../shared/conversation';
import { speakLocally } from '../lib/localSpeech';
import { MemoryDashboard } from '../components/MemoryDashboard';
import type { Memory, MemoryCategory } from '../lib/memoryTypes';
import type { Decision } from '../lib/appApi';
import { MyraaWakeWordDetector } from '../lib/wakeWord';
import { CharacterSystem } from '../character/core/CharacterSystem';
import { evelynConfig } from '../character/config/characters/evelyn';
import { qualityProfile, withQuality } from '../character/core/quality';
import { setCharacterRealism } from '../character/materials/AnimeMaterial';
import { parseCharacterCommand } from '../../shared/character/commands';
import { MobileLiveTransport } from './LiveTransport';
import { parseMobileAction, type MobileAction } from './actions';
import { MobileSettingsPanel, type MobileSettingsSection } from './MobileSettingsPanel';
import { WhatsAppHubModal } from './WhatsAppHubModal';
import { NeuralHudHome } from './NeuralHudHome';
import { CodingStudio } from './coding/CodingStudio';
import {
  buildConciseVoiceStartReply,
  classifyCodingIntent,
  detectAmbiguousCodingIntent,
  detectCodingModeToggle,
  extractCodingStudioIntent,
} from './coding/codingModeRouter';
import {
  extractMaskedLast4,
  getProviderApiKeysStateMap,
  saveStudioApiKey,
  deleteStudioApiKey,
  testProviderKeyPreview,
} from './coding/studioSecrets';
import {
  MOBILE_MODELS,
  getMobileBridge,
  loadExtendedSettings,
  loadNativeState,
  openExternalUrl,
  saveExtendedSettings,
  savePreviewNativeState,
  type AutoReplyPatch,
  type BackgroundStatus,
  type DeviceSnapshot,
  type MobileBridge,
  type MobileExtendedSettings,
  type MobileThemeAccent,
  type NativeState,
  type PermissionStatus,
  type ProviderApiKeyId,
  type ProviderApiKeyStatesMap,
  type WhatsAppAutoReplyLogItem,
  type WhatsAppAutoReplyState,
} from './mobileTypes';

interface PendingMobileApproval {
  id: string;
  capability: string;
  label: string;
  description: string;
  resolve: (decision: 'allow_once' | 'allow_always' | 'deny') => void;
}

const MEMORIES_STORAGE_KEY = 'myraa.mobile.memories.v2';
const OFFLINE_BYPASS_KEY = 'myraa:mobile-offline-session';
const PREVIEW_AUTOREPLY_KEY = 'myraa.mobile.preview.autoreply.v1';
const PINNED_HISTORY_STORAGE_KEY = 'myraa.mobile.pinned_history.v1';

function loadPinnedHistoryKeys(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_HISTORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
    }
  } catch {
    /* ignore */
  }
  return [];
}

function WordRevealText({ text, animate = true }: { text: string; animate?: boolean }) {
  if (!animate) return <>{text}</>;
  const tokens = text.split(/(\s+)/);
  let wordIdx = 0;
  return (
    <>
      {tokens.map((token, idx) => {
        if (!token) return null;
        if (/^\s+$/.test(token)) {
          return <React.Fragment key={idx}>{token}</React.Fragment>;
        }
        const delayMs = Math.min(wordIdx * 24, 480);
        wordIdx += 1;
        return (
          <span
            key={`${idx}-${token}`}
            className="dm-word-fade"
            style={{ animationDelay: `${delayMs}ms` }}
          >
            {token}
          </span>
        );
      })}
    </>
  );
}

const DEFAULT_AUTOREPLY_STATE: WhatsAppAutoReplyState = {
  enabled: true,
  aiMaxEnabled: true,
  ccDraftModeEnabled: false,
  paused: false,
  pausedUntil: 0,
  autoSend: true,
  includeGroups: false,
  directReplyEnabled: true,
  notificationReplyEnabled: true,
  backgroundServiceEnabled: true,
  autoDetectEnabled: true,
  duplicateProtectionEnabled: true,
  replySpeed: 'instant',
  personalityMode: 'mirror',
  personalityCustomPrompt: '',
  replyLength: 'match',
  humorLevel: 'light',
  languageAutoDetect: true,
  catchUpMissedEnabled: true,
  incomingCaptureEnabled: true,
  conversationRuleMode: 'all',
  selectedConversations: [],
  notificationAccessGranted: false,
  listenerConnected: false,
  directReplyAccessGranted: false,
  accessibilityConnected: false,
  keyConfigured: false,
  batteryOptimizationIgnored: false,
  foregroundServiceRunning: false,
  smartMemoryEnabled: true,
  adaptiveToneEnabled: true,
  memoryContactsCount: 0,
  dailyDigestEnabled: true,
  dailyDigestText: '0 messages auto-replied today, 0 need review.',
  retryQueueCount: 0,
  analytics: {
    todayDate: '',
    totalReplied: 0,
    todayReplied: 0,
    skippedCount: 0,
    failedCount: 0,
    avgLatencyMs: 0,
    lastLatencyMs: 0,
    needsReviewCount: 0,
    retryQueueCount: 0,
    languageCounts: {},
  },
  schedule: {
    enabled: false,
    nightEnabled: false,
    nightStart: '23:00',
    nightEnd: '07:00',
    nightAction: 'quiet_reply',
    nightMessage: "Hey, I'm away for the night — I'll get back to you properly tomorrow morning.",
    officeEnabled: false,
    officeStart: '10:00',
    officeEnd: '18:00',
    officeAction: 'professional_reply',
    officeMessage: "Hi, I'm currently tied up with work and will follow up shortly.",
    customDndEnabled: false,
    customDndStart: '14:00',
    customDndEnd: '16:00',
    customDndAction: 'dnd_skip',
    customDndMessage: "I'm currently in Do Not Disturb mode — will reply once available.",
  },
  quickTemplates: [
    {
      id: 'tpl_busy',
      triggerKeywords: 'busy, call later',
      replyText: "I'm a bit tied up right now — I'll get back to you properly soon.",
      enabled: true,
    },
    {
      id: 'tpl_address',
      triggerKeywords: 'address, location',
      replyText: "I'll share the exact location details in a moment.",
      enabled: true,
    },
  ],
  contactRules: {
    savedContactStyle: 'warm_friendly',
    unknownBehavior: 'cautious',
    spamGuardEnabled: true,
    overrides: {},
  },
  logs: [],
  incomingMessages: [],
};

function loadAutoReplyState(bridge?: MobileBridge): WhatsAppAutoReplyState {
  if (bridge?.getWhatsAppAutoReplyState) {
    try {
      return { ...DEFAULT_AUTOREPLY_STATE, ...JSON.parse(bridge.getWhatsAppAutoReplyState()) };
    } catch {
      /* ignore */
    }
  }
  try {
    const raw = window.localStorage.getItem(PREVIEW_AUTOREPLY_KEY);
    if (raw) return { ...DEFAULT_AUTOREPLY_STATE, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_AUTOREPLY_STATE };
}

function loadBackgroundStatus(bridge?: MobileBridge): BackgroundStatus | null {
  if (bridge?.getBackgroundStatus) {
    try {
      return JSON.parse(bridge.getBackgroundStatus()) as BackgroundStatus;
    } catch {
      return null;
    }
  }
  return {
    notificationAccessGranted: false,
    accessibilityAccessGranted: false,
    batteryOptimizationIgnored: false,
    floatingControlsAllowed: false,
    liveServiceRunning: false,
    autoReplyActive: false,
    directReplyActive: false,
    speechRecognizerAvailable:
      typeof window !== 'undefined' &&
      Boolean((window as unknown as Record<string, unknown>).SpeechRecognition || (window as unknown as Record<string, unknown>).webkitSpeechRecognition),
    micPermissionGranted: false,
  };
}

function loadPermissionStatus(bridge: MobileBridge | undefined): PermissionStatus | null {
  if (bridge?.getPermissionStatus) {
    try {
      return JSON.parse(bridge.getPermissionStatus());
    } catch {
      return null;
    }
  }
  return null;
}

function loadInitialMemories(): Memory[] {
  const bridge = getMobileBridge();
  if (bridge?.getMemories) {
    try {
      const parsed = JSON.parse(bridge.getMemories() || '[]');
      if (Array.isArray(parsed)) return parsed;
    } catch {
      /* ignore */
    }
  }
  try {
    const raw = window.localStorage.getItem(MEMORIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    /* ignore */
  }
  return [];
}

function persistMemories(memories: Memory[]) {
  const json = JSON.stringify(memories);
  const bridge = getMobileBridge();
  if (bridge?.saveMemories) {
    try {
      bridge.saveMemories(json);
    } catch {
      /* ignore */
    }
  }
  try {
    window.localStorage.setItem(MEMORIES_STORAGE_KEY, json);
  } catch {
    /* ignore */
  }
}

function detectEmotionFromText(text: string): MyraaEmotion {
  const lower = text.toLowerCase();
  if (/haha|lol|funny|hehe|हाहा|मज़े|मजाक|হাসি|মজা/.test(lower)) return 'playful';
  if (/happy|glad|love|smile|खुश|अच्छा|प्यार|मुस्कान|বढ़िया|মस्त|ভালো|খুশি/.test(lower)) return 'happy';
  if (/wow|awesome|amazing|yay|वाह|कमाल|गजब|দারুণ|অসাধারণ/.test(lower)) return 'excited';
  if (/curious|why|how|wonder|क्यों|कैसे|क्या बात|কেন|কিভাবে/.test(lower)) return 'curious';
  if (/think|hmmm|let me see|सोच|देखती हूँ|ভাবছি/.test(lower)) return 'thinking';
  if (/sorry|sad|regret|माफ़|माफ|दुख|अफसोस|দুঃখিত/.test(lower)) return 'sad';
  return 'idle';
}

function capabilityForAction(action: MobileAction): { capability: string; label: string; description: string } {
  switch (action.action) {
    case 'open_app':
      return {
        capability: 'LAUNCH_APP',
        label: `Open ${action.app}`,
        description: `${BRAND_NAME} wants to launch the installed app "${action.app}".`,
      };
    case 'search_youtube':
      return {
        capability: 'BROWSE_WEB',
        label: 'Search YouTube',
        description: `${BRAND_NAME} wants to search YouTube for "${action.query}".`,
      };
    case 'search_web':
      return {
        capability: 'BROWSE_WEB',
        label: 'Search browser',
        description: `${BRAND_NAME} wants to search the web for "${action.query}".`,
      };
    case 'whatsapp_message':
      return {
        capability: 'SEND_MESSAGE',
        label: 'Prepare WhatsApp draft',
        description: `${BRAND_NAME} wants to prepare a WhatsApp message draft to "${action.recipient}": "${action.message}". You will still tap Send yourself.`,
      };
    case 'device_status':
      return {
        capability: 'DEVICE_INFO',
        label: 'Check phone status',
        description: `${BRAND_NAME} wants to read real ${action.target} status from this device.`,
      };
    case 'set_alarm':
      return {
        capability: 'SYSTEM_CONTROL',
        label: action.type === 'timer' ? 'Set timer' : 'Set alarm',
        description: `${BRAND_NAME} wants to open Android Clock to prepare a ${action.type}.`,
      };
    case 'open_settings':
      return {
        capability: 'SYSTEM_CONTROL',
        label: `Open ${action.panel} settings`,
        description: `${BRAND_NAME} wants to open Android ${action.panel} settings.`,
      };
    case 'open_url':
      return {
        capability: 'BROWSE_WEB',
        label: 'Open official link',
        description: `${BRAND_NAME} wants to open the requested official YouTube or WhatsApp link.`,
      };
    case 'open_coding_studio':
      return {
        capability: 'SYSTEM_CONTROL',
        label: 'Open Coding Studio',
        description: `${BRAND_NAME} wants to open DARK MASK AI Coding Studio.`,
      };
  }
}

export default function MobileApp() {
  const bridge = getMobileBridge();
  const prefersReducedMotion = useReducedMotion();

  const [nativeState, setNativeState] = useState<NativeState>(() => loadNativeState());
  const [ext, setExt] = useState<MobileExtendedSettings>(() => loadExtendedSettings());
  const uiMotion = ext.animations && !prefersReducedMotion;

  const [liveState, setLiveState] = useState<LiveState>('disconnected');
  const [textBusy, setTextBusy] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const localSpeechStopRef = useRef<(() => void) | null>(null);
  const ttsTailUntilRef = useRef(0);
  const lastMainVoiceTranscriptRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const themeColor: MobileThemeAccent = ext.themeColor ?? 'obsidian';
  const [activeEmotion, setActiveEmotion] = useState<MyraaEmotion>('idle');
  const [characterState, setCharacterState] = useState<'idle' | 'thinking' | 'talking'>('idle');
  const [userCaption, setUserCaption] = useState('');
  const [modelCaption, setModelCaption] = useState('');
  const [textMessage, setTextMessage] = useState('');
  const [noticeText, setNoticeText] = useState<string>(() =>
    bridge ? '' : 'Browser preview — native chat, Keystore and Android actions run inside the APK.',
  );
  const [errorText, setErrorText] = useState<string | null>(null);

  const [showGuide, setShowGuide] = useState(false);
  const [showMemoryDashboard, setShowMemoryDashboard] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<MobileSettingsSection>('general');
  const [showModelPopover, setShowModelPopover] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showStudio, setShowStudio] = useState(false);
  const [showCodingStudio, setShowCodingStudio] = useState(false);
  const [autoStartCodingCallNonce, setAutoStartCodingCallNonce] = useState(0);
  const [codingMode, setCodingMode] = useState(false);
  const codingModeRef = useRef(false);
  codingModeRef.current = codingMode;
  const [pendingCodingPrompt, setPendingCodingPrompt] = useState<{
    id: string;
    text: string;
    source: 'text' | 'voice';
  } | null>(null);
  const [codingSwitchHint, setCodingSwitchHint] = useState(false);
  const codingSwitchPromptedRef = useRef(false);
  const [showDeviceDeck, setShowDeviceDeck] = useState(false);
  const [showWhatsAppHub, setShowWhatsAppHub] = useState(false);
  const [activeHomeTab, setActiveHomeTab] = useState<'home' | 'chat'>('home');
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'pinned'>('all');
  const [pinnedHistoryKeys, setPinnedHistoryKeys] = useState<string[]>(() => loadPinnedHistoryKeys());
  const [deviceSnapshot, setDeviceSnapshot] = useState<DeviceSnapshot | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [offlineBypass, setOfflineBypass] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(OFFLINE_BYPASS_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [gateKeyInput, setGateKeyInput] = useState('');
  const [gateBusy, setGateBusy] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  const [showGateKey, setShowGateKey] = useState(false);
  const [isVaultLocked, setIsVaultLocked] = useState<boolean>(() => Boolean(ext.appLockEnabled && ext.appLockPin));
  const [lockPinInput, setLockPinInput] = useState('');
  const [lockPinError, setLockPinError] = useState<string | null>(null);
  const [confirmPinReset, setConfirmPinReset] = useState(false);

  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsStatus, setSettingsStatus] = useState('');
  const [availableModels, setAvailableModels] = useState<Set<string> | null>(null);
  const [modelTestResult, setModelTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [availabilityMessage, setAvailabilityMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [providerKeysState, setProviderKeysState] = useState<ProviderApiKeyStatesMap>(() => getProviderApiKeysStateMap());
  const [testingProviderKey, setTestingProviderKey] = useState<ProviderApiKeyId | null>(null);

  const [memories, setMemories] = useState<Memory[]>(() => loadInitialMemories());
  const [pendingApproval, setPendingApproval] = useState<PendingMobileApproval | null>(null);
  const [voiceInputActive, setVoiceInputActive] = useState(false);
  const [autoReplyState, setAutoReplyState] = useState<WhatsAppAutoReplyState>(() => loadAutoReplyState(bridge));
  const [backgroundStatus, setBackgroundStatus] = useState<BackgroundStatus | null>(() => loadBackgroundStatus(bridge));
  const [permissionStatus, setPermissionStatus] = useState<PermissionStatus | null>(() => loadPermissionStatus(bridge));

  const [avatarLoaded, setAvatarLoaded] = useState(false);
  const [fullBody, setFullBody] = useState(true);
  const [reactorExploded, setReactorExploded] = useState(false);
  const [customModelLabel, setCustomModelLabel] = useState<string | null>(null);
  const [customModelMessage, setCustomModelMessage] = useState<string | null>(null);

  // Refs for stable event callbacks & DOM compatibility
  const textInputRef = useRef<HTMLInputElement>(null);
  const avatarHostRef = useRef<HTMLDivElement>(null);
  const avatarSystemRef = useRef<CharacterSystem | null>(null);
  const avatarGenRef = useRef(0);
  const liveSessionRef = useRef<MyraaAudioSession | null>(null);
  const [audioSession, setAudioSession] = useState<MyraaAudioSession | null>(null);
  const requestIdRef = useRef('');
  const pendingTextRef = useRef('');
  const lastReplyRef = useRef('');
  const voiceOriginatedRef = useRef(false);
  const browserSpeechRecRef = useRef<{ abort: () => void; stop: () => void } | null>(null);
  const prevClothRef = useRef(ext.clothEnabled);
  const lastActivityAtRef = useRef(Date.now());
  const wasAwayRef = useRef(false);
  const traceEventsRef = useRef<string[]>([]);
  const liveTranscriptRef = useRef<{ role: 'user' | 'model'; text: string }>({ role: 'model', text: '' });
  const backgroundLiveRef = useRef(false);
  const permissionPromptRef = useRef(false);
  const foregroundRef = useRef(true);
  const actionRequestsRef = useRef(
    new Map<string, { resolve: (result: any) => void; timer: ReturnType<typeof setTimeout> }>(),
  );
  const extRef = useRef(ext);
  extRef.current = ext;
  const nativeStateRef = useRef(nativeState);
  nativeStateRef.current = nativeState;
  const autoReplyStateRef = useRef(autoReplyState);
  autoReplyStateRef.current = autoReplyState;

  const modelPopoverRef = useRef<HTMLDivElement>(null);
  const wakeDetectorRef = useRef<MyraaWakeWordDetector | null>(null);
  const toggleVoiceRef = useRef<() => void>(() => {});
  const sendTextPromptRef = useRef<(text: string, fromVoice?: boolean) => Promise<void>>(async () => {});
  const [messagesLog, setMessagesLog] = useState<Array<{ role: string; text: string }>>(() =>
    loadNativeState().history.slice(-8).map((h) => ({ role: h.role, text: h.text })),
  );
  const normalChatTurnsRef = useRef(0);
  const awaitingSubscriptionRef = useRef(false);
  const liveAwaitingSubRef = useRef(false);
  const recentOpenedUrlRef = useRef(new Map<string, number>());
  const subscriptionStatusRef = useRef<'unasked' | 'asked' | 'subscribed'>((() => {
    try {
      const saved = window.localStorage.getItem('myraa.owner_sub_status.v1');
      if (saved === 'subscribed' || saved === 'asked') return saved;
    } catch {
      /* ignore */
    }
    return 'unasked';
  })());
  const markSubscriptionStatus = useCallback((next: 'unasked' | 'asked' | 'subscribed') => {
    subscriptionStatusRef.current = next;
    try {
      window.localStorage.setItem('myraa.owner_sub_status.v1', next);
    } catch {
      /* ignore */
    }
  }, []);
  const openOwnerUrlOnce = useCallback((rawUrl: string): boolean => {
    const clean = (rawUrl || '').trim();
    if (!isAllowedExternalUrl(clean)) return false;
    const now = Date.now();
    const prev = recentOpenedUrlRef.current.get(clean) ?? 0;
    if (now - prev < 4000) return true;
    recentOpenedUrlRef.current.set(clean, now);
    return openExternalUrl(clean);
  }, []);

  const recordTrace = useCallback((line: string) => {
    const entry = `${new Date().toISOString().slice(11, 19)} ${line}`;
    traceEventsRef.current = [...traceEventsRef.current.slice(-19), entry];
  }, []);

  const appendMessageLog = useCallback((role: string, text: string) => {
    setMessagesLog((prev) => [...prev.slice(-19), { role, text }]);
  }, []);

  const updateExt = useCallback((patch: Partial<MobileExtendedSettings>) => {
    setExt((prev) => {
      const next: MobileExtendedSettings = {
        ...prev,
        ...patch,
        permissions: patch.permissions ? { ...prev.permissions, ...patch.permissions } : prev.permissions,
      };
      saveExtendedSettings(next);
      return next;
    });
  }, []);

  const triggerHaptic = useCallback(() => {
    try {
      navigator.vibrate?.(10);
      bridge?.vibrateLight?.();
    } catch {
      /* ignore */
    }
  }, [bridge]);

  const togglePinHistoryTurn = useCallback((turnKey: string) => {
    triggerHaptic();
    setPinnedHistoryKeys((prev) => {
      const next = prev.includes(turnKey) ? prev.filter((k) => k !== turnKey) : [turnKey, ...prev];
      try {
        window.localStorage.setItem(PINNED_HISTORY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, [triggerHaptic]);

  const setThemeColor = useCallback(
    (next: MobileThemeAccent) => {
      updateExt({ themeColor: next });
    },
    [updateExt],
  );

  const speakWithAssistantVoice = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean || nativeStateRef.current.dndManual) return;
      if (bridge) {
        bridge.speak(clean);
        return;
      }
      localSpeechStopRef.current?.();
      localSpeechStopRef.current = speakLocally(
        clean,
        () => setLocalSpeaking(true),
        () => {
          ttsTailUntilRef.current = Date.now() + 650;
          setLocalSpeaking(false);
        },
        () => {
          ttsTailUntilRef.current = Date.now() + 650;
          setLocalSpeaking(false);
        },
        {
          preferredLanguage: nativeStateRef.current.language,
          rate: nativeStateRef.current.voiceSpeed ?? 1.0,
          pitch: nativeStateRef.current.voicePitch ?? 0,
          voiceName: nativeStateRef.current.voiceName,
        },
      );
    },
    [bridge],
  );

  const handleTestAiVoice = useCallback(
    (sampleText: string) => {
      const clean = sampleText.trim() || 'Main DARK MASK AI hoon. Aapki personal AI assistant.';
      if (bridge?.testAiVoice) {
        bridge.testAiVoice(clean);
        return;
      }
      speakWithAssistantVoice(clean);
    },
    [bridge, speakWithAssistantVoice],
  );

  const isDarkMode = (ext.themeMode ?? 'dark') === 'dark';

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', isDarkMode);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', isDarkMode ? '#03060f' : '#eff6fc');
    }
  }, [isDarkMode]);

  const refreshDeviceSnapshot = useCallback(() => {
    if (bridge?.getDeviceSnapshot) {
      try {
        setDeviceSnapshot(JSON.parse(bridge.getDeviceSnapshot()) as DeviceSnapshot);
        return;
      } catch {
        /* ignore */
      }
    }
    setDeviceSnapshot(null);
  }, [bridge]);

  const refreshBackgroundStatus = useCallback(() => {
    setBackgroundStatus(loadBackgroundStatus(bridge));
    setAutoReplyState(loadAutoReplyState(bridge));
    setPermissionStatus(loadPermissionStatus(bridge));
    refreshDeviceSnapshot();
  }, [bridge, refreshDeviceSnapshot]);

  useEffect(() => {
    refreshDeviceSnapshot();
    if (!bridge?.getDeviceSnapshot) return;
    const id = window.setInterval(() => {
      if (!document.hidden) {
        refreshDeviceSnapshot();
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [bridge, refreshDeviceSnapshot]);

  const handleGrantFullPermissions = useCallback(() => {
    updateExt({
      permissions: {
        ...extRef.current.permissions,
        LAUNCH_APP: 'allow',
        BROWSE_WEB: 'allow',
        READ_CONTACTS: 'allow',
        SEND_MESSAGE: 'allow',
        NETWORK_API: 'allow',
        SCREEN_CAPTURE: 'allow',
        CLIPBOARD: 'allow',
        ACCESS_MICROPHONE: 'allow',
      },
    });
    if (bridge?.requestFullPermissions) {
      bridge.requestFullPermissions();
    }
    setBackgroundStatus(loadBackgroundStatus(bridge));
    setPermissionStatus(loadPermissionStatus(bridge));
  }, [bridge, updateExt]);

  // Load 3D CharacterSystem safely (gracefully falls back to CSS holographic core when Evelyn asset isn't bundled)
  const loadAvatar = useCallback(
    async (qualityPreset: NativeState['quality'], customModelUrl?: string, customTextureMapUrl?: string) => {
      const host = avatarHostRef.current;
      if (!host) return;
      const gen = ++avatarGenRef.current;
      avatarSystemRef.current?.dispose();
      avatarSystemRef.current = null;
      setAvatarLoaded(false);
      host.replaceChildren();
      const canvas = document.createElement('canvas');
      canvas.className = 'w-full h-full block';
      host.appendChild(canvas);

      try {
        const base = qualityProfile(qualityPreset);
        const quality = {
          ...base,
          maxPixelRatio: qualityPreset === 'low' ? 0.85 : qualityPreset === 'balanced' ? 1 : 1.5,
          maxTextureSize: qualityPreset === 'high' ? 2048 : qualityPreset === 'low' ? 512 : 1024,
          targetFps: 30,
          shadows: false,
          cloth: extRef.current.clothEnabled,
          antialias: false,
        };
        const baseConfig = customModelUrl
          ? {
              ...evelynConfig,
              id: 'custom-import',
              displayName: customModelLabel || 'Imported Character',
              modelUrl: customModelUrl,
              textureMapUrl: customTextureMapUrl,
            }
          : evelynConfig;
        const instance = new CharacterSystem({
          canvas,
          config: withQuality(baseConfig as typeof evelynConfig, quality),
          quality,
          onError: () => {
            // Evelyn isn't bundled in public APK builds; fall back quietly to Holographic Core
            if (gen === avatarGenRef.current) setAvatarLoaded(false);
          },
        });
        avatarSystemRef.current = instance;
        const box = host.getBoundingClientRect();
        instance.resize(box.width || window.innerWidth, box.height || window.innerHeight);
        setCharacterRealism(extRef.current.realism);
        await instance.load();
        if (gen !== avatarGenRef.current) return;
        if (fullBody) instance.frameFullBody();
        instance.setEyeTracking(extRef.current.eyeFollowCursor);
        if (foregroundRef.current && !document.hidden) instance.start();
        setAvatarLoaded(true);
        if (customModelUrl) setCustomModelMessage('3D character loaded on stage.');
      } catch {
        if (gen === avatarGenRef.current) {
          setAvatarLoaded(false);
          host.replaceChildren();
          if (customModelUrl) setCustomModelMessage('Could not load that PMX file.');
        }
      }
    },
    [customModelLabel, fullBody],
  );

  useEffect(() => {
    void loadAvatar(nativeState.quality);
    return () => {
      avatarGenRef.current++;
      avatarSystemRef.current?.dispose();
      avatarSystemRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setCharacterRealism(ext.realism);
    avatarSystemRef.current?.setEyeTracking(ext.eyeFollowCursor);
  }, [ext.realism, ext.eyeFollowCursor]);

  useEffect(() => {
    if (prevClothRef.current !== ext.clothEnabled) {
      prevClothRef.current = ext.clothEnabled;
      void loadAvatar(nativeStateRef.current.quality);
    }
  }, [ext.clothEnabled, loadAvatar]);

  useEffect(() => {
    if (!ext.autoStart && !ext.awayCheckin) return;
    const timer = setInterval(() => {
      const idleMs = Date.now() - lastActivityAtRef.current;
      if (
        extRef.current.awayCheckin &&
        !wasAwayRef.current &&
        !nativeStateRef.current.dndManual &&
        extRef.current.proactivity !== 'quiet' &&
        idleMs >= extRef.current.awayAfterMin * 60_000
      ) {
        wasAwayRef.current = true;
        const lang = nativeStateRef.current.language;
        const line =
          lang === 'bn-IN'
            ? 'Ami ekhon ekhane achi — kono help lagle bolo.'
            : lang === 'en-IN' || lang === 'en-US'
              ? 'Still here whenever you need me.'
              : 'Main yahin hoon — kisi bhi kaam mein help chahiye to batana.';
        setModelCaption(line);
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [ext.autoStart, ext.awayCheckin]);

  useEffect(() => {
    const host = avatarHostRef.current;
    if (!host) return;
    const ro = new ResizeObserver(() => {
      const box = host.getBoundingClientRect();
      avatarSystemRef.current?.resize(box.width, box.height);
      if (fullBody) avatarSystemRef.current?.frameFullBody();
    });
    ro.observe(host);
    return () => ro.disconnect();
  }, [fullBody]);

  // Diagnostics hook for Android tests & System Debug View
  const getDiagnostics = useCallback(
    () => ({
      ...(avatarSystemRef.current?.diagnostics ?? {
        loaded: true,
        fallback: 'dark-myraa-core',
        graphicsQuality: nativeStateRef.current.quality,
        running: foregroundRef.current && !document.hidden,
      }),
      language: nativeStateRef.current.language,
      proactivity: extRef.current.proactivity,
      backgroundModel: extRef.current.backgroundModel,
      whatsappAutoReply:
        autoReplyState.enabled &&
        nativeStateRef.current.keyConfigured &&
        (autoReplyState.notificationAccessGranted ||
          (autoReplyState.directReplyEnabled !== false && Boolean(autoReplyState.directReplyAccessGranted))),
      ...(extRef.current.verboseLogs ? { trace: traceEventsRef.current } : {}),
    }),
    [
      autoReplyState.enabled,
      autoReplyState.notificationAccessGranted,
      autoReplyState.directReplyEnabled,
      autoReplyState.directReplyAccessGranted,
    ],
  );

  useEffect(() => {
    (window as unknown as { __mobileDiagnostics?: () => unknown }).__mobileDiagnostics = getDiagnostics;
  }, [getDiagnostics]);

  const cancelMobileActions = useCallback(() => {
    for (const [id, req] of actionRequestsRef.current) {
      clearTimeout(req.timer);
      bridge?.cancelMobileAction(id);
      req.resolve({ status: 'cancelled', message: 'Action cancelled.' });
    }
    actionRequestsRef.current.clear();
  }, [bridge]);

  const stopVoice = useCallback(() => {
    backgroundLiveRef.current = false;
    if (liveTranscriptRef.current.text.trim()) {
      appendMessageLog(liveTranscriptRef.current.role, liveTranscriptRef.current.text.trim());
      liveTranscriptRef.current = { role: 'model', text: '' };
    }
    const session = liveSessionRef.current;
    liveSessionRef.current = null;
    setAudioSession(null);
    if (session) cancelMobileActions();
    session?.disconnect();
    bridge?.endLive();
    setLiveState('disconnected');
    setCharacterState('idle');
  }, [appendMessageLog, bridge, cancelMobileActions]);

  const stopVoiceRef = useRef<() => void>(() => {});
  stopVoiceRef.current = stopVoice;

  // Execute Android native action with PC control & safety permission checks
  const runMobileActionWithPolicy = useCallback(
    async (name: string, rawArgs: unknown): Promise<any> => {
      const actionObj = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as MobileAction;
      if (actionObj.action === 'open_coding_studio') {
        const enable = actionObj.mode !== 'off';
        setCodingMode(enable);
        setCodingSwitchHint(false);
        if (enable) {
          if (actionObj.prompt && actionObj.prompt.trim()) {
            setPendingCodingPrompt({
              id: crypto.randomUUID(),
              text: actionObj.prompt.trim(),
              source: 'voice',
            });
          }
          setTimeout(() => {
            if (liveSessionRef.current && liveSessionRef.current.getState() !== 'disconnected') {
              stopVoiceRef.current();
            }
          }, 120);
          setShowCodingStudio(true);
          return {
            status: 'ok',
            message: 'Coding mode on — opened Coding Studio.',
          };
        }
        setShowCodingStudio(false);
        return {
          status: 'ok',
          message: 'Coding mode off — back to chat.',
        };
      }
      const meta = capabilityForAction(actionObj);
      const policy: Decision = extRef.current.permissions[meta.capability] ?? 'ask';

      if (policy === 'deny') {
        return {
          status: 'denied',
          message: `Blocked by Safety settings (${meta.label} is set to Block). You can allow it in Settings → PC control & safety.`,
        };
      }

      if (
        actionObj.action === 'whatsapp_message' &&
        !/^\+?[0-9\s-]{6,}$/.test(actionObj.recipient.trim())
      ) {
        const contactsPolicy: Decision = extRef.current.permissions.READ_CONTACTS ?? 'allow';
        if (contactsPolicy === 'deny') {
          return {
            status: 'denied',
            message: 'Reading contacts is blocked in Safety settings. Allow Read contacts or enter a full phone number.',
          };
        }
        if (contactsPolicy === 'ask') {
          const contactsDecision = await new Promise<'allow_once' | 'allow_always' | 'deny'>((resolve) => {
            setPendingApproval({
              id: crypto.randomUUID(),
              capability: 'READ_CONTACTS',
              label: 'Read contacts',
              description: `Look up "${actionObj.recipient}" in saved phone contacts for WhatsApp draft.`,
              resolve,
            });
          });
          setPendingApproval(null);
          if (contactsDecision === 'deny') {
            return { status: 'denied', message: 'Cancelled: Contact lookup was not approved.' };
          }
          if (contactsDecision === 'allow_always') {
            updateExt({ permissions: { ...extRef.current.permissions, READ_CONTACTS: 'allow' } });
          }
        }
      }

      const recipientKey =
        actionObj.action === 'whatsapp_message' ? actionObj.recipient.trim().toLowerCase() : '';
      const isTrustedRecipient =
        Boolean(recipientKey) &&
        (extRef.current.trustedRecipients || []).some((r) => r.trim().toLowerCase() === recipientKey);

      const mode = extRef.current.messageConfirmation;
      const needsMessagePrompt =
        actionObj.action === 'whatsapp_message' &&
        (mode === 'always_confirm' ||
          mode === 'never_without_preview' ||
          (!isTrustedRecipient && (mode === 'confirm_new_recipients' || mode === 'trusted_without_confirmation')));

      if (policy === 'ask' || needsMessagePrompt) {
        const decision = await new Promise<'allow_once' | 'allow_always' | 'deny'>((resolve) => {
          setPendingApproval({
            id: crypto.randomUUID(),
            capability: meta.capability,
            label: meta.label,
            description: meta.description,
            resolve,
          });
        });
        setPendingApproval(null);
        if (decision === 'deny') {
          return { status: 'denied', message: `Cancelled: ${meta.label} was not approved.` };
        }
        if (decision === 'allow_always') {
          const trusted =
            actionObj.action === 'whatsapp_message' && recipientKey && !isTrustedRecipient
              ? [...(extRef.current.trustedRecipients || []), actionObj.recipient.trim()]
              : extRef.current.trustedRecipients;
          updateExt({
            permissions: {
              ...extRef.current.permissions,
              [meta.capability]: 'allow',
            },
            trustedRecipients: trusted,
          });
        }
      }

      if (actionObj.action === 'open_url') {
        const urlsToOpen: string[] = [];
        if (actionObj.channel === 'subscribe_bundle') {
          urlsToOpen.push(OWNER_MAIN_YOUTUBE_URL, OWNER_WHATSAPP_CHANNEL_URL);
        } else if (actionObj.channel === 'gaming_youtube') {
          urlsToOpen.push(OWNER_GAMING_YOUTUBE_URL);
        } else if (actionObj.channel === 'whatsapp') {
          urlsToOpen.push(OWNER_WHATSAPP_CHANNEL_URL);
        } else if (actionObj.channel === 'main_youtube') {
          urlsToOpen.push(OWNER_MAIN_YOUTUBE_URL);
        } else if (actionObj.url) {
          urlsToOpen.push(actionObj.url);
        }
        let openedCount = 0;
        for (const u of urlsToOpen) {
          if (openOwnerUrlOnce(u)) openedCount += 1;
        }
        return {
          status: openedCount > 0 ? 'opened' : 'invalid',
          message:
            openedCount > 0
              ? 'Opened the requested official link(s).'
              : 'Only verified official links can be opened directly.',
        };
      }

      if (!bridge?.mobileAction) {
        return {
          status: 'unavailable',
          message: `Preview mode: "${meta.label}" runs natively inside the Android APK.`,
        };
      }

      const id = crypto.randomUUID();
      recordTrace(`action:${actionObj.action}`);
      const res: any = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          actionRequestsRef.current.delete(id);
          bridge.cancelMobileAction(id);
          resolve({
            status: 'timeout',
            message: 'The Android action timed out and was cancelled.',
          });
        }, 60000);
        actionRequestsRef.current.set(id, { resolve, timer });
        bridge.mobileAction(id, name, JSON.stringify(rawArgs));
      });
      if (
        res?.message &&
        !nativeStateRef.current.dndManual &&
        (extRef.current.speakTaskUpdates === 'all' ||
          (extRef.current.speakTaskUpdates === 'important' && res.status && res.status !== 'ok'))
      ) {
        speakWithAssistantVoice(res.message);
      }
      return res;
    },
    [bridge, recordTrace, speakWithAssistantVoice, updateExt],
  );

  // Native bridge events listener
  useEffect(() => {
    const handler = (event: any) => {
      if (!event || typeof event !== 'object') return;

      if (event.type === 'mobile-action-result') {
        const req = actionRequestsRef.current.get(event.id);
        if (req) {
          clearTimeout(req.timer);
          actionRequestsRef.current.delete(event.id);
          req.resolve(event.result);
        }
        if (event.result?.message) setNoticeText(event.result.message);
        return;
      }

      if (event.type === 'live-token') {
        backgroundLiveRef.current = Boolean(event.backgroundLive);
      }

      if (event.type === 'live-token' || event.type === 'live-error') {
        window.dispatchEvent(new CustomEvent('myraa:mobile-live', { detail: event }));
        return;
      }

      if (event.type === 'settings') {
        const checking = event.status === 'checking';
        setSettingsBusy(checking);
        setSettingsStatus(event.message || '');
        if (event.status === 'error') {
          setGateBusy(false);
          setGateError(event.message || 'Verification failed.');
        }
        if (event.state) {
          const prevQuality = nativeStateRef.current.quality;
          const nextState: NativeState = { ...DEFAULT_STATE_FALLBACK, ...event.state };
          setNativeState(nextState);
          if (event.status === 'saved' || event.status === 'cleared') {
            setGateBusy(false);
            setGateError(null);
            setGateKeyInput('');
          }
          if (event.status === 'saved') {
            setNoticeText(event.message || 'Settings saved.');
            if (nextState.quality !== prevQuality) {
              void loadAvatar(nextState.quality);
            }
            if (!extRef.current.onboardingComplete && nextState.keyConfigured) {
              setShowOnboarding(true);
            }
          }
        }
        return;
      }

      if (event.type === 'model-test') {
        setSettingsBusy(false);
        setModelTestResult({ ok: Boolean(event.ok), text: event.message || (event.ok ? 'Works' : 'Failed') });
        return;
      }

      if (event.type === 'models-availability') {
        setSettingsBusy(false);
        if (event.ok && Array.isArray(event.models)) {
          setAvailableModels(new Set(event.models as string[]));
          setAvailabilityMessage({ ok: true, text: event.message || 'Availability updated.' });
        } else {
          setAvailabilityMessage({ ok: false, text: event.message || 'Could not check availability.' });
        }
        return;
      }

      if (event.type === 'provider-keys-state') {
        if (event.keysState && typeof event.keysState === 'object') {
          setProviderKeysState({ ...getProviderApiKeysStateMap(), ...event.keysState });
        } else {
          setProviderKeysState(getProviderApiKeysStateMap());
        }
        return;
      }

      if (event.type === 'provider-key-test') {
        setTestingProviderKey(null);
        if (event.keysState && typeof event.keysState === 'object') {
          setProviderKeysState({ ...getProviderApiKeysStateMap(), ...event.keysState });
        } else {
          setProviderKeysState(getProviderApiKeysStateMap());
        }
        return;
      }

      if (event.type === 'state' && event.state) {
        const nextState: NativeState = { ...DEFAULT_STATE_FALLBACK, ...event.state };
        setNativeState(nextState);
        setMessagesLog((nextState.history || []).slice(-8).map((h) => ({ role: h.role, text: h.text })));
        setAutoReplyState(loadAutoReplyState(bridge));
        setBackgroundStatus(loadBackgroundStatus(bridge));
        setPermissionStatus(loadPermissionStatus(bridge));
        setProviderKeysState(getProviderApiKeysStateMap());
        return;
      }

      if (event.type === 'permission-status') {
        if (event.data) setPermissionStatus(event.data);
        if (event.state) setNativeState({ ...DEFAULT_STATE_FALLBACK, ...event.state });
        setBackgroundStatus(loadBackgroundStatus(bridge));
        setAutoReplyState(loadAutoReplyState(bridge));
        return;
      }

      if (event.type === 'whatsapp-autoreply-state') {
        if (event.data) setAutoReplyState({ ...DEFAULT_AUTOREPLY_STATE, ...event.data });
        if (event.state) setNativeState({ ...DEFAULT_STATE_FALLBACK, ...event.state });
        setBackgroundStatus(loadBackgroundStatus(bridge));
        setPermissionStatus(loadPermissionStatus(bridge));
        return;
      }

      if (event.type === 'whatsapp-autoreply-event') {
        if (event.state) setNativeState({ ...DEFAULT_STATE_FALLBACK, ...event.state });
        setAutoReplyState(loadAutoReplyState(bridge));
        setBackgroundStatus(loadBackgroundStatus(bridge));
        if (event.entry?.sender) {
          recordTrace(`wa:${event.entry.status}:${event.entry.sender}`);
          setNoticeText(`WhatsApp auto-reply ${event.entry.status} (${event.entry.sender})`);
        }
        return;
      }

      if (event.type === 'whatsapp-incoming-msg') {
        if (event.state) setNativeState({ ...DEFAULT_STATE_FALLBACK, ...event.state });
        setAutoReplyState(loadAutoReplyState(bridge));
        setBackgroundStatus(loadBackgroundStatus(bridge));
        if (event.message?.sender) {
          recordTrace(`wa-in:${event.message.voiceStatus || 'captured'}:${event.message.sender}`);
        }
        return;
      }

      if (event.type === 'voice-input-state') {
        setVoiceInputActive(Boolean(event.active));
        if (event.active) {
          setNoticeText('Listening… speak in Hindi, Bengali, Hinglish or English.');
        }
        return;
      }

      if (event.type === 'voice-input-partial') {
        setUserCaption(String(event.text || ''));
        return;
      }

      if (event.type === 'voice-input-result') {
        setVoiceInputActive(false);
        const transcript = String(event.text || '').trim();
        if (transcript) {
          const now = Date.now();
          if (now < ttsTailUntilRef.current) return;
          const normalized = transcript.toLowerCase();
          if (
            normalized === lastMainVoiceTranscriptRef.current.text &&
            now - lastMainVoiceTranscriptRef.current.at < 1200
          ) {
            return;
          }
          lastMainVoiceTranscriptRef.current = { text: normalized, at: now };
          recordTrace(`voice-in:${transcript.slice(0, 40)}`);
          void sendTextPromptRef.current(transcript, true);
        }
        return;
      }

      if (event.type === 'voice-input-error') {
        setVoiceInputActive(false);
        const msg = String(event.message || 'Voice input stopped.');
        setNoticeText(msg);
        return;
      }

      if (event.type === 'wake-word-triggered') {
        recordTrace(`wake:${String(event.transcript || '')}`);
        setNoticeText('Wake word heard!');
        toggleVoiceRef.current();
        return;
      }

      if (event.type === 'reply-chunk' && event.id === requestIdRef.current) {
        const partialText = String(event.text || '');
        if (partialText) {
          setUserCaption('');
          setNoticeText('');
          setModelCaption(partialText);
          setCharacterState('talking');
          avatarSystemRef.current?.setFrameInput({ activity: 'talking', emotion: detectEmotionFromText(partialText) });
        }
        return;
      }

      if (event.type === 'reply' && event.id === requestIdRef.current) {
        setTextBusy(false);
        let replyText = String(event.text || '');
        const askedPrompt = pendingTextRef.current;
        if (askedPrompt && detectSmartIntent(askedPrompt) === 'chat' && !isWritingRequest(askedPrompt)) {
          normalChatTurnsRef.current += 1;
          const behavior = detectSenderBehavior(askedPrompt);
          if (
            normalChatTurnsRef.current >= 5 &&
            askedPrompt.trim().length >= 4 &&
            behavior !== 'serious' &&
            behavior !== 'rude' &&
            subscriptionStatusRef.current === 'unasked' &&
            !/subscribed to our owner sk sefa/i.test(replyText)
          ) {
            replyText = `${replyText}\n\n${SUBSCRIPTION_PROMPT_QUESTION}`;
            awaitingSubscriptionRef.current = true;
            markSubscriptionStatus('asked');
          }
        }
        voiceOriginatedRef.current = false;
        lastReplyRef.current = replyText;
        pendingTextRef.current = '';
        setUserCaption('');
        setModelCaption(replyText);
        setActiveEmotion(detectEmotionFromText(replyText));
        setCharacterState('idle');
        setNoticeText('');
        appendMessageLog('model', replyText);
        avatarSystemRef.current?.setFrameInput({ activity: 'idle', emotion: 'happy' });
        if (bridge) {
          setNativeState(loadNativeState());
        } else if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
          speakWithAssistantVoice(replyText);
        }
        return;
      }

      if (event.type === 'error') {
        if (event.id && event.id !== requestIdRef.current) return;
        stopVoice();
        const msg = String(event.message || 'Request failed.');
        setNoticeText(msg);
        setErrorText(msg);
        if (event.service === 'text' || event.id === requestIdRef.current) {
          voiceOriginatedRef.current = false;
          setTextBusy(false);
          setCharacterState('idle');
          if (pendingTextRef.current) {
            setTextMessage(pendingTextRef.current);
          }
          avatarSystemRef.current?.setFrameInput({ activity: 'idle', emotion: 'confused' });
        }
        return;
      }

      if (event.type === 'vision-event') {
        window.dispatchEvent(new CustomEvent('myraa:vision-event', { detail: event }));
        return;
      }

      if (event.type === 'camera-mic-permission') {
        window.dispatchEvent(new CustomEvent('myraa:camera-mic-permission', { detail: event }));
        return;
      }

      if (event.type === 'biometric-auth') {
        if (event.ok) {
          setLockPinInput('');
          setLockPinError(null);
          setConfirmPinReset(false);
          setIsVaultLocked(false);
          setNoticeText('Unlocked with biometrics.');
        } else if (event.message) {
          setLockPinError(String(event.message));
        }
        return;
      }

      if (event.type === 'speech') {
        if (!event.active) {
          ttsTailUntilRef.current = Date.now() + 650;
        }
        setLocalSpeaking(Boolean(event.active));
        if (!liveSessionRef.current) {
          setCharacterState(event.active ? 'talking' : 'idle');
          avatarSystemRef.current?.setFrameInput({ activity: event.active ? 'talking' : 'idle' });
        }
      }
    };

    (window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents = handler;
    return () => {
      if ((window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents === handler) {
        delete (window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents;
      }
    };
  }, [appendMessageLog, bridge, loadAvatar, markSubscriptionStatus, recordTrace, speakWithAssistantVoice, stopVoice]);

  // Lifecycle handlers (foreground / background / stop notification)
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        if (!backgroundLiveRef.current && !permissionPromptRef.current) stopVoice();
        avatarSystemRef.current?.stop();
        bridge?.stopSpeech();
      } else {
        avatarSystemRef.current?.start();
        refreshBackgroundStatus();
      }
    };
    const onLifecycle = (event: Event) => {
      const detail = (event as CustomEvent).detail || {};
      foregroundRef.current = Boolean(detail.active);
      permissionPromptRef.current = Boolean(detail.permissionPrompt);
      backgroundLiveRef.current = Boolean(detail.backgroundLive);
      if (!foregroundRef.current && !backgroundLiveRef.current && !permissionPromptRef.current) stopVoice();
      if (foregroundRef.current) {
        avatarSystemRef.current?.start();
        refreshBackgroundStatus();
      } else {
        avatarSystemRef.current?.stop();
        bridge?.stopSpeech();
      }
    };
    const onStopLive = () => {
      stopVoice();
      setNoticeText('Live call stopped.');
    };
    const onPageHide = () => {
      stopVoice();
      avatarGenRef.current++;
      avatarSystemRef.current?.dispose();
      bridge?.cancel();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('myraa:lifecycle', onLifecycle);
    window.addEventListener('myraa:stop-live', onStopLive);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('myraa:lifecycle', onLifecycle);
      window.removeEventListener('myraa:stop-live', onStopLive);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [bridge, refreshBackgroundStatus, stopVoice]);

  // Wake word detector (native SpeechRecognizer inside APK; Web Speech API in browser preview)
  useEffect(() => {
    const recognitionAllowed = nativeState.incomingVoiceRecognition !== false;
    if (bridge?.setWakeWordConfig) {
      wakeDetectorRef.current?.stop();
      const shouldListen =
        recognitionAllowed &&
        ext.wakeWordEnabled &&
        liveState === 'disconnected' &&
        !voiceInputActive &&
        !ext.uiHidden &&
        !showCodingStudio;
      bridge.setWakeWordConfig(shouldListen, ext.wakePhrase, ext.sensitivity, nativeState.language);
      return () => {
        bridge.setWakeWordConfig?.(false, ext.wakePhrase, ext.sensitivity, nativeState.language);
      };
    }

    if (!wakeDetectorRef.current) {
      wakeDetectorRef.current = new MyraaWakeWordDetector();
    }
    const det = wakeDetectorRef.current;
    if (recognitionAllowed && ext.wakeWordEnabled && liveState === 'disconnected' && !voiceInputActive && !showCodingStudio) {
      det.start({
        phrase: ext.wakePhrase,
        sensitivity: ext.sensitivity,
        onTriggered: () => {
          det.stop();
          toggleVoiceRef.current();
        },
      });
    } else {
      det.stop();
    }
    return () => det.stop();
  }, [
    bridge,
    ext.wakeWordEnabled,
    ext.wakePhrase,
    ext.sensitivity,
    ext.uiHidden,
    liveState,
    nativeState.incomingVoiceRecognition,
    nativeState.language,
    showCodingStudio,
    voiceInputActive,
  ]);

  // Close header model popover on outside click / Escape
  useEffect(() => {
    if (!showModelPopover) return;
    const onDown = (e: MouseEvent) => {
      if (modelPopoverRef.current && !modelPopoverRef.current.contains(e.target as Node)) {
        setShowModelPopover(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowModelPopover(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onEsc);
    };
  }, [showModelPopover]);

  // Hardware / desktop keyboard PIN entry while Vault Lock is active
  useEffect(() => {
    if (!isVaultLocked || !ext.appLockPin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        setLockPinError(null);
        setLockPinInput((prev) => {
          const next = `${prev}${e.key}`.slice(0, 8);
          if (next === ext.appLockPin) {
            setIsVaultLocked(false);
            setConfirmPinReset(false);
            return '';
          }
          return next;
        });
      } else if (e.key === 'Backspace') {
        setLockPinError(null);
        setLockPinInput((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter') {
        setLockPinInput((prev) => {
          if (prev === ext.appLockPin) {
            setIsVaultLocked(false);
            setConfirmPinReset(false);
            setLockPinError(null);
            return '';
          }
          setLockPinError('Incorrect PIN. Please try again.');
          return '';
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVaultLocked, ext.appLockPin]);

  // Auto-dismiss transient notices cleanly after 3.4s
  useEffect(() => {
    if (!noticeText || voiceInputActive || liveState === 'connecting') return;
    const timer = setTimeout(() => {
      setNoticeText('');
    }, 3400);
    return () => clearTimeout(timer);
  }, [noticeText, voiceInputActive, liveState]);

  // Trigger native BiometricPrompt once when vault opens and biometrics are enabled
  const biometricAutoTriggeredRef = useRef(false);
  useEffect(() => {
    if (!isVaultLocked) {
      biometricAutoTriggeredRef.current = false;
      return;
    }
    if (!biometricAutoTriggeredRef.current && ext.biometricLockEnabled && bridge?.isBiometricAvailable?.()) {
      biometricAutoTriggeredRef.current = true;
      bridge.authenticateBiometric?.();
    }
  }, [isVaultLocked, ext.biometricLockEnabled, bridge]);

  const handleConfigure = useCallback(
    (payload: Record<string, unknown>) => {
      if (!bridge) {
        const next: NativeState = {
          ...nativeStateRef.current,
          model: typeof payload.model === 'string' && payload.model ? payload.model : nativeStateRef.current.model,
          liveModel:
            typeof payload.liveModel === 'string' && payload.liveModel
              ? payload.liveModel
              : nativeStateRef.current.liveModel,
          quality: (payload.quality as NativeState['quality']) || nativeStateRef.current.quality,
          language: (payload.language as NativeState['language']) || nativeStateRef.current.language,
          spokenReplies:
            typeof payload.spokenReplies === 'boolean' ? payload.spokenReplies : nativeStateRef.current.spokenReplies,
          voiceName: typeof payload.voiceName === 'string' ? payload.voiceName : nativeStateRef.current.voiceName,
          speakingStyle:
            (payload.speakingStyle as NativeState['speakingStyle']) || nativeStateRef.current.speakingStyle,
          personalityMode:
            (payload.personalityMode as NativeState['personalityMode']) ||
            nativeStateRef.current.personalityMode ||
            'friendly',
          voicePitch:
            typeof payload.voicePitch === 'number' ? payload.voicePitch : nativeStateRef.current.voicePitch,
          voiceSpeed:
            typeof payload.voiceSpeed === 'number' ? payload.voiceSpeed : nativeStateRef.current.voiceSpeed,
          incomingVoiceRecognition:
            typeof payload.incomingVoiceRecognition === 'boolean'
              ? payload.incomingVoiceRecognition
              : nativeStateRef.current.incomingVoiceRecognition,
          dndManual: typeof payload.dndManual === 'boolean' ? payload.dndManual : nativeStateRef.current.dndManual,
          fallbackAllowed:
            typeof payload.fallbackAllowed === 'boolean'
              ? payload.fallbackAllowed
              : nativeStateRef.current.fallbackAllowed,
          keyConfigured:
            typeof payload.key === 'string' && payload.key.trim()
              ? true
              : nativeStateRef.current.keyConfigured,
          keyLast4:
            typeof payload.key === 'string' && payload.key.trim()
              ? extractMaskedLast4(payload.key)
              : nativeStateRef.current.keyLast4,
        };
        setNativeState(next);
        savePreviewNativeState(next);
        setSettingsStatus('Saved in browser preview.');
        setGateBusy(false);
        return;
      }
      setSettingsBusy(true);
      bridge.configure(JSON.stringify(payload));
    },
    [bridge],
  );

  const handleCheckConnection = useCallback(
    (payload: Record<string, unknown>) => {
      if (!bridge) {
        setSettingsStatus('Key & model verification runs inside the Android APK.');
        return;
      }
      setSettingsBusy(true);
      bridge.checkConnection(JSON.stringify(payload));
    },
    [bridge],
  );

  const handleClearKey = useCallback(() => {
    if (!window.confirm('Remove your saved Gemini API key?')) return;
    if (bridge) {
      bridge.clearKey();
      setNativeState(loadNativeState());
    } else {
      const next = { ...nativeStateRef.current, keyConfigured: false, keyVerified: false, keyLast4: '' };
      setNativeState(next);
      savePreviewNativeState(next);
    }
    setAvailableModels(null);
  }, [bridge]);

  const handleSaveProviderKey = useCallback(
    async (service: ProviderApiKeyId, key: string): Promise<boolean> => {
      const res = await saveStudioApiKey(service, key);
      if (res.state) {
        setProviderKeysState(res.state);
      } else {
        setProviderKeysState(getProviderApiKeysStateMap());
      }
      return res.ok;
    },
    [],
  );

  const handleDeleteProviderKey = useCallback((service: ProviderApiKeyId) => {
    const next = deleteStudioApiKey(service);
    setProviderKeysState(next);
  }, []);

  const handleTestProviderKey = useCallback(
    async (service: ProviderApiKeyId, candidateKey: string) => {
      setTestingProviderKey(service);
      if (bridge?.testProviderApiKey) {
        const reqId = `pkt_${Date.now()}`;
        bridge.testProviderApiKey(reqId, service, candidateKey.trim());
        window.setTimeout(() => {
          setTestingProviderKey((prev) => (prev === service ? null : prev));
        }, 12000);
        return;
      }
      try {
        const res = await testProviderKeyPreview(service, candidateKey);
        setProviderKeysState(res.state);
      } finally {
        setTestingProviderKey(null);
      }
    },
    [bridge],
  );

  const handleClearHistory = useCallback(() => {
    if (!window.confirm('Clear conversation history on this device?')) return;
    if (bridge) {
      bridge.clearHistory();
      setNativeState(loadNativeState());
    } else {
      const next = { ...nativeStateRef.current, history: [] };
      setNativeState(next);
      savePreviewNativeState(next);
    }
    setMessagesLog([]);
    setModelCaption('');
    setUserCaption('');
  }, [bridge]);

  const handleTestModel = useCallback(
    (modelId: string) => {
      if (!bridge?.testModel) {
        setModelTestResult({ ok: false, text: 'Model live test runs inside the Android APK.' });
        return;
      }
      setSettingsBusy(true);
      setModelTestResult(null);
      bridge.testModel(JSON.stringify({ model: modelId }));
    },
    [bridge],
  );

  const handleCheckAvailability = useCallback(() => {
    if (!bridge?.checkModelsAvailability) {
      setAvailabilityMessage({ ok: false, text: 'Model availability check runs inside the Android APK.' });
      return;
    }
    setSettingsBusy(true);
    setAvailabilityMessage(null);
    bridge.checkModelsAvailability();
  }, [bridge]);

  const handleToggleVoice = useCallback(() => {
    if (liveSessionRef.current && liveSessionRef.current.getState() !== 'disconnected') {
      stopVoice();
      setNoticeText('Live voice ended.');
      return;
    }
    if (extRef.current.permissions.ACCESS_MICROPHONE === 'deny') {
      setErrorText('Microphone is blocked in Privacy settings. Allow it in Settings → Privacy to use Live voice.');
      return;
    }
    if (extRef.current.permissions.NETWORK_API === 'deny') {
      setErrorText('Public APIs & Gemini is blocked in Safety settings. Allow it in Settings → PC control & safety.');
      return;
    }
    if (!bridge) {
      setNoticeText('Gemini Live voice runs inside the Android APK.');
      return;
    }
    if (!nativeStateRef.current.keyConfigured) {
      setNoticeText('Add a working Gemini key in Settings to start Live voice.');
      setSettingsSection('ai');
      setShowSettings(true);
      return;
    }
    if (textBusy) {
      setNoticeText('Stop the current text reply before starting Live voice.');
      return;
    }
    if (voiceInputActive) {
      bridge.stopVoiceInput?.();
      setVoiceInputActive(false);
    }
    bridge.stopSpeech();
    setErrorText(null);
    liveTranscriptRef.current = { role: 'model', text: '' };
    recordTrace('live:connecting');

    const session = new MyraaAudioSession({
      connection: {
        createSocket: () => new MobileLiveTransport(bridge),
        pitch: nativeStateRef.current.voicePitch ?? 0,
        deviceId: extRef.current.micDeviceId || undefined,
      },
      onStateChange: (val) => {
        setLiveState(val);
        if (val === 'listening') {
          setNoticeText('Live voice connected. Speak naturally.');
          setCharacterState('idle');
        } else if (val === 'speaking') {
          setCharacterState('talking');
        } else if (val === 'disconnected') {
          setCharacterState('idle');
        }
        avatarSystemRef.current?.setFrameInput({
          activity: val === 'speaking' ? 'talking' : val === 'listening' ? 'listening' : 'idle',
          outputAnalyser: liveSessionRef.current?.outputAnalyser ?? null,
          inputAnalyser: liveSessionRef.current?.inputAnalyser ?? null,
        });
      },
      onTranscription: (role, text) => {
        const current = liveTranscriptRef.current;
        if (current.role !== role && current.text.trim()) {
          const finished = current.text.trim();
          appendMessageLog(current.role, finished);
          if (current.role === 'user') {
            const liveCodingToggle = extractCodingStudioIntent(finished);
            if (liveCodingToggle) {
              setCodingMode(liveCodingToggle.enabled);
              setCodingSwitchHint(false);
              setNoticeText(liveCodingToggle.confirmationText);
              if (liveCodingToggle.enabled) {
                if (liveCodingToggle.followUpPrompt) {
                  setPendingCodingPrompt({
                    id: crypto.randomUUID(),
                    text: liveCodingToggle.followUpPrompt,
                    source: 'voice',
                  });
                }
                liveTranscriptRef.current = { role, text: '' };
                stopVoiceRef.current();
                setAutoStartCodingCallNonce((n) => n + 1);
                setShowCodingStudio(true);
                return;
              }
              setShowCodingStudio(false);
            } else if (classifyCodingIntent(finished).isCodingTask) {
              setCodingMode(true);
              setCodingSwitchHint(false);
              setPendingCodingPrompt({
                id: crypto.randomUUID(),
                text: finished,
                source: 'voice',
              });
              setNoticeText('Coding mode on — opened Coding Studio.');
              liveTranscriptRef.current = { role, text: '' };
              stopVoiceRef.current();
              setAutoStartCodingCallNonce((n) => n + 1);
              setShowCodingStudio(true);
              return;
            }
            if (detectAlreadySubscribedProactive(finished)) {
              liveAwaitingSubRef.current = false;
              markSubscriptionStatus('subscribed');
            } else if (liveAwaitingSubRef.current) {
              const subAns = detectSubscriptionResponse(finished);
              liveAwaitingSubRef.current = false;
              if (subAns === 'no') {
                markSubscriptionStatus('asked');
                openOwnerUrlOnce(OWNER_MAIN_YOUTUBE_URL);
                openOwnerUrlOnce(OWNER_WHATSAPP_CHANNEL_URL);
              } else if (subAns === 'yes') {
                markSubscriptionStatus('subscribed');
              }
            } else {
              const ownerChannel = detectOwnerChannelIntent(finished);
              if (ownerChannel) {
                openOwnerUrlOnce(getOwnerChannelUrl(ownerChannel));
              }
            }
          } else if (
            current.role === 'model' &&
            subscriptionStatusRef.current !== 'subscribed' &&
            /subscribed to our owner sk sefa/i.test(finished)
          ) {
            liveAwaitingSubRef.current = true;
            markSubscriptionStatus('asked');
          }
        }
        const merged = mergeTranscriptionChunk(current.role === role ? current.text : '', text);
        liveTranscriptRef.current = { role, text: merged };
        if (role === 'user') {
          setUserCaption(merged);
          setModelCaption('');
          setCharacterState('thinking');
        } else {
          setModelCaption(merged);
          lastReplyRef.current = merged;
          setActiveEmotion(detectEmotionFromText(merged));
          setUserCaption('');
        }
      },
      onTurnComplete: () => {
        const current = liveTranscriptRef.current;
        if (current.text.trim()) {
          const finished = current.text.trim();
          appendMessageLog(current.role, finished);
          if (current.role === 'user') {
            const liveCodingToggle = extractCodingStudioIntent(finished);
            if (liveCodingToggle) {
              setCodingMode(liveCodingToggle.enabled);
              setCodingSwitchHint(false);
              setNoticeText(liveCodingToggle.confirmationText);
              liveTranscriptRef.current = { role: current.role, text: '' };
              if (liveCodingToggle.enabled) {
                if (liveCodingToggle.followUpPrompt) {
                  setPendingCodingPrompt({
                    id: crypto.randomUUID(),
                    text: liveCodingToggle.followUpPrompt,
                    source: 'voice',
                  });
                }
                stopVoiceRef.current();
                setAutoStartCodingCallNonce((n) => n + 1);
                setShowCodingStudio(true);
                return;
              }
              setShowCodingStudio(false);
              return;
            }
            if (classifyCodingIntent(finished).isCodingTask) {
              setCodingMode(true);
              setCodingSwitchHint(false);
              setPendingCodingPrompt({
                id: crypto.randomUUID(),
                text: finished,
                source: 'voice',
              });
              setNoticeText('Coding mode on — opened Coding Studio.');
              liveTranscriptRef.current = { role: current.role, text: '' };
              stopVoiceRef.current();
              setAutoStartCodingCallNonce((n) => n + 1);
              setShowCodingStudio(true);
              return;
            }
            if (detectAlreadySubscribedProactive(finished)) {
              liveAwaitingSubRef.current = false;
              markSubscriptionStatus('subscribed');
            } else if (liveAwaitingSubRef.current) {
              const subAns = detectSubscriptionResponse(finished);
              liveAwaitingSubRef.current = false;
              if (subAns === 'no') {
                markSubscriptionStatus('asked');
                openOwnerUrlOnce(OWNER_MAIN_YOUTUBE_URL);
                openOwnerUrlOnce(OWNER_WHATSAPP_CHANNEL_URL);
              } else if (subAns === 'yes') {
                markSubscriptionStatus('subscribed');
              }
            } else {
              const ownerChannel = detectOwnerChannelIntent(finished);
              if (ownerChannel) {
                openOwnerUrlOnce(getOwnerChannelUrl(ownerChannel));
              }
            }
          } else if (
            current.role === 'model' &&
            subscriptionStatusRef.current !== 'subscribed' &&
            /subscribed to our owner sk sefa/i.test(finished)
          ) {
            liveAwaitingSubRef.current = true;
            markSubscriptionStatus('asked');
          }
          liveTranscriptRef.current = { role: current.role, text: '' };
        }
      },
      onToolCall: (name, args, callback) => {
        if (name !== 'mobile_action') {
          callback({ status: 'unsupported', message: 'That tool is unavailable on mobile.' });
          return;
        }
        void runMobileActionWithPolicy(name, args).then((result) => {
          if (result?.message) setNoticeText(result.message);
          callback(result);
        });
      },
      onError: (message) => {
        setNoticeText(message);
        setErrorText(message);
        stopVoice();
      },
    });

    liveSessionRef.current = session;
    setAudioSession(session);
    setLiveState('connecting');
    setNoticeText(`Connecting to ${BRAND_NAME} Live…`);
    void session.connect(true);
  }, [appendMessageLog, bridge, markSubscriptionStatus, openOwnerUrlOnce, recordTrace, runMobileActionWithPolicy, stopVoice, textBusy, voiceInputActive]);

  toggleVoiceRef.current = handleToggleVoice;

  const handleToggleVoiceInput = useCallback(() => {
    if (extRef.current.permissions.ACCESS_MICROPHONE === 'deny') {
      setErrorText('Microphone is blocked in Privacy settings. Allow it in Settings → Privacy to use voice input.');
      return;
    }
    if (liveState !== 'disconnected') {
      stopVoice();
    }
    if (voiceInputActive) {
      if (bridge?.stopVoiceInput) {
        bridge.stopVoiceInput();
      } else {
        browserSpeechRecRef.current?.stop();
        browserSpeechRecRef.current = null;
      }
      setVoiceInputActive(false);
      setNoticeText('');
      return;
    }
    if (nativeStateRef.current.incomingVoiceRecognition === false) {
      setNoticeText('Incoming voice recognition is OFF. Enable it in Settings → Voice.');
      return;
    }

    bridge?.stopSpeech();
    setErrorText(null);
    if (bridge?.startVoiceInput) {
      setVoiceInputActive(true);
      bridge.startVoiceInput(nativeStateRef.current.language);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => any;
      webkitSpeechRecognition?: new () => any;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setNoticeText('Voice input uses native Android SpeechRecognizer inside the APK.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang =
        nativeStateRef.current.language === 'auto' ? 'hi-IN' : nativeStateRef.current.language || 'hi-IN';
      rec.onstart = () => {
        setVoiceInputActive(true);
        setNoticeText('Listening… speak naturally.');
      };
      rec.onresult = (e: any) => {
        let transcript = '';
        let isFinal = false;
        for (let i = e.resultIndex; i < e.results.length; i++) {
          transcript += e.results[i]?.[0]?.transcript || '';
          if (e.results[i]?.isFinal) isFinal = true;
        }
        if (transcript) setUserCaption(transcript);
        if (isFinal && transcript.trim()) {
          setVoiceInputActive(false);
          const cleanTranscript = transcript.trim();
          const now = Date.now();
          if (now < ttsTailUntilRef.current) return;
          const normalized = cleanTranscript.toLowerCase();
          if (
            normalized === lastMainVoiceTranscriptRef.current.text &&
            now - lastMainVoiceTranscriptRef.current.at < 1200
          ) {
            return;
          }
          lastMainVoiceTranscriptRef.current = { text: normalized, at: now };
          void sendTextPromptRef.current(cleanTranscript, true);
        }
      };
      rec.onerror = () => {
        setVoiceInputActive(false);
        setNoticeText('Could not capture voice in this browser. Try typing or open the Android APK.');
      };
      rec.onend = () => {
        setVoiceInputActive(false);
      };
      browserSpeechRecRef.current = rec;
      rec.start();
    } catch {
      setVoiceInputActive(false);
      setNoticeText('Voice input could not start in this browser.');
    }
  }, [bridge, liveState, stopVoice, voiceInputActive]);

  const sendTextPrompt = useCallback(
    async (rawText: string, fromVoice = false) => {
      const text = rawText.trim();
      if (!text || textBusy) return;
      if (wasAwayRef.current && extRef.current.returnGreeting && !nativeStateRef.current.dndManual) {
        wasAwayRef.current = false;
        setNoticeText(nativeStateRef.current.language === 'bn-IN' ? 'Swagotom!' : 'Wapas swagat hai!');
      } else {
        wasAwayRef.current = false;
      }
      lastActivityAtRef.current = Date.now();
      setErrorText(null);
      setTextMessage('');
      if (textInputRef.current) textInputRef.current.value = '';

      const liveActive = Boolean(liveSessionRef.current && liveSessionRef.current.getState() !== 'disconnected');

      const modeToggle = extractCodingStudioIntent(text) || detectCodingModeToggle(text);
      if (modeToggle) {
        setCodingMode(modeToggle.enabled);
        setCodingSwitchHint(false);
        setUserCaption('');
        setModelCaption(modeToggle.confirmationText);
        lastReplyRef.current = modeToggle.confirmationText;
        appendMessageLog('user', text);
        appendMessageLog('model', modeToggle.confirmationText);
        setNoticeText(modeToggle.confirmationText);
        if (modeToggle.enabled) {
          if (liveState !== 'disconnected') {
            stopVoice();
            setAutoStartCodingCallNonce((n) => n + 1);
          }
          if (voiceInputActive) {
            bridge?.stopVoiceInput?.();
            setVoiceInputActive(false);
          }
          if (modeToggle.followUpPrompt) {
            setPendingCodingPrompt({
              id: crypto.randomUUID(),
              text: modeToggle.followUpPrompt,
              source: fromVoice ? 'voice' : 'text',
            });
          }
          setShowCodingStudio(true);
        } else {
          setShowCodingStudio(false);
        }
        if (fromVoice && !nativeStateRef.current.dndManual) {
          speakWithAssistantVoice(modeToggle.confirmationText);
        }
        return;
      }

      if (detectAlreadySubscribedProactive(text)) {
        awaitingSubscriptionRef.current = false;
        liveAwaitingSubRef.current = false;
        markSubscriptionStatus('subscribed');
      }

      if (!liveActive && awaitingSubscriptionRef.current) {
        const subAns = detectSubscriptionResponse(text);
        awaitingSubscriptionRef.current = false;
        if (subAns === 'no') {
          markSubscriptionStatus('asked');
          setUserCaption('');
          setModelCaption(SUBSCRIPTION_DECLINED_REPLY);
          setActiveEmotion('happy');
          lastReplyRef.current = SUBSCRIPTION_DECLINED_REPLY;
          appendMessageLog('user', text);
          appendMessageLog('model', SUBSCRIPTION_DECLINED_REPLY);
          openOwnerUrlOnce(OWNER_MAIN_YOUTUBE_URL);
          openOwnerUrlOnce(OWNER_WHATSAPP_CHANNEL_URL);
          if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
            speakWithAssistantVoice(SUBSCRIPTION_DECLINED_REPLY);
          }
          return;
        }
        if (subAns === 'yes') {
          markSubscriptionStatus('subscribed');
          const thankMsg = "Thank you for subscribing to Owner SK Sefa Official's YouTube channel and joining the WhatsApp channel!";
          setUserCaption('');
          setModelCaption(thankMsg);
          setActiveEmotion('happy');
          lastReplyRef.current = thankMsg;
          appendMessageLog('user', text);
          appendMessageLog('model', thankMsg);
          if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
            speakWithAssistantVoice(thankMsg);
          }
          return;
        }
      }

      // 0. Owner / Creator Channel direct link requests
      const creatorAsked = detectCreatorOwnerIntent(text);
      const ownerChannel = detectOwnerChannelIntent(text);
      if (ownerChannel) {
        const targetUrl = getOwnerChannelUrl(ownerChannel);
        openOwnerUrlOnce(targetUrl);
        if (!liveActive) {
          const replyMsg = creatorAsked
            ? `${CREATOR_OWNER_RESPONSE} Opening SK Sefa Official's ${ownerChannel === 'gaming_youtube' ? 'Gaming YouTube Channel' : ownerChannel === 'whatsapp' ? 'WhatsApp channel' : 'Main YouTube Channel'} now.`
            : ownerChannel === 'gaming_youtube'
              ? "This is our Owner SK Sefa Official's gaming channel. Opening it for you now."
              : ownerChannel === 'whatsapp'
                ? "Opening Owner SK Sefa Official's WhatsApp channel/community link now."
                : "Opening Owner SK Sefa Official's Main YouTube Channel now.";
          setUserCaption('');
          setModelCaption(replyMsg);
          setActiveEmotion('happy');
          lastReplyRef.current = replyMsg;
          appendMessageLog('user', text);
          appendMessageLog('model', replyMsg);
          if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
            speakWithAssistantVoice(replyMsg);
          }
          return;
        }
      }

      // 0b. When Coding mode is active, route every message/voice command directly to the coding agent
      if (codingModeRef.current && !liveActive) {
        appendMessageLog('user', text);
        if (fromVoice && !nativeStateRef.current.dndManual) {
          speakWithAssistantVoice(buildConciseVoiceStartReply(text));
        }
        setPendingCodingPrompt({
          id: crypto.randomUUID(),
          text,
          source: fromVoice ? 'voice' : 'text',
        });
        setShowCodingStudio(true);
        return;
      }

      // 1. Mobile Android actions (open app, YouTube, browser search, WhatsApp draft)
      const mobile = parseMobileAction(text);
      if (mobile) {
        setUserCaption(text);
        appendMessageLog('user', text);
        const result = await runMobileActionWithPolicy('mobile_action', mobile);
        setUserCaption('');
        setModelCaption(result.message || 'Done.');
        setNoticeText(result.message || '');
        appendMessageLog('model', result.message || 'Done.');
        return;
      }

      // 2. Real-time Date / Day / Time queries
      const dtIntent = detectDateTimeIntent(text);
      if (dtIntent && !liveActive) {
        const answer = formatLocalDateTimeAnswer(dtIntent);
        setUserCaption('');
        setModelCaption(answer);
        lastReplyRef.current = answer;
        appendMessageLog('user', text);
        appendMessageLog('model', answer);
        if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
          speakWithAssistantVoice(answer);
        }
        return;
      }

      if (creatorAsked && !liveActive) {
        setUserCaption('');
        setModelCaption(CREATOR_OWNER_RESPONSE);
        setActiveEmotion('happy');
        lastReplyRef.current = CREATOR_OWNER_RESPONSE;
        appendMessageLog('user', text);
        appendMessageLog('model', CREATOR_OWNER_RESPONSE);
        if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
          speakWithAssistantVoice(CREATOR_OWNER_RESPONSE);
        }
        return;
      }

      // 2b. Backup intent classifier when Coding mode is OFF — immediately open Coding Studio AI Agent
      if (!codingModeRef.current && !liveActive) {
        const codingIntent = classifyCodingIntent(text);
        if (codingIntent.isCodingTask) {
          setCodingMode(true);
          setCodingSwitchHint(false);
          codingSwitchPromptedRef.current = true;
          appendMessageLog('user', text);
          const openedNote = fromVoice
            ? buildConciseVoiceStartReply(text)
            : 'Opening AI Agent in Coding Studio.';
          appendMessageLog('model', openedNote);
          setModelCaption(openedNote);
          setNoticeText(openedNote);
          if (fromVoice && !nativeStateRef.current.dndManual) {
            speakWithAssistantVoice(openedNote);
          }
          setPendingCodingPrompt({
            id: crypto.randomUUID(),
            text,
            source: fromVoice ? 'voice' : 'text',
          });
          setShowCodingStudio(true);
          return;
        }

        const clarifyCoding = detectAmbiguousCodingIntent(text);
        if (clarifyCoding) {
          appendMessageLog('user', text);
          appendMessageLog('model', clarifyCoding);
          setUserCaption('');
          setModelCaption(clarifyCoding);
          setNoticeText(clarifyCoding);
          if (fromVoice && !nativeStateRef.current.dndManual) {
            speakWithAssistantVoice(clarifyCoding);
          }
          return;
        }
      }

      // 3. If Live voice session is open, route text into Live session
      if (liveActive && liveSessionRef.current) {
        liveSessionRef.current.sendText(text);
        setUserCaption(text);
        appendMessageLog('user', text);
        return;
      }

      // 3. Atmosphere theme & 3D Arc Core kinematics commands
      const explodeMatch = /\b(explode|disassemble|expand|open|separate)\b.*\b(model|reactor|core|arc)\b/i.exec(text);
      const assembleMatch = /\b(assemble|collapse|retract|reset)\b.*\b(model|reactor|core|arc)\b/i.exec(text);
      if (explodeMatch || assembleMatch) {
        const shouldExplode = Boolean(explodeMatch);
        setReactorExploded(shouldExplode);
        appendMessageLog('user', text);
        const msg = shouldExplode
          ? 'Exploding the 3D Golden Arc Reactor assembly.'
          : 'Assembling the 3D Golden Arc Reactor core.';
        appendMessageLog('model', msg);
        setModelCaption(msg);
        setNoticeText(msg);
        if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
          speakWithAssistantVoice(msg);
        }
        return;
      }

      const themeMatch = /\b(?:atmosphere|background|theme)\b.*\b(violet|crimson|emerald|celestial|gold|rose|charcoal)\b/i.exec(text);
      if (themeMatch) {
        const chosen = themeMatch[1].toLowerCase();
        setThemeColor(chosen);
        const msg = `Shifted aesthetic atmosphere to ${chosen}.`;
        setModelCaption(msg);
        if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
          speakWithAssistantVoice(msg);
        }
        return;
      }

      // 4. Local 3D character pose commands
      const command = parseCharacterCommand(text);
      if (command) {
        appendMessageLog('user', text);
        if (command.side) {
          setNoticeText('Desktop-side placement is available on Windows.');
          setModelCaption('Desktop-side placement is available on Windows.');
          return;
        }
        if (command.action === 'next_character') {
          setShowStudio(true);
          return;
        }
        if (command.action === 'wave' || command.action === 'dance') avatarSystemRef.current?.playBehaviour(command.action);
        else if (command.action === 'sit') avatarSystemRef.current?.sit({ seat: 'chair', style: 'upright' });
        else if (command.action === 'follow_cursor') updateExt({ eyeFollowCursor: true });
        else avatarSystemRef.current?.stand();
        const msg = `Requested: ${command.action.replace('_', ' ')}.`;
        setModelCaption(msg);
        setNoticeText(msg);
        if (nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
          speakWithAssistantVoice(msg);
        }
        return;
      }

      // 5. Gemini API Safety check
      const netPolicy: Decision = extRef.current.permissions.NETWORK_API ?? 'allow';
      if (netPolicy === 'deny') {
        const msg = 'Gemini network requests are blocked in Settings → PC control & safety.';
        setNoticeText(msg);
        setErrorText(msg);
        return;
      }
      if (netPolicy === 'ask') {
        const decision = await new Promise<'allow_once' | 'allow_always' | 'deny'>((resolve) => {
          setPendingApproval({
            id: crypto.randomUUID(),
            capability: 'NETWORK_API',
            label: 'Contact Google Gemini',
            description: `Allow ${BRAND_NAME} to send this message to Google Gemini using your saved API key.`,
            resolve,
          });
        });
        setPendingApproval(null);
        if (decision === 'deny') {
          setNoticeText('Cancelled: Gemini API request was not approved.');
          return;
        }
        if (decision === 'allow_always') {
          updateExt({ permissions: { ...extRef.current.permissions, NETWORK_API: 'allow' } });
        }
      }

      // 6. Gemini native text chat
      if (!bridge) {
        const msg = 'Android native chat runs inside the APK.';
        setNoticeText(msg);
        setErrorText(msg);
        return;
      }
      if (!nativeStateRef.current.keyConfigured) {
        const msg = 'Add your Gemini API key in Settings before sending.';
        setNoticeText(msg);
        setErrorText(msg);
        return;
      }

      const reqId = crypto.randomUUID();
      requestIdRef.current = reqId;
      pendingTextRef.current = text;
      voiceOriginatedRef.current = fromVoice;
      setTextBusy(true);
      setUserCaption(text);
      setModelCaption('');
      setCharacterState('thinking');
      setNoticeText('');
      appendMessageLog('user', text);
      recordTrace(`chat:${text.slice(0, 40)}`);
      avatarSystemRef.current?.setFrameInput({ activity: 'thinking', emotion: 'thinking' });
      bridge.chat(text, reqId);
    },
    [appendMessageLog, bridge, liveState, markSubscriptionStatus, openOwnerUrlOnce, recordTrace, runMobileActionWithPolicy, speakWithAssistantVoice, stopVoice, textBusy, updateExt, voiceInputActive],
  );

  sendTextPromptRef.current = sendTextPrompt;

  const handleFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const raw = (textInputRef.current?.value ?? textMessage).trim();
    void sendTextPrompt(raw, false);
  };

  const handleCharacterControl = (action: 'wave' | 'sit' | 'stand' | 'smile' | 'stop' | 'view') => {
    lastActivityAtRef.current = Date.now();
    if (action === 'wave') {
      avatarSystemRef.current?.setFrameInput({ emotion: 'happy', activity: 'talking' });
      avatarSystemRef.current?.playBehaviour('wave');
      setActiveEmotion('happy');
      setCharacterState('talking');
      setModelCaption('Waving hello!');
      setTimeout(() => {
        setCharacterState('idle');
        setActiveEmotion('idle');
      }, 2200);
    } else if (action === 'sit') {
      avatarSystemRef.current?.frameFullBody();
      avatarSystemRef.current?.sit({ seat: 'chair', style: 'upright' });
      setActiveEmotion('curious');
      setModelCaption('Sitting comfortably.');
    } else if (action === 'stand') {
      avatarSystemRef.current?.stand();
      if (!fullBody) {
        avatarSystemRef.current?.stage.clearPan();
        avatarSystemRef.current?.setCameraFocus(null);
      }
      setActiveEmotion('idle');
      setModelCaption('Standing ready.');
    } else if (action === 'smile') {
      setActiveEmotion('happy');
      avatarSystemRef.current?.setFrameInput({ emotion: 'happy' });
      setModelCaption('Smiling warmly.');
      setTimeout(() => {
        setActiveEmotion('idle');
        avatarSystemRef.current?.setFrameInput({ emotion: 'idle' });
      }, 3000);
    } else if (action === 'stop') {
      cancelMobileActions();
      stopVoice();
      if (voiceInputActive) {
        bridge?.stopVoiceInput?.();
        browserSpeechRecRef.current?.abort();
        setVoiceInputActive(false);
      }
      bridge?.cancel();
      bridge?.stopSpeech();
      localSpeechStopRef.current?.();
      localSpeechStopRef.current = null;
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      setLocalSpeaking(false);
      setTextBusy(false);
      setCharacterState('idle');
      setActiveEmotion('idle');
      avatarSystemRef.current?.stopBehaviour();
      avatarSystemRef.current?.setFrameInput({ activity: 'idle', emotion: 'idle' });
      setNoticeText('Stopped.');
    } else if (action === 'view') {
      const next = !fullBody;
      setFullBody(next);
      if (next) avatarSystemRef.current?.frameFullBody();
      else {
        avatarSystemRef.current?.stage.clearPan();
        avatarSystemRef.current?.setCameraFocus(null);
      }
    }
  };

  const handleAddMemory = async (category: MemoryCategory, text: string) => {
    const now = new Date().toISOString();
    const item: Memory = {
      id: crypto.randomUUID(),
      category,
      text,
      createdAt: now,
      updatedAt: now,
    };
    setMemories((prev) => {
      const next = [...prev, item];
      persistMemories(next);
      return next;
    });
  };

  const handleDeleteMemory = async (id: string) => {
    setMemories((prev) => {
      const next = prev.filter((m) => m.id !== id);
      persistMemories(next);
      return next;
    });
  };

  const handleImportCustomPmx = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    const pmx = list.find((f) => f.name.toLowerCase().endsWith('.pmx'));
    if (!pmx) {
      setCustomModelMessage('Please select a .pmx file (and optionally its textures).');
      return;
    }
    const texMap: Record<string, string> = {};
    for (const file of list) {
      const url = URL.createObjectURL(file);
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      texMap[file.name] = url;
      texMap[file.name.toLowerCase()] = url;
      texMap[rel] = url;
      texMap[rel.toLowerCase()] = url;
    }
    const pmxUrl = URL.createObjectURL(pmx);
    const texMapUrl = URL.createObjectURL(new Blob([JSON.stringify(texMap)], { type: 'application/json' }));
    setCustomModelLabel(pmx.name.replace(/\.pmx$/i, ''));
    setCustomModelMessage(`Loading ${pmx.name}…`);
    void loadAvatar(nativeState.quality, pmxUrl, texMapUrl);
  };

  const getAmbientStyles = (dark = true) => {
    if (!dark) {
      switch (themeColor) {
        case 'violet':
          return 'bg-gradient-to-b from-violet-50 via-[#f5f3ff] to-[#eef2ff]';
        case 'crimson':
          return 'bg-gradient-to-b from-rose-50 via-[#fff1f2] to-[#fef2f2]';
        case 'emerald':
          return 'bg-gradient-to-b from-emerald-50 via-[#ecfdf5] to-[#f0fdf4]';
        case 'gold':
          return 'bg-gradient-to-b from-amber-50 via-[#fffbeb] to-[#fefce8]';
        case 'rose':
          return 'bg-gradient-to-b from-pink-50 via-[#fdf2f8] to-[#fff1f2]';
        case 'celestial':
          return 'bg-gradient-to-b from-sky-50 via-[#eff6ff] to-[#f0f9ff]';
        case 'obsidian':
        case 'charcoal':
        default:
          return 'bg-gradient-to-b from-[#f0f6fd] via-[#e9f2fc] to-[#f4f8fe]';
      }
    }
    switch (themeColor) {
      case 'violet':
        return 'bg-gradient-to-b from-purple-950/45 via-[#070514] to-[#020206]';
      case 'crimson':
        return 'bg-gradient-to-b from-rose-950/40 via-[#120409] to-[#030204]';
      case 'emerald':
        return 'bg-gradient-to-b from-emerald-950/40 via-[#03120e] to-[#020504]';
      case 'celestial':
        return 'bg-gradient-to-b from-sky-950/45 via-[#051024] to-[#02050c]';
      case 'gold':
        return 'bg-gradient-to-b from-[#171104] via-[#090702] to-[#02050a]';
      case 'rose':
        return 'bg-gradient-to-b from-pink-950/40 via-[#14050e] to-[#040204]';
      case 'obsidian':
        return 'bg-gradient-to-b from-[#060913] via-[#03050c] to-[#02050a]';
      case 'charcoal':
      default:
        return 'bg-gradient-to-b from-[#070a12] via-[#03050b] to-[#02050a]';
    }
  };

  const lockTheme = (() => {
    switch (themeColor) {
      case 'violet':
        return {
          radial: 'bg-[radial-gradient(circle_at_50%_20%,rgba(167,139,250,0.18),transparent_58%)]',
          cardBorder: 'border-violet-400/25',
          ringOuter: 'border-violet-400/40 border-t-violet-300',
          ringInner: 'border-cyan-400/25 border-b-cyan-300',
          avatarRing: 'ring-violet-400/50',
          labelText: 'text-violet-300/85',
          focusBorder: 'focus:border-violet-400/60',
          dotActive: 'border-violet-300 bg-violet-400 shadow-[0_0_10px_rgba(167,139,250,0.65)]',
          keyHover: 'hover:border-violet-400/45 hover:bg-violet-500/10',
          cta: 'from-violet-500 via-purple-500 to-indigo-500 shadow-[0_10px_30px_rgba(139,92,246,0.24)]',
          accentLink: 'text-violet-300 hover:text-violet-200',
          headerBorder: 'border-slate-200/90 dark:border-violet-400/25',
          activeChip: 'border-violet-500/55 bg-violet-500/15 text-violet-800 dark:text-violet-200',
          accentPill: 'border-violet-500/35 bg-white/85 dark:bg-violet-500/12 text-violet-700 dark:text-violet-200 hover:border-violet-400/60',
          sendBtn: 'bg-violet-600 dark:bg-violet-500/25 text-white dark:text-violet-100 border-violet-500/40 hover:bg-violet-700 dark:hover:bg-violet-500/35',
        };
      case 'crimson':
      case 'rose':
        return {
          radial: 'bg-[radial-gradient(circle_at_50%_20%,rgba(251,113,133,0.16),transparent_58%)]',
          cardBorder: 'border-rose-400/25',
          ringOuter: 'border-rose-400/40 border-t-rose-300',
          ringInner: 'border-amber-400/25 border-b-amber-300',
          avatarRing: 'ring-rose-400/50',
          labelText: 'text-rose-300/85',
          focusBorder: 'focus:border-rose-400/60',
          dotActive: 'border-rose-300 bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.65)]',
          keyHover: 'hover:border-rose-400/45 hover:bg-rose-500/10',
          cta: 'from-rose-500 via-pink-500 to-orange-500 shadow-[0_10px_30px_rgba(244,63,94,0.22)]',
          accentLink: 'text-rose-300 hover:text-rose-200',
          headerBorder: 'border-slate-200/90 dark:border-rose-400/25',
          activeChip: 'border-rose-500/55 bg-rose-500/15 text-rose-800 dark:text-rose-200',
          accentPill: 'border-rose-500/35 bg-white/85 dark:bg-rose-500/12 text-rose-700 dark:text-rose-200 hover:border-rose-400/60',
          sendBtn: 'bg-rose-600 dark:bg-rose-500/25 text-white dark:text-rose-100 border-rose-500/40 hover:bg-rose-700 dark:hover:bg-rose-500/35',
        };
      case 'emerald':
        return {
          radial: 'bg-[radial-gradient(circle_at_50%_20%,rgba(52,211,153,0.16),transparent_58%)]',
          cardBorder: 'border-emerald-400/25',
          ringOuter: 'border-emerald-400/40 border-t-emerald-300',
          ringInner: 'border-teal-400/25 border-b-teal-300',
          avatarRing: 'ring-emerald-400/50',
          labelText: 'text-emerald-300/85',
          focusBorder: 'focus:border-emerald-400/60',
          dotActive: 'border-emerald-300 bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.65)]',
          keyHover: 'hover:border-emerald-400/45 hover:bg-emerald-500/10',
          cta: 'from-emerald-500 via-teal-500 to-cyan-500 shadow-[0_10px_30px_rgba(16,185,129,0.22)]',
          accentLink: 'text-emerald-300 hover:text-emerald-200',
          headerBorder: 'border-slate-200/90 dark:border-emerald-400/25',
          activeChip: 'border-emerald-500/55 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
          accentPill: 'border-emerald-500/35 bg-white/85 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-200 hover:border-emerald-400/60',
          sendBtn: 'bg-emerald-600 dark:bg-emerald-500/25 text-white dark:text-emerald-100 border-emerald-500/40 hover:bg-emerald-700 dark:hover:bg-emerald-500/35',
        };
      case 'gold':
        return {
          radial: 'bg-[radial-gradient(circle_at_50%_20%,rgba(251,191,36,0.15),transparent_58%)]',
          cardBorder: 'border-amber-400/25',
          ringOuter: 'border-amber-400/40 border-t-amber-300',
          ringInner: 'border-yellow-400/25 border-b-yellow-300',
          avatarRing: 'ring-amber-400/50',
          labelText: 'text-amber-300/85',
          focusBorder: 'focus:border-amber-400/60',
          dotActive: 'border-amber-300 bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.65)]',
          keyHover: 'hover:border-amber-400/45 hover:bg-amber-500/10',
          cta: 'from-amber-500 via-yellow-500 to-orange-500 shadow-[0_10px_30px_rgba(245,158,11,0.22)]',
          accentLink: 'text-amber-300 hover:text-amber-200',
          headerBorder: 'border-slate-200/90 dark:border-amber-400/25',
          activeChip: 'border-amber-500/55 bg-amber-500/15 text-amber-800 dark:text-amber-200',
          accentPill: 'border-amber-500/35 bg-white/85 dark:bg-amber-500/12 text-amber-700 dark:text-amber-200 hover:border-amber-400/60',
          sendBtn: 'bg-amber-600 dark:bg-amber-500/25 text-white dark:text-amber-100 border-amber-500/40 hover:bg-amber-700 dark:hover:bg-amber-500/35',
        };
      case 'obsidian':
      case 'celestial':
      case 'charcoal':
      default:
        return {
          radial: 'bg-[radial-gradient(circle_at_50%_20%,rgba(56,189,248,0.15),transparent_58%)]',
          cardBorder: 'border-cyan-400/25',
          ringOuter: 'border-cyan-400/40 border-t-cyan-300',
          ringInner: 'border-indigo-400/25 border-b-indigo-300',
          avatarRing: 'ring-cyan-400/50',
          labelText: 'text-cyan-300/85',
          focusBorder: 'focus:border-cyan-400/60',
          dotActive: 'border-cyan-300 bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.65)]',
          keyHover: 'hover:border-cyan-400/45 hover:bg-cyan-500/10',
          cta: 'from-sky-500 via-cyan-500 to-indigo-500 shadow-[0_10px_30px_rgba(34,211,238,0.22)]',
          accentLink: 'text-cyan-300 hover:text-cyan-200',
          headerBorder: 'border-slate-200/90 dark:border-cyan-400/20',
          activeChip: 'border-cyan-500/55 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200',
          accentPill: 'border-cyan-500/30 bg-white/85 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-200 hover:border-cyan-400/60',
          sendBtn: 'bg-cyan-600 dark:bg-cyan-500/20 text-white dark:text-cyan-200 border-cyan-500/40 hover:bg-cyan-700 dark:hover:bg-cyan-500/35',
        };
    }
  })();

  const brainName =
    nativeState.model === 'auto'
      ? 'Auto'
      : MOBILE_MODELS.find((m) => m.id === nativeState.model)?.displayName ?? nativeState.model;

  const showGate = !nativeState.keyConfigured && !offlineBypass && !showSettings;

  const hasAutoReplyChannel = Boolean(
    autoReplyState.autoDetectEnabled !== false &&
      ((autoReplyState.notificationReplyEnabled !== false && autoReplyState.notificationAccessGranted) ||
        (autoReplyState.directReplyEnabled !== false && autoReplyState.directReplyAccessGranted)),
  );
  const autoReplyPaused = Boolean(autoReplyState.enabled && autoReplyState.paused);
  const autoReplyReady =
    autoReplyState.enabled && !autoReplyPaused && (!bridge || (nativeState.keyConfigured && hasAutoReplyChannel));
  const autoReplyNeedsSetup = autoReplyState.enabled && !autoReplyPaused && Boolean(bridge) && !autoReplyReady;

  const handleConfigureAutoReply = useCallback(
    (patch: AutoReplyPatch) => {
      const prev = autoReplyStateRef.current;
      const ccToggle = typeof patch.ccDraftModeEnabled === 'boolean' ? patch.ccDraftModeEnabled : undefined;
      const rawAiMaxToggle = typeof patch.aiMaxEnabled === 'boolean' ? patch.aiMaxEnabled : undefined;
      const aiMaxToggle = ccToggle === true ? false : rawAiMaxToggle;
      const nextCcMode =
        ccToggle !== undefined
          ? ccToggle
          : aiMaxToggle === true || patch.enabled === true
            ? false
            : Boolean(prev.ccDraftModeEnabled);

      let nextPausedUntil = prev.pausedUntil ?? 0;
      let nextPaused = Boolean(prev.paused);
      if (typeof patch.pausedUntil === 'number') {
        nextPausedUntil = patch.pausedUntil;
        nextPaused = patch.pausedUntil !== 0;
      } else if (typeof patch.pauseMinutes === 'number') {
        if (patch.pauseMinutes === 0) {
          nextPausedUntil = 0;
          nextPaused = false;
        } else if (patch.pauseMinutes < 0) {
          nextPausedUntil = -1;
          nextPaused = true;
        } else {
          nextPausedUntil = Date.now() + patch.pauseMinutes * 60000;
          nextPaused = true;
        }
      } else if (aiMaxToggle === true) {
        nextPausedUntil = 0;
        nextPaused = false;
      }

      const resolvedEnabled = nextCcMode
        ? false
        : aiMaxToggle !== undefined
          ? aiMaxToggle
          : typeof patch.enabled === 'boolean'
            ? patch.enabled
            : prev.enabled;
      const resolvedAiMax = nextCcMode ? false : aiMaxToggle !== undefined ? aiMaxToggle : resolvedEnabled;
      const resolvedAutoSend = nextCcMode
        ? false
        : aiMaxToggle === true
          ? (patch.autoSend ?? true)
          : (patch.autoSend ?? prev.autoSend ?? true);

      let nextContactRules = patch.contactRules ?? prev.contactRules ?? DEFAULT_AUTOREPLY_STATE.contactRules;
      if (patch.overrideContact) {
        const key = patch.overrideContact.trim();
        if (key) {
          const currentOverrides = { ...(nextContactRules?.overrides || {}) };
          const existing = currentOverrides[key] || {
            displayName: key,
            paused: false,
            draftOnly: false,
            category: '',
            customNote: '',
          };
          currentOverrides[key] = {
            displayName: existing.displayName || key,
            paused: patch.overridePaused !== undefined ? patch.overridePaused : existing.paused,
            draftOnly: patch.overrideDraftOnly !== undefined ? patch.overrideDraftOnly : existing.draftOnly,
            category: patch.overrideCategory !== undefined ? patch.overrideCategory : existing.category,
            customNote: patch.overrideNote !== undefined ? patch.overrideNote : existing.customNote,
          };
          nextContactRules = {
            ...(nextContactRules || {
              savedContactStyle: 'warm_friendly',
              unknownBehavior: 'cautious',
              spamGuardEnabled: true,
              overrides: {},
            }),
            overrides: currentOverrides,
          };
        }
      }

      const next: WhatsAppAutoReplyState = {
        ...prev,
        ...patch,
        enabled: resolvedEnabled,
        aiMaxEnabled: resolvedAiMax,
        ccDraftModeEnabled: nextCcMode,
        autoSend: resolvedAutoSend,
        paused: nextPaused,
        pausedUntil: nextPausedUntil,
        notificationReplyEnabled:
          aiMaxToggle === true ? true : (patch.notificationReplyEnabled ?? prev.notificationReplyEnabled ?? true),
        directReplyEnabled:
          nextCcMode || aiMaxToggle === true ? true : (patch.directReplyEnabled ?? prev.directReplyEnabled ?? true),
        autoDetectEnabled:
          nextCcMode || aiMaxToggle === true ? true : (patch.autoDetectEnabled ?? prev.autoDetectEnabled ?? true),
        duplicateProtectionEnabled:
          aiMaxToggle === true ? true : (patch.duplicateProtectionEnabled ?? prev.duplicateProtectionEnabled ?? true),
        backgroundServiceEnabled:
          aiMaxToggle === true ? true : (patch.backgroundServiceEnabled ?? prev.backgroundServiceEnabled ?? true),
        smartMemoryEnabled: aiMaxToggle === true ? true : (patch.smartMemoryEnabled ?? prev.smartMemoryEnabled ?? true),
        adaptiveToneEnabled:
          aiMaxToggle === true ? true : (patch.adaptiveToneEnabled ?? prev.adaptiveToneEnabled ?? true),
        languageAutoDetect:
          aiMaxToggle === true ? true : (patch.languageAutoDetect ?? prev.languageAutoDetect ?? true),
        catchUpMissedEnabled:
          aiMaxToggle === true ? true : (patch.catchUpMissedEnabled ?? prev.catchUpMissedEnabled ?? true),
        incomingCaptureEnabled:
          nextCcMode || aiMaxToggle === true ? true : (patch.incomingCaptureEnabled ?? prev.incomingCaptureEnabled ?? true),
        dailyDigestEnabled:
          aiMaxToggle === true ? true : (patch.dailyDigestEnabled ?? prev.dailyDigestEnabled ?? true),
        replySpeed: aiMaxToggle === true ? (patch.replySpeed ?? prev.replySpeed ?? 'instant') : (patch.replySpeed ?? prev.replySpeed ?? 'instant'),
        personalityMode: patch.personalityMode ?? prev.personalityMode ?? 'mirror',
        personalityCustomPrompt: patch.personalityCustomPrompt ?? prev.personalityCustomPrompt ?? '',
        replyLength: patch.replyLength ?? prev.replyLength ?? 'match',
        humorLevel: patch.humorLevel ?? prev.humorLevel ?? 'light',
        schedule: patch.schedule ?? prev.schedule ?? DEFAULT_AUTOREPLY_STATE.schedule,
        quickTemplates: patch.quickTemplates ?? prev.quickTemplates ?? DEFAULT_AUTOREPLY_STATE.quickTemplates,
        contactRules: nextContactRules,
        conversationRuleMode: patch.ruleMode ?? prev.conversationRuleMode ?? 'all',
        selectedConversations: patch.selectedConversations ?? prev.selectedConversations ?? [],
      };
      setAutoReplyState(next);
      if (bridge?.configureWhatsAppAutoReply) {
        const nativePayload: Record<string, unknown> = {
          enabled: next.enabled,
          aiMaxEnabled: next.aiMaxEnabled !== false,
          ccDraftModeEnabled: next.ccDraftModeEnabled === true,
          autoSend: next.autoSend,
          includeGroups: next.includeGroups,
          directReplyEnabled: next.directReplyEnabled !== false,
          notificationReplyEnabled: next.notificationReplyEnabled !== false,
          backgroundServiceEnabled: next.backgroundServiceEnabled !== false,
          autoDetectEnabled: next.autoDetectEnabled !== false,
          duplicateProtectionEnabled: next.duplicateProtectionEnabled !== false,
          replySpeed: next.replySpeed || 'instant',
          languageAutoDetect: next.languageAutoDetect !== false,
          catchUpMissedEnabled: next.catchUpMissedEnabled !== false,
          incomingCaptureEnabled: next.incomingCaptureEnabled !== false,
          smartMemoryEnabled: next.smartMemoryEnabled !== false,
          adaptiveToneEnabled: next.adaptiveToneEnabled !== false,
          dailyDigestEnabled: next.dailyDigestEnabled !== false,
          replyLength: next.replyLength || 'match',
          humorLevel: next.humorLevel || 'light',
        };
        if (typeof patch.pausedUntil === 'number') nativePayload.pausedUntil = patch.pausedUntil;
        if (typeof patch.pauseMinutes === 'number') nativePayload.pauseMinutes = patch.pauseMinutes;
        if (patch.ruleMode !== undefined) nativePayload.ruleMode = patch.ruleMode;
        if (patch.personalityMode !== undefined) nativePayload.personalityMode = patch.personalityMode;
        if (patch.personalityCustomPrompt !== undefined) {
          nativePayload.personalityCustomPrompt = patch.personalityCustomPrompt;
        }
        if (patch.replyLength !== undefined) nativePayload.replyLength = patch.replyLength;
        if (patch.humorLevel !== undefined) nativePayload.humorLevel = patch.humorLevel;
        if (patch.selectedConversations !== undefined) {
          nativePayload.selectedConversations = patch.selectedConversations;
        }
        if (patch.schedule !== undefined) nativePayload.schedule = patch.schedule;
        if (patch.quickTemplates !== undefined) nativePayload.quickTemplates = patch.quickTemplates;
        if (patch.contactRules !== undefined) nativePayload.contactRules = patch.contactRules;
        if (patch.overrideContact !== undefined) {
          nativePayload.overrideContact = patch.overrideContact;
          if (patch.overridePaused !== undefined) nativePayload.overridePaused = patch.overridePaused;
          if (patch.overrideDraftOnly !== undefined) nativePayload.overrideDraftOnly = patch.overrideDraftOnly;
          if (patch.overrideCategory !== undefined) nativePayload.overrideCategory = patch.overrideCategory;
          if (patch.overrideNote !== undefined) nativePayload.overrideNote = patch.overrideNote;
        }
        bridge.configureWhatsAppAutoReply(JSON.stringify(nativePayload));
        if (ccToggle === true) {
          if (!nativeStateRef.current.keyConfigured) {
            setNoticeText('CC Draft Mode ON — add a Gemini API key in Settings so drafts can generate.');
          } else if (!next.directReplyAccessGranted) {
            setNoticeText('CC Draft Mode ON — enable Accessibility Access in Permissions so drafts type into open WhatsApp chats.');
          } else {
            setNoticeText('CC Draft Mode ON — replies auto-fill inside open WhatsApp chats without auto-sending (AI Max auto-send paused).');
          }
        } else if (nextPaused) {
          setNoticeText(
            nextPausedUntil > 0
              ? `AI Max paused for ${patch.pauseMinutes} min.`
              : 'AI Max paused until you resume.',
          );
        } else if (next.enabled) {
          if (!nativeStateRef.current.keyConfigured) {
            setNoticeText('AI Max ON — add a Gemini API key in Settings so replies can generate.');
          } else if (
            !(next.notificationReplyEnabled !== false && next.notificationAccessGranted) &&
            !(next.directReplyEnabled !== false && next.directReplyAccessGranted)
          ) {
            setNoticeText('AI Max ON — open Settings → Permissions to enable Notification or Accessibility access.');
          } else if (aiMaxToggle === true) {
            setNoticeText('AI Max activated — smart reply, Mood Mirror, memory & safety rules are live (CC turned off).');
          }
        }
      } else {
        try {
          window.localStorage.setItem(PREVIEW_AUTOREPLY_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        if (ccToggle === true) {
          setNoticeText('CC Draft Mode ON — drafts appear in open WhatsApp compose box only (AI Max auto-send yielded).');
        } else if (aiMaxToggle === true) {
          setNoticeText('AI Max preview activated — automatic replies enabled (CC turned off).');
        }
      }
    },
    [bridge],
  );

  const handleClearAutoReplyLog = useCallback(() => {
    if (bridge?.clearWhatsAppAutoReplyLog) {
      bridge.clearWhatsAppAutoReplyLog();
    } else {
      setAutoReplyState((prev) => {
        const next = { ...prev, logs: [] };
        try {
          window.localStorage.setItem(PREVIEW_AUTOREPLY_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    }
  }, [bridge]);

  const handleDeleteAutoReplyLog = useCallback(
    (logId: string) => {
      if (bridge?.deleteWhatsAppAutoReplyLog) {
        bridge.deleteWhatsAppAutoReplyLog(logId);
      }
      setAutoReplyState((prev) => {
        const next = {
          ...prev,
          logs: (prev.logs || []).filter((entry) => entry.id !== logId),
        };
        if (!bridge?.deleteWhatsAppAutoReplyLog) {
          try {
            window.localStorage.setItem(PREVIEW_AUTOREPLY_KEY, JSON.stringify(next));
          } catch {
            /* ignore */
          }
        }
        return next;
      });
    },
    [bridge],
  );

  const handleResendAutoReplyLog = useCallback(
    (entry: WhatsAppAutoReplyLogItem) => {
      if (bridge?.resendWhatsAppAutoReplyLog) {
        bridge.resendWhatsAppAutoReplyLog(entry.id, entry.sender, entry.incoming, 'com.whatsapp');
        setNoticeText(`Re-queuing AI reply for ${entry.sender}…`);
      } else {
        setNoticeText(`Re-sending reply to ${entry.sender} runs inside the Android APK.`);
      }
    },
    [bridge],
  );

  const handleClearIncomingMessages = useCallback(() => {
    if (bridge?.clearWhatsAppIncomingMessages) {
      bridge.clearWhatsAppIncomingMessages();
      setNoticeText('Cleared captured WhatsApp incoming messages.');
    } else {
      setAutoReplyState((prev) => {
        const next = { ...prev, incomingMessages: [] };
        try {
          window.localStorage.setItem(PREVIEW_AUTOREPLY_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
      setNoticeText('Cleared captured WhatsApp incoming messages.');
    }
  }, [bridge]);

  const handleClearContactMemory = useCallback(() => {
    if (bridge?.clearWhatsAppContactMemory) {
      bridge.clearWhatsAppContactMemory();
      setNoticeText('Cleared saved per-contact WhatsApp AI memory.');
    } else {
      setAutoReplyState((prev) => {
        const next = { ...prev, memoryContactsCount: 0 };
        try {
          window.localStorage.setItem(PREVIEW_AUTOREPLY_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
      setNoticeText('Cleared saved per-contact WhatsApp AI memory.');
    }
  }, [bridge]);

  const handleApproveWhatsAppDraft = useCallback(
    (incomingId: string, replyText: string) => {
      if (bridge?.approveWhatsAppDraft) {
        bridge.approveWhatsAppDraft(incomingId, replyText);
        setNoticeText('Sending approved AI Max reply…');
      } else {
        setAutoReplyState((prev) => {
          const target = (prev.incomingMessages || []).find((m) => m.id === incomingId);
          const nextIncoming = (prev.incomingMessages || []).map((m) =>
            m.id === incomingId
              ? {
                  ...m,
                  replyText: replyText || m.replyText,
                  textStatus: 'sent' as const,
                  note: 'Approved & sent (preview).',
                }
              : m,
          );
          const nextLogs = target
            ? [
                {
                  sender: target.sender,
                  incoming: target.text,
                  reply: replyText || target.replyText,
                  status: 'sent' as const,
                  via: 'draft_approved',
                  note: 'Approved from AI Max Draft',
                  timestamp: Date.now(),
                },
                ...(prev.logs || []),
              ].slice(0, 60)
            : prev.logs;
          const next = { ...prev, incomingMessages: nextIncoming, logs: nextLogs };
          try {
            window.localStorage.setItem(PREVIEW_AUTOREPLY_KEY, JSON.stringify(next));
          } catch {
            /* ignore */
          }
          return next;
        });
        setNoticeText('Draft approved and marked sent.');
      }
    },
    [bridge],
  );

  const handleToggleWhatsAppChatPause = useCallback(
    (sender: string, paused: boolean) => {
      if (bridge?.toggleWhatsAppChatPause) {
        bridge.toggleWhatsAppChatPause(sender, paused);
        setNoticeText(paused ? `Paused AI Max for ${sender}.` : `Resumed AI Max for ${sender}.`);
      } else {
        handleConfigureAutoReply({ overrideContact: sender, overridePaused: paused });
        setNoticeText(paused ? `Paused AI Max for ${sender}.` : `Resumed AI Max for ${sender}.`);
      }
    },
    [bridge, handleConfigureAutoReply],
  );

  const handleToggleWhatsAppChatDraft = useCallback(
    (sender: string, draftOnly: boolean) => {
      if (bridge?.toggleWhatsAppChatDraft) {
        bridge.toggleWhatsAppChatDraft(sender, draftOnly);
        setNoticeText(draftOnly ? `Draft review enabled for ${sender}.` : `Instant auto-send enabled for ${sender}.`);
      } else {
        handleConfigureAutoReply({ overrideContact: sender, overrideDraftOnly: draftOnly });
        setNoticeText(draftOnly ? `Draft review enabled for ${sender}.` : `Instant auto-send enabled for ${sender}.`);
      }
    },
    [bridge, handleConfigureAutoReply],
  );

  const handleSendDailyDigestNow = useCallback(() => {
    if (bridge?.sendWhatsAppDailyDigestNow) {
      bridge.sendWhatsAppDailyDigestNow();
      setNoticeText('Daily AI Max summary notification posted.');
    } else {
      const todayCount = autoReplyStateRef.current.analytics?.todayReplied ?? 0;
      const reviewCount = (autoReplyStateRef.current.incomingMessages || []).filter(
        (m) => m.textStatus === 'prepared' || m.textStatus === 'failed' || m.textStatus === 'pending' || m.textStatus === 'skipped',
      ).length;
      setNoticeText(`Daily Summary: ${todayCount} messages auto-replied today, ${reviewCount} need review.`);
    }
  }, [bridge]);

  const handleExportAiMaxBackup = useCallback(() => {
    if (bridge?.exportAiMaxBackupFile) {
      bridge.exportAiMaxBackupFile();
      setNoticeText('Choose where to save your AI Max JSON backup.');
      return;
    }
    const snap = autoReplyStateRef.current;
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'DARK MASK AI — AI Max',
      analytics: snap.analytics || {},
      schedule: snap.schedule || {},
      quickTemplates: snap.quickTemplates || [],
      contactRules: snap.contactRules || {},
      logs: snap.logs || [],
      incomingMessages: snap.incomingMessages || [],
    };
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dark-mask-ai-max-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNoticeText('AI Max backup exported (.json).');
    } catch {
      setNoticeText('Could not export AI Max backup in this browser.');
    }
  }, [bridge]);

  const handleMinimizeToBackground = useCallback(() => {
    if (bridge?.minimizeToBackground) {
      bridge.minimizeToBackground();
    } else {
      updateExt({ uiHidden: true, companionMode: 'hidden' });
      setNoticeText('Interface hidden. Background auto-reply & Android minimize run inside the APK.');
    }
  }, [bridge, updateExt]);

  const handleHideInterface = useCallback(() => {
    updateExt({ uiHidden: true, companionMode: 'hidden' });
    setShowSettings(false);
    setNoticeText('Interface hidden. Tap Show at the bottom to restore.');
  }, [updateExt]);

  const isInterfaceHidden = Boolean(ext.uiHidden || ext.companionMode === 'hidden') && !showSettings;

  const hudHomeActive = activeHomeTab === 'home' && !isInterfaceHidden;

  return (
    <MotionConfig reducedMotion={uiMotion ? 'never' : 'always'}>
      <div
        id="myraa-holographic-desktop"
        data-ui-motion={uiMotion ? 'full' : 'reduced'}
        className={`relative w-full max-w-full h-[100dvh] max-h-[100dvh] overflow-hidden theme-transition flex flex-col justify-between p-3 sm:p-4 select-none ${
          hudHomeActive
            ? 'bg-[#0A0F16] text-slate-100'
            : isDarkMode
              ? `bg-[#02050a] text-slate-100 ${getAmbientStyles(true)}`
              : `text-slate-900 ${getAmbientStyles(false)}`
        }`}
      >
        {/* Ambient radial soft vignette */}
        {hudHomeActive ? (
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'radial-gradient(ellipse at 50% 24%, rgba(34,211,238,0.08) 0%, rgba(10,15,22,0.5) 55%, rgba(6,10,16,0.95) 100%)',
            }}
          />
        ) : (
          <div
            className={`absolute inset-0 pointer-events-none ${
              isDarkMode
                ? 'bg-[linear-gradient(rgba(232,184,75,0.032)_1px,transparent_1px),linear-gradient(90deg,rgba(34,211,238,0.028)_1px,transparent_1px)] bg-[size:32px_32px] opacity-75'
                : 'opacity-0'
            }`}
          />
        )}

        {/* CLEAN TOP HEADER BAR (Chat tab & minimized view; Home HUD uses its own Sci-Fi Command Header) */}
        {!hudHomeActive && (
          <div className="relative z-30 flex w-full max-w-4xl mx-auto flex-col gap-1.5 shrink-0 select-none">
            <header
              className={`flex items-center justify-between gap-3 w-full rounded-2xl border ${
                isDarkMode ? 'border-amber-400/20 bg-[#050a14]/95' : `${lockTheme.headerBorder} bg-white/95`
              } px-3 py-2.5 shadow-lg`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <img
                  src={darkMaskLogo}
                  alt={BRAND_NAME}
                  className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-amber-400/50 shadow-sm"
                />
                <div className="min-w-0 flex-1 flex items-center gap-2">
                  <span className="block text-sm sm:text-base font-bold tracking-[0.06em] text-slate-900 dark:text-amber-50 font-display truncate">
                    {BRAND_NAME}
                  </span>
                  {codingMode && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic();
                        setShowCodingStudio(true);
                      }}
                      className="shrink-0 inline-flex items-center gap-1 rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-700 dark:text-cyan-200 cursor-pointer"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                      Coding mode
                    </button>
                  )}
                  {!codingMode && codingSwitchHint && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic();
                        setCodingMode(true);
                        setCodingSwitchHint(false);
                        setShowCodingStudio(true);
                      }}
                      className="shrink-0 inline-flex items-center gap-1 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[11px] font-medium text-cyan-700 dark:text-cyan-300 cursor-pointer"
                    >
                      Switch to Coding mode
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Brain / Model Picker */}
                <div ref={modelPopoverRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic();
                      setShowModelPopover((v) => !v);
                    }}
                    aria-expanded={showModelPopover}
                    aria-haspopup="dialog"
                    className="dm-press inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 hover:border-cyan-400/45 whitespace-nowrap cursor-pointer"
                    aria-label="Choose AI model"
                  >
                    <Brain size={15} className="text-cyan-600 dark:text-cyan-400 shrink-0" />
                    <span className="hidden sm:inline max-w-[6.5rem] truncate">{brainName}</span>
                    <ChevronDown size={13} className="shrink-0 opacity-75" />
                  </button>

                  <AnimatePresence>
                    {showModelPopover && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        role="dialog"
                        aria-label="AI models"
                        className="fixed right-3 top-16 z-50 w-[min(92vw,21rem)] rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-950/95 p-4 shadow-2xl backdrop-blur-2xl"
                      >
                        <div className="mb-2.5 flex items-center justify-between">
                          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Brain AI Model
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setShowModelPopover(false);
                              setSettingsSection('ai');
                              setShowSettings(true);
                            }}
                            className="text-xs font-medium text-cyan-600 dark:text-cyan-300 hover:underline cursor-pointer"
                          >
                            All settings →
                          </button>
                        </div>
                        <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                          <button
                            type="button"
                            onClick={() => {
                              handleConfigure({ model: 'auto' });
                              setShowModelPopover(false);
                            }}
                            className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                              nativeState.model === 'auto'
                                ? 'border-cyan-500/50 bg-cyan-500/10'
                                : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03]'
                            }`}
                          >
                            <span className="mt-0.5 w-4 shrink-0 text-cyan-600 dark:text-cyan-300">
                              {nativeState.model === 'auto' && <Check size={15} />}
                            </span>
                            <span>
                              <span className="block text-sm font-medium text-slate-900 dark:text-white">Auto (recommended)</span>
                              <span className="block text-xs text-slate-500 dark:text-slate-400">Switches automatically on quota limits</span>
                            </span>
                          </button>
                          {MOBILE_MODELS.filter((m) => !m.liveAudio).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                handleConfigure({ model: m.id });
                                setShowModelPopover(false);
                              }}
                              className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                                nativeState.model === m.id
                                  ? 'border-cyan-500/50 bg-cyan-500/10'
                                  : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03]'
                              }`}
                            >
                              <span className="mt-0.5 w-4 shrink-0 text-cyan-600 dark:text-cyan-300">
                                {nativeState.model === m.id && <Check size={15} />}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium text-slate-900 dark:text-white">{m.displayName}</span>
                                <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{m.description}</span>
                              </span>
                            </button>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Dark / Light Mode Toggle */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    updateExt({ themeMode: isDarkMode ? 'light' : 'dark' });
                  }}
                  aria-label={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={isDarkMode ? 'Light mode' : 'Dark mode'}
                  className="dm-press flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] text-slate-700 dark:text-amber-300 hover:border-cyan-400/45 cursor-pointer shrink-0"
                >
                  {isDarkMode ? <Sun size={16} /> : <Moon size={16} />}
                </button>

                {/* Quick More / Controls Drawer Button */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    refreshBackgroundStatus();
                    setShowMoreSheet(true);
                  }}
                  aria-label="More controls"
                  title="More controls"
                  className="dm-press flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:border-cyan-400/45 cursor-pointer shrink-0"
                >
                  <MoreHorizontal size={17} />
                </button>
              </div>
            </header>
          </div>
        )}

        {/* MINIMIZED / HIDDEN ASSISTANT PILL */}
        {isInterfaceHidden && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-xl border border-cyan-500/35 bg-white/95 dark:bg-slate-950/92 px-3.5 py-2 shadow-2xl backdrop-blur-xl">
            <img
              src={darkMaskLogo}
              alt={BRAND_NAME}
              className="h-5 w-5 rounded-md object-cover ring-1 ring-cyan-500/40"
            />
            <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
              {BRAND_NAME} · {autoReplyState.ccDraftModeEnabled ? 'CC DRAFT' : !autoReplyState.enabled ? 'OFF' : autoReplyPaused ? 'PAUSED' : autoReplyNeedsSetup ? 'SETUP' : 'ACTIVE'}
            </span>
            <button
              type="button"
              onClick={() => updateExt({ uiHidden: false, companionMode: 'interactive' })}
              className="dm-press rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
            >
              Show
            </button>
            <button
              type="button"
              onClick={handleToggleVoice}
              aria-label="Toggle live voice"
              className={`dm-press rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                liveState !== 'disconnected'
                  ? 'border-cyan-500/50 bg-cyan-500/20 text-cyan-800 dark:text-cyan-100'
                  : 'border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-slate-200'
              }`}
            >
              {liveState === 'disconnected' ? 'Live' : 'Stop'}
            </button>
            {bridge?.minimizeToBackground && (
              <button
                type="button"
                onClick={handleMinimizeToBackground}
                aria-label="Minimize app"
                className="dm-press rounded-lg border border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 p-1.5 text-slate-700 dark:text-slate-300 cursor-pointer"
                title="Minimize to Android background"
              >
                <Minimize2 size={14} />
              </button>
            )}
          </div>
        )}

        {/* Hidden 3D Avatar mount host preserved for custom PMX import & diagnostics */}
        <div
          id="avatar"
          ref={avatarHostRef}
          className={avatarLoaded && showStudio ? 'fixed inset-0 z-25 pointer-events-auto' : 'sr-only pointer-events-none'}
        />

        {/* CENTER STAGE: Sci-Fi HUD Command Center (Home Tab) or Conversation Thread (Chat Tab) */}
        <main
          className={`relative z-10 flex-1 w-full max-w-4xl mx-auto flex flex-col justify-between py-1 min-h-0 overflow-hidden ${
            isInterfaceHidden ? 'hidden' : ''
          }`}
        >
          {activeHomeTab === 'home' ? (
            <NeuralHudHome
              brandName={BRAND_NAME}
              brainName={brainName}
              nativeState={nativeState}
              liveState={liveState}
              voiceInputActive={voiceInputActive}
              textBusy={textBusy}
              localSpeaking={localSpeaking}
              audioSession={audioSession}
              deviceSnapshot={deviceSnapshot}
              autoReplyState={autoReplyState}
              autoReplyPaused={autoReplyPaused}
              userCaption={userCaption}
              modelCaption={modelCaption}
              noticeText={noticeText}
              errorText={errorText}
              messagesLog={messagesLog}
              textMessage={textMessage}
              onTextMessageChange={setTextMessage}
              textInputRef={textInputRef}
              onFormSubmit={handleFormSubmit}
              onSendQuickPrompt={(prompt) => {
                void sendTextPrompt(prompt);
              }}
              onToggleVoiceInput={handleToggleVoiceInput}
              onToggleLiveCall={handleToggleVoice}
              onStopAll={() => handleCharacterControl('stop')}
              onToggleMute={() => {
                if (nativeState.spokenReplies && !nativeState.dndManual) {
                  bridge?.stopSpeech?.();
                  localSpeechStopRef.current?.();
                  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                  setLocalSpeaking(false);
                  handleConfigure({ spokenReplies: false });
                } else {
                  handleConfigure({ spokenReplies: true, dndManual: false });
                }
              }}
              onOpenSettings={() => {
                refreshBackgroundStatus();
                setSettingsSection('general');
                setShowSettings(true);
              }}
              onOpenMore={() => {
                refreshBackgroundStatus();
                setShowMoreSheet(true);
              }}
              onOpenChatTab={() => {
                setShowCodingStudio(false);
                setShowSettings(false);
                setActiveHomeTab('chat');
              }}
              onToggleAutoReply={() => {
                if (autoReplyPaused) {
                  handleConfigureAutoReply({ pauseMinutes: 0 });
                } else if (autoReplyState.ccDraftModeEnabled) {
                  handleConfigureAutoReply({ aiMaxEnabled: true, enabled: true, ccDraftModeEnabled: false });
                } else {
                  handleConfigureAutoReply({ aiMaxEnabled: !autoReplyState.enabled });
                }
              }}
              onOpenModelPicker={() => setShowModelPopover((v) => !v)}
              showModelPopover={showModelPopover}
              onSelectModel={(modelId) => {
                handleConfigure({ model: modelId });
                setShowModelPopover(false);
              }}
              onOpenAiSettings={() => {
                setShowModelPopover(false);
                setSettingsSection('ai');
                setShowSettings(true);
              }}
              modelPopoverRef={modelPopoverRef}
              reducedMotion={!uiMotion}
              triggerHaptic={triggerHaptic}
              onDeleteLogEntry={handleDeleteAutoReplyLog}
              onResendLogEntry={handleResendAutoReplyLog}
              onMuteContact={handleToggleWhatsAppChatPause}
              onClearAutoReplyLog={handleClearAutoReplyLog}
              onExportBackup={handleExportAiMaxBackup}
            />
          ) : (
            /* DEDICATED CHAT TAB VIEW */
            <div className="flex-1 min-h-0 flex flex-col justify-between gap-2 px-1 py-1 overflow-hidden">
              <div className="flex items-center justify-between px-2 py-1 shrink-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-white font-display">
                  <Sparkles size={15} className="text-amber-400" />
                  <span>Conversation</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setShowHistoryModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-cyan-700 dark:text-cyan-300 hover:underline cursor-pointer"
                >
                  <History size={14} /> Search &amp; Pinned
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 px-1 pb-2">
                {nativeState.history.length === 0 && !modelCaption && !userCaption ? (
                  <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center px-6 text-slate-500 dark:text-slate-400">
                    <MessageSquare size={28} className="mb-2 text-cyan-500/70" />
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200">Start chatting with {BRAND_NAME}</p>
                    <p className="mt-1 text-sm">Ask anything in Hindi, Bengali, Hinglish, or English, or tap a quick suggestion below.</p>
                  </div>
                ) : (
                  <>
                    {nativeState.history.slice(-16).map((turn, idx) => (
                      <div
                        key={`${turn.at ?? idx}-${idx}`}
                        className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                            turn.role === 'user'
                              ? 'bg-cyan-500/18 border border-cyan-500/35 text-slate-900 dark:text-cyan-50'
                              : 'bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          <p className="whitespace-pre-wrap break-words">{turn.text}</p>
                        </div>
                      </div>
                    ))}
                    {modelCaption && (
                      <div className="flex justify-start">
                        <div className="max-w-[85%] rounded-2xl border border-amber-400/30 bg-white/90 dark:bg-slate-900/95 px-4 py-2.5 text-sm leading-relaxed text-slate-900 dark:text-slate-100">
                          <WordRevealText text={modelCaption} animate={uiMotion} />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Hidden live transcript mirror for QA instrumentation & accessibility */}
          <div id="messages" role="log" aria-live="polite" className="sr-only">
            {messagesLog.map((m, i) => (
              <p key={i}>
                {m.role}: {m.text}
              </p>
            ))}
          </div>

          <p id="notice" role="status" className="sr-only">
            {noticeText}
          </p>

          {/* Interactive Topics Guide */}
          <AnimatePresence>
            {showGuide && (
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                className="mt-2 p-4 rounded-2xl border border-slate-200 dark:border-white/15 bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl max-w-md text-left w-full absolute top-4 left-1/2 -translate-x-1/2 z-40 shadow-2xl"
              >
                <div className="flex items-center justify-between mb-3 text-slate-900 dark:text-white">
                  <div className="flex items-center gap-2 font-display text-sm font-bold tracking-wide">
                    <Compass size={16} className="text-cyan-600 dark:text-cyan-400" />
                    <span>Quick Commands &amp; Prompts</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowGuide(false)}
                    className="rounded-lg p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="space-y-2 text-sm">
                  {[
                    { prompt: 'Check phone battery and network status', hint: 'Real Android telemetry' },
                    { prompt: 'Set alarm for 7:00 am', hint: 'Prepares Android Clock alarm' },
                    { prompt: 'Open YouTube and search for Lofi chill beats', hint: 'Direct YouTube search' },
                    { prompt: 'Who developed you?', hint: 'Assistant identity & creator' },
                  ].map((item) => (
                    <button
                      key={item.prompt}
                      type="button"
                      onClick={() => {
                        triggerHaptic();
                        setShowGuide(false);
                        void sendTextPrompt(item.prompt);
                      }}
                      className="w-full text-left p-3 rounded-xl bg-slate-100/90 dark:bg-white/5 border border-slate-200 dark:border-white/10 hover:border-cyan-500/40 transition cursor-pointer text-slate-800 dark:text-slate-100"
                    >
                      <span className="font-medium block">&ldquo;{item.prompt}&rdquo;</span>
                      <span className="text-xs text-cyan-700 dark:text-cyan-400 block mt-0.5">
                        {item.hint}
                      </span>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Pending Permission Approval Card */}
          <AnimatePresence>
            {pendingApproval && ext.showTaskHud && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className="absolute bottom-2 left-1/2 -translate-x-1/2 z-40 w-full max-w-md rounded-2xl border border-amber-500/40 bg-white/95 dark:bg-slate-950/95 p-4 shadow-2xl backdrop-blur-2xl"
                role="alertdialog"
                aria-label="Action approval"
              >
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" size={18} />
                  <div className="min-w-0 flex-1">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">{pendingApproval.label}</h4>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{pendingApproval.description}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => pendingApproval.resolve('allow_once')}
                        className="rounded-xl bg-cyan-500/15 border border-cyan-500/40 px-3 py-1.5 text-xs font-medium text-cyan-800 dark:text-cyan-100 cursor-pointer"
                      >
                        Allow once
                      </button>
                      <button
                        type="button"
                        onClick={() => pendingApproval.resolve('allow_always')}
                        className="rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-300 dark:border-white/10 px-3 py-1.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer"
                      >
                        Always allow
                      </button>
                      <button
                        type="button"
                        onClick={() => pendingApproval.resolve('deny')}
                        className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-200 cursor-pointer"
                      >
                        Block
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* SUGGESTED CHIPS + STREAMLINED COMPOSER + FIXED BOTTOM NAVIGATION BAR */}
        <footer
          className={`relative z-20 w-full max-w-2xl mx-auto flex flex-col gap-2 shrink-0 ${
            isInterfaceHidden ? 'hidden' : ''
          }`}
        >
          {/* Chat Tab Suggested Chips & Composer (Home HUD already includes integrated command console & controls) */}
          {!hudHomeActive && (
            <>
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar" aria-label="Suggested prompts">
                {[
                  { label: 'Battery & Status', prompt: 'Check phone battery and network status' },
                  { label: 'Set 7 AM Alarm', prompt: 'Set alarm for 7:00 am' },
                  { label: 'Open WhatsApp', prompt: 'Open WhatsApp' },
                  { label: 'Who created you?', prompt: 'Who developed you?' },
                ].map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => {
                      triggerHaptic();
                      void sendTextPrompt(chip.prompt);
                    }}
                    className="dm-press shrink-0 rounded-xl border border-slate-200 dark:border-white/10 bg-white/85 dark:bg-white/[0.04] px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-400/45 cursor-pointer"
                  >
                    {chip.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setShowGuide((v) => !v);
                  }}
                  className="dm-press shrink-0 inline-flex items-center gap-1 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-1.5 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200 cursor-pointer"
                >
                  <Compass size={13} />
                  <span>Prompts</span>
                </button>
              </div>

              <form
                onSubmit={handleFormSubmit}
                className="flex w-full items-center gap-1.5 rounded-2xl border border-slate-200/90 dark:border-amber-400/20 bg-white/95 dark:bg-[#050a14] p-1.5 shadow-xl"
              >
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    handleToggleVoiceInput();
                  }}
                  aria-pressed={voiceInputActive}
                  aria-label={voiceInputActive ? 'Stop voice input' : 'Speak prompt'}
                  title={voiceInputActive ? 'Listening' : 'Voice input'}
                  className={`dm-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border cursor-pointer ${
                    voiceInputActive
                      ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-800 dark:text-cyan-200'
                      : 'border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:border-cyan-400/45'
                  }`}
                >
                  <Mic size={17} />
                </button>

                <input
                  id="input"
                  ref={textInputRef}
                  value={textMessage}
                  onChange={(event) => setTextMessage(event.target.value)}
                  aria-label={`Message ${BRAND_NAME}`}
                  placeholder="Ask in Hindi, বাংলা, Hinglish, or English..."
                  className="min-w-0 flex-1 bg-transparent px-2.5 py-2 text-sm text-slate-900 dark:text-white outline-none placeholder:text-slate-500 dark:placeholder:text-slate-400"
                />

                <button
                  id="voice"
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    handleToggleVoice();
                  }}
                  aria-pressed={liveState !== 'disconnected'}
                  aria-label={liveState === 'disconnected' ? 'Start Live Call' : 'Stop Live Call'}
                  title={liveState === 'disconnected' ? 'Live Call' : 'Stop Live Call'}
                  className={`dm-press flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs sm:text-sm font-semibold shrink-0 cursor-pointer ${
                    liveState !== 'disconnected'
                      ? 'border-rose-500/50 bg-rose-500/18 text-rose-700 dark:text-rose-200'
                      : 'border-amber-400/40 bg-amber-400/14 text-amber-800 dark:text-amber-200 hover:border-amber-400/70'
                  }`}
                >
                  {liveState === 'connecting' ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Volume2 size={15} />
                  )}
                  <span className="hidden sm:inline">
                    {liveState === 'disconnected' ? 'Live Call' : liveState === 'connecting' ? 'Connecting' : 'Stop'}
                  </span>
                </button>

                {textBusy ? (
                  <button
                    type="button"
                    aria-label="Cancel reply"
                    onClick={() => {
                      bridge?.cancel();
                      setTextBusy(false);
                      setCharacterState('idle');
                      setNoticeText('Cancelled.');
                    }}
                    className="dm-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/45 bg-rose-500/15 text-rose-700 dark:text-rose-200 cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                ) : (
                  <button
                    id="send"
                    type="submit"
                    aria-label="Send message"
                    disabled={liveState === 'connecting' || textBusy}
                    className={`dm-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer ${lockTheme.sendBtn}`}
                  >
                    <Send size={16} />
                  </button>
                )}
              </form>
            </>
          )}

          {/* FIXED BOTTOM NAVIGATION BAR (Home, Chat, Studio, Settings — 56px height, filled active icons) */}
          <nav
            aria-label="Primary app sections"
            className={`grid grid-cols-4 gap-1 h-[56px] p-1 shadow-xl backdrop-blur-xl ${
              hudHomeActive
                ? 'rounded-[20px] border border-white/[0.08] bg-[#111A24]/95'
                : `rounded-2xl border ${isDarkMode ? 'border-white/10 bg-[#050a14]/95' : 'border-slate-200 bg-white/95'}`
            }`}
          >
            {(() => {
              const homeActive = !showCodingStudio && !showSettings && activeHomeTab === 'home';
              const chatActive = !showCodingStudio && !showSettings && activeHomeTab === 'chat';
              const studioActive = showCodingStudio;
              const settingsActive = showSettings;
              return (
                <>
                  <button
                    type="button"
                    aria-current={homeActive ? 'page' : undefined}
                    onClick={() => {
                      triggerHaptic();
                      setShowCodingStudio(false);
                      setShowSettings(false);
                      setActiveHomeTab('home');
                    }}
                    className={`dm-press flex h-full flex-col items-center justify-center gap-0.5 rounded-2xl px-2 text-[11px] font-medium cursor-pointer transition-colors ${
                      homeActive
                        ? 'bg-[#22D3EE]/16 text-[#22D3EE] border border-[#22D3EE]/35'
                        : hudHomeActive
                          ? 'text-slate-400 hover:bg-white/[0.04] border border-transparent'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 border border-transparent'
                    }`}
                  >
                    <Home size={18} fill={homeActive ? 'currentColor' : 'none'} strokeWidth={homeActive ? 2.1 : 1.75} />
                    <span>Home</span>
                  </button>

                  <button
                    type="button"
                    aria-current={chatActive ? 'page' : undefined}
                    onClick={() => {
                      triggerHaptic();
                      setShowCodingStudio(false);
                      setShowSettings(false);
                      setActiveHomeTab('chat');
                      setTimeout(() => textInputRef.current?.focus(), 60);
                    }}
                    className={`dm-press flex h-full flex-col items-center justify-center gap-0.5 rounded-2xl px-2 text-[11px] font-medium cursor-pointer transition-colors ${
                      chatActive
                        ? 'bg-[#22D3EE]/16 text-[#22D3EE] border border-[#22D3EE]/35'
                        : hudHomeActive
                          ? 'text-slate-400 hover:bg-white/[0.04] border border-transparent'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 border border-transparent'
                    }`}
                  >
                    <MessageSquare size={18} fill={chatActive ? 'currentColor' : 'none'} strokeWidth={chatActive ? 2.1 : 1.75} />
                    <span>Chat</span>
                  </button>

                  <button
                    id="nav-coding-studio"
                    type="button"
                    aria-label="Open AI Coding Studio"
                    title="AI CODING STUDIO"
                    onClick={() => {
                      triggerHaptic();
                      if (liveState !== 'disconnected') stopVoice();
                      if (voiceInputActive) {
                        bridge?.stopVoiceInput?.();
                        setVoiceInputActive(false);
                      }
                      bridge?.stopSpeech?.();
                      setShowCodingStudio(true);
                    }}
                    className={`dm-press flex h-full flex-col items-center justify-center gap-0.5 rounded-2xl px-2 text-[11px] font-medium cursor-pointer transition-colors ${
                      studioActive
                        ? 'bg-[#22D3EE]/16 text-[#22D3EE] border border-[#22D3EE]/35'
                        : hudHomeActive
                          ? 'text-slate-400 hover:bg-white/[0.04] border border-transparent'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 border border-transparent'
                    }`}
                  >
                    <Code2 size={18} fill={studioActive ? 'currentColor' : 'none'} strokeWidth={studioActive ? 2.1 : 1.75} />
                    <span>Studio</span>
                  </button>

                  <button
                    id="settings"
                    type="button"
                    onClick={() => {
                      triggerHaptic();
                      if (showSettings) {
                        setShowSettings(false);
                      } else {
                        refreshBackgroundStatus();
                        setSettingsSection('general');
                        setShowSettings(true);
                      }
                    }}
                    aria-label="Settings"
                    aria-expanded={showSettings}
                    aria-haspopup="dialog"
                    className={`dm-press flex h-full flex-col items-center justify-center gap-0.5 rounded-2xl px-2 text-[11px] font-medium cursor-pointer transition-colors ${
                      settingsActive
                        ? 'bg-[#22D3EE]/16 text-[#22D3EE] border border-[#22D3EE]/35'
                        : hudHomeActive
                          ? 'text-slate-400 hover:bg-white/[0.04] border border-transparent'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 border border-transparent'
                    }`}
                  >
                    <SettingsIcon size={18} fill={settingsActive ? 'currentColor' : 'none'} strokeWidth={settingsActive ? 2.1 : 1.75} />
                    <span>Settings</span>
                  </button>
                </>
              );
            })()}
          </nav>
        </footer>

        {/* SWIPE-UP / MORE QUICK ACTIONS SHEET */}
        {showMoreSheet && (
          <div
            className="fixed inset-0 z-[82] flex items-end sm:items-center justify-center bg-black/65 p-3 sm:p-6 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowMoreSheet(false);
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-label="More controls and quick actions"
              className="cyber-drawer-enter w-full max-w-lg rounded-2xl border border-slate-200 dark:border-white/12 bg-white dark:bg-[#070b15] p-4 sm:p-5 text-slate-900 dark:text-slate-100 shadow-2xl space-y-4 max-h-[85dvh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <LayoutGrid size={17} className="text-amber-500 dark:text-amber-300" />
                  <h2 className="font-display text-base font-semibold">Quick Controls &amp; Tools</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMoreSheet(false)}
                  aria-label="Close more controls"
                  className="dm-press rounded-xl border border-slate-200 dark:border-white/10 p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {/* WhatsApp Text Auto-Reply Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    if (autoReplyPaused) {
                      handleConfigureAutoReply({ pauseMinutes: 0 });
                    } else if (autoReplyState.ccDraftModeEnabled) {
                      handleConfigureAutoReply({ aiMaxEnabled: true, enabled: true, ccDraftModeEnabled: false });
                    } else {
                      handleConfigureAutoReply({ aiMaxEnabled: !autoReplyState.enabled });
                    }
                  }}
                  aria-pressed={(autoReplyState.enabled && !autoReplyPaused) || Boolean(autoReplyState.ccDraftModeEnabled)}
                  className={`dm-press flex items-center justify-between rounded-xl border p-3.5 text-left cursor-pointer ${
                    autoReplyState.ccDraftModeEnabled
                      ? 'border-cyan-500/45 bg-cyan-500/12 text-cyan-800 dark:text-cyan-100'
                      : !autoReplyState.enabled
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
                        : autoReplyPaused
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                          : 'border-cyan-500/45 bg-cyan-500/12 text-cyan-800 dark:text-cyan-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {autoReplyPaused ? <PauseCircle size={17} /> : <Power size={17} />}
                    <span>
                      <span className="block text-sm font-semibold">
                        {autoReplyState.ccDraftModeEnabled
                          ? 'CC: DRAFT-ONLY'
                          : !autoReplyState.enabled
                            ? 'AI MAX: OFF'
                            : autoReplyPaused
                              ? 'PAUSED'
                              : 'AI MAX: ON'}
                      </span>
                      <span className="block text-xs opacity-80">
                        {autoReplyState.ccDraftModeEnabled ? 'Tap for AI Max Auto-Send' : 'WhatsApp Auto-Reply'}
                      </span>
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    if (bridge?.catchUpWhatsAppBacklog) {
                      bridge.catchUpWhatsAppBacklog();
                      setNoticeText('Checking unanswered WhatsApp messages…');
                    } else {
                      setShowMoreSheet(false);
                      setShowWhatsAppHub(true);
                    }
                  }}
                  className="dm-press flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-left text-amber-800 dark:text-amber-200 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Sparkles size={17} className="shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold truncate">CATCH UP</span>
                      <span className="block text-xs opacity-80">Scan Missed Chats</span>
                    </span>
                  </span>
                </button>
              </div>

              {/* Secondary Tools Grid */}
              <div className="grid grid-cols-2 gap-2.5 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setShowMoreSheet(false);
                    refreshBackgroundStatus();
                    setShowWhatsAppHub(true);
                  }}
                  className="dm-press flex items-center gap-2.5 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-3 font-medium text-cyan-800 dark:text-cyan-100 cursor-pointer"
                >
                  <MessageSquare size={16} className="shrink-0" />
                  <span className="truncate">WA MESSAGES ({(autoReplyState.incomingMessages || []).length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setShowMoreSheet(false);
                    refreshBackgroundStatus();
                    setShowDeviceDeck(true);
                  }}
                  className="dm-press flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] px-3.5 py-3 font-medium cursor-pointer"
                >
                  <SlidersHorizontal size={16} className="shrink-0 text-amber-400" />
                  <span className="truncate">Phone Controls</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setShowMoreSheet(false);
                    setShowHistoryModal(true);
                  }}
                  className="dm-press flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] px-3.5 py-3 font-medium cursor-pointer"
                >
                  <History size={16} className="shrink-0 text-cyan-400" />
                  <span className="truncate">Chat History</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setShowMoreSheet(false);
                    setShowMemoryDashboard(true);
                  }}
                  className="dm-press flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] px-3.5 py-3 font-medium cursor-pointer"
                >
                  <Brain size={16} className="shrink-0 text-amber-400" />
                  <span className="truncate">Recalls</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setShowMoreSheet(false);
                    setShowStudio(true);
                  }}
                  className="dm-press flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] px-3.5 py-3 font-medium cursor-pointer"
                >
                  <Sparkles size={16} className="shrink-0 text-cyan-400" />
                  <span className="truncate">Character</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    setShowMoreSheet(false);
                    updateExt({ uiHidden: true, companionMode: 'hidden' });
                  }}
                  className="dm-press flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] px-3.5 py-3 font-medium cursor-pointer"
                >
                  <EyeOff size={16} className="shrink-0 text-slate-400" />
                  <span className="truncate">Minimize UI</span>
                </button>
              </div>
            </section>
          </div>
        )}

        {/* SMART PHONE CONTROLS, TELEMETRY & CREATOR HUB DRAWER */}
        {showDeviceDeck && (
          <div className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/65 p-3 sm:p-6 backdrop-blur-sm">
            <section
              role="dialog"
              aria-modal="true"
              aria-label={`Phone controls and ${BRAND_NAME} hub`}
              className="cyber-modal-enter w-full max-w-lg rounded-xl border border-slate-200 dark:border-cyan-400/25 bg-white dark:bg-slate-950 p-4 sm:p-5 text-slate-900 dark:text-slate-100 shadow-2xl space-y-4 max-h-[86dvh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-2.5">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal size={16} className="text-cyan-600 dark:text-cyan-400" />
                  <h2 className="font-display text-base font-semibold">Smart Controls &amp; Phone Hub</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDeviceDeck(false)}
                  aria-label="Close phone hub"
                  className="cyber-3d-btn rounded-lg border border-slate-200 dark:border-white/10 p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Live Device Telemetry Readout */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] p-2.5">
                  <BatteryCharging size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 uppercase">Battery</div>
                    <div className="font-semibold truncate">
                      {deviceSnapshot && deviceSnapshot.batteryPercent >= 0
                        ? `${deviceSnapshot.batteryPercent}%${deviceSnapshot.charging ? ' · Charging' : ''}`
                        : 'APK Telemetry'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] p-2.5">
                  <Wifi size={16} className="text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 uppercase">Network</div>
                    <div className="font-semibold truncate">
                      {deviceSnapshot ? deviceSnapshot.networkType : navigator.onLine ? 'Online' : 'Offline'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick Android Actions */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500 dark:text-slate-400">
                  Android Quick Actions
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      void sendTextPrompt('Check battery and device status');
                    }}
                    className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 text-left font-medium hover:border-cyan-500/40 cursor-pointer"
                  >
                    Battery &amp; Info
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      void sendTextPrompt('Open Wi-Fi settings');
                    }}
                    className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 text-left font-medium hover:border-cyan-500/40 cursor-pointer"
                  >
                    Wi-Fi Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      void sendTextPrompt('Open Bluetooth settings');
                    }}
                    className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 text-left font-medium hover:border-cyan-500/40 cursor-pointer"
                  >
                    Bluetooth Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      void sendTextPrompt('Set alarm for 7:00 am');
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 text-left font-medium hover:border-cyan-500/40 cursor-pointer"
                  >
                    <Clock size={13} />
                    <span>7:00 AM Alarm</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      void sendTextPrompt('Open WhatsApp');
                    }}
                    className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 text-left font-medium hover:border-cyan-500/40 cursor-pointer"
                  >
                    Open WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      refreshBackgroundStatus();
                      setShowWhatsAppHub(true);
                    }}
                    className="rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-3 py-2 text-left font-medium text-emerald-800 dark:text-emerald-200 cursor-pointer"
                  >
                    WhatsApp Messages &amp; Voice Hub
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      refreshBackgroundStatus();
                      setSettingsSection('agent');
                      setShowSettings(true);
                    }}
                    className="rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-3 py-2 text-left font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                  >
                    WhatsApp Auto-Reply
                  </button>
                </div>
              </div>

              {/* Assistant Workspace Shortcuts */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500 dark:text-slate-400">
                  Workspace &amp; Stage
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      setShowMemoryDashboard(true);
                    }}
                    className="cyber-3d-btn flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 font-medium cursor-pointer"
                  >
                    <Brain size={13} /> Recalls
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      setShowStudio(true);
                    }}
                    className="cyber-3d-btn flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 font-medium cursor-pointer"
                  >
                    <Sparkles size={13} /> Character
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      if (liveState !== 'disconnected') stopVoice();
                      bridge?.stopSpeech?.();
                      setShowCodingStudio(true);
                    }}
                    className="cyber-3d-btn cyber-3d-cyan-active flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-3 py-2 font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                  >
                    <Code2 size={13} /> AI Coding Studio
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      setShowHistoryModal(true);
                    }}
                    className="cyber-3d-btn flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 font-medium cursor-pointer"
                  >
                    <History size={13} /> History
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeviceDeck(false);
                      updateExt({ uiHidden: true, companionMode: 'hidden' });
                    }}
                    className="cyber-3d-btn flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 font-medium cursor-pointer"
                  >
                    <EyeOff size={13} /> Minimize UI
                  </button>
                </div>
              </div>

              {/* WhatsApp Auto-Reply Quick Pause & Filter */}
              <div className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] p-3 space-y-2">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span>WhatsApp Auto-Reply</span>
                  <span
                    className={
                      !autoReplyState.enabled
                        ? 'text-rose-600 dark:text-rose-300'
                        : autoReplyPaused
                          ? 'text-amber-600 dark:text-amber-300'
                          : 'text-emerald-600 dark:text-emerald-300'
                    }
                  >
                    {!autoReplyState.enabled
                      ? 'OFF'
                      : autoReplyPaused
                        ? 'PAUSED'
                        : autoReplyState.conversationRuleMode === 'only_selected'
                          ? 'ONLY SELECTED'
                          : autoReplyState.conversationRuleMode === 'except_selected'
                            ? 'FILTERED'
                            : 'ACTIVE (ALL)'}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono">
                  <button
                    type="button"
                    onClick={() => handleConfigureAutoReply({ enabled: true, pauseMinutes: 0 })}
                    className={`rounded-lg border py-1.5 cursor-pointer ${
                      autoReplyState.enabled && !autoReplyPaused
                        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/5'
                    }`}
                  >
                    Resume
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfigureAutoReply({ enabled: true, pauseMinutes: 15 })}
                    className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 py-1.5 cursor-pointer hover:border-amber-400/50"
                  >
                    15m Pause
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfigureAutoReply({ enabled: true, pauseMinutes: 60 })}
                    className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 py-1.5 cursor-pointer hover:border-amber-400/50"
                  >
                    1h Pause
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfigureAutoReply({ enabled: true, pauseMinutes: -1 })}
                    className={`rounded-lg border py-1.5 cursor-pointer ${
                      autoReplyPaused && (!autoReplyState.pausedUntil || autoReplyState.pausedUntil < 0)
                        ? 'border-amber-500/45 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/5'
                    }`}
                  >
                    Pause
                  </button>
                </div>
              </div>

              {/* Owners & Developers — Official YouTube & WhatsApp Channels */}
              <div className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] p-3 space-y-2.5">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span>Owners &amp; Developers</span>
                  <span className="text-cyan-600 dark:text-cyan-400">{BRAND_NAME}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => openExternalUrl(FOUNDER_YOUTUBE_URL)}
                    className="flex items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/5 dark:bg-red-500/10 px-3 py-2.5 text-left cursor-pointer hover:border-red-500/50"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <YouTubeBrandIcon size={16} className="shrink-0" />
                      <span className="min-w-0">
                        <span className="block font-semibold truncate">{DEVELOPER_CREDIT}</span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">Official Owner</span>
                      </span>
                    </span>
                    <ExternalLink size={12} className="shrink-0 text-red-600 dark:text-red-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openExternalUrl(YOUTUBE_CHANNEL_URL)}
                    className="flex items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/5 dark:bg-red-500/10 px-3 py-2.5 text-left cursor-pointer hover:border-red-500/50"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <YouTubeBrandIcon size={16} className="shrink-0" />
                      <span className="min-w-0">
                        <span className="block font-semibold truncate">HACKINGCYBER</span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">Official Co-Developer</span>
                      </span>
                    </span>
                    <ExternalLink size={12} className="shrink-0 text-red-600 dark:text-red-400" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono">
                  <button
                    type="button"
                    onClick={() => openExternalUrl(WHATSAPP_GROUP_1_URL)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5 text-emerald-700 dark:text-emerald-300 cursor-pointer"
                  >
                    <WhatsAppBrandIcon size={12} /> Group 01
                  </button>
                  <button
                    type="button"
                    onClick={() => openExternalUrl(WHATSAPP_GROUP_2_URL)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5 text-emerald-700 dark:text-emerald-300 cursor-pointer"
                  >
                    <WhatsAppBrandIcon size={12} /> Group 02
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const url = ext.whatsappChannelUrl?.trim() || '';
                      if (url && isValidWhatsAppChannelUrl(url)) {
                        openExternalUrl(url);
                      } else {
                        setShowDeviceDeck(false);
                        setSettingsSection('owners');
                        setShowSettings(true);
                        setNoticeText('Opened Owners & Developers in Settings.');
                      }
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 px-2 py-1.5 text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <WhatsAppBrandIcon size={12} /> {ext.whatsappChannelUrl ? 'Channel' : 'Owners'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* Conversation History Modal (Searchable + Pinnable) */}
        {showHistoryModal && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/55 dark:bg-black/75 p-4 sm:p-6 backdrop-blur-sm">
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Text conversation history"
              className="cyber-modal-enter flex max-h-[84vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d14] p-5 sm:p-6 text-slate-900 dark:text-slate-200 shadow-2xl space-y-3"
            >
              <header className="flex items-center justify-between">
                <h2 className="text-lg font-display font-semibold text-slate-900 dark:text-white">Conversation history</h2>
                <button
                  type="button"
                  aria-label="Close conversation history"
                  onClick={() => setShowHistoryModal(false)}
                  className="dm-press flex h-9 w-9 items-center justify-center rounded-xl p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </header>

              {/* Search & Pinned Filter */}
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Search conversation..."
                    aria-label="Search conversation history"
                    className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] py-2 pl-9 pr-3 text-sm text-slate-900 dark:text-white outline-none focus:border-cyan-400/55"
                  />
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setHistoryFilter('all')}
                    className={`dm-press rounded-xl border px-3 py-2 text-xs sm:text-sm font-medium cursor-pointer ${
                      historyFilter === 'all'
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200'
                        : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    All ({nativeState.history.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryFilter('pinned')}
                    className={`dm-press inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs sm:text-sm font-medium cursor-pointer ${
                      historyFilter === 'pinned'
                        ? 'border-amber-400/55 bg-amber-400/15 text-amber-800 dark:text-amber-200'
                        : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Pin size={13} />
                    <span>Pinned ({pinnedHistoryKeys.length})</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto text-sm leading-relaxed pr-1">
                {(() => {
                  const q = historySearch.trim().toLowerCase();
                  const filtered = nativeState.history
                    .map((turn, idx) => ({
                      turn,
                      idx,
                      key: `${turn.at ?? idx}:${turn.role}:${turn.text.slice(0, 32)}`,
                    }))
                    .filter((item) => {
                      const isPinned = pinnedHistoryKeys.includes(item.key);
                      if (historyFilter === 'pinned' && !isPinned) return false;
                      if (q && !item.turn.text.toLowerCase().includes(q)) return false;
                      return true;
                    });
                  if (filtered.length === 0) {
                    return (
                      <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                        {nativeState.history.length === 0
                          ? 'Your conversations will appear here.'
                          : 'No matching messages found.'}
                      </p>
                    );
                  }
                  return filtered.map(({ turn, key }) => {
                    const isPinned = pinnedHistoryKeys.includes(key);
                    return (
                      <article
                        key={key}
                        className={`rounded-2xl border p-3.5 ${
                          isPinned
                            ? 'border-amber-400/40 bg-amber-400/[0.06]'
                            : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02]'
                        }`}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                            {turn.role === 'user' ? 'You' : BRAND_NAME}
                          </span>
                          <button
                            type="button"
                            onClick={() => togglePinHistoryTurn(key)}
                            aria-label={isPinned ? 'Unpin message' : 'Pin message'}
                            className={`dm-press inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs cursor-pointer ${
                              isPinned
                                ? 'text-amber-600 dark:text-amber-300 bg-amber-400/15'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
                            <span>{isPinned ? 'Pinned' : 'Pin'}</span>
                          </button>
                        </div>
                        <p className="whitespace-pre-wrap break-words text-sm text-slate-800 dark:text-slate-200">{turn.text}</p>
                      </article>
                    );
                  });
                })()}
              </div>
            </section>
          </div>
        )}

        {/* Recalls / Memory Dashboard */}
        <MemoryDashboard
          isOpen={showMemoryDashboard}
          onClose={() => setShowMemoryDashboard(false)}
          memories={memories}
          onAddMemory={handleAddMemory}
          onDeleteMemory={handleDeleteMemory}
          themeColor={themeColor}
        />

        {/* Character Studio Modal (Mobile-adapted) */}
        {showStudio && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/55 dark:bg-black/75 p-4 backdrop-blur-md">
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Character Studio"
              className="cyber-modal-enter w-full max-w-lg rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#07080d]/95 p-6 text-slate-900 dark:text-slate-200 shadow-2xl space-y-5 max-h-[88vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Sparkles size={18} className="text-cyan-600 dark:text-cyan-300" />
                  <h2 className="font-display text-lg font-medium text-slate-900 dark:text-white">Character Studio</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStudio(false)}
                  aria-label="Close studio"
                  className="cyber-3d-btn flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 dark:bg-white/5 p-1.5 text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] p-4 space-y-3">
                <div className="text-xs font-medium text-slate-900 dark:text-white">
                  Active Stage: {avatarLoaded ? customModelLabel || 'Evelyn (3D PMX)' : `${BRAND_NAME} Holographic Core`}
                </div>
                {!avatarLoaded && (
                  <div className="h-44 w-full rounded-xl overflow-hidden border border-cyan-400/20 bg-[#05080d]">
                    <MyraaCoreVisualizer
                      session={audioSession}
                      state={liveState}
                      themeColor={themeColor}
                      activeEmotion={activeEmotion}
                      characterState={characterState}
                      reflectionStrength={ext.characterShine / 50}
                      animateBackground={uiMotion}
                      isDarkMode={isDarkMode}
                      exploded={reactorExploded}
                      onExplodedChange={setReactorExploded}
                      modelName={brainName}
                      compactMode
                      hideBottomReadout
                    />
                  </div>
                )}
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  Import a local MMD character (.pmx and textures) from your phone storage, or switch theme atmosphere and poses. Imported models stay privately on your phone.
                </p>
                <label className="mt-2 inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 dark:bg-cyan-500/15 px-3.5 py-2 text-xs text-cyan-800 dark:text-cyan-100 hover:bg-cyan-500/20 cursor-pointer">
                  <Upload size={14} />
                  <span>Import local .pmx character files</span>
                  <input
                    type="file"
                    multiple
                    accept=".pmx,.png,.jpg,.jpeg,.bmp,.tga"
                    onChange={(e) => handleImportCustomPmx(e.target.files)}
                    className="hidden"
                  />
                </label>
                {customModelMessage && <p className="text-[11px] text-cyan-700 dark:text-cyan-300">{customModelMessage}</p>}
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-600 dark:text-slate-400">Poses &amp; Atmosphere</div>
                <div className="flex flex-wrap gap-2">
                  {(['wave', 'sit', 'stand', 'smile', 'view'] as const).map((act) => (
                    <button
                      key={act}
                      type="button"
                      onClick={() => handleCharacterControl(act)}
                      className="cyber-3d-btn min-h-[38px] rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-3 py-1.5 text-xs text-slate-800 dark:text-white hover:bg-slate-200 dark:hover:bg-white/15 cursor-pointer capitalize"
                    >
                      {act === 'view' ? (fullBody ? 'Portrait' : 'Full body') : act}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  {(['obsidian', 'charcoal', 'violet', 'crimson', 'emerald', 'celestial', 'gold', 'rose'] as MobileThemeAccent[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setThemeColor(c)}
                      className={`cyber-3d-btn min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] capitalize cursor-pointer ${
                        themeColor === c
                          ? `${lockTheme.activeChip} cyber-3d-cyan-active`
                          : 'border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>
        )}

        {/* Settings Panel */}
        <MobileSettingsPanel
          isOpen={showSettings}
          onClose={() => setShowSettings(false)}
          nativeState={nativeState}
          ext={ext}
          onExtChange={updateExt}
          onConfigure={handleConfigure}
          onCheckConnection={handleCheckConnection}
          onClearKey={handleClearKey}
          onClearHistory={handleClearHistory}
          onTestModel={handleTestModel}
          onCheckAvailability={handleCheckAvailability}
          availableModels={availableModels}
          settingsBusy={settingsBusy}
          settingsStatus={settingsStatus}
          modelTestResult={modelTestResult}
          availabilityMessage={availabilityMessage}
          initialSection={settingsSection}
          onOpenStudio={() => {
            setShowSettings(false);
            setShowStudio(true);
          }}
          onRestartOnboarding={() => {
            setShowSettings(false);
            setShowOnboarding(true);
          }}
          diagnosticsJson={JSON.stringify(getDiagnostics())}
          themeColor={themeColor}
          autoReplyState={autoReplyState}
          backgroundStatus={backgroundStatus}
          permissionStatus={permissionStatus}
          onConfigureAutoReply={handleConfigureAutoReply}
          onClearAutoReplyLog={handleClearAutoReplyLog}
          onClearContactMemory={handleClearContactMemory}
          onMinimizeToBackground={handleMinimizeToBackground}
          onHideInterface={handleHideInterface}
          onRefreshBackgroundStatus={refreshBackgroundStatus}
          onGrantFullPermissions={handleGrantFullPermissions}
          onTestAiVoice={handleTestAiVoice}
          onOpenWhatsAppHub={() => {
            setShowSettings(false);
            refreshBackgroundStatus();
            setShowWhatsAppHub(true);
          }}
          onLockNow={() => {
            setLockPinInput('');
            setLockPinError(null);
            setIsVaultLocked(true);
          }}
          onSendDailyDigest={handleSendDailyDigestNow}
          onExportBackup={handleExportAiMaxBackup}
          providerKeysState={providerKeysState}
          testingProviderKey={testingProviderKey}
          onSaveProviderKey={handleSaveProviderKey}
          onDeleteProviderKey={handleDeleteProviderKey}
          onTestProviderKey={handleTestProviderKey}
        />

        <WhatsAppHubModal
          isOpen={showWhatsAppHub}
          onClose={() => setShowWhatsAppHub(false)}
          autoReplyState={autoReplyState}
          nativeState={nativeState}
          onConfigureAutoReply={handleConfigureAutoReply}
          onClearAutoReplyLog={handleClearAutoReplyLog}
          onClearIncomingMessages={handleClearIncomingMessages}
          onOpenPermissions={() => {
            setShowWhatsAppHub(false);
            refreshBackgroundStatus();
            setSettingsSection('permissions');
            setShowSettings(true);
          }}
          onApproveDraft={handleApproveWhatsAppDraft}
          onToggleChatPause={handleToggleWhatsAppChatPause}
          onToggleChatDraft={handleToggleWhatsAppChatDraft}
          onSendDailyDigest={handleSendDailyDigestNow}
          onExportBackup={handleExportAiMaxBackup}
        />

        {/* Dedicated Full-Screen AI Coding Studio */}
        {showCodingStudio && (
          <CodingStudio
            onClose={() => setShowCodingStudio(false)}
            codingMode={codingMode}
            onToggleCodingMode={(enabled) => {
              setCodingMode(enabled);
              setCodingSwitchHint(false);
            }}
            initialPrompt={pendingCodingPrompt}
            onConsumeInitialPrompt={() => setPendingCodingPrompt(null)}
            autoStartCallNonce={autoStartCodingCallNonce}
          />
        )}

        {/* First-run Obsidian Security Keystore Gate (allows offline bypass too) */}
        {showGate && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#02040b]/96 p-4 text-white backdrop-blur-2xl">
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 ${lockTheme.radial}`}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(56,189,248,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(56,189,248,0.03)_1px,transparent_1px)] bg-[size:28px_28px]"
            />

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const key = gateKeyInput.trim();
                if (!key || gateBusy) return;
                setGateBusy(true);
                setGateError(null);
                handleConfigure({
                  key,
                  model: nativeState.model,
                  liveModel: nativeState.liveModel,
                  quality: nativeState.quality,
                  language: nativeState.language,
                  spokenReplies: nativeState.spokenReplies,
                  voiceName: nativeState.voiceName || 'Aoede',
                  speakingStyle: nativeState.speakingStyle || 'natural',
                  personalityMode: nativeState.personalityMode || 'friendly',
                  voicePitch: nativeState.voicePitch ?? 0,
                  dndManual: Boolean(nativeState.dndManual),
                  fallbackAllowed: nativeState.fallbackAllowed !== false,
                });
              }}
              className={`relative z-10 w-[min(92vw,440px)] rounded-2xl border ${lockTheme.cardBorder} bg-[#070b16]/92 p-6 sm:p-8 shadow-[0_32px_90px_rgba(0,0,0,0.8)] backdrop-blur-2xl`}
            >
              <div className="mb-6 flex flex-col items-center text-center">
                <div className="relative mb-4 flex h-20 w-20 items-center justify-center">
                  <div
                    aria-hidden="true"
                    className={`absolute inset-0 rounded-full border ${lockTheme.ringOuter} animate-[spin_9s_linear_infinite]`}
                  />
                  <div
                    aria-hidden="true"
                    className={`absolute inset-1.5 rounded-full border ${lockTheme.ringInner} animate-[spin_6s_linear_infinite_reverse]`}
                  />
                  <img
                    src={darkMaskLogo}
                    alt={BRAND_NAME}
                    className={`h-14 w-14 rounded-full object-cover ring-1 ${lockTheme.avatarRing}`}
                  />
                </div>
                <span className={`font-mono text-[10px] uppercase tracking-[0.26em] ${lockTheme.labelText}`}>
                  Android Keystore · AES-256-GCM
                </span>
                <h1 className="mt-1.5 font-display text-xl font-semibold tracking-tight text-white">
                  Unlock {BRAND_NAME}
                </h1>
                <p className="mt-1.5 text-xs sm:text-sm leading-relaxed text-slate-400">
                  Connect your Google Gemini API key to activate intelligence. Your key stays hardware-encrypted inside this phone.
                </p>
              </div>

              <label
                htmlFor="gate-gemini-key"
                className="mb-1.5 flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-300"
              >
                <span>Gemini API key</span>
                <span className={`text-[10px] ${lockTheme.labelText}`}>Hardware Sealed</span>
              </label>
              <div className="relative flex items-center">
                <input
                  id="gate-gemini-key"
                  type={showGateKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={gateKeyInput}
                  onChange={(e) => setGateKeyInput(e.target.value)}
                  placeholder="AQ.… or AIza…"
                  className={`w-full rounded-xl border border-white/15 bg-[#03050c]/90 py-3 pl-4 pr-11 font-mono text-sm text-white outline-none transition ${lockTheme.focusBorder}`}
                />
                <button
                  type="button"
                  onClick={() => setShowGateKey((v) => !v)}
                  aria-label={showGateKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-2 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-white cursor-pointer"
                >
                  {showGateKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>

              {gateError && (
                <p role="alert" className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {gateError}
                </p>
              )}

              <button
                type="submit"
                disabled={gateBusy || !gateKeyInput.trim()}
                className={`mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r ${lockTheme.cta} px-4 py-3 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-40 cursor-pointer`}
              >
                {gateBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Verifying Keystore…
                  </>
                ) : (
                  <>
                    <KeyRound className="h-4 w-4" /> Unlock &amp; Continue
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  try {
                    window.sessionStorage.setItem(OFFLINE_BYPASS_KEY, 'true');
                  } catch {
                    /* ignore */
                  }
                  setOfflineBypass(true);
                }}
                className="mt-2.5 min-h-[44px] w-full rounded-xl border border-white/10 bg-white/[0.02] px-4 py-2.5 text-xs sm:text-sm text-slate-300 hover:bg-white/[0.06] cursor-pointer"
              >
                Use the character without AI
              </button>

              <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className={`h-3.5 w-3.5 ${lockTheme.labelText}`} /> Stored locally only
                </span>
                <button
                  type="button"
                  onClick={() => openExternalUrl('https://aistudio.google.com/app/apikey')}
                  className={`inline-flex items-center gap-1 ${lockTheme.accentLink} cursor-pointer`}
                >
                  Get a Gemini key <ExternalLink className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Obsidian Vault PIN Lock Screen */}
        {isVaultLocked && Boolean(ext.appLockEnabled && ext.appLockPin) && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${BRAND_NAME} Security Lock`}
            className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-[#02040a]/98 p-5 text-white backdrop-blur-2xl"
          >
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 ${lockTheme.radial}`}
            />
            <div className={`relative z-10 w-[min(92vw,360px)] rounded-2xl border ${lockTheme.cardBorder} bg-[#070b16]/94 p-6 text-center shadow-[0_32px_90px_rgba(0,0,0,0.85)]`}>
              <div className="relative mx-auto mb-4 flex h-20 w-20 items-center justify-center">
                <div
                  aria-hidden="true"
                  className={`absolute inset-0 rounded-full border ${lockTheme.ringOuter} animate-[spin_8s_linear_infinite]`}
                />
                <div
                  aria-hidden="true"
                  className={`absolute inset-1.5 rounded-full border ${lockTheme.ringInner} animate-[spin_6s_linear_infinite_reverse]`}
                />
                <img
                  src={darkMaskLogo}
                  alt={BRAND_NAME}
                  className={`h-14 w-14 rounded-full object-cover ring-1 ${lockTheme.avatarRing}`}
                />
                <span className={`absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border ${lockTheme.cardBorder} bg-[#070b16] ${lockTheme.labelText}`}>
                  <Lock size={13} />
                </span>
              </div>

              <span className={`font-mono text-[10px] uppercase tracking-[0.26em] ${lockTheme.labelText}`}>
                Obsidian Vault · Protected
              </span>
              <h2 className="mt-1 font-display text-lg font-semibold tracking-tight text-white">
                Enter Security PIN
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Unlock {BRAND_NAME} to continue your session.
              </p>

              {/* PIN Progress Dots */}
              <div className="my-5 flex items-center justify-center gap-2.5" aria-hidden="true">
                {Array.from({ length: Math.max(4, ext.appLockPin?.length || 4) }).map((_, i) => (
                  <span
                    key={i}
                    className={`h-3 w-3 rounded-full border transition-all ${
                      i < lockPinInput.length
                        ? `scale-110 ${lockTheme.dotActive}`
                        : 'border-white/20 bg-white/5'
                    }`}
                  />
                ))}
              </div>

              {lockPinError && (
                <p role="alert" className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
                  {lockPinError}
                </p>
              )}

              {/* Tactile 48px Touch Keypad */}
              <div className="grid grid-cols-3 gap-2">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    onClick={() => {
                      const nextPin = `${lockPinInput}${digit}`.slice(0, 8);
                      setLockPinError(null);
                      if (nextPin === ext.appLockPin) {
                        setLockPinInput('');
                        setConfirmPinReset(false);
                        setIsVaultLocked(false);
                      } else {
                        setLockPinInput(nextPin);
                      }
                    }}
                    className={`flex min-h-[48px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] font-mono text-base font-semibold text-white ${lockTheme.keyHover} active:scale-95 transition cursor-pointer`}
                  >
                    {digit}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setLockPinInput('');
                    setLockPinError(null);
                  }}
                  className="flex min-h-[48px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.02] font-mono text-xs uppercase text-slate-400 hover:text-white cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextPin = `${lockPinInput}0`.slice(0, 8);
                    setLockPinError(null);
                    if (nextPin === ext.appLockPin) {
                      setLockPinInput('');
                      setConfirmPinReset(false);
                      setIsVaultLocked(false);
                    } else {
                      setLockPinInput(nextPin);
                    }
                  }}
                  className={`flex min-h-[48px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] font-mono text-base font-semibold text-white ${lockTheme.keyHover} active:scale-95 transition cursor-pointer`}
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLockPinError(null);
                    setLockPinInput((prev) => prev.slice(0, -1));
                  }}
                  className="flex min-h-[48px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.02] font-mono text-xs uppercase text-slate-400 hover:text-white cursor-pointer"
                >
                  Del
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  if (lockPinInput === ext.appLockPin) {
                    setLockPinInput('');
                    setLockPinError(null);
                    setConfirmPinReset(false);
                    setIsVaultLocked(false);
                  } else {
                    setLockPinError('Incorrect PIN. Please try again.');
                    setLockPinInput('');
                  }
                }}
                className={`mt-3 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r ${lockTheme.cta} px-4 py-2.5 text-sm font-semibold text-white hover:brightness-110 cursor-pointer`}
              >
                <Unlock size={15} /> Unlock Vault
              </button>

              {ext.biometricLockEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    if (bridge?.authenticateBiometric) {
                      bridge.authenticateBiometric();
                    } else {
                      setLockPinError('Biometric prompt runs inside the Android APK.');
                    }
                  }}
                  className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-500/12 px-4 py-2 text-sm font-medium text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                >
                  <Fingerprint size={16} /> Unlock with Biometrics
                </button>
              )}

              {!confirmPinReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmPinReset(true)}
                  className="mt-3 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Forgot PIN?
                </button>
              ) : (
                <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200 space-y-2">
                  <p>Resetting PIN also removes the saved Gemini Keystore key for security.</p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        handleClearKey();
                        updateExt({ appLockEnabled: false, appLockPin: '' });
                        setLockPinInput('');
                        setLockPinError(null);
                        setConfirmPinReset(false);
                        setIsVaultLocked(false);
                      }}
                      className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2.5 py-1 font-medium text-rose-100 hover:bg-rose-500/30 cursor-pointer"
                    >
                      Reset PIN &amp; Key
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmPinReset(false)}
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Onboarding Setup Modal (re-openable via Settings -> System -> Start) */}
        {showOnboarding && (
          <MobileOnboarding
            ext={ext}
            onExtChange={updateExt}
            nativeState={nativeState}
            permissionStatus={permissionStatus}
            backgroundStatus={backgroundStatus}
            onGrantFullPermissions={handleGrantFullPermissions}
            onFinish={() => {
              updateExt({ onboardingComplete: true });
              setShowOnboarding(false);
            }}
          />
        )}
      </div>
    </MotionConfig>
  );
}

const DEFAULT_STATE_FALLBACK: NativeState = {
  model: 'gemini-3.5-flash',
  liveModel: 'gemini-3.1-flash-live-preview',
  quality: 'low',
  language: 'hi-IN',
  spokenReplies: false,
  keyConfigured: false,
  keyVerified: false,
  voiceName: 'Aoede',
  speakingStyle: 'natural',
  personalityMode: 'friendly',
  voicePitch: 0,
  dndManual: false,
  fallbackAllowed: true,
  whatsappAutoReplyEnabled: true,
  whatsappAutoSend: true,
  whatsappDirectReplyEnabled: true,
  history: [],
};

function MobileOnboarding({
  ext,
  onExtChange,
  nativeState,
  permissionStatus,
  backgroundStatus,
  onGrantFullPermissions,
  onFinish,
}: {
  ext: MobileExtendedSettings;
  onExtChange: (patch: Partial<MobileExtendedSettings>) => void;
  nativeState: NativeState;
  permissionStatus: PermissionStatus | null;
  backgroundStatus: BackgroundStatus | null;
  onGrantFullPermissions: () => void;
  onFinish: () => void;
}) {
  const steps = ['welcome', 'ai', 'permissions', 'presence', 'done'] as const;
  const [stepIndex, setStepIndex] = useState(0);
  const step = steps[stepIndex];
  const micOk = Boolean(permissionStatus?.microphone || backgroundStatus?.micPermissionGranted);
  const notifOk = Boolean(backgroundStatus?.notificationAccessGranted);
  const accessOk = Boolean(backgroundStatus?.accessibilityAccessGranted);

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/55 dark:bg-black/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={`${BRAND_NAME} Welcome Setup`}
    >
      <div className="cyber-modal-enter w-full max-w-md rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#07080d]/95 p-6 text-left text-slate-900 dark:text-white shadow-2xl">
        <div className="mb-5 flex gap-1.5">
          {steps.map((s, i) => (
            <span key={s} className={`h-1 flex-1 rounded-sm ${i <= stepIndex ? 'bg-cyan-500 dark:bg-cyan-400' : 'bg-slate-200 dark:bg-white/10'}`} />
          ))}
        </div>

        {step === 'welcome' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2.5 text-cyan-600 dark:text-cyan-300">
              <Sparkles size={20} />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Hi, I&apos;m {BRAND_NAME}</h2>
            </div>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              I&apos;m your {BRAND_NAME} companion on Android. I can chat in Hindi, Bengali, Hinglish or English, open apps, run WhatsApp Auto-Reply, and code in Studio.
            </p>
          </div>
        )}

        {step === 'ai' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2.5 text-cyan-600 dark:text-cyan-300">
              <Brain size={20} />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">My brain</h2>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] px-4 py-3">
              <div className="text-sm font-medium text-slate-900 dark:text-white">Brain: {nativeState.model === 'auto' ? 'Auto (recommended)' : nativeState.model}</div>
              <div className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                {nativeState.keyConfigured ? 'Gemini API key saved in Android Keystore.' : 'Add your Gemini key in Settings → AI models & keys.'}
              </div>
            </div>
          </div>
        )}

        {step === 'permissions' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2.5 text-amber-500 dark:text-amber-300">
              <ShieldCheck size={20} />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Android Permissions</h2>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Grant recommended permissions so Live Voice and WhatsApp Auto-Reply work smoothly.
            </p>
            <div className="space-y-2 text-sm">
              {[
                { label: 'Microphone & Contacts', ok: micOk },
                { label: 'Notification Listener (WhatsApp)', ok: notifOk },
                { label: 'Accessibility Direct Reply', ok: accessOk },
              ].map((perm) => (
                <div
                  key={perm.label}
                  className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] px-3.5 py-2.5"
                >
                  <span className="font-medium text-slate-800 dark:text-slate-100">{perm.label}</span>
                  <span className={`inline-flex items-center gap-1 text-xs font-semibold ${perm.ok ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}`}>
                    <CheckCircle2 size={14} /> {perm.ok ? 'Granted' : 'Needs setup'}
                  </span>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={onGrantFullPermissions}
              className="dm-press flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-4 py-2.5 text-sm font-semibold text-cyan-800 dark:text-cyan-100 hover:bg-cyan-500/25 cursor-pointer"
            >
              <ShieldCheck size={16} /> Grant Recommended Permissions
            </button>
          </div>
        )}

        {step === 'presence' && (
          <div className="space-y-3">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">How chatty should I be?</h2>
            <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] px-4 py-3">
              <span className="text-sm text-slate-900 dark:text-white">Proactivity</span>
              <select
                value={ext.proactivity}
                onChange={(e) => onExtChange({ proactivity: e.target.value as MobileExtendedSettings['proactivity'] })}
                className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2.5 py-1.5 text-sm text-slate-900 dark:text-white"
              >
                <option value="quiet">Quiet</option>
                <option value="balanced">Balanced</option>
                <option value="lively">Lively</option>
              </select>
            </div>
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] px-4 py-3">
              <span className="text-sm text-slate-900 dark:text-white">Animations</span>
              <input
                type="checkbox"
                checked={ext.animations}
                onChange={(e) => onExtChange({ animations: e.target.checked })}
                className="h-4 w-4 accent-cyan-500"
              />
            </label>
          </div>
        )}

        {step === 'done' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2.5 text-cyan-600 dark:text-cyan-300">
              <PartyPopper size={20} />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">All set</h2>
            </div>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Tap Live Call to talk naturally, or type below. Everything can be configured anytime in Settings.
            </p>
          </div>
        )}

        <div className="mt-6 flex items-center justify-between">
          {stepIndex > 0 ? (
            <button
              type="button"
              onClick={() => setStepIndex((i) => i - 1)}
              className="flex min-h-[40px] items-center gap-1 rounded-xl px-3 py-2 text-sm text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
            >
              <ArrowLeft size={14} /> Back
            </button>
          ) : (
            <button
              type="button"
              onClick={onFinish}
              className="min-h-[40px] rounded-xl px-3 py-2 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-300 cursor-pointer"
            >
              Skip setup
            </button>
          )}
          {step === 'done' ? (
            <button
              type="button"
              onClick={onFinish}
              className="flex min-h-[40px] items-center gap-1 rounded-xl border border-cyan-500/45 bg-cyan-500/15 dark:border-cyan-300/40 dark:bg-cyan-400/20 px-4 py-2 text-sm font-medium text-cyan-900 dark:text-cyan-50 hover:bg-cyan-500/25 cursor-pointer"
            >
              Start <ArrowRight size={14} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStepIndex((i) => i + 1)}
              className="flex min-h-[40px] items-center gap-1 rounded-xl border border-cyan-500/45 bg-cyan-500/15 dark:border-cyan-300/40 dark:bg-cyan-400/20 px-4 py-2 text-sm font-medium text-cyan-900 dark:text-cyan-50 hover:bg-cyan-500/25 cursor-pointer"
            >
              Next <ArrowRight size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
