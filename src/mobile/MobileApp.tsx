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
} from 'lucide-react';
import { motion, AnimatePresence, MotionConfig, useReducedMotion } from 'motion/react';
import { MyraaAudioSession, type LiveState } from '../lib/audio';
import { MyraaCoreVisualizer, type MyraaEmotion } from '../components/MyraaCoreVisualizer';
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
import {
  MOBILE_MODELS,
  getMobileBridge,
  loadExtendedSettings,
  loadNativeState,
  openExternalUrl,
  saveExtendedSettings,
  savePreviewNativeState,
  type BackgroundStatus,
  type MobileBridge,
  type MobileExtendedSettings,
  type NativeState,
  type PermissionStatus,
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

const DEFAULT_AUTOREPLY_STATE: WhatsAppAutoReplyState = {
  enabled: false,
  autoSend: true,
  includeGroups: false,
  directReplyEnabled: true,
  notificationAccessGranted: false,
  directReplyAccessGranted: false,
  batteryOptimizationIgnored: false,
  logs: [],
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

function detectBrowserTtsLang(text: string, preferred: string): string {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN';
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  const lower = text.toLowerCase();
  const bnMatches = lower.match(/\b(kemon|korcho|korchi|korbo|koro|bhalo|valo|achen|acho|achi|ami|tumi|apni|amake|tomake|amar|tomar|apnar|kothay|ekhon|ajke|hoyeche|hobe|jabo|bolcho|bolchi|dao|nao|dhonnobad|nomoshkar|bangla|lagbe|chai)\b/g)?.length ?? 0;
  const hiMatches = lower.match(/\b(kya|kaise|kaisa|kaisi|hai|hain|hoon|hu|haan|nahi|mujhe|mera|meri|tum|aap|karo|theek|thik|bhai|accha|namaste|shukriya|batao|samjhao|kaun|kyun|abhi)\b/g)?.length ?? 0;
  if (bnMatches > 0 && bnMatches >= hiMatches) return 'bn-IN';
  if (hiMatches > 0 && hiMatches > bnMatches) return 'hi-IN';
  if (preferred === 'bn-IN' || preferred === 'en-IN' || preferred === 'en-US') return preferred;
  return 'hi-IN';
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
        description: `MYRAA wants to launch the installed app "${action.app}".`,
      };
    case 'search_youtube':
      return {
        capability: 'BROWSE_WEB',
        label: 'Search YouTube',
        description: `MYRAA wants to search YouTube for "${action.query}".`,
      };
    case 'search_web':
      return {
        capability: 'BROWSE_WEB',
        label: 'Search browser',
        description: `MYRAA wants to search the web for "${action.query}".`,
      };
    case 'whatsapp_message':
      return {
        capability: 'SEND_MESSAGE',
        label: 'Prepare WhatsApp draft',
        description: `MYRAA wants to prepare a WhatsApp message draft to "${action.recipient}": "${action.message}". You will still tap Send yourself.`,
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
  const [themeColor, setThemeColor] = useState<string>('charcoal');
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

  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsStatus, setSettingsStatus] = useState('');
  const [availableModels, setAvailableModels] = useState<Set<string> | null>(null);
  const [modelTestResult, setModelTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [availabilityMessage, setAvailabilityMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [memories, setMemories] = useState<Memory[]>(() => loadInitialMemories());
  const [pendingApproval, setPendingApproval] = useState<PendingMobileApproval | null>(null);
  const [voiceInputActive, setVoiceInputActive] = useState(false);
  const [autoReplyState, setAutoReplyState] = useState<WhatsAppAutoReplyState>(() => loadAutoReplyState(bridge));
  const [backgroundStatus, setBackgroundStatus] = useState<BackgroundStatus | null>(() => loadBackgroundStatus(bridge));
  const [permissionStatus, setPermissionStatus] = useState<PermissionStatus | null>(() => loadPermissionStatus(bridge));

  const [avatarLoaded, setAvatarLoaded] = useState(false);
  const [fullBody, setFullBody] = useState(true);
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

  const modelPopoverRef = useRef<HTMLDivElement>(null);
  const wakeDetectorRef = useRef<MyraaWakeWordDetector | null>(null);
  const toggleVoiceRef = useRef<() => void>(() => {});
  const sendTextPromptRef = useRef<(text: string, fromVoice?: boolean) => Promise<void>>(async () => {});
  const [messagesLog, setMessagesLog] = useState<Array<{ role: string; text: string }>>(() =>
    loadNativeState().history.slice(-8).map((h) => ({ role: h.role, text: h.text })),
  );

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

  const speakWithAssistantVoice = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean || nativeStateRef.current.dndManual) return;
      if (bridge) {
        bridge.speak(clean);
        return;
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(clean);
        const lang = detectBrowserTtsLang(clean, nativeStateRef.current.language);
        u.lang = lang;
        u.volume = 1.0;
        u.rate = 0.98;
        const pitch = Math.max(0, Math.min(5, nativeStateRef.current.voicePitch ?? 0));
        u.pitch = 1.0 + pitch * 0.08;
        const voices = window.speechSynthesis.getVoices?.() || [];
        const match = voices.find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
        if (match) u.voice = match;
        u.onstart = () => setLocalSpeaking(true);
        u.onend = () => setLocalSpeaking(false);
        u.onerror = () => setLocalSpeaking(false);
        window.speechSynthesis.speak(u);
      }
    },
    [bridge],
  );

  const refreshBackgroundStatus = useCallback(() => {
    setBackgroundStatus(loadBackgroundStatus(bridge));
    setAutoReplyState(loadAutoReplyState(bridge));
    setPermissionStatus(loadPermissionStatus(bridge));
  }, [bridge]);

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
        ACCESS_CAMERA: 'allow',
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
      whatsappAutoReply: autoReplyState.enabled && autoReplyState.notificationAccessGranted,
      ...(extRef.current.verboseLogs ? { trace: traceEventsRef.current } : {}),
    }),
    [autoReplyState.enabled, autoReplyState.notificationAccessGranted],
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
    const session = liveSessionRef.current;
    liveSessionRef.current = null;
    setAudioSession(null);
    if (session) cancelMobileActions();
    session?.disconnect();
    bridge?.endLive();
    setLiveState('disconnected');
    setCharacterState('idle');
  }, [bridge, cancelMobileActions]);

  // Execute Android native action with PC control & safety permission checks
  const runMobileActionWithPolicy = useCallback(
    async (name: string, rawArgs: unknown): Promise<any> => {
      const actionObj = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as MobileAction;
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

      if (event.type === 'state' && event.state) {
        const nextState: NativeState = { ...DEFAULT_STATE_FALLBACK, ...event.state };
        setNativeState(nextState);
        setMessagesLog((nextState.history || []).slice(-8).map((h) => ({ role: h.role, text: h.text })));
        setAutoReplyState(loadAutoReplyState(bridge));
        setBackgroundStatus(loadBackgroundStatus(bridge));
        setPermissionStatus(loadPermissionStatus(bridge));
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
        const replyText = String(event.text || '');
        const wasVoicePrompt = voiceOriginatedRef.current;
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
          if (wasVoicePrompt && !nativeStateRef.current.spokenReplies && !nativeStateRef.current.dndManual) {
            bridge.speak(replyText);
          }
        } else if (wasVoicePrompt) {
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

      if (event.type === 'speech') {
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
  }, [appendMessageLog, bridge, loadAvatar, recordTrace, speakWithAssistantVoice, stopVoice]);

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
    if (bridge?.setWakeWordConfig) {
      wakeDetectorRef.current?.stop();
      const shouldListen =
        ext.wakeWordEnabled && liveState === 'disconnected' && !voiceInputActive && !ext.uiHidden;
      bridge.setWakeWordConfig(shouldListen, ext.wakePhrase, ext.sensitivity, nativeState.language);
      return () => {
        bridge.setWakeWordConfig?.(false, ext.wakePhrase, ext.sensitivity, nativeState.language);
      };
    }

    if (!wakeDetectorRef.current) {
      wakeDetectorRef.current = new MyraaWakeWordDetector();
    }
    const det = wakeDetectorRef.current;
    if (ext.wakeWordEnabled && liveState === 'disconnected' && !voiceInputActive) {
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
  }, [bridge, ext.wakeWordEnabled, ext.wakePhrase, ext.sensitivity, ext.uiHidden, liveState, nativeState.language, voiceInputActive]);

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
          voicePitch:
            typeof payload.voicePitch === 'number' ? payload.voicePitch : nativeStateRef.current.voicePitch,
          dndManual: typeof payload.dndManual === 'boolean' ? payload.dndManual : nativeStateRef.current.dndManual,
          fallbackAllowed:
            typeof payload.fallbackAllowed === 'boolean'
              ? payload.fallbackAllowed
              : nativeStateRef.current.fallbackAllowed,
          keyConfigured:
            typeof payload.key === 'string' && payload.key.trim()
              ? true
              : nativeStateRef.current.keyConfigured,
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
      const next = { ...nativeStateRef.current, keyConfigured: false, keyVerified: false };
      setNativeState(next);
      savePreviewNativeState(next);
    }
    setAvailableModels(null);
  }, [bridge]);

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
        if (role === 'user') {
          setUserCaption((prev) => (liveTranscriptRef.current.role === 'user' ? prev + text : text));
          setModelCaption('');
          setCharacterState('thinking');
        } else {
          setModelCaption((prev) => {
            const next = liveTranscriptRef.current.role === 'model' ? prev + text : text;
            lastReplyRef.current = next;
            setActiveEmotion(detectEmotionFromText(next));
            return next;
          });
          setUserCaption('');
        }
        liveTranscriptRef.current = { role, text };
        appendMessageLog(role, text);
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
    setNoticeText('Connecting to MYRAA Live…');
    void session.connect(true);
  }, [appendMessageLog, bridge, recordTrace, runMobileActionWithPolicy, stopVoice, textBusy, voiceInputActive]);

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
          void sendTextPromptRef.current(transcript.trim(), true);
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
        if (fromVoice && result?.message && extRef.current.speakTaskUpdates === 'none') {
          speakWithAssistantVoice(result.message);
        }
        return;
      }

      // 2. If Live voice session is open, route text into Live session
      if (liveSessionRef.current && liveSessionRef.current.getState() !== 'disconnected') {
        liveSessionRef.current.sendText(text);
        setUserCaption(text);
        appendMessageLog('user', text);
        return;
      }

      // 3. Atmosphere theme commands (mirrors web app)
      const themeMatch = /\b(?:atmosphere|background|theme)\b.*\b(violet|crimson|emerald|celestial|gold|rose|charcoal)\b/i.exec(text);
      if (themeMatch) {
        const chosen = themeMatch[1].toLowerCase();
        setThemeColor(chosen);
        const msg = `Shifted aesthetic atmosphere to ${chosen}.`;
        setModelCaption(msg);
        if (fromVoice) speakWithAssistantVoice(msg);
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
        if (fromVoice) speakWithAssistantVoice(msg);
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
            description: 'Allow MYRAA to send this message to Google Gemini using your saved API key.',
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
    [appendMessageLog, bridge, recordTrace, runMobileActionWithPolicy, speakWithAssistantVoice, textBusy, updateExt],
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

  const getAmbientStyles = () => {
    switch (themeColor) {
      case 'violet':
        return 'from-purple-950/40 via-violet-950/20 to-slate-950';
      case 'crimson':
        return 'from-red-950/40 via-orange-950/20 to-slate-950';
      case 'emerald':
        return 'from-emerald-950/40 via-teal-950/20 to-slate-950';
      case 'celestial':
        return 'from-sky-950/45 via-indigo-950/25 to-slate-950';
      case 'gold':
        return 'from-amber-950/30 via-yellow-950/15 to-slate-950';
      case 'rose':
        return 'from-rose-950/40 via-pink-950/20 to-slate-950';
      case 'charcoal':
      default:
        return 'from-slate-900/50 via-slate-950/30 to-slate-950';
    }
  };

  const brainName =
    nativeState.model === 'auto'
      ? 'Auto'
      : MOBILE_MODELS.find((m) => m.id === nativeState.model)?.displayName ?? nativeState.model;

  const presenceLabel =
    liveState === 'connecting'
      ? 'Connecting live…'
      : liveState === 'speaking'
        ? 'Speaking with you'
        : liveState === 'listening'
          ? 'Live · listening to you'
          : 'Here with you';

  const showGate = !nativeState.keyConfigured && !offlineBypass && !showSettings;

  const activeTextType = modelCaption ? 'model' : userCaption ? 'user' : 'status';
  const activeSubtitle = modelCaption
    ? modelCaption
    : userCaption
      ? userCaption
      : liveState === 'listening'
        ? 'I am listening. Speak freely...'
        : liveState === 'connecting'
          ? 'Connecting voice…'
          : 'Type a message or start voice.';

  const handleConfigureAutoReply = useCallback(
    (patch: { enabled?: boolean; autoSend?: boolean; includeGroups?: boolean; directReplyEnabled?: boolean }) => {
      setAutoReplyState((prev) => {
        const next: WhatsAppAutoReplyState = {
          ...prev,
          ...patch,
        };
        if (bridge?.configureWhatsAppAutoReply) {
          bridge.configureWhatsAppAutoReply(
            JSON.stringify({
              enabled: next.enabled,
              autoSend: next.autoSend,
              includeGroups: next.includeGroups,
              directReplyEnabled: next.directReplyEnabled !== false,
            }),
          );
        } else {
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
    setShowGuide(false);
    setShowModelPopover(false);
  }, [updateExt]);

  const isInterfaceHidden = Boolean(ext.uiHidden || ext.companionMode === 'hidden') && !showSettings;

  const scaleClass = !fullBody
    ? 'scale-110'
    : ext.companionScale >= 1.35
      ? 'scale-110'
      : ext.companionScale <= 0.75
        ? 'scale-90'
        : 'scale-100';

  const standOutClass =
    ext.standOut >= 0.8 ? 'brightness-110 contrast-105' : ext.standOut <= 0.3 ? 'opacity-80' : 'opacity-100';

  return (
    <MotionConfig reducedMotion={uiMotion ? 'never' : 'always'}>
      <div
        id="myraa-holographic-desktop"
        data-ui-motion={uiMotion ? 'full' : 'reduced'}
        className={`relative w-full h-[100dvh] overflow-hidden bg-[#020205] text-white ${getAmbientStyles()} theme-transition flex flex-col justify-between p-3 sm:p-8 select-none`}
      >
        {/* Ambient background glows */}
        <div className="absolute top-[-10%] left-[-10%] w-[420px] h-[420px] bg-purple-900/15 rounded-full blur-[120px] pointer-events-none" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[520px] h-[520px] bg-cyan-900/15 rounded-full blur-[140px] pointer-events-none" />
        <div className="absolute top-[20%] right-[10%] w-[260px] h-[260px] bg-indigo-800/10 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.012)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.012)_1px,transparent_1px)] bg-[size:32px_32px] pointer-events-none opacity-40" />

        {/* FULL VIEWPORT HOLOGRAPHIC + OPTIONAL 3D PMX STAGE */}
        <div
          className={`absolute inset-0 z-0 pointer-events-auto select-none transition-all duration-300 ${scaleClass} ${standOutClass} ${
            isInterfaceHidden ? 'opacity-25 pointer-events-none' : ''
          }`}
        >
          <div
            id="avatar"
            ref={avatarHostRef}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              avatarSystemRef.current?.setPointer(
                ((e.clientX - box.left) / box.width) * 2 - 1,
                1 - ((e.clientY - box.top) / box.height) * 2,
              );
            }}
            className={`absolute inset-0 z-15 ${avatarLoaded ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          />
          {!avatarLoaded && (
            <MyraaCoreVisualizer
              session={audioSession}
              state={liveState}
              themeColor={themeColor}
              activeEmotion={activeEmotion}
              characterState={characterState}
              reflectionStrength={ext.characterShine / 50}
              animateBackground={uiMotion}
            />
          )}
        </div>

        {/* MINIMIZED / HIDDEN ASSISTANT PILL (keeps voice & background services accessible) */}
        {isInterfaceHidden && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full border border-cyan-400/30 bg-slate-950/90 px-4 py-2 shadow-[0_12px_40px_rgba(0,0,0,0.8)] backdrop-blur-2xl">
            <span
              className={`h-2 w-2 rounded-full ${
                autoReplyState.enabled && autoReplyState.notificationAccessGranted
                  ? 'bg-emerald-400 animate-pulse'
                  : 'bg-cyan-400'
              }`}
            />
            <span className="text-[11px] font-mono tracking-wider text-slate-200">
              DARK MYRAA
              {autoReplyState.enabled && autoReplyState.notificationAccessGranted ? ' · WA Auto-Reply ON' : ''}
            </span>
            <button
              type="button"
              onClick={() => updateExt({ uiHidden: false, companionMode: 'interactive' })}
              className="rounded-full border border-cyan-400/40 bg-cyan-500/20 px-3 py-1 text-[11px] font-medium text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
            >
              Show
            </button>
            <button
              type="button"
              onClick={handleToggleVoice}
              aria-label="Toggle live voice"
              className={`rounded-full border px-2.5 py-1 text-[11px] cursor-pointer ${
                liveState !== 'disconnected'
                  ? 'border-cyan-400/50 bg-cyan-500/25 text-cyan-100'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
              }`}
            >
              {liveState === 'disconnected' ? 'Live' : 'Stop'}
            </button>
            {bridge?.minimizeToBackground && (
              <button
                type="button"
                onClick={handleMinimizeToBackground}
                aria-label="Minimize app"
                className="rounded-full border border-white/15 bg-white/5 p-1.5 text-slate-300 hover:text-white cursor-pointer"
                title="Minimize to Android background"
              >
                <Minimize2 size={12} />
              </button>
            )}
          </div>
        )}

        {/* HEADER BAR matching DARK MYRAA screenshots */}
        <header className="relative z-30 flex flex-wrap items-center justify-between gap-2 w-full max-w-6xl mx-auto rounded-2xl border border-white/10 bg-slate-950/80 px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-lg backdrop-blur-xl select-none">
          <div className="flex items-center gap-2">
            <span className="text-xs sm:text-sm font-semibold tracking-[0.26em] sm:tracking-[0.3em] text-slate-100 uppercase font-sans">
              DARK MYRAA
            </span>
            <div
              className={`w-1.5 h-1.5 rounded-full ${
                liveState === 'listening' || liveState === 'speaking' ? 'bg-cyan-400 animate-pulse' : 'bg-white/15'
              }`}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-4">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="flex items-center gap-1 text-slate-300 hover:text-white transition text-xs font-mono tracking-widest cursor-pointer"
              title="Conversation suggestions"
              aria-label="Conversation suggestions"
              aria-expanded={showGuide}
            >
              <Compass size={14} />
              <span className="hidden sm:inline">TOPICS</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMemoryDashboard((v) => !v)}
              className="flex items-center gap-1 text-slate-300 hover:text-white transition text-xs font-mono tracking-widest cursor-pointer"
              title="Memories"
              aria-label="Memories"
              aria-expanded={showMemoryDashboard}
            >
              <Brain size={14} />
              <span className="hidden sm:inline">RECALLS</span>
            </button>

            <button
              type="button"
              onClick={() => setShowStudio(true)}
              className="flex items-center gap-1 text-slate-300 hover:text-white transition text-xs font-mono tracking-widest cursor-pointer"
              aria-label="Character Studio"
              title="Character Studio"
            >
              <Sparkles size={14} />
              <span className="hidden sm:inline">CHARACTER</span>
            </button>

            {/* Header Brain Model Chip + quick popover */}
            <div ref={modelPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => setShowModelPopover((v) => !v)}
                aria-expanded={showModelPopover}
                aria-haspopup="dialog"
                className={`flex items-center gap-1 text-xs font-mono tracking-wider transition cursor-pointer ${
                  showModelPopover ? 'text-cyan-300' : 'text-slate-300 hover:text-white'
                }`}
                aria-label="Choose AI model"
              >
                <Brain size={14} />
                <span className="max-w-[6.5rem] sm:max-w-[9rem] truncate uppercase text-[10px] sm:text-xs">
                  {brainName}
                </span>
                <ChevronDown size={11} />
              </button>

              <AnimatePresence>
                {showModelPopover && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    role="dialog"
                    aria-label="AI models"
                    className="fixed sm:absolute right-3 sm:right-0 top-14 sm:top-8 z-50 w-[min(92vw,21rem)] rounded-2xl border border-white/10 bg-slate-950/95 p-4 shadow-2xl backdrop-blur-2xl"
                  >
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="text-[10px] font-mono uppercase tracking-widest text-slate-400">
                        Brain AI Model
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setShowModelPopover(false);
                          setSettingsSection('ai');
                          setShowSettings(true);
                        }}
                        className="text-[10px] font-mono text-cyan-300 hover:underline cursor-pointer"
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
                        className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                          nativeState.model === 'auto'
                            ? 'border-cyan-400/50 bg-cyan-400/10'
                            : 'border-white/5 bg-white/[0.03] hover:bg-white/[0.07]'
                        }`}
                      >
                        <span className="mt-0.5 w-3.5 shrink-0 text-cyan-300">
                          {nativeState.model === 'auto' && <Check size={14} />}
                        </span>
                        <span>
                          <span className="block text-xs font-medium text-white">Auto (recommended)</span>
                          <span className="block text-[10px] text-slate-400">Switches automatically on quota limits</span>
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
                          className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                            nativeState.model === m.id
                              ? 'border-cyan-400/50 bg-cyan-400/10'
                              : 'border-white/5 bg-white/[0.03] hover:bg-white/[0.07]'
                          }`}
                        >
                          <span className="mt-0.5 w-3.5 shrink-0 text-cyan-300">
                            {nativeState.model === m.id && <Check size={14} />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-white">{m.displayName}</span>
                            <span className="block truncate text-[10px] text-slate-400">{m.description}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={handleHideInterface}
              className="flex items-center gap-1 text-slate-300 hover:text-white transition text-xs font-mono tracking-widest cursor-pointer"
              title="Hide interface while background features run"
              aria-label="Hide assistant interface"
            >
              <EyeOff size={14} />
            </button>

            <button
              id="settings"
              type="button"
              onClick={() => {
                if (showSettings) {
                  setShowSettings(false);
                } else {
                  refreshBackgroundStatus();
                  setSettingsSection('general');
                  setShowSettings(true);
                }
              }}
              className={`flex items-center gap-1.5 transition text-xs font-mono tracking-widest cursor-pointer ${
                showSettings ? 'text-cyan-400 opacity-100 font-semibold' : 'text-slate-300 hover:text-white'
              }`}
              title="MYRAA Configuration"
              aria-label="Settings"
              aria-expanded={showSettings}
              aria-haspopup="dialog"
            >
              <SettingsIcon size={14} className={showSettings ? 'animate-spin [animation-duration:6s]' : ''} />
              <span className="hidden xs:inline sm:inline">SETTINGS</span>
            </button>
          </div>
        </header>

        {/* CENTER STAGE: Presence badge + Cinematic Subtitles + Topics + Errors */}
        <main
          className={`relative z-10 flex-1 w-full max-w-4xl mx-auto flex flex-col items-center justify-between py-2 sm:py-4 min-h-0 ${
            isInterfaceHidden ? 'hidden' : ''
          }`}
        >
          <div className="flex w-full items-center justify-between px-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-slate-950/75 px-3 py-1 text-[10px] font-mono tracking-wider text-slate-300 backdrop-blur">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  liveState !== 'disconnected' ? 'bg-cyan-400 animate-pulse' : 'bg-emerald-400'
                }`}
              />
              <span id="presence">{presenceLabel}</span>
            </span>
            {nativeState.dndManual && (
              <span className="rounded-full border border-amber-400/25 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-mono text-amber-200">
                DND ON
              </span>
            )}
          </div>

          {/* Cinematic dialogue overlay */}
          <div
            id="cinematic-subtitles"
            className="w-full max-w-3xl flex flex-col items-center justify-center text-center px-3 sm:px-6 relative z-20 mt-auto mb-2 sm:mb-4 pointer-events-none min-h-[4rem] max-h-[34vh] overflow-y-auto"
          >
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTextType}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="flex flex-col items-center justify-center w-full"
              >
                {activeTextType === 'model' && (
                  <h2 className="text-base sm:text-2xl font-light text-white leading-relaxed tracking-wide font-display max-w-2xl drop-shadow-[0_2px_20px_rgba(0,0,0,0.9)]">
                    {activeSubtitle}
                  </h2>
                )}
                {activeTextType === 'user' && (
                  <p className="text-cyan-300 font-mono text-xs sm:text-base tracking-wider flex items-center justify-center gap-2 drop-shadow-[0_1px_10px_rgba(0,0,0,0.85)] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                    <span>&ldquo;{activeSubtitle}&rdquo;</span>
                  </p>
                )}
                {activeTextType === 'status' && liveState !== 'disconnected' && (
                  <span className="rounded-full border border-white/10 bg-slate-950/85 px-4 py-2 text-xs sm:text-sm font-medium text-slate-200 font-sans shadow-lg">
                    {activeSubtitle}
                  </span>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Hidden live transcript mirror for QA instrumentation & accessibility */}
          <div id="messages" role="log" aria-live="polite" className="sr-only">
            {messagesLog.map((m, i) => (
              <p key={i}>
                {m.role}: {m.text}
              </p>
            ))}
          </div>

          {/* Status notice line */}
          <p id="notice" role="status" className="text-[11px] font-mono text-amber-200/90 text-center px-4 min-h-4 empty:hidden">
            {noticeText}
          </p>

          {/* Interactive Topics Guide */}
          <AnimatePresence>
            {showGuide && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 10 }}
                className="mt-4 p-5 rounded-2xl border border-white/10 bg-slate-900/95 backdrop-blur-2xl max-w-md text-left w-full absolute z-40 shadow-2xl"
              >
                <div className="flex items-center justify-between mb-3 text-white">
                  <div className="flex items-center gap-1.5 font-display text-sm font-bold tracking-wide">
                    <Compass size={16} className="text-indigo-400" />
                    <span>PLAYFUL CORE SUGGESTIONS</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowGuide(false)}
                    className="text-slate-400 hover:text-white transition cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
                <p className="text-xs text-slate-400 mb-3 font-mono leading-relaxed">
                  MYRAA runs Android actions and replies naturally in Hindi, Hinglish or English. Tap any prompt to try:
                </p>
                <div className="space-y-2 text-xs text-indigo-300">
                  {[
                    {
                      prompt: 'Change atmosphere of your core to crimson',
                      hint: 'Shifts theme color background',
                    },
                    {
                      prompt: 'Open YouTube and search for Lofi chill beats',
                      hint: 'Opens YouTube app or browser directly',
                    },
                    {
                      prompt: 'Open WhatsApp',
                      hint: 'Launches installed WhatsApp on Android',
                    },
                    {
                      prompt: 'Tell me a witty joke in Hinglish',
                      hint: 'Converses with Gemini Brain',
                    },
                  ].map((item) => (
                    <button
                      key={item.prompt}
                      type="button"
                      onClick={() => {
                        setShowGuide(false);
                        void sendTextPrompt(item.prompt);
                      }}
                      className="w-full text-left p-2.5 rounded-xl bg-white/5 border border-white/5 hover:bg-white/10 transition cursor-pointer text-slate-200"
                    >
                      ⚡ &ldquo;{item.prompt}&rdquo;
                      <span className="text-[10px] font-mono text-indigo-400 block mt-0.5 font-medium">
                        {item.hint}
                      </span>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Pending Permission Approval Card (when capability = Ask) */}
          <AnimatePresence>
            {pendingApproval && ext.showTaskHud && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className="absolute bottom-2 z-40 w-full max-w-md rounded-2xl border border-amber-400/30 bg-slate-950/95 p-4 shadow-2xl backdrop-blur-2xl"
                role="alertdialog"
                aria-label="Action approval"
              >
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 shrink-0 text-amber-300" size={18} />
                  <div className="min-w-0 flex-1">
                    <h4 className="text-xs font-semibold text-white">{pendingApproval.label}</h4>
                    <p className="mt-1 text-xs leading-relaxed text-slate-300">{pendingApproval.description}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => pendingApproval.resolve('allow_once')}
                        className="rounded-lg bg-cyan-500/20 border border-cyan-400/40 px-3 py-1.5 text-[11px] font-medium text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
                      >
                        Allow once
                      </button>
                      <button
                        type="button"
                        onClick={() => pendingApproval.resolve('allow_always')}
                        className="rounded-lg bg-white/5 border border-white/10 px-3 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 cursor-pointer"
                      >
                        Always allow
                      </button>
                      <button
                        type="button"
                        onClick={() => pendingApproval.resolve('deny')}
                        className="rounded-lg bg-rose-500/15 border border-rose-400/30 px-3 py-1.5 text-[11px] text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                      >
                        Block
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Error Banner */}
          <AnimatePresence>
            {errorText && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className="mt-2 flex items-start gap-3 p-3.5 rounded-2xl border border-rose-500/20 bg-rose-950/50 backdrop-blur-xl max-w-md w-full text-left z-30"
              >
                <CircleAlert className="text-rose-400 shrink-0 mt-0.5" size={16} />
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-semibold text-rose-300">MYRAA needs attention</h4>
                  <p className="text-xs text-rose-200 mt-1 leading-relaxed break-words">{errorText}</p>
                  <button
                    type="button"
                    onClick={() => setErrorText(null)}
                    className="mt-1.5 text-[10px] font-bold text-rose-400 underline font-mono uppercase cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* DARK MYRAA COMMUNITY + DEVELOPER PANEL */}
        <section
          className={`dark-myraa-community relative z-20 w-full max-w-4xl mx-auto mb-2 ${
            isInterfaceHidden || ext.companionMode === 'focus' ? 'hidden' : ''
          }`}
          aria-label="Developers and community"
        >
          <div className="dark-myraa-section-heading">
            <span>BUILT BY</span>
            <b>THE DEVELOPERS</b>
            <i />
          </div>
          <div className="dark-myraa-developers">
            <article className="dark-myraa-profile dark-myraa-profile--purple">
              <div className="dark-myraa-avatar">
                S<span>●</span>
              </div>
              <div className="dark-myraa-profile-copy">
                <small>FOUNDER / DEVELOPER</small>
                <strong>SKSEFA OFFICIAL</strong>
                <a
                  href="https://youtube.com/@sksefa.official"
                  onClick={(e) => {
                    e.preventDefault();
                    openExternalUrl('https://youtube.com/@sksefa.official');
                  }}
                >
                  ▶ &nbsp; SUBSCRIBE ON YOUTUBE
                </a>
              </div>
            </article>
            <article className="dark-myraa-profile dark-myraa-profile--blue">
              <div className="dark-myraa-avatar">
                H<span>●</span>
              </div>
              <div className="dark-myraa-profile-copy">
                <small>DEVELOPER / CYBER TECH</small>
                <strong>HACKING CYBER</strong>
                <a
                  href="https://youtube.com/@hackingcyber-q4s"
                  onClick={(e) => {
                    e.preventDefault();
                    openExternalUrl('https://youtube.com/@hackingcyber-q4s');
                  }}
                >
                  ▶ &nbsp; SUBSCRIBE ON YOUTUBE
                </a>
              </div>
            </article>
          </div>
          <div className="dark-myraa-groups">
            <a
              href="https://chat.whatsapp.com/CIXDNgeHjgk9hAVH8PWWgm?s=cl&p=a&iam=2"
              onClick={(e) => {
                e.preventDefault();
                openExternalUrl('https://chat.whatsapp.com/CIXDNgeHjgk9hAVH8PWWgm?s=cl&p=a&iam=2');
              }}
            >
              ◉ &nbsp; WHATSAPP GROUP 01
            </a>
            <a
              href="https://chat.whatsapp.com/J0WvMT6gIBCKWGrpdoxgOj?s=cl&p=a&iam=2"
              onClick={(e) => {
                e.preventDefault();
                openExternalUrl('https://chat.whatsapp.com/J0WvMT6gIBCKWGrpdoxgOj?s=cl&p=a&iam=2');
              }}
            >
              ◉ &nbsp; WHATSAPP GROUP 02
            </a>
          </div>
        </section>

        {/* FOOTER COMPOSER & CONTROLS matching web App.tsx */}
        <footer
          className={`relative z-20 w-full max-w-xl mx-auto flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-slate-950/90 p-2.5 sm:p-3 shadow-2xl backdrop-blur-xl ${
            isInterfaceHidden ? 'hidden' : ''
          }`}
        >
          <details className="w-full">
            <summary className="cursor-pointer text-xs text-slate-300">Character controls</summary>
            <div
              role="group"
              aria-label="Character controls"
              className="flex w-full flex-wrap items-center justify-center gap-1.5 pt-2 text-xs"
            >
              <button
                id="wave"
                type="button"
                onClick={() => handleCharacterControl('wave')}
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-100 hover:bg-white/15 cursor-pointer"
              >
                Wave
              </button>
              <button
                id="sit"
                type="button"
                onClick={() => handleCharacterControl('sit')}
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-100 hover:bg-white/15 cursor-pointer"
              >
                Sit
              </button>
              <button
                id="stand"
                type="button"
                onClick={() => handleCharacterControl('stand')}
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-100 hover:bg-white/15 cursor-pointer"
              >
                Stand
              </button>
              <button
                type="button"
                onClick={() => handleCharacterControl('smile')}
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-100 hover:bg-white/15 cursor-pointer"
              >
                Smile
              </button>
              <button
                type="button"
                onClick={() => handleCharacterControl('view')}
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-100 hover:bg-white/15 cursor-pointer"
              >
                {fullBody ? 'Portrait' : 'Full body'}
              </button>
              <button
                type="button"
                onClick={() => handleCharacterControl('stop')}
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-100 hover:bg-white/15 cursor-pointer"
              >
                Stop
              </button>
            </div>
          </details>

          <div className="flex w-full items-center justify-between gap-2 px-1">
            {liveState === 'disconnected' && (modelCaption || nativeState.history.length > 0) ? (
              <button
                type="button"
                className="text-[11px] text-slate-300 hover:text-white cursor-pointer"
                onClick={() => {
                  const text =
                    modelCaption ||
                    lastReplyRef.current ||
                    nativeState.history.filter((t) => t.role === 'model').at(-1)?.text;
                  if (!text) return;
                  if (localSpeaking) {
                    bridge?.stopSpeech();
                    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                    setLocalSpeaking(false);
                    return;
                  }
                  stopVoice();
                  speakWithAssistantVoice(text);
                }}
              >
                {localSpeaking ? 'Stop speech' : 'Read aloud with Android voice'}
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-3">
              {liveState === 'disconnected' && (
                <button
                  type="button"
                  onClick={handleToggleVoiceInput}
                  aria-pressed={voiceInputActive}
                  className={`flex items-center gap-1 text-xs cursor-pointer transition ${
                    voiceInputActive ? 'text-cyan-300 font-medium animate-pulse' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Mic size={12} />
                  <span>{voiceInputActive ? 'Listening…' : 'Voice input'}</span>
                </button>
              )}
              <button
                type="button"
                className="text-xs text-slate-300 hover:text-white cursor-pointer"
                onClick={() => setShowHistoryModal(true)}
              >
                History
              </button>
            </div>
          </div>

          <form
            onSubmit={handleFormSubmit}
            className="flex w-full max-w-xl items-center gap-2 rounded-2xl border border-white/10 bg-black/30 p-1.5 sm:p-2 shadow-lg backdrop-blur-xl"
          >
            <input
              id="input"
              ref={textInputRef}
              value={textMessage}
              onChange={(event) => setTextMessage(event.target.value)}
              aria-label="Message MYRAA"
              placeholder="Type a message to MYRAA..."
              className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-white outline-none placeholder:text-slate-400"
            />
            <button
              id="send"
              type="submit"
              aria-label="Send message"
              disabled={liveState === 'connecting' || textBusy}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-400/30 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
            >
              <Send size={16} />
            </button>
            <button
              id="voice"
              type="button"
              onClick={handleToggleVoice}
              aria-pressed={liveState !== 'disconnected'}
              className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center transition-all duration-500 cursor-pointer ${
                liveState === 'disconnected'
                  ? 'bg-white/10 hover:bg-white/15 border border-white/15 text-white shadow-[0_0_20px_rgba(255,255,255,0.02)] hover:scale-105 active:scale-95'
                  : liveState === 'listening'
                    ? 'bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/80 text-cyan-200 shadow-[0_0_35px_rgba(34,211,238,0.3)]'
                    : liveState === 'speaking'
                      ? 'bg-purple-500/90 hover:bg-purple-600 border border-purple-400/95 text-white shadow-[0_0_35px_rgba(168,85,247,0.4)]'
                      : 'bg-amber-600 border border-amber-300 text-white'
              }`}
              title={liveState === 'disconnected' ? 'Start voice conversation' : 'Disconnect voice'}
              aria-label={liveState === 'disconnected' ? 'Start voice conversation' : 'Disconnect voice'}
            >
              {liveState === 'disconnected' ? (
                <Power className="opacity-80" size={18} />
              ) : liveState === 'connecting' ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : liveState === 'listening' ? (
                <Mic size={18} className="text-cyan-200" />
              ) : (
                <Volume2 size={18} className="text-white" />
              )}
            </button>
          </form>

          {textBusy && (
            <button
              type="button"
              className="text-xs text-rose-300 hover:underline cursor-pointer"
              onClick={() => {
                bridge?.cancel();
                setTextBusy(false);
                setCharacterState('idle');
                setNoticeText('Cancelled.');
              }}
            >
              Stop reply
            </button>
          )}
        </footer>

        {/* Conversation History Modal */}
        {showHistoryModal && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 sm:p-6 backdrop-blur-sm">
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Text conversation history"
              className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-2xl border border-white/10 bg-[#0b0d14] p-5 sm:p-6 text-slate-200 shadow-2xl"
            >
              <header className="flex items-center justify-between">
                <h2 className="text-lg font-display text-white">Conversation history</h2>
                <button
                  type="button"
                  aria-label="Close conversation history"
                  onClick={() => setShowHistoryModal(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </header>
              <p className="mt-1.5 text-xs text-slate-500">
                Saved locally on this phone. Durable memories live under RECALLS.
              </p>
              <div className="mt-4 flex-1 space-y-4 overflow-y-auto text-sm leading-relaxed">
                {nativeState.history.length === 0 ? (
                  <p className="text-slate-500">Your conversations will appear here.</p>
                ) : (
                  nativeState.history.map((turn, i) => (
                    <article key={`${turn.at ?? i}:${i}`} className="rounded-xl border border-white/5 bg-white/[0.02] p-3">
                      <p className="mb-1 text-[10px] font-mono uppercase tracking-widest text-cyan-300/80">
                        {turn.role === 'user' ? 'You' : 'MYRAA'}
                      </p>
                      <p className="whitespace-pre-wrap break-words text-xs sm:text-sm text-slate-200">{turn.text}</p>
                    </article>
                  ))
                )}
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
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md">
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Character Studio"
              className="w-full max-w-lg rounded-3xl border border-white/10 bg-[#07080d]/95 p-6 text-slate-200 shadow-2xl space-y-5 max-h-[88vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Sparkles size={18} className="text-cyan-300" />
                  <h2 className="font-display text-lg font-medium text-white">Character Studio</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStudio(false)}
                  aria-label="Close studio"
                  className="rounded-lg bg-white/5 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-2">
                <div className="text-xs font-medium text-white">
                  Active Stage: {avatarLoaded ? customModelLabel || 'Evelyn (3D PMX)' : 'DARK MYRAA Holographic Core'}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Import a local MMD character (.pmx and textures) from your phone storage, or switch theme atmosphere and poses. Imported models stay privately on your phone.
                </p>
                <label className="mt-2 inline-flex items-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-500/15 px-3.5 py-2 text-xs text-cyan-100 hover:bg-cyan-500/25 cursor-pointer">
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
                {customModelMessage && <p className="text-[11px] text-cyan-300">{customModelMessage}</p>}
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-400">Poses &amp; Atmosphere</div>
                <div className="flex flex-wrap gap-2">
                  {(['wave', 'sit', 'stand', 'smile', 'view'] as const).map((act) => (
                    <button
                      key={act}
                      type="button"
                      onClick={() => handleCharacterControl(act)}
                      className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white hover:bg-white/15 cursor-pointer capitalize"
                    >
                      {act === 'view' ? (fullBody ? 'Portrait' : 'Full body') : act}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  {['charcoal', 'violet', 'crimson', 'emerald', 'celestial', 'gold', 'rose'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setThemeColor(c)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] capitalize cursor-pointer ${
                        themeColor === c
                          ? 'border-cyan-400 bg-cyan-400/15 text-cyan-100'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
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

        {/* Settings Panel (exact 9-tab drawer) */}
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
          onMinimizeToBackground={handleMinimizeToBackground}
          onHideInterface={handleHideInterface}
          onRefreshBackgroundStatus={refreshBackgroundStatus}
          onGrantFullPermissions={handleGrantFullPermissions}
        />

        {/* First-run API Key Gate (allows offline bypass too) */}
        {showGate && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#050509]/95 p-4 text-white backdrop-blur-xl">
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
                  speakingStyle: nativeState.speakingStyle || 'anime',
                  voicePitch: nativeState.voicePitch ?? 0,
                  dndManual: Boolean(nativeState.dndManual),
                  fallbackAllowed: nativeState.fallbackAllowed !== false,
                });
              }}
              className="relative z-10 w-[min(92vw,440px)] rounded-3xl border border-white/10 bg-white/[0.04] p-6 sm:p-8 shadow-[0_30px_80px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
            >
              <div className="mb-5 flex flex-col items-center text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/30 to-cyan-500/20 ring-1 ring-white/10">
                  <KeyRound className="h-5 w-5 text-indigo-200" />
                </div>
                <h1 className="text-xl font-semibold tracking-tight">Welcome to MYRAA</h1>
                <p className="mt-2 text-xs sm:text-sm leading-relaxed text-white/60">
                  MYRAA runs on your own Google Gemini API key. Paste it below to start chatting. It is encrypted inside Android Keystore.
                </p>
              </div>

              <label
                htmlFor="gate-gemini-key"
                className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-300"
              >
                Gemini API key
              </label>
              <input
                id="gate-gemini-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={gateKeyInput}
                onChange={(e) => setGateKeyInput(e.target.value)}
                placeholder="AQ.… or AIza…"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-sm text-white outline-none transition focus:border-indigo-400/60"
              />

              {gateError && (
                <p role="alert" className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300 ring-1 ring-red-500/20">
                  {gateError}
                </p>
              )}

              <button
                type="submit"
                disabled={gateBusy || !gateKeyInput.trim()}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-cyan-500 px-4 py-3 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-40 cursor-pointer"
              >
                {gateBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Verifying…
                  </>
                ) : (
                  'Continue'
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
                className="mt-2.5 w-full rounded-xl border border-white/10 px-4 py-2 text-xs sm:text-sm text-slate-300 hover:bg-white/5 cursor-pointer"
              >
                Use the character without AI
              </button>

              <div className="mt-4 flex items-center justify-between text-xs text-white/40">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5" /> Stored locally only
                </span>
                <button
                  type="button"
                  onClick={() => openExternalUrl('https://aistudio.google.com/app/apikey')}
                  className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 cursor-pointer"
                >
                  Get a Gemini key <ExternalLink className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Onboarding Setup Modal (re-openable via Settings -> System -> Start) */}
        {showOnboarding && (
          <MobileOnboarding
            ext={ext}
            onExtChange={updateExt}
            nativeState={nativeState}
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
  speakingStyle: 'anime',
  voicePitch: 0,
  dndManual: false,
  fallbackAllowed: true,
  history: [],
};

function MobileOnboarding({
  ext,
  onExtChange,
  nativeState,
  onFinish,
}: {
  ext: MobileExtendedSettings;
  onExtChange: (patch: Partial<MobileExtendedSettings>) => void;
  nativeState: NativeState;
  onFinish: () => void;
}) {
  const steps = ['welcome', 'ai', 'presence', 'done'] as const;
  const [stepIndex, setStepIndex] = useState(0);
  const step = steps[stepIndex];

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="MYRAA Welcome Setup"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-[#07080d]/95 p-6 text-left shadow-2xl">
        <div className="mb-5 flex gap-1.5">
          {steps.map((s, i) => (
            <span key={s} className={`h-1 flex-1 rounded-full ${i <= stepIndex ? 'bg-cyan-400' : 'bg-white/10'}`} />
          ))}
        </div>

        {step === 'welcome' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2.5 text-cyan-300">
              <Sparkles size={20} />
              <h2 className="font-display text-lg font-medium text-white">Hi, I&apos;m MYRAA</h2>
            </div>
            <p className="text-xs sm:text-sm leading-relaxed text-slate-300">
              I&apos;m your DARK MYRAA companion on Android. I can chat in Hindi, Hinglish or English, open apps, search YouTube and prepare WhatsApp drafts with your permission.
            </p>
          </div>
        )}

        {step === 'ai' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2.5 text-cyan-300">
              <Brain size={20} />
              <h2 className="font-display text-lg font-medium text-white">My brain</h2>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <div className="text-sm text-white">Brain: {nativeState.model === 'auto' ? 'Auto (recommended)' : nativeState.model}</div>
              <div className="mt-1 text-xs text-slate-400">
                {nativeState.keyConfigured ? 'Gemini API key saved in Android Keystore.' : 'Add your Gemini key in Settings → AI models & keys.'}
              </div>
            </div>
          </div>
        )}

        {step === 'presence' && (
          <div className="space-y-3">
            <h2 className="font-display text-lg font-medium text-white">How chatty should I be?</h2>
            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <span className="text-sm text-white">Proactivity</span>
              <select
                value={ext.proactivity}
                onChange={(e) => onExtChange({ proactivity: e.target.value as MobileExtendedSettings['proactivity'] })}
                className="rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              >
                <option value="quiet">Quiet</option>
                <option value="balanced">Balanced</option>
                <option value="lively">Lively</option>
              </select>
            </div>
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <span className="text-sm text-white">Animations</span>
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
            <div className="flex items-center gap-2.5 text-cyan-300">
              <PartyPopper size={20} />
              <h2 className="font-display text-lg font-medium text-white">All set</h2>
            </div>
            <p className="text-xs sm:text-sm leading-relaxed text-slate-300">
              Tap the voice button to start Live talk, or type below. Everything can be configured anytime in Settings.
            </p>
          </div>
        )}

        <div className="mt-6 flex items-center justify-between">
          {stepIndex > 0 ? (
            <button
              type="button"
              onClick={() => setStepIndex((i) => i - 1)}
              className="flex items-center gap-1 rounded-xl px-3 py-2 text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              <ArrowLeft size={14} /> Back
            </button>
          ) : (
            <button
              type="button"
              onClick={onFinish}
              className="rounded-xl px-3 py-2 text-xs text-slate-500 hover:text-slate-300 cursor-pointer"
            >
              Skip setup
            </button>
          )}
          {step === 'done' ? (
            <button
              type="button"
              onClick={onFinish}
              className="flex items-center gap-1 rounded-xl border border-cyan-300/40 bg-cyan-400/20 px-4 py-2 text-xs font-medium text-cyan-50 hover:bg-cyan-400/30 cursor-pointer"
            >
              Start <ArrowRight size={14} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStepIndex((i) => i + 1)}
              className="flex items-center gap-1 rounded-xl border border-cyan-300/40 bg-cyan-400/20 px-4 py-2 text-xs font-medium text-cyan-50 hover:bg-cyan-400/30 cursor-pointer"
            >
              Next <ArrowRight size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
