import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Settings,
  X,
  Power,
  Mic,
  Cpu,
  Info,
  Check,
  AlertTriangle,
  Sparkles,
  KeyRound,
  Loader2,
  Brain,
  ShieldCheck,
  Bell,
  Eye,
  MonitorSmartphone,
  Lock,
  Wrench,
  Zap,
  RefreshCw,
  Cloud,
  Trash2,
  ExternalLink,
  Users,
  CheckCircle2,
  ShieldAlert,
  Play,
  ArrowLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Search,
  Fingerprint,
  Moon,
  Clock,
  BarChart3,
  CalendarClock,
  Download,
  Plus,
  PenLine,
  EyeOff,
  ClipboardPaste,
} from 'lucide-react';
import {
  BRAND_NAME,
  DEVELOPER_CREDIT,
  FOUNDER_YOUTUBE_URL,
  WHATSAPP_GROUP_1_URL,
  WHATSAPP_GROUP_2_URL,
  WhatsAppBrandIcon,
  YOUTUBE_CHANNEL_URL,
  YouTubeBrandIcon,
  isValidWhatsAppChannelUrl,
} from '../components/ChannelIcons';
import darkMaskLogo from '../assets/images/dark_mask_logo_1795772669254.jpg';
import {
  AVAILABILITY_LABEL,
  LOCKED_CAPABILITIES,
  type Decision,
  type MessageConfirmationMode,
  type ModelAvailability,
} from '../lib/appApi';
import {
  DEFAULT_PERSONALITY_MODE,
  PERSONALITY_MODE_META,
  normalizePersonalityMode,
  type PersonalityMode,
} from '../../shared/conversation';
import {
  GEMINI_API_KEY_URL,
  PROVIDER_API_KEYS_CATALOG,
  createEmptyProviderKeysMap,
  deleteStudioApiKey,
  getProviderApiKeysStateMap,
  saveStudioApiKey,
  testProviderKeyPreview,
} from './coding/studioSecrets';
import {
  MOBILE_MODELS,
  PERMISSION_METADATA,
  VOICES,
  getMobileBridge,
  getModelAvailability,
  openExternalUrl,
  type AutoReplyPatch,
  type BackgroundStatus,
  type MobileExtendedSettings,
  type MobileThemeAccent,
  type NativeState,
  type PermissionStatus,
  type ProviderApiKeyId,
  type ProviderApiKeyStatesMap,
  type WhatsAppAutoReplyState,
  type WhatsAppHumorLevel,
  type WhatsAppReplyLength,
  type WhatsAppToneStyle,
} from './mobileTypes';

export type MobileSettingsSection =
  | 'general'
  | 'ai'
  | 'voice'
  | 'agent'
  | 'permissions'
  | 'privacy'
  | 'presence'
  | 'character'
  | 'system'
  | 'owners'
  | 'about';

interface MobileSettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  nativeState: NativeState;
  ext: MobileExtendedSettings;
  onExtChange: (patch: Partial<MobileExtendedSettings>) => void;
  onConfigure: (payload: Record<string, unknown>) => void;
  onCheckConnection: (payload: Record<string, unknown>) => void;
  onClearKey: () => void;
  onClearHistory: () => void;
  onTestModel: (modelId: string) => void;
  onCheckAvailability: () => void;
  availableModels: Set<string> | null;
  settingsBusy: boolean;
  settingsStatus: string;
  modelTestResult: { ok: boolean; text: string } | null;
  availabilityMessage: { ok: boolean; text: string } | null;
  initialSection?: MobileSettingsSection;
  onOpenStudio: () => void;
  onRestartOnboarding: () => void;
  diagnosticsJson: string;
  themeColor: string;
  autoReplyState: WhatsAppAutoReplyState;
  backgroundStatus: BackgroundStatus | null;
  permissionStatus: PermissionStatus | null;
  onConfigureAutoReply: (patch: AutoReplyPatch) => void;
  onClearAutoReplyLog: () => void;
  onClearContactMemory?: () => void;
  onMinimizeToBackground: () => void;
  onHideInterface: () => void;
  onRefreshBackgroundStatus: () => void;
  onGrantFullPermissions: () => void;
  onTestAiVoice: (sampleText: string) => void;
  onOpenWhatsAppHub?: () => void;
  onLockNow?: () => void;
  onSendDailyDigest?: () => void;
  onExportBackup?: () => void;
  providerKeysState?: ProviderApiKeyStatesMap;
  testingProviderKey?: ProviderApiKeyId | null;
  onSaveProviderKey?: (service: ProviderApiKeyId, key: string) => Promise<boolean>;
  onDeleteProviderKey?: (service: ProviderApiKeyId) => void;
  onTestProviderKey?: (service: ProviderApiKeyId, candidateKey: string) => Promise<void>;
}

const SECTIONS: { id: MobileSettingsSection; label: string; subtitle: string; group: 'Core' | 'Intelligence & Safety' | 'System & Community'; keywords: string; icon: typeof Power }[] = [
  { id: 'general', label: 'General', subtitle: 'Theme, accents, personality & interface', group: 'Core', keywords: 'theme dark light accent personality proactivity dnd hide ui', icon: Power },
  { id: 'ai', label: 'AI models & keys', subtitle: 'Gemini API key, models & fallback routing', group: 'Core', keywords: 'api key gemini model live background quota test', icon: Brain },
  { id: 'voice', label: 'Voice', subtitle: 'Speech language, voice tone, wake word & mic', group: 'Core', keywords: 'language tts voice speed pitch wake word mic test', icon: Mic },
  { id: 'agent', label: 'PC control & safety', subtitle: 'CC Draft Mode, AI Max WhatsApp engine, Tone Style & logs', group: 'Intelligence & Safety', keywords: 'cc draft compose type ai max whatsapp auto reply text incoming hub filter memory logs speed language catch up schedule templates analytics', icon: ShieldCheck },
  { id: 'permissions', label: 'Permissions', subtitle: 'Microphone, contacts, notifications & accessibility', group: 'Intelligence & Safety', keywords: 'permissions mic contacts notifications accessibility overlay battery', icon: KeyRound },
  { id: 'privacy', label: 'Privacy', subtitle: 'PIN vault, biometric unlock & device sensing', group: 'Intelligence & Safety', keywords: 'privacy pin lock biometric fingerprint face history clipboard', icon: Lock },
  { id: 'presence', label: 'Presence', subtitle: 'Away detection & automatic Do Not Disturb', group: 'Intelligence & Safety', keywords: 'away checkin greeting fullscreen meetings recording dnd', icon: Bell },
  { id: 'character', label: 'Character & companion', subtitle: '3D graphics preset, physics & floating HUD', group: 'System & Community', keywords: '3d studio quality graphics cloth physics floating companion', icon: Sparkles },
  { id: 'system', label: 'System', subtitle: 'Foreground services, diagnostics & setup reset', group: 'System & Community', keywords: 'bridge service foreground logs debug onboarding reset', icon: Cpu },
  { id: 'owners', label: 'Owners & Developers', subtitle: 'SK SEFA OFFICIAL, HACKINGCYBER & groups', group: 'System & Community', keywords: 'owner developer youtube sk sefa official hackingcyber whatsapp group', icon: Users },
  { id: 'about', label: 'About', subtitle: 'Version info, official channels & attributions', group: 'System & Community', keywords: 'version about youtube channel attribution mark lviii', icon: Info },
];

const DECISION_OPTIONS: [Decision, string][] = [
  ['allow', 'Allow'],
  ['ask', 'Ask'],
  ['deny', 'Block'],
];

const RISK_TONE = {
  low: 'text-emerald-700 dark:text-emerald-300/80',
  medium: 'text-amber-700 dark:text-amber-300/80',
  high: 'text-rose-700 dark:text-rose-300/80',
} as const;

const AVAILABILITY_TONE: Record<ModelAvailability, string> = {
  available: 'text-emerald-700 dark:text-emerald-300 border-emerald-500/35 dark:border-emerald-400/25 bg-emerald-500/10 dark:bg-emerald-400/10',
  unverified: 'text-slate-700 dark:text-slate-300 border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5',
  unavailable: 'text-rose-700 dark:text-rose-300 border-rose-500/35 dark:border-rose-400/25 bg-rose-500/10 dark:bg-rose-400/10',
  not_configured: 'text-amber-800 dark:text-amber-300 border-amber-500/35 dark:border-amber-400/25 bg-amber-500/10 dark:bg-amber-400/10',
  disabled: 'text-slate-500 border-slate-200 dark:border-white/5 bg-slate-50 dark:bg-white/[0.02]',
};

const ACTION_CAPABILITIES = [
  'LAUNCH_APP',
  'BROWSE_WEB',
  'READ_CONTACTS',
  'SEND_MESSAGE',
  'NETWORK_API',
  'CONTROL_INPUT',
  'PURCHASE',
  'ACCOUNT_CHANGE',
  'POWER_CONTROL',
];

const PRIVACY_CAPABILITIES = [
  'SCREEN_CAPTURE',
  'CLIPBOARD',
  'ACCESS_MICROPHONE',
];

const MESSAGE_MODES: [MessageConfirmationMode, string][] = [
  ['always_confirm', 'Always ask before sending'],
  ['confirm_new_recipients', 'Ask for new recipients'],
  ['trusted_without_confirmation', 'Trusted contacts send without asking'],
  ['never_without_preview', 'Always show a preview'],
];

function Group({ title, hint, icon: Icon, children }: { title: string; hint?: string; icon?: typeof Power; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div className="px-0.5">
        <h4 className="flex items-center gap-2 font-display text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
          {Icon && <Icon size={14} className="text-cyan-500 shrink-0" />}
          <span>{title}</span>
        </h4>
        {hint && <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{hint}</p>}
      </div>
      <div className="divide-y divide-slate-200 dark:divide-white/10 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-white/[0.03]">{children}</div>
    </section>
  );
}

const Row: React.FC<{ label: string; description?: string; children: ReactNode }> = ({ label, description, children }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:flex-nowrap sm:gap-4">
    <div className="min-w-[165px] flex-1 basis-[180px]">
      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</div>
      {description && <div className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{description}</div>}
    </div>
    <div className="shrink-0 max-w-full">{children}</div>
  </div>
);

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => {
        try {
          navigator.vibrate?.(10);
          getMobileBridge()?.vibrateLight?.();
        } catch {
          /* ignore */
        }
        onChange(!checked);
      }}
      className={`h-6 w-11 rounded-full p-0.5 transition-colors duration-200 cursor-pointer ${checked ? 'bg-cyan-500' : 'bg-slate-300 dark:bg-white/15'}`}
    >
      <div className={`h-5 w-5 transform rounded-full bg-white shadow-md transition duration-200 ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
    </button>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Row label={label} description={description}>
      <Switch checked={checked} onChange={onChange} label={label} />
    </Row>
  );
}

function Choice<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap rounded-xl border border-slate-300 dark:border-white/10 bg-slate-200/70 dark:bg-black/30 p-0.5">
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap transition cursor-pointer ${
            value === id
              ? 'bg-cyan-600 text-white dark:bg-cyan-500/25 dark:text-cyan-100'
              : 'text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function SliderRow({
  label,
  description,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="px-4 py-3.5">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</div>
        <span className="text-xs font-mono text-cyan-700 dark:text-cyan-300 tabular-nums">
          {draft}
          {unit}
        </span>
      </div>
      {description && <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{description}</div>}
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => {
          const next = Number(e.target.value);
          setDraft(next);
        }}
        onPointerUp={() => draft !== value && onChange(draft)}
        onTouchEnd={() => draft !== value && onChange(draft)}
        onKeyUp={() => draft !== value && onChange(draft)}
        className="mt-2.5 w-full accent-cyan-500 cursor-pointer"
      />
    </div>
  );
}

function Note({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'ok'; children: ReactNode }) {
  const styles =
    tone === 'warn'
      ? 'border-amber-400/35 bg-amber-500/10 text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/8 dark:text-amber-200'
      : tone === 'ok'
        ? 'border-cyan-400/35 bg-cyan-500/10 text-cyan-900 dark:border-cyan-400/25 dark:bg-cyan-400/8 dark:text-cyan-200'
        : 'border-cyan-500/25 bg-cyan-500/8 text-slate-700 dark:border-cyan-400/15 dark:bg-cyan-400/[0.05] dark:text-slate-300';
  return <div className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${styles}`}>{children}</div>;
}

export function MobileSettingsPanel({
  isOpen,
  onClose,
  nativeState,
  ext,
  onExtChange,
  onConfigure,
  onCheckConnection,
  onClearKey,
  onClearHistory,
  onTestModel,
  onCheckAvailability,
  availableModels,
  settingsBusy,
  settingsStatus,
  modelTestResult,
  availabilityMessage,
  initialSection = 'general',
  onOpenStudio,
  onRestartOnboarding,
  diagnosticsJson,
  themeColor,
  autoReplyState,
  backgroundStatus,
  permissionStatus,
  onConfigureAutoReply,
  onClearAutoReplyLog,
  onClearContactMemory,
  onMinimizeToBackground,
  onHideInterface,
  onRefreshBackgroundStatus,
  onGrantFullPermissions,
  onTestAiVoice,
  onOpenWhatsAppHub,
  onLockNow,
  onSendDailyDigest,
  onExportBackup,
  providerKeysState,
  testingProviderKey,
  onSaveProviderKey,
  onDeleteProviderKey,
  onTestProviderKey,
}: MobileSettingsPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<MobileSettingsSection>(initialSection);
  const [viewMode, setViewMode] = useState<'directory' | 'detail'>(
    initialSection === 'general' ? 'directory' : 'detail',
  );
  const [settingsSearch, setSettingsSearch] = useState('');
  const [role, setRole] = useState<'brain' | 'live' | 'background'>('brain');
  const [keyDraft, setKeyDraft] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [providerDrafts, setProviderDrafts] = useState<Record<string, string>>({});
  const [providerVisible, setProviderVisible] = useState<Record<string, boolean>>({});
  const [localProviderStates, setLocalProviderStates] = useState<ProviderApiKeyStatesMap>(() =>
    providerKeysState || createEmptyProviderKeysMap(),
  );
  const [localTestingProvider, setLocalTestingProvider] = useState<ProviderApiKeyId | null>(null);
  const [modelDraft, setModelDraft] = useState(nativeState.model);
  const [liveModelDraft, setLiveModelDraft] = useState(nativeState.liveModel);
  const [qualityDraft, setQualityDraft] = useState<NativeState['quality']>(nativeState.quality);
  const [languageDraft, setLanguageDraft] = useState<NativeState['language']>(nativeState.language);
  const [spokenDraft, setSpokenDraft] = useState<boolean>(nativeState.spokenReplies);
  const [actionHint, setActionHint] = useState<string | null>(null);
  const [contactsDraft, setContactsDraft] = useState((autoReplyState.selectedConversations || []).join(', '));
  const [aiMaxPanel, setAiMaxPanel] = useState<'analytics' | 'contacts' | 'schedule' | null>(null);
  const [logFilter, setLogFilter] = useState<'all' | 'sent' | 'prepared' | 'failed' | 'skipped'>('all');
  const [overrideNameDraft, setOverrideNameDraft] = useState('');
  const [overrideNoteDraft, setOverrideNoteDraft] = useState('');
  const [overrideCategoryDraft, setOverrideCategoryDraft] = useState('');
  const [overrideDraftMode, setOverrideDraftMode] = useState(false);
  const [overridePauseMode, setOverridePauseMode] = useState(false);
  const [customStyleDraft, setCustomStyleDraft] = useState(autoReplyState.personalityCustomPrompt || '');
  const [tplKeywordsDraft, setTplKeywordsDraft] = useState('');
  const [tplReplyDraft, setTplReplyDraft] = useState('');
  const [testingVoice, setTestingVoice] = useState(false);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [pinDraft, setPinDraft] = useState(ext.appLockPin || '');
  const [pinMessage, setPinMessage] = useState<string | null>(null);

  const keyInputRef = useRef<HTMLInputElement>(null);
  const modelInputRef = useRef<HTMLInputElement>(null);
  const liveModelInputRef = useRef<HTMLInputElement>(null);
  const qualitySelectRef = useRef<HTMLSelectElement>(null);
  const languageSelectRef = useRef<HTMLSelectElement>(null);
  const spokenCheckRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (providerKeysState) {
      setLocalProviderStates(providerKeysState);
    } else if (isOpen && section === 'ai') {
      setLocalProviderStates(getProviderApiKeysStateMap());
    }
  }, [providerKeysState, isOpen, section]);

  const effectiveProviderStates = providerKeysState || localProviderStates;
  const activeTestingProvider = testingProviderKey ?? localTestingProvider;

  const readClipboardValue = async (): Promise<string> => {
    const bridgeClip = getMobileBridge()?.readClipboardText?.();
    if (typeof bridgeClip === 'string' && bridgeClip.trim()) {
      return bridgeClip.trim();
    }
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        return text.trim();
      }
    } catch {
      /* ignore clipboard denial */
    }
    return '';
  };

  const handlePasteGeminiKey = async () => {
    const pasted = await readClipboardValue();
    if (!pasted) {
      setActionHint('Clipboard empty or permission denied — paste directly in the field.');
      return;
    }
    setKeyDraft(pasted);
    if (keyInputRef.current) keyInputRef.current.value = pasted;
  };

  const handlePasteProviderKey = async (id: ProviderApiKeyId) => {
    const pasted = await readClipboardValue();
    if (!pasted) {
      setActionHint('Clipboard empty — tap the input box and paste.');
      return;
    }
    setProviderDrafts((prev) => ({ ...prev, [id]: pasted }));
  };

  const handleSaveProvider = async (id: ProviderApiKeyId) => {
    const raw = (providerDrafts[id] || '').trim();
    if (!raw) return;
    const ok = onSaveProviderKey
      ? await onSaveProviderKey(id, raw)
      : (await saveStudioApiKey(id, raw)).ok;
    if (ok) {
      setProviderDrafts((prev) => ({ ...prev, [id]: '' }));
      setProviderVisible((prev) => ({ ...prev, [id]: false }));
      if (!onSaveProviderKey) setLocalProviderStates(getProviderApiKeysStateMap());
    }
  };

  const handleTestProvider = async (id: ProviderApiKeyId) => {
    const draft = (providerDrafts[id] || '').trim();
    if (onTestProviderKey) {
      await onTestProviderKey(id, draft);
      return;
    }
    setLocalTestingProvider(id);
    try {
      const res = await testProviderKeyPreview(id, draft);
      setLocalProviderStates(res.state);
      if (res.ok && draft) {
        setProviderDrafts((prev) => ({ ...prev, [id]: '' }));
      }
    } finally {
      setLocalTestingProvider(null);
    }
  };

  const handleRemoveProvider = (id: ProviderApiKeyId) => {
    if (onDeleteProviderKey) {
      onDeleteProviderKey(id);
    } else {
      setLocalProviderStates(deleteStudioApiKey(id));
    }
    setProviderDrafts((prev) => ({ ...prev, [id]: '' }));
  };

  useEffect(() => {
    if (!actionHint) return;
    const timer = window.setTimeout(() => setActionHint(null), 2800);
    return () => window.clearTimeout(timer);
  }, [actionHint]);

  useEffect(() => {
    if (!pinMessage) return;
    const timer = window.setTimeout(() => setPinMessage(null), 3000);
    return () => window.clearTimeout(timer);
  }, [pinMessage]);

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
      setViewMode(initialSection === 'general' ? 'directory' : 'detail');
      setSettingsSearch('');
    }
  }, [isOpen, initialSection]);

  useEffect(() => {
    setContactsDraft((autoReplyState.selectedConversations || []).join(', '));
  }, [autoReplyState.selectedConversations]);

  useEffect(() => {
    setCustomStyleDraft(autoReplyState.personalityCustomPrompt || '');
  }, [autoReplyState.personalityCustomPrompt]);

  useEffect(() => {
    if (section !== 'voice' || !navigator.mediaDevices?.enumerateDevices) return;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setMics(list.filter((d) => d.kind === 'audioinput')))
      .catch(() => undefined);
  }, [section]);

  useEffect(() => {
    setPinDraft(ext.appLockPin || '');
  }, [ext.appLockPin]);

  useEffect(() => {
    setModelDraft(nativeState.model);
    setLiveModelDraft(nativeState.liveModel);
    setQualityDraft(nativeState.quality);
    setLanguageDraft(nativeState.language);
    setSpokenDraft(nativeState.spokenReplies);
  }, [nativeState.model, nativeState.liveModel, nativeState.quality, nativeState.language, nativeState.spokenReplies]);

  // Clear key field when settings save succeeds or key clears
  useEffect(() => {
    if (/saved|removed/i.test(settingsStatus) && !settingsBusy) {
      setKeyDraft('');
      if (keyInputRef.current) keyInputRef.current.value = '';
    }
  }, [settingsStatus, settingsBusy]);

  // Sync .open property on #settings-panel for instrumentation tests
  useEffect(() => {
    const el = panelRef.current as (HTMLDivElement & { open?: boolean }) | null;
    if (!el) return;
    el.open = isOpen;
  }, [isOpen]);

  const readCurrentForm = () => {
    const keyVal = (keyInputRef.current?.value ?? keyDraft).trim();
    const modelVal = (modelInputRef.current?.value ?? modelDraft).trim() || nativeState.model;
    const liveVal = (liveModelInputRef.current?.value ?? liveModelDraft).trim() || nativeState.liveModel;
    const qualityVal = (qualitySelectRef.current?.value ?? qualityDraft) as NativeState['quality'];
    const languageVal = (languageSelectRef.current?.value ?? languageDraft) as NativeState['language'];
    const spokenVal = spokenCheckRef.current ? spokenCheckRef.current.checked : spokenDraft;
    return {
      key: keyVal,
      model: modelVal,
      liveModel: liveVal,
      quality: qualityVal,
      language: languageVal,
      spokenReplies: spokenVal,
      voiceSpeed: nativeState.voiceSpeed ?? 1.0,
      incomingVoiceRecognition: nativeState.incomingVoiceRecognition !== false,
      voiceName: nativeState.voiceName || 'Aoede',
      speakingStyle: nativeState.speakingStyle || 'natural',
      personalityMode: normalizePersonalityMode(nativeState.personalityMode || DEFAULT_PERSONALITY_MODE),
      voicePitch: nativeState.voicePitch ?? 0,
      dndManual: nativeState.dndManual ?? false,
      fallbackAllowed: nativeState.fallbackAllowed ?? true,
      proactivity: ext.proactivity || nativeState.proactivity || 'balanced',
      backgroundModel: ext.backgroundModel || nativeState.backgroundModel || 'auto',
    };
  };

  const patchNative = (overrides: Record<string, unknown>) => {
    const form = readCurrentForm();
    onConfigure({
      ...form,
      key: '',
      ...overrides,
    });
  };

  const handleSaveAction = () => {
    const form = readCurrentForm();
    onConfigure(form);
  };

  const handleCheckAction = () => {
    const form = readCurrentForm();
    onCheckConnection(form);
  };

  const selectRoleModel = (targetRole: 'brain' | 'live' | 'background', id: string) => {
    if (targetRole === 'brain') {
      setModelDraft(id);
      if (modelInputRef.current) modelInputRef.current.value = id;
      patchNative({ model: id });
    } else if (targetRole === 'live') {
      setLiveModelDraft(id);
      if (liveModelInputRef.current) liveModelInputRef.current.value = id;
      patchNative({ liveModel: id });
    } else {
      onExtChange({ backgroundModel: id });
      patchNative({ backgroundModel: id });
    }
  };

  const setPermission = (capability: string, decision: Decision) => {
    onExtChange({
      permissions: {
        ...ext.permissions,
        [capability]: decision,
      },
    });
  };

  const themeAccent = (() => {
    switch (themeColor) {
      case 'violet':
        return {
          text: 'text-violet-600 dark:text-violet-300',
          tabActive: 'bg-violet-500/15 text-slate-900 dark:bg-violet-500/15 dark:text-white font-medium',
          cardActive: 'border-violet-500/50 bg-violet-500/12 dark:bg-violet-500/12',
        };
      case 'crimson':
      case 'rose':
        return {
          text: 'text-rose-600 dark:text-rose-300',
          tabActive: 'bg-rose-500/15 text-slate-900 dark:bg-rose-500/15 dark:text-white font-medium',
          cardActive: 'border-rose-500/50 bg-rose-500/12 dark:bg-rose-500/12',
        };
      case 'emerald':
        return {
          text: 'text-emerald-600 dark:text-emerald-300',
          tabActive: 'bg-emerald-500/15 text-slate-900 dark:bg-emerald-500/15 dark:text-white font-medium',
          cardActive: 'border-emerald-500/50 bg-emerald-500/12 dark:bg-emerald-500/12',
        };
      case 'gold':
        return {
          text: 'text-amber-600 dark:text-amber-300',
          tabActive: 'bg-amber-500/15 text-slate-900 dark:bg-amber-500/15 dark:text-white font-medium',
          cardActive: 'border-amber-500/50 bg-amber-500/12 dark:bg-amber-500/12',
        };
      default:
        return {
          text: 'text-cyan-600 dark:text-cyan-300',
          tabActive: 'bg-cyan-500/15 text-slate-900 dark:bg-white/10 dark:text-white font-medium',
          cardActive: 'border-cyan-500/50 bg-cyan-500/10 dark:bg-cyan-400/10',
        };
    }
  })();
  const accent = themeAccent.text;

  const bridge = getMobileBridge();
  const visibleModels =
    role === 'live' ? MOBILE_MODELS.filter((m) => m.liveAudio) : MOBILE_MODELS.filter((m) => !m.liveAudio);
  const currentRoleModelId =
    role === 'brain' ? modelDraft : role === 'live' ? liveModelDraft : ext.backgroundModel;
  const labelForModel = (id: string) =>
    id === 'auto' ? 'Auto' : MOBILE_MODELS.find((m) => m.id === id)?.displayName ?? id;

  return (
    <>
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
          aria-hidden="true"
        />
      )}

      <div
        id="settings-panel"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-3xl flex-col border-l border-slate-200 dark:border-white/15 bg-white/95 dark:bg-[#020206]/95 text-slate-900 dark:text-white shadow-[0_0_50px_rgba(0,0,0,0.45)] dark:shadow-[0_0_50px_rgba(0,0,0,0.8)] backdrop-blur-2xl transition-transform duration-200 ${
          isOpen ? 'translate-x-0 pointer-events-auto' : 'translate-x-full pointer-events-none hidden'
        }`}
      >
        {/* Top bar with drill-down back button */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 px-4 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3.5 sm:px-6 sm:py-4">
          <div className="flex items-center gap-3 min-w-0">
            {viewMode === 'detail' ? (
              <button
                type="button"
                onClick={() => setViewMode('directory')}
                aria-label="Back to Settings"
                className="dm-press inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-3 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer shrink-0"
              >
                <ArrowLeft size={16} />
                <span>Settings</span>
              </button>
            ) : (
              <Settings size={20} className={accent} />
            )}
            <div className="min-w-0">
              <h3 className="truncate font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                {viewMode === 'detail'
                  ? SECTIONS.find((s) => s.id === section)?.label || 'Settings'
                  : 'Settings'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {viewMode === 'detail'
                  ? SECTIONS.find((s) => s.id === section)?.subtitle || 'Changes save automatically'
                  : 'Changes save automatically'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="dm-press flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Hidden DOM compatibility hooks when active view does not render those controls visibly */}
        <div className="hidden" aria-hidden="true">
          {(viewMode === 'directory' || section !== 'ai') && (
            <>
              <input
                id="key"
                ref={keyInputRef}
                type="password"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
              />
              <input
                id="model"
                ref={modelInputRef}
                value={modelDraft}
                onChange={(e) => setModelDraft(e.target.value)}
              />
              <input
                id="live-model"
                ref={liveModelInputRef}
                value={liveModelDraft}
                onChange={(e) => setLiveModelDraft(e.target.value)}
              />
              <button id="save" type="button" disabled={settingsBusy} onClick={handleSaveAction}>
                Save
              </button>
              <button id="check-connection" type="button" disabled={settingsBusy} onClick={handleCheckAction}>
                Check
              </button>
              <p id="settings-status">{settingsStatus}</p>
            </>
          )}
          {(viewMode === 'directory' || section !== 'character') && (
            <select
              id="quality"
              ref={qualitySelectRef}
              value={qualityDraft}
              onChange={(e) => setQualityDraft(e.target.value as NativeState['quality'])}
            >
              <option value="low">Low</option>
              <option value="balanced">Medium</option>
              <option value="high">High</option>
            </select>
          )}
          {(viewMode === 'directory' || section !== 'voice') && (
            <>
              <select
                id="language"
                ref={languageSelectRef}
                value={languageDraft}
                onChange={(e) => setLanguageDraft(e.target.value as NativeState['language'])}
              >
                <option value="hi-IN">Hindi / Hinglish (Default)</option>
                <option value="bn-IN">Bengali (Romanized / বাংলা)</option>
                <option value="en-IN">English (India)</option>
                <option value="en-US">English</option>
                <option value="auto">Auto-detect (Hindi default)</option>
              </select>
              <input
                id="spoken"
                ref={spokenCheckRef}
                type="checkbox"
                checked={spokenDraft}
                onChange={(e) => setSpokenDraft(e.target.checked)}
              />
            </>
          )}
        </div>

        {/* Full-width Directory OR Drill-down Sub-page */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {viewMode === 'directory' ? (
            <div className="space-y-5 p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-6">
              {/* Top Settings Search Bar */}
              <div className="relative">
                <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={settingsSearch}
                  onChange={(e) => setSettingsSearch(e.target.value)}
                  placeholder="Search settings (Voice, WhatsApp, API key, PIN…)"
                  aria-label="Search settings"
                  className="h-12 w-full rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] pl-10 pr-4 text-sm text-slate-900 dark:text-white outline-none focus:border-cyan-400"
                />
              </div>

              {(['Core', 'Intelligence & Safety', 'System & Community'] as const).map((groupName) => {
                const q = settingsSearch.trim().toLowerCase();
                const items = SECTIONS.filter(
                  (s) =>
                    s.group === groupName &&
                    (!q ||
                      s.label.toLowerCase().includes(q) ||
                      s.subtitle.toLowerCase().includes(q) ||
                      s.keywords.toLowerCase().includes(q)),
                );
                if (items.length === 0) return null;
                return (
                  <section key={groupName} className="space-y-2">
                    <h4 className="px-1 font-display text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {groupName}
                    </h4>
                    <div className="divide-y divide-slate-200 dark:divide-white/10 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-white/[0.03]">
                      {items.map(({ id, label, subtitle, icon: Icon }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            if (id === 'permissions' || id === 'agent' || id === 'system') {
                              onRefreshBackgroundStatus();
                            }
                            setSection(id);
                            setViewMode('detail');
                          }}
                          className="dm-press flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-100/80 dark:hover:bg-white/[0.05] first:rounded-t-2xl last:rounded-b-2xl cursor-pointer"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.04] text-cyan-600 dark:text-cyan-300">
                              <Icon size={18} />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{label}</div>
                              <div className="text-xs text-slate-600 dark:text-slate-400 truncate">{subtitle}</div>
                            </div>
                          </div>
                          <ChevronRight size={18} className="shrink-0 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="space-y-5 p-4 pb-[max(4.5rem,env(safe-area-inset-bottom))] sm:p-6">
            {section === 'general' && (
              <div className="space-y-5">
                <Group title="Startup & appearance">
                  <Row
                    label="Theme mode"
                    description="Switch between crisp Dark neural mode and Daylight clean mode."
                  >
                    <Choice
                      label="Theme mode"
                      value={ext.themeMode || 'dark'}
                      options={[
                        ['dark', 'Dark'],
                        ['light', 'Light'],
                      ]}
                      onChange={(v) => onExtChange({ themeMode: v })}
                    />
                  </Row>
                  <div className="px-3.5 py-3 sm:px-4 space-y-2">
                    <div>
                      <div className="text-xs text-slate-900 dark:text-slate-100">Lock &amp; interface accent</div>
                      <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-500">
                        Customizes the Obsidian security gate, lock screen, and holographic core glow.
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Lock and interface accent">
                      {(
                        [
                          ['obsidian', 'Obsidian', 'bg-sky-400'],
                          ['charcoal', 'Charcoal', 'bg-slate-400'],
                          ['violet', 'Violet', 'bg-violet-400'],
                          ['emerald', 'Emerald', 'bg-emerald-400'],
                          ['crimson', 'Crimson', 'bg-rose-400'],
                          ['celestial', 'Celestial', 'bg-cyan-400'],
                          ['gold', 'Gold', 'bg-amber-400'],
                          ['rose', 'Rose', 'bg-pink-400'],
                        ] as [MobileThemeAccent, string, string][]
                      ).map(([id, label, dotClass]) => {
                        const active = (ext.themeColor || themeColor || 'obsidian') === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => onExtChange({ themeColor: id })}
                            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                              active
                                ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-800 dark:text-cyan-100'
                                : 'border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.04] text-slate-700 dark:text-slate-300 hover:border-cyan-400/40'
                            }`}
                          >
                            <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <ToggleRow
                    label={`Keep ${BRAND_NAME} ready on launch`}
                    description={`Start ${BRAND_NAME} quietly with saved character and preferences.`}
                    checked={ext.autoStart}
                    onChange={(v) => onExtChange({ autoStart: v })}
                  />
                  <ToggleRow
                    label="Animations"
                    description="Motion and transitions in the interface."
                    checked={ext.animations}
                    onChange={(v) => onExtChange({ animations: v })}
                  />
                </Group>
                <Group title={`How ${BRAND_NAME} talks`}>
                  <div className="px-3.5 py-3 sm:px-4 space-y-2">
                    <div>
                      <div className="text-xs text-slate-900 dark:text-slate-100">Personality Mode</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-500">
                        {
                          PERSONALITY_MODE_META.find(
                            (m) => m.id === normalizePersonalityMode(nativeState.personalityMode),
                          )?.description
                        }
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Personality Mode">
                      {PERSONALITY_MODE_META.map((mode) => {
                        const active = normalizePersonalityMode(nativeState.personalityMode) === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => {
                              patchNative({ personalityMode: mode.id as PersonalityMode });
                              onConfigureAutoReply({ personalityMode: mode.id as PersonalityMode });
                            }}
                            className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                              active
                                ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-900 dark:text-cyan-100'
                                : 'border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.04] text-slate-700 dark:text-slate-300 hover:border-cyan-400/40'
                            }`}
                          >
                            {mode.label}
                          </button>
                        );
                      })}
                    </div>
                    {normalizePersonalityMode(nativeState.personalityMode) === 'custom' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <input
                          type="text"
                          value={customStyleDraft}
                          onChange={(e) => setCustomStyleDraft(e.target.value)}
                          placeholder="Write your own style (e.g. Reply like an elder brother, calm and short)"
                          className="min-w-0 flex-1 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-400"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onConfigureAutoReply({
                              personalityMode: 'custom',
                              personalityCustomPrompt: customStyleDraft.trim(),
                            });
                            setActionHint('Custom style saved.');
                          }}
                          className="min-h-[36px] rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                        >
                          Save Style
                        </button>
                      </div>
                    )}
                  </div>
                  <Row
                    label="Proactive speech"
                    description="Quiet: only answers. Lively: comments and checks in more often."
                  >
                    <Choice
                      label="Proactivity"
                      value={ext.proactivity}
                      options={[
                        ['quiet', 'Quiet'],
                        ['balanced', 'Balanced'],
                        ['lively', 'Lively'],
                      ]}
                      onChange={(v) => {
                        onExtChange({ proactivity: v });
                        patchNative({ proactivity: v });
                      }}
                    />
                  </Row>
                  <ToggleRow
                    label="Do not disturb"
                    description="No spoken interruptions until you turn this off."
                    checked={Boolean(nativeState.dndManual)}
                    onChange={(v) => patchNative({ dndManual: v })}
                  />
                </Group>
                <Group
                  title="Hide & background mode"
                  hint={`Hide the overlay or send ${BRAND_NAME} to the background while supported services stay active.`}
                >
                  <Row
                    label="Hide assistant interface"
                    description={`Collapse ${BRAND_NAME} into a compact floating restore bar on screen.`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onHideInterface();
                        onClose();
                      }}
                      className="cyber-3d-btn rounded-lg border border-slate-300 dark:border-white/10 bg-slate-200/70 dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer"
                    >
                      Hide UI
                    </button>
                  </Row>
                  <Row
                    label="Minimize app to background"
                    description="Keep Live Voice or WhatsApp Auto-Reply active while using other apps."
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (!bridge?.minimizeToBackground) {
                          setActionHint('Minimize runs inside the Android APK. Use "Hide UI" here in preview.');
                          return;
                        }
                        onMinimizeToBackground();
                      }}
                      className="cyber-3d-btn rounded-lg border border-slate-300 dark:border-white/10 bg-slate-200/70 dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer"
                    >
                      Minimize
                    </button>
                  </Row>
                </Group>
              </div>
            )}

            {section === 'ai' && (
              <div className="space-y-5">
                <Group title="Keys" hint="Stored encrypted in Android Keystore on-device. Only the last 4 characters are shown once saved.">
                  <div className="space-y-2.5 px-3.5 py-3 sm:px-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <KeyRound size={14} className="shrink-0 text-indigo-600 dark:text-indigo-300" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100">Google Gemini API key</div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-400">
                            Powers main AI chat, voice, vision OCR, and WhatsApp auto-replies.
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-md border px-2 py-0.5 text-[9px] font-mono uppercase ${
                          nativeState.keyConfigured
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {nativeState.keyConfigured
                          ? nativeState.keyLast4
                            ? `Saved (••••${nativeState.keyLast4})`
                            : 'Saved'
                          : 'Missing'}
                      </span>
                    </div>

                    <div className="flex gap-1.5">
                      <div className="relative flex flex-1 min-w-0 items-center">
                        <input
                          id="key"
                          ref={keyInputRef}
                          type={showGeminiKey ? 'text' : 'password'}
                          value={keyDraft}
                          onChange={(e) => setKeyDraft(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSaveAction()}
                          autoComplete="off"
                          spellCheck={false}
                          aria-label="Gemini API key"
                          placeholder={nativeState.keyConfigured ? 'Paste a new key to replace it' : 'Paste your Gemini API key'}
                          className="min-w-0 w-full rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 pl-3 pr-9 py-2 font-mono text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500/60"
                        />
                        <button
                          type="button"
                          onClick={() => setShowGeminiKey((v) => !v)}
                          aria-label={showGeminiKey ? 'Hide Gemini API key' : 'Show Gemini API key'}
                          className="absolute right-2 flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                        >
                          {showGeminiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handlePasteGeminiKey()}
                        title="Paste from clipboard"
                        aria-label="Paste Gemini API key"
                        className="cyber-3d-btn inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 text-[10px] font-mono uppercase text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <ClipboardPaste size={12} /> Paste
                      </button>
                      <button
                        id="save"
                        type="button"
                        onClick={handleSaveAction}
                        disabled={settingsBusy}
                        className="cyber-3d-btn min-h-[38px] min-w-18 rounded-lg border border-indigo-500/35 bg-indigo-500/15 px-3 text-[10px] font-mono uppercase text-indigo-700 dark:text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40 cursor-pointer"
                      >
                        {settingsBusy ? (
                          <Loader2 size={13} className="mx-auto animate-spin" />
                        ) : nativeState.keyConfigured ? (
                          'Replace'
                        ) : (
                          'Save'
                        )}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        id="check-connection"
                        type="button"
                        onClick={handleCheckAction}
                        disabled={settingsBusy}
                        className="cyber-3d-btn min-h-[36px] rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 py-1 text-[10px] font-mono uppercase text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                      >
                        Check key &amp; model
                      </button>
                      <button
                        type="button"
                        onClick={() => openExternalUrl(GEMINI_API_KEY_URL)}
                        className="cyber-3d-btn inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-mono uppercase text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                      >
                        Get key <ExternalLink size={10} />
                      </button>
                      {nativeState.keyConfigured && (
                        <button
                          type="button"
                          onClick={onClearKey}
                          disabled={settingsBusy}
                          className="cyber-3d-btn cyber-3d-rose-active flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[10px] font-mono uppercase text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                        >
                          <Trash2 size={10} /> Remove
                        </button>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      1. Sign in &nbsp; 2. Create key &nbsp; 3. Copy it
                    </div>

                    <p
                      id="settings-status"
                      role="status"
                      aria-live="polite"
                      className={`text-[11px] ${
                        /error|invalid|missing|suspended|denied|failed|could not|exceeded/i.test(settingsStatus)
                          ? 'text-rose-700 dark:text-rose-300'
                          : settingsStatus
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'hidden'
                      }`}
                    >
                      {settingsStatus}
                    </p>
                  </div>

                  {PROVIDER_API_KEYS_CATALOG.map((entry) => {
                    const rowState = effectiveProviderStates[entry.id];
                    const draft = providerDrafts[entry.id] || '';
                    const isVisible = Boolean(providerVisible[entry.id]);
                    const isTesting = activeTestingProvider === entry.id;

                    let statusLabel = 'Not set';
                    let statusClass =
                      'border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300';
                    if (rowState?.testStatus === 'working') {
                      statusLabel = 'Working';
                      statusClass =
                        'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
                    } else if (rowState?.testStatus === 'invalid') {
                      statusLabel = `Invalid: ${rowState.testReason || 'Check key'}`;
                      statusClass =
                        'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300';
                    } else if (rowState?.configured) {
                      statusLabel = rowState.last4 ? `Saved (••••${rowState.last4})` : 'Saved';
                      statusClass =
                        'border-cyan-500/35 bg-cyan-500/10 text-cyan-800 dark:text-cyan-200';
                    } else if (rowState?.needed) {
                      statusLabel = 'Needed';
                      statusClass =
                        'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300';
                    }

                    return (
                      <div key={entry.id} data-provider-key={entry.id} className="space-y-2.5 px-3.5 py-3 sm:px-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{entry.name}</div>
                            <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">{entry.description}</div>
                          </div>
                          <span
                            className={`shrink-0 max-w-[175px] truncate rounded-md border px-2 py-0.5 text-[9px] font-mono uppercase ${statusClass}`}
                            title={statusLabel}
                          >
                            {statusLabel}
                          </span>
                        </div>

                        <div className="flex gap-1.5">
                          <div className="relative flex flex-1 min-w-0 items-center">
                            <input
                              type={isVisible ? 'text' : 'password'}
                              value={draft}
                              onChange={(e) => setProviderDrafts((prev) => ({ ...prev, [entry.id]: e.target.value }))}
                              onKeyDown={(e) => e.key === 'Enter' && void handleSaveProvider(entry.id)}
                              autoComplete="off"
                              spellCheck={false}
                              aria-label={entry.name}
                              placeholder={
                                rowState?.configured && rowState.last4
                                  ? `Saved (••••${rowState.last4}) — paste new key to replace`
                                  : entry.placeholder
                              }
                              className="min-w-0 w-full rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 pl-3 pr-9 py-2 font-mono text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-500/60"
                            />
                            <button
                              type="button"
                              onClick={() => setProviderVisible((prev) => ({ ...prev, [entry.id]: !isVisible }))}
                              aria-label={isVisible ? `Hide ${entry.name}` : `Show ${entry.name}`}
                              className="absolute right-2 flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                            >
                              {isVisible ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handlePasteProviderKey(entry.id)}
                            aria-label={`Paste ${entry.name}`}
                            className="cyber-3d-btn inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 text-[10px] font-mono uppercase text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                          >
                            <ClipboardPaste size={12} /> Paste
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveProvider(entry.id)}
                            disabled={!draft.trim()}
                            className="cyber-3d-btn min-h-[38px] min-w-16 rounded-lg border border-indigo-500/35 bg-indigo-500/15 px-3 text-[10px] font-mono uppercase text-indigo-700 dark:text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40 cursor-pointer"
                          >
                            {rowState?.configured ? 'Replace' : 'Save'}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => void handleTestProvider(entry.id)}
                            disabled={isTesting || (!draft.trim() && !rowState?.configured)}
                            className="cyber-3d-btn inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 py-1 text-[10px] font-mono uppercase text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                          >
                            {isTesting && <Loader2 size={11} className="animate-spin" />}
                            Test
                          </button>
                          <button
                            type="button"
                            onClick={() => openExternalUrl(entry.getKeyUrl)}
                            className="cyber-3d-btn inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-mono uppercase text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                          >
                            Get key <ExternalLink size={10} />
                          </button>
                          {rowState?.configured && (
                            <button
                              type="button"
                              onClick={() => handleRemoveProvider(entry.id)}
                              className="cyber-3d-btn cyber-3d-rose-active inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[10px] font-mono uppercase text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                            >
                              <Trash2 size={10} /> Remove
                            </button>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">{entry.stepsHint}</div>
                      </div>
                    );
                  })}
                </Group>

                <section className="space-y-2">
                  <h4 className="text-[10px] font-mono uppercase tracking-widest text-slate-600 dark:text-slate-400">Which model does what</h4>
                  <div className="space-y-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-white/[0.03] p-3 sm:p-4">
                    <div className="grid grid-cols-3 gap-1.5" role="tablist" aria-label="Model role">
                      {([
                        ['brain', 'Brain', Brain],
                        ['live', 'Voice', Mic],
                        ['background', 'Background', Zap],
                      ] as const).map(([r, label, Icon]) => {
                        const selectedId =
                          r === 'brain' ? modelDraft : r === 'live' ? liveModelDraft : ext.backgroundModel;
                        return (
                          <button
                            key={r}
                            type="button"
                            role="tab"
                            aria-selected={role === r}
                            onClick={() => setRole(r)}
                            className={`min-h-[42px] rounded-xl border px-2 py-1.5 text-left transition cursor-pointer ${
                              role === r
                                ? themeAccent.cardActive
                                : 'border-slate-200 dark:border-white/5 bg-white dark:bg-white/[0.03] hover:bg-slate-100 dark:hover:bg-white/[0.07]'
                            }`}
                          >
                            <span className="flex items-center gap-1 text-[9px] font-mono uppercase tracking-widest text-slate-500 dark:text-slate-400">
                              <Icon size={10} /> {label}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-slate-900 dark:text-white">
                              {labelForModel(selectedId)}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <p className="text-[10px] text-slate-600 dark:text-slate-400">
                      {role === 'brain'
                        ? 'Conversation, planning and screen understanding'
                        : role === 'live'
                          ? 'Realtime voice conversation'
                          : 'Memory and summaries, runs quietly'}
                    </p>

                    <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                      {role !== 'live' && (
                        <button
                          type="button"
                          onClick={() => selectRoleModel(role, 'auto')}
                          className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                            currentRoleModelId === 'auto'
                              ? themeAccent.cardActive
                              : 'border-slate-200 dark:border-white/5 bg-white dark:bg-white/[0.03] hover:bg-slate-100 dark:hover:bg-white/[0.07]'
                          }`}
                        >
                          <span className={`mt-0.5 w-3.5 shrink-0 ${accent}`}>
                            {currentRoleModelId === 'auto' && <Check size={14} />}
                          </span>
                          <span>
                            <span className="block text-xs font-medium text-slate-900 dark:text-white">Auto (recommended)</span>
                            <span className="block text-[10px] text-slate-600 dark:text-slate-400">
                              Picks a model per task and moves on when one runs out of quota
                            </span>
                          </span>
                        </button>
                      )}

                      {visibleModels.map((model) => {
                        const selected = currentRoleModelId === model.id;
                        const availability = getModelAvailability(
                          model.id,
                          nativeState.keyConfigured,
                          availableModels,
                        );
                        return (
                          <button
                            key={model.id}
                            type="button"
                            onClick={() => selectRoleModel(role, model.id)}
                            className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                              selected
                                ? themeAccent.cardActive
                                : 'border-slate-200 dark:border-white/5 bg-white dark:bg-white/[0.03] hover:bg-slate-100 dark:hover:bg-white/[0.07]'
                            }`}
                          >
                            <span className={`mt-0.5 w-3.5 shrink-0 ${accent}`}>
                              {selected && <Check size={14} />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-medium text-slate-900 dark:text-white">{model.displayName}</span>
                                <Cloud size={10} className="shrink-0 text-slate-500" />
                                {model.vision && <Eye size={10} className="shrink-0 text-slate-500 dark:text-slate-400" />}
                                {model.tools && <Wrench size={10} className="shrink-0 text-slate-500 dark:text-slate-400" />}
                              </span>
                              <span className="mt-0.5 block truncate text-[10px] text-slate-600 dark:text-slate-400">
                                Google Gemini · {model.tier} · {model.description}
                              </span>
                            </span>
                            <span
                              className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[8px] font-mono uppercase ${AVAILABILITY_TONE[availability]}`}
                            >
                              {AVAILABILITY_LABEL[availability]}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Custom model input kept subtle for power users & QA compatibility */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[9px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-500">
                          Brain model ID
                        </label>
                        <input
                          id="model"
                          ref={modelInputRef}
                          value={modelDraft}
                          onChange={(e) => setModelDraft(e.target.value)}
                          onBlur={() => modelDraft.trim() && patchNative({ model: modelDraft.trim() })}
                          className="w-full rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:text-white outline-none focus:border-cyan-500/60"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[9px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-500">
                          Voice Live model ID
                        </label>
                        <input
                          id="live-model"
                          ref={liveModelInputRef}
                          value={liveModelDraft}
                          onChange={(e) => setLiveModelDraft(e.target.value)}
                          onBlur={() => liveModelDraft.trim() && patchNative({ liveModel: liveModelDraft.trim() })}
                          className="w-full rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:text-white outline-none focus:border-cyan-500/60"
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/5 bg-white dark:bg-white/[0.03] px-3 py-2">
                      <span>
                        <span className="block text-[11px] text-slate-900 dark:text-white">Switch automatically if a model fails</span>
                        <span className="block text-[10px] text-slate-600 dark:text-slate-400">
                          Uses the next suitable model instead of stopping
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={nativeState.fallbackAllowed !== false}
                        onChange={(e) => patchNative({ fallbackAllowed: e.target.checked })}
                        className="accent-cyan-500"
                      />
                    </label>

                    {availabilityMessage && (
                      <p className={`text-[10px] ${availabilityMessage.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-slate-400'}`}>
                        {availabilityMessage.text}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onTestModel(modelDraft === 'auto' ? 'gemini-3.5-flash' : modelDraft)}
                        disabled={settingsBusy}
                        className="flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 py-1.5 text-[10px] font-mono uppercase text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                      >
                        <Zap size={11} /> Test
                      </button>
                      <button
                        type="button"
                        onClick={onCheckAvailability}
                        disabled={settingsBusy}
                        className="flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 py-1.5 text-[10px] font-mono uppercase text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                      >
                        <RefreshCw size={11} /> Check availability
                      </button>
                    </div>

                    {modelTestResult && (
                      <p className={`text-[11px] ${modelTestResult.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                        {modelTestResult.text}
                      </p>
                    )}
                  </div>
                </section>

                <Note tone="warn">
                  Free Gemini keys have small daily limits (for example about 20 requests a day on some models).
                  &ldquo;Auto&rdquo; spreads work across models and tells you when a quota runs out.
                </Note>
              </div>
            )}

            {section === 'voice' && (
              <div className="space-y-5">
                <Group
                  title="Language & speech"
                  hint="Live Voice calls always stream natural Gemini native audio. Spoken TTS replies below stay OFF unless you turn them on manually."
                >
                  <Row label="Language" description="Primary language for understanding and spoken output.">
                    <select
                      id="language"
                      ref={languageSelectRef}
                      aria-label="Language"
                      value={languageDraft}
                      onChange={(e) => {
                        const val = e.target.value as NativeState['language'];
                        setLanguageDraft(val);
                        patchNative({ language: val });
                      }}
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2.5 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
                    >
                      <option value="hi-IN">Hindi / Hinglish (Default)</option>
                      <option value="bn-IN">Bengali (Romanized / বাংলা)</option>
                      <option value="en-IN">English (India)</option>
                      <option value="en-US">English</option>
                      <option value="auto">Auto-detect (Hindi default)</option>
                    </select>
                  </Row>

                  <Row
                    label="Speak replies aloud"
                    description="Uses Android speech engine after text messages only when switched ON here (disabled by default)."
                  >
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        id="spoken"
                        ref={spokenCheckRef}
                        type="checkbox"
                        checked={spokenDraft}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setSpokenDraft(next);
                          patchNative({ spokenReplies: next });
                        }}
                        aria-label="Speak replies aloud"
                        className="sr-only"
                      />
                      <Switch
                        checked={spokenDraft}
                        onChange={(next) => {
                          setSpokenDraft(next);
                          if (spokenCheckRef.current) spokenCheckRef.current.checked = next;
                          patchNative({ spokenReplies: next });
                        }}
                        label="Speak replies aloud"
                      />
                    </label>
                  </Row>

                  <Row label="Voice" description="Natural Gemini Live & Assistant voice personality.">
                    <select
                      aria-label="Voice"
                      value={nativeState.voiceName || 'Aoede'}
                      onChange={(e) => {
                        const nextVoice = e.target.value;
                        patchNative({ voiceName: nextVoice });
                      }}
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2.5 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
                    >
                      {VOICES.map(([v, note]) => (
                        <option key={v} value={v}>
                          {note ? `${v} — ${note}` : v}
                        </option>
                      ))}
                    </select>
                  </Row>

                  <Row label="Speaking style" description="MYRAA's original natural voice or bright expressive delivery.">
                    <Choice
                      label="Speaking style"
                      value={nativeState.speakingStyle || 'natural'}
                      options={[
                        ['natural', 'Natural'],
                        ['anime', 'Expressive'],
                      ]}
                      onChange={(v) => patchNative({ speakingStyle: v })}
                    />
                  </Row>

                  <Row label="Voice pitch" description="Brightness adjustment for voice playback.">
                    <select
                      aria-label="Voice pitch"
                      value={String(nativeState.voicePitch ?? 0)}
                      onChange={(e) => patchNative({ voicePitch: Number(e.target.value) })}
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2.5 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
                    >
                      {[
                        [0, 'Natural (0)'],
                        [1, '+1'],
                        [2, '+2'],
                        [3, '+3'],
                        [4, '+4'],
                        [5, '+5'],
                      ].map(([val, label]) => (
                        <option key={val} value={val}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Row>

                  <Row label="Spoken task updates" description="Announcements when opening apps or setting alarms.">
                    <Choice
                      label="Spoken task updates"
                      value={ext.speakTaskUpdates}
                      options={[
                        ['all', 'All'],
                        ['important', 'Important'],
                        ['none', 'Silent'],
                      ]}
                      onChange={(v) => onExtChange({ speakTaskUpdates: v })}
                    />
                  </Row>

                  <Row label="Test voice sample" description="Plays a short phrase only when you tap Test.">
                    <button
                      type="button"
                      disabled={testingVoice}
                      onClick={() => {
                        if (nativeState.dndManual) {
                          setActionHint('Do Not Disturb is ON — disable DND in General to test voice.');
                          return;
                        }
                        setTestingVoice(true);
                        const sample =
                          languageDraft === 'bn-IN'
                            ? `Ami ${BRAND_NAME}. Voice test ready ache.`
                            : languageDraft === 'en-IN' || languageDraft === 'en-US'
                              ? `I am ${BRAND_NAME}. Your voice is ready.`
                              : `Main ${BRAND_NAME} hoon. Voice bilkul clear hai.`;
                        onTestAiVoice(sample);
                        setTimeout(() => setTestingVoice(false), 1200);
                      }}
                      className="cyber-3d-btn cyber-3d-cyan-active inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-3 py-1.5 text-[11px] font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 cursor-pointer"
                    >
                      {testingVoice ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                      <span>Test voice</span>
                    </button>
                  </Row>
                </Group>

                <Group title="Wake word & microphone">
                  <ToggleRow
                    label="Wake word"
                    description={`Listen hands-free for "${ext.wakePhrase}" while ${BRAND_NAME} is active.`}
                    checked={ext.wakeWordEnabled}
                    onChange={(v) => onExtChange({ wakeWordEnabled: v })}
                  />
                  <Row label="Wake phrase">
                    <input
                      type="text"
                      aria-label="Wake phrase"
                      value={ext.wakePhrase}
                      onChange={(e) => onExtChange({ wakePhrase: e.target.value })}
                      placeholder="hey dark mask"
                      className="w-40 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-400/50"
                    />
                  </Row>
                  <Row label="Microphone" description={mics.length ? `${mics.length} device(s) found` : 'System default microphone'}>
                    <select
                      aria-label="Microphone"
                      value={ext.micDeviceId}
                      onChange={(e) => onExtChange({ micDeviceId: e.target.value })}
                      className="max-w-[11rem] rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
                    >
                      <option value="">System default</option>
                      {mics.map((m, i) => (
                        <option key={m.deviceId || i} value={m.deviceId}>
                          {m.label || `Microphone ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </Row>
                  <SliderRow
                    label="Sensitivity"
                    value={ext.sensitivity}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => onExtChange({ sensitivity: v })}
                  />
                </Group>
              </div>
            )}

            {section === 'agent' && (
              <div className="space-y-5">
                <Group title={`While ${BRAND_NAME} works`}>
                  <ToggleRow
                    label="Show the task panel"
                    description={`See active actions, approvals and stop controls while ${BRAND_NAME} works on Android.`}
                    checked={ext.showTaskHud}
                    onChange={(v) => onExtChange({ showTaskHud: v })}
                  />
                  <SliderRow
                    label="Step limit per task"
                    description="A task that needs more actions than this is stopped."
                    value={ext.maxSteps}
                    min={5}
                    max={80}
                    onChange={(v) => onExtChange({ maxSteps: v })}
                  />
                  <SliderRow
                    label="Wait when you tap the screen"
                    description={`How long ${BRAND_NAME} pauses when you interact during an action.`}
                    value={ext.conflictWaitSec}
                    min={1}
                    max={30}
                    unit=" s"
                    onChange={(v) => onExtChange({ conflictWaitSec: v })}
                  />
                  <Row
                    label="Floating voice controls"
                    description={
                      nativeState.floatingControlsAllowed
                        ? `Enabled — ${BRAND_NAME} can switch apps during background voice calls.`
                        : `Grant overlay permission to control apps while ${BRAND_NAME} is in the background.`
                    }
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (!bridge?.openFloatingSettings) {
                          setActionHint('Floating overlay permission runs inside the Android APK.');
                          return;
                        }
                        bridge.openFloatingSettings();
                      }}
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-slate-200/70 dark:bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer"
                    >
                      {nativeState.floatingControlsAllowed ? 'Allowed' : 'Enable'}
                    </button>
                  </Row>
                </Group>

                <Group
                  title={`What ${BRAND_NAME} may do`}
                  hint="Allow: runs immediately. Ask: shows an approval prompt first. Block: never runs. High-risk system actions stay guarded."
                >
                  {ACTION_CAPABILITIES.map((cap) => {
                    const info = PERMISSION_METADATA[cap];
                    const decision = ext.permissions[cap] ?? 'ask';
                    const locked = Boolean(info.locked || LOCKED_CAPABILITIES.has(cap));
                    return (
                      <Row
                        key={cap}
                        label={info.label}
                        description={`${info.description}${locked ? ' Always asks first.' : ''}`}
                      >
                        <div className="flex items-center gap-2">
                          <span className={`hidden text-[9px] font-mono uppercase sm:inline ${RISK_TONE[info.risk]}`}>
                            {info.risk}
                          </span>
                          <Choice
                            label={`${info.label} permission`}
                            value={decision}
                            options={locked ? DECISION_OPTIONS.filter(([d]) => d !== 'allow') : DECISION_OPTIONS}
                            onChange={(d) => setPermission(cap, d)}
                          />
                        </div>
                      </Row>
                    );
                  })}
                </Group>

                <Group title="Messages">
                  <Row
                    label="Before sending a message"
                    description="Applies to WhatsApp drafts and messaging actions."
                  >
                    <select
                      aria-label="Message confirmation"
                      value={ext.messageConfirmation}
                      onChange={(e) =>
                        onExtChange({ messageConfirmation: e.target.value as MessageConfirmationMode })
                      }
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
                    >
                      {MESSAGE_MODES.map(([id, text]) => (
                        <option key={id} value={id}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </Row>
                  {(ext.messageConfirmation === 'confirm_new_recipients' ||
                    ext.messageConfirmation === 'trusted_without_confirmation') && (
                    <Row
                      label="Trusted recipients"
                      description="Comma-separated names or numbers that skip repeat prompts."
                    >
                      <input
                        type="text"
                        aria-label="Trusted recipients"
                        value={(ext.trustedRecipients || []).join(', ')}
                        onChange={(e) =>
                          onExtChange({
                            trustedRecipients: e.target.value
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="Rahul, +9198..."
                        className="w-40 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-500/60"
                      />
                    </Row>
                  )}
                </Group>
                {/* Standalone CC (Draft-Only Reply Mode) Control */}
                <Group
                  title="CC"
                  icon={PenLine}
                  hint="Draft-Only Reply Mode — types natural replies directly into the open WhatsApp chat box for you to review and manually tap Send."
                >
                  {(() => {
                    const ccOn = Boolean(autoReplyState.ccDraftModeEnabled);
                    const aiMaxCurrentlyOn = !ccOn && Boolean(autoReplyState.aiMaxEnabled ?? autoReplyState.enabled);
                    return (
                      <div className="px-4 py-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-base font-semibold text-slate-900 dark:text-white">CC</span>
                              <span
                                className={`text-xs font-mono font-semibold uppercase ${
                                  ccOn
                                    ? 'text-cyan-700 dark:text-cyan-300'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {ccOn ? 'ON · DRAFT-ONLY' : 'OFF'}
                              </span>
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                              {ccOn
                                ? 'Active in open WhatsApp chats only · Auto-fills the compose box instantly without sending, skips if you already started typing, and takes priority over AI Max auto-send.'
                                : 'Off · Turn ON to draft AI replies directly in the active WhatsApp compose box without auto-sending (pauses AI Max background auto-send to avoid conflicts).'}
                            </p>
                            {aiMaxCurrentlyOn && (
                              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                                Turning CC ON automatically yields AI Max auto-send so only one reply mode runs at a time.
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-label="CC"
                            aria-checked={ccOn}
                            onClick={() => {
                              const nextCc = !ccOn;
                              onConfigureAutoReply({ ccDraftModeEnabled: nextCc });
                              setActionHint(
                                nextCc
                                  ? 'CC Draft Mode ON: replies auto-fill open WhatsApp compose box without sending (AI Max auto-send paused).'
                                  : 'CC Draft Mode switched OFF.',
                              );
                            }}
                            className={`dm-press inline-flex min-h-[46px] min-w-[116px] items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                              ccOn
                                ? 'border-cyan-500/60 bg-cyan-500 text-white shadow-sm'
                                : 'border-slate-300 dark:border-white/15 bg-slate-200/80 dark:bg-white/10 text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            <PenLine size={15} />
                            <span>{ccOn ? 'CC ON' : 'CC OFF'}</span>
                          </button>
                        </div>

                        {ccOn && !autoReplyState.directReplyAccessGranted && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                            <span>Accessibility Access is needed so CC can type drafts into your open WhatsApp input box.</span>
                            <button
                              type="button"
                              onClick={() => {
                                if (!bridge?.openAccessibilitySettings) {
                                  setActionHint('Accessibility Service opens in Android Settings inside the APK.');
                                  return;
                                }
                                bridge.openAccessibilitySettings();
                              }}
                              className="dm-press min-h-[38px] rounded-lg border border-amber-500/45 bg-amber-500/20 px-3 font-semibold text-amber-900 dark:text-amber-100 whitespace-nowrap cursor-pointer"
                            >
                              Enable Accessibility
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </Group>

                <Group
                  title="WhatsApp Auto-Reply — AI Max"
                  icon={Sparkles}
                  hint="One master AI Max engine combining instant language auto-detect, duplicate-free retry queue, Mood Mirror adaptation, Per-contact AI memory, and Behavior & humor adaptation."
                >
                  {(() => {
                    const ccOn = Boolean(autoReplyState.ccDraftModeEnabled);
                    const aiMaxOn = !ccOn && Boolean(autoReplyState.aiMaxEnabled ?? autoReplyState.enabled);
                    const analytics = autoReplyState.analytics;
                    const schedule = autoReplyState.schedule;
                    const contactRules = autoReplyState.contactRules;
                    const quickTemplates = autoReplyState.quickTemplates || [];
                    const currentTone = autoReplyState.personalityMode || 'mirror';
                    const toneLabel =
                      currentTone === 'mirror'
                        ? 'Mood Mirror'
                        : currentTone.replace(/^\w/, (c) => c.toUpperCase());
                    const filteredLogs = autoReplyState.logs.filter((item) =>
                      logFilter === 'all' ? true : item.status === logFilter,
                    );
                    const overridesEntries = Object.entries(contactRules?.overrides || {});
                    const langSummary = Object.entries(analytics?.languageCounts || {})
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 4)
                      .map(([k, v]) => `${k.replace('_script', '')}:${v}`)
                      .join(' · ');

                    return (
                      <>
                        {/* ONE MASTER AI MAX TOGGLE */}
                        <div className="px-4 py-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-base font-semibold text-slate-900 dark:text-white">AI Max</span>
                                <span
                                  className={`text-xs font-mono font-semibold uppercase ${
                                    ccOn
                                      ? 'text-amber-600 dark:text-amber-300'
                                      : !aiMaxOn
                                        ? 'text-rose-600 dark:text-rose-300'
                                        : autoReplyState.paused
                                          ? 'text-amber-600 dark:text-amber-300'
                                          : 'text-emerald-600 dark:text-emerald-300'
                                  }`}
                                >
                                  {ccOn ? 'YIELDED TO CC' : !aiMaxOn ? 'OFF' : autoReplyState.paused ? 'PAUSED' : 'ON'}
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                                {ccOn
                                  ? 'Paused while CC Draft Mode is active — only one of AI Max auto-send or CC draft mode is active at a time. Turn ON to resume auto-sending.'
                                  : aiMaxOn
                                    ? `Active · ${toneLabel} · Auto-language · Duplicate guard & retry ON`
                                    : 'Turn ON to activate all WhatsApp auto-reply intelligence together.'}
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-label="AI Max"
                              aria-checked={aiMaxOn}
                              onClick={() => {
                                const nextOn = !aiMaxOn;
                                onConfigureAutoReply({
                                  aiMaxEnabled: nextOn,
                                  enabled: nextOn,
                                  ...(nextOn ? { ccDraftModeEnabled: false } : {}),
                                });
                                setActionHint(
                                  nextOn
                                    ? 'AI Max activated: automatic language-matched replies ON (CC Draft Mode turned OFF).'
                                    : 'AI Max switched OFF.',
                                );
                              }}
                              className={`dm-press inline-flex min-h-[46px] min-w-[116px] items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition cursor-pointer ${
                                aiMaxOn
                                  ? 'border-cyan-500/60 bg-cyan-500 text-white shadow-sm'
                                  : 'border-slate-300 dark:border-white/15 bg-slate-200/80 dark:bg-white/10 text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              <Power size={15} />
                              <span>{aiMaxOn ? 'AI Max ON' : 'Turn ON'}</span>
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {onOpenWhatsAppHub && (
                              <button
                                type="button"
                                onClick={onOpenWhatsAppHub}
                                className="dm-press inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-3.5 text-xs sm:text-sm font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                              >
                                <WhatsAppBrandIcon size={15} />
                                <span>Open Hub ({(autoReplyState.incomingMessages || []).length})</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (bridge?.catchUpWhatsAppBacklog) {
                                  bridge.catchUpWhatsAppBacklog();
                                  setActionHint('Scanning unanswered WhatsApp notifications & retry queue…');
                                } else {
                                  setActionHint('Backlog catch-up runs inside the Android APK.');
                                }
                              }}
                              className="dm-press inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3.5 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200 cursor-pointer"
                            >
                              <RefreshCw size={14} />
                              <span>Catch Up Now</span>
                            </button>
                          </div>
                        </div>

                        {/* Tone Style Selector (Mood Mirror default) */}
                        <div className="px-4 py-3.5 space-y-2.5">
                          <div>
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Tone Style</div>
                            <div className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                              Mood Mirror (default) naturally matches each sender&apos;s energy, slang, and message length.
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Auto-Reply Tone Style">
                            {(
                              [
                                { id: 'mirror', label: 'Mood Mirror' },
                                { id: 'friendly', label: 'Friendly' },
                                { id: 'casual', label: 'Casual' },
                                { id: 'normal', label: 'Normal' },
                                { id: 'funny', label: 'Funny' },
                                { id: 'roast', label: 'Roast' },
                                { id: 'professional', label: 'Professional' },
                                { id: 'family', label: 'Family' },
                                { id: 'girlfriend', label: 'Girlfriend' },
                                { id: 'boyfriend', label: 'Boyfriend' },
                                { id: 'custom', label: 'Custom' },
                              ] as { id: WhatsAppToneStyle; label: string }[]
                            ).map((mode) => {
                              const active = currentTone === mode.id;
                              return (
                                <button
                                  key={mode.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  onClick={() => {
                                    onConfigureAutoReply({ personalityMode: mode.id });
                                    patchNative({ personalityMode: normalizePersonalityMode(mode.id) as PersonalityMode });
                                    setActionHint(`Tone style updated to ${mode.label}.`);
                                  }}
                                  className={`min-h-[38px] rounded-xl border px-3 py-1.5 text-xs sm:text-sm font-medium transition cursor-pointer ${
                                    active
                                      ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-900 dark:text-cyan-100'
                                      : 'border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.04] text-slate-700 dark:text-slate-300 hover:border-cyan-400/40'
                                  }`}
                                >
                                  {mode.label}
                                </button>
                              );
                            })}
                          </div>
                          {currentTone === 'custom' && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              <input
                                type="text"
                                aria-label="Write your own style"
                                value={customStyleDraft}
                                onChange={(e) => setCustomStyleDraft(e.target.value)}
                                placeholder="Write your own style (e.g. Short, witty, polite with elders)"
                                className="min-w-0 flex-1 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-400"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  onConfigureAutoReply({
                                    personalityMode: 'custom',
                                    personalityCustomPrompt: customStyleDraft.trim(),
                                  });
                                  setActionHint('Custom style saved.');
                                }}
                                className="min-h-[38px] rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                              >
                                Save Style
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Reply length (short | match | detailed) */}
                        <div className="px-4 py-3.5 space-y-2.5">
                          <div>
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Reply length</div>
                            <div className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                              Match sender (default) gives 1–5 words for tiny pings and 1–2 sentences for real questions.
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Auto-Reply Length">
                            {(
                              [
                                { id: 'short', label: 'Short' },
                                { id: 'match', label: 'Match sender' },
                                { id: 'detailed', label: 'Detailed' },
                              ] as { id: WhatsAppReplyLength; label: string }[]
                            ).map((opt) => {
                              const currentLen = autoReplyState.replyLength || 'match';
                              const active = currentLen === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  onClick={() => {
                                    onConfigureAutoReply({ replyLength: opt.id });
                                    setActionHint(`Reply length set to ${opt.label}.`);
                                  }}
                                  className={`min-h-[38px] rounded-xl border px-3 py-1.5 text-xs sm:text-sm font-medium transition cursor-pointer ${
                                    active
                                      ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-900 dark:text-cyan-100'
                                      : 'border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.04] text-slate-700 dark:text-slate-300 hover:border-cyan-400/40'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Humor level (off | light | fun) */}
                        <div className="px-4 py-3.5 space-y-2.5">
                          <div>
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Humor level</div>
                            <div className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                              Auto-turns off for serious, sad, angry, emergency, money, or sensitive chats.
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Auto-Reply Humor Level">
                            {(
                              [
                                { id: 'off', label: 'Off' },
                                { id: 'light', label: 'Light' },
                                { id: 'fun', label: 'Fun' },
                              ] as { id: WhatsAppHumorLevel; label: string }[]
                            ).map((opt) => {
                              const currentHumor = autoReplyState.humorLevel || 'light';
                              const active = currentHumor === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  onClick={() => {
                                    onConfigureAutoReply({ humorLevel: opt.id });
                                    setActionHint(`Humor level set to ${opt.label}.`);
                                  }}
                                  className={`min-h-[38px] rounded-xl border px-3 py-1.5 text-xs sm:text-sm font-medium transition cursor-pointer ${
                                    active
                                      ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-900 dark:text-cyan-100'
                                      : 'border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.04] text-slate-700 dark:text-slate-300 hover:border-cyan-400/40'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {aiMaxOn && (
                          <Row label="Quick Pause" description="Pause AI Max temporarily without losing any rules.">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(
                                [
                                  [0, 'Active'],
                                  [15, '15m'],
                                  [60, '1h'],
                                  [-1, 'Pause'],
                                ] as const
                              ).map(([mins, label]) => (
                                <button
                                  key={mins}
                                  type="button"
                                  onClick={() => onConfigureAutoReply({ pauseMinutes: mins })}
                                  className={`min-h-[38px] rounded-lg border px-2.5 py-1 text-xs font-mono cursor-pointer ${
                                    (mins === 0 && !autoReplyState.paused) ||
                                    (mins === -1 && autoReplyState.paused && (!autoReplyState.pausedUntil || autoReplyState.pausedUntil < 0))
                                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200'
                                      : 'border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          </Row>
                        )}

                        <Row
                          label="Notification & Open-Chat Access"
                          description={
                            autoReplyState.notificationAccessGranted && autoReplyState.directReplyAccessGranted
                              ? 'Both Notification Listener and Open-Chat Accessibility are active.'
                              : 'Enable both Android toggles for zero missed replies in background and open chats.'
                          }
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (!bridge?.openNotificationAccessSettings) {
                                  setActionHint('Notification Access opens in Android Settings inside the APK.');
                                  return;
                                }
                                bridge.openNotificationAccessSettings();
                              }}
                              className={`min-h-[40px] rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                                autoReplyState.notificationAccessGranted
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                              }`}
                            >
                              {autoReplyState.notificationAccessGranted ? 'Notif: Granted' : 'Enable Notif'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (!bridge?.openAccessibilitySettings) {
                                  setActionHint('Accessibility Service opens in Android Settings inside the APK.');
                                  return;
                                }
                                bridge.openAccessibilitySettings();
                              }}
                              className={`min-h-[40px] rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                                autoReplyState.directReplyAccessGranted
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                              }`}
                            >
                              {autoReplyState.directReplyAccessGranted ? 'Open-Chat: Granted' : 'Enable Open-Chat'}
                            </button>
                          </div>
                        </Row>

                        {/* Collapsible 1: Analytics, Daily Digest & Backup */}
                        <div>
                          <button
                            type="button"
                            onClick={() => setAiMaxPanel((p) => (p === 'analytics' ? null : 'analytics'))}
                            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/[0.03]"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <BarChart3 size={16} className="text-cyan-500 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                  Reply Analytics, Daily Digest &amp; Backup
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                                  {analytics
                                    ? `${analytics.todayReplied} today · ${analytics.totalReplied} total · ${analytics.avgLatencyMs} ms avg · ${analytics.needsReviewCount} review`
                                    : 'View counts, response speed, top languages & export backup'}
                                </div>
                              </div>
                            </div>
                            {aiMaxPanel === 'analytics' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                          </button>

                          {aiMaxPanel === 'analytics' && (
                            <div className="border-t border-slate-200 dark:border-white/10 bg-white/60 dark:bg-black/25 px-4 py-3.5 space-y-3">
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                                <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-2">
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Today</div>
                                  <div className="text-base font-semibold text-slate-900 dark:text-white">
                                    {analytics?.todayReplied ?? 0}
                                  </div>
                                </div>
                                <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-2">
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Avg Speed</div>
                                  <div className="text-base font-semibold text-cyan-700 dark:text-cyan-300">
                                    {analytics?.avgLatencyMs ?? 0} ms
                                  </div>
                                </div>
                                <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-2">
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Review</div>
                                  <div className="text-base font-semibold text-amber-700 dark:text-amber-300">
                                    {analytics?.needsReviewCount ?? 0}
                                  </div>
                                </div>
                                <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-2">
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Skipped / Err</div>
                                  <div className="text-base font-semibold text-slate-700 dark:text-slate-200">
                                    {(analytics?.skippedCount ?? 0) + (analytics?.failedCount ?? 0)}
                                  </div>
                                </div>
                              </div>
                              {langSummary && (
                                <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                                  Languages detected: {langSummary}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={autoReplyState.dailyDigestEnabled !== false}
                                    onChange={(e) => onConfigureAutoReply({ dailyDigestEnabled: e.target.checked })}
                                    className="accent-cyan-500"
                                  />
                                  <span>Daily summary notification</span>
                                </label>
                                <div className="flex flex-wrap items-center gap-2">
                                  {onSendDailyDigest && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onSendDailyDigest();
                                        setActionHint(autoReplyState.dailyDigestText || 'Posted Daily Digest notification.');
                                      }}
                                      className="dm-press inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-3 text-xs font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                                    >
                                      <Bell size={13} /> Send Digest Now
                                    </button>
                                  )}
                                  {onExportBackup && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onExportBackup();
                                        setActionHint('Exporting AI Max logs, analytics & rules (.json)…');
                                      }}
                                      className="dm-press inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-3 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                                    >
                                      <Download size={13} /> Export Backup (.json)
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Collapsible 2: Contact Rules, Unknown Spam Guard & Overrides */}
                        <div>
                          <button
                            type="button"
                            onClick={() => setAiMaxPanel((p) => (p === 'contacts' ? null : 'contacts'))}
                            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/[0.03]"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Users size={16} className="text-cyan-500 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                  Contact Rules, Spam Guard &amp; Memory
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  Saved contacts vs unknown numbers · Draft mode · {autoReplyState.memoryContactsCount ?? 0} profiles
                                </div>
                              </div>
                            </div>
                            {aiMaxPanel === 'contacts' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                          </button>

                          {aiMaxPanel === 'contacts' && (
                            <div className="border-t border-slate-200 dark:border-white/10 bg-white/60 dark:bg-black/25 px-4 py-3.5 space-y-3.5">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="space-y-1 text-xs">
                                  <span className="font-medium text-slate-700 dark:text-slate-300">Saved contacts (Family / Friends)</span>
                                  <select
                                    aria-label="Saved contacts style"
                                    value={contactRules?.savedContactStyle || 'warm_friendly'}
                                    onChange={(e) =>
                                      onConfigureAutoReply({
                                        contactRules: {
                                          savedContactStyle: e.target.value as 'warm_friendly' | 'normal' | 'professional',
                                          unknownBehavior: contactRules?.unknownBehavior || 'cautious',
                                          spamGuardEnabled: contactRules?.spamGuardEnabled !== false,
                                          overrides: contactRules?.overrides || {},
                                        },
                                      })
                                    }
                                    className="h-10 w-full rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2.5 text-xs text-slate-900 dark:text-white"
                                  >
                                    <option value="warm_friendly">Warm &amp; Personal</option>
                                    <option value="normal">Natural Friend</option>
                                    <option value="professional">Formal / Respectful</option>
                                  </select>
                                </label>
                                <label className="space-y-1 text-xs">
                                  <span className="font-medium text-slate-700 dark:text-slate-300">Unknown / Unsaved numbers</span>
                                  <select
                                    aria-label="Unknown numbers behavior"
                                    value={contactRules?.unknownBehavior || 'cautious'}
                                    onChange={(e) =>
                                      onConfigureAutoReply({
                                        contactRules: {
                                          savedContactStyle: contactRules?.savedContactStyle || 'warm_friendly',
                                          unknownBehavior: e.target.value as 'cautious' | 'draft_only' | 'ignore' | 'normal',
                                          spamGuardEnabled: contactRules?.spamGuardEnabled !== false,
                                          overrides: contactRules?.overrides || {},
                                        },
                                      })
                                    }
                                    className="h-10 w-full rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2.5 text-xs text-slate-900 dark:text-white"
                                  >
                                    <option value="cautious">Cautious Auto-Reply (No private details)</option>
                                    <option value="draft_only">Draft Mode Only (1-Tap Approve)</option>
                                    <option value="ignore">Skip / Ignore Unknown</option>
                                    <option value="normal">Reply Normally</option>
                                  </select>
                                </label>
                              </div>

                              <div className="flex flex-wrap gap-4 text-xs text-slate-700 dark:text-slate-300">
                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={contactRules?.spamGuardEnabled !== false}
                                    onChange={(e) =>
                                      onConfigureAutoReply({
                                        contactRules: {
                                          savedContactStyle: contactRules?.savedContactStyle || 'warm_friendly',
                                          unknownBehavior: contactRules?.unknownBehavior || 'cautious',
                                          spamGuardEnabled: e.target.checked,
                                          overrides: contactRules?.overrides || {},
                                        },
                                      })
                                    }
                                    className="accent-cyan-500"
                                  />
                                  <span>Throttle unknown spam bursts</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={autoReplyState.includeGroups}
                                    onChange={(e) => onConfigureAutoReply({ includeGroups: e.target.checked })}
                                    className="accent-cyan-500"
                                  />
                                  <span>Reply in group chats</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={!autoReplyState.autoSend}
                                    onChange={(e) => onConfigureAutoReply({ autoSend: !e.target.checked })}
                                    className="accent-cyan-500"
                                  />
                                  <span>Global Draft Mode (require approval)</span>
                                </label>
                              </div>

                              {/* Conversation Allow/Exclude Filter */}
                              <div className="space-y-2 border-t border-slate-200 dark:border-white/10 pt-3">
                                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">Conversation filter</div>
                                <div className="inline-flex rounded-xl border border-slate-300 dark:border-white/10 bg-slate-200/70 dark:bg-black/40 p-1">
                                  {(
                                    [
                                      ['all', 'All chats'],
                                      ['only_selected', 'Only selected'],
                                      ['except_selected', 'Except'],
                                    ] as const
                                  ).map(([mode, label]) => (
                                    <button
                                      key={mode}
                                      type="button"
                                      onClick={() => onConfigureAutoReply({ ruleMode: mode })}
                                      className={`min-h-[34px] rounded-lg px-2.5 text-xs transition cursor-pointer ${
                                        (autoReplyState.conversationRuleMode || 'all') === mode
                                          ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-900 dark:text-cyan-100 font-medium'
                                          : 'text-slate-600 dark:text-slate-400'
                                      }`}
                                    >
                                      {label}
                                    </button>
                                  ))}
                                </div>
                                {(autoReplyState.conversationRuleMode === 'only_selected' ||
                                  autoReplyState.conversationRuleMode === 'except_selected') && (
                                  <div className="flex gap-2">
                                    <input
                                      type="text"
                                      aria-label="Conversation filter contacts"
                                      value={contactsDraft}
                                      onChange={(e) => setContactsDraft(e.target.value)}
                                      placeholder="Rahul, Maa, Office Group"
                                      className="min-w-0 flex-1 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-400"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const list = contactsDraft
                                          .split(/[,\n]+/)
                                          .map((s) => s.trim())
                                          .filter(Boolean);
                                        onConfigureAutoReply({ selectedConversations: list });
                                        setActionHint(list.length ? `Saved ${list.length} filter entry(s).` : 'Filter list cleared.');
                                      }}
                                      className="min-h-[38px] rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                                    >
                                      Apply
                                    </button>
                                  </div>
                                )}
                              </div>

                              {/* Per-Contact Override & Draft Mode */}
                              <div className="space-y-2 border-t border-slate-200 dark:border-white/10 pt-3">
                                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                                  Per-chat Pause, Draft Mode &amp; Contact Instruction
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <input
                                    type="text"
                                    value={overrideNameDraft}
                                    onChange={(e) => setOverrideNameDraft(e.target.value)}
                                    placeholder="Contact or number (e.g. Boss)"
                                    className="h-9 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-3 text-xs text-slate-900 dark:text-white"
                                  />
                                  <input
                                    type="text"
                                    value={overrideCategoryDraft}
                                    onChange={(e) => setOverrideCategoryDraft(e.target.value)}
                                    placeholder="Group tag (Family / Girlfriend / Boyfriend / Work / Client / Friend)"
                                    className="h-9 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-3 text-xs text-slate-900 dark:text-white"
                                  />
                                </div>
                                <input
                                  type="text"
                                  value={overrideNoteDraft}
                                  onChange={(e) => setOverrideNoteDraft(e.target.value)}
                                  placeholder="Optional instruction (e.g. Reply politely in English)"
                                  className="h-9 w-full rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-3 text-xs text-slate-900 dark:text-white"
                                />
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
                                    <label className="flex items-center gap-1.5 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={overridePauseMode}
                                        onChange={(e) => setOverridePauseMode(e.target.checked)}
                                        className="accent-cyan-500"
                                      />
                                      <span>Pause chat</span>
                                    </label>
                                    <label className="flex items-center gap-1.5 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={overrideDraftMode}
                                        onChange={(e) => setOverrideDraftMode(e.target.checked)}
                                        className="accent-cyan-500"
                                      />
                                      <span>Draft only</span>
                                    </label>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const target = overrideNameDraft.trim();
                                      if (!target) {
                                        setActionHint('Enter a contact name or number first.');
                                        return;
                                      }
                                      onConfigureAutoReply({
                                        overrideContact: target,
                                        overridePaused: overridePauseMode,
                                        overrideDraftOnly: overrideDraftMode,
                                        overrideCategory: overrideCategoryDraft.trim(),
                                        overrideNote: overrideNoteDraft.trim(),
                                      });
                                      setOverrideNameDraft('');
                                      setOverrideCategoryDraft('');
                                      setOverrideNoteDraft('');
                                      setOverridePauseMode(false);
                                      setOverrideDraftMode(false);
                                      setActionHint(`Saved per-chat rule for ${target}.`);
                                    }}
                                    className="min-h-[36px] rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                                  >
                                    Save Rule
                                  </button>
                                </div>
                                {overridesEntries.length > 0 && (
                                  <div className="space-y-1.5 pt-1">
                                    {overridesEntries.map(([key, ov]) => (
                                      <div
                                        key={key}
                                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-1.5 text-xs"
                                      >
                                        <span className="truncate text-slate-800 dark:text-slate-200">
                                          <strong>{ov.displayName}</strong>
                                          {ov.paused ? ' · Paused' : ''}
                                          {ov.draftOnly ? ' · Draft' : ''}
                                          {ov.category ? ` · ${ov.category}` : ''}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const nextOverrides = { ...(contactRules?.overrides || {}) };
                                            delete nextOverrides[key];
                                            onConfigureAutoReply({
                                              contactRules: {
                                                savedContactStyle: contactRules?.savedContactStyle || 'warm_friendly',
                                                unknownBehavior: contactRules?.unknownBehavior || 'cautious',
                                                spamGuardEnabled: contactRules?.spamGuardEnabled !== false,
                                                overrides: nextOverrides,
                                              },
                                            });
                                          }}
                                          className="text-rose-600 dark:text-rose-300 cursor-pointer shrink-0"
                                        >
                                          Remove
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-white/10 pt-3">
                                <span className="text-xs text-slate-600 dark:text-slate-400">
                                  Saved contact profiles ({autoReplyState.memoryContactsCount ?? 0})
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClearContactMemory?.();
                                    setActionHint('Cleared saved WhatsApp contact memory.');
                                  }}
                                  className="dm-press min-h-[38px] rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-3 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                                >
                                  Clear Memory
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Collapsible 3: Schedule Windows & Quick Reply Templates */}
                        <div>
                          <button
                            type="button"
                            onClick={() => setAiMaxPanel((p) => (p === 'schedule' ? null : 'schedule'))}
                            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/[0.03]"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <CalendarClock size={16} className="text-cyan-500 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                  Schedules &amp; Quick Reply Templates
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  {schedule?.enabled ? 'Time schedule ON' : 'Schedule off'} · {quickTemplates.filter((t) => t.enabled).length} active template(s)
                                </div>
                              </div>
                            </div>
                            {aiMaxPanel === 'schedule' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                          </button>

                          {aiMaxPanel === 'schedule' && schedule && (
                            <div className="border-t border-slate-200 dark:border-white/10 bg-white/60 dark:bg-black/25 px-4 py-3.5 space-y-3.5 text-xs">
                              <label className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={schedule.enabled}
                                  onChange={(e) =>
                                    onConfigureAutoReply({ schedule: { ...schedule, enabled: e.target.checked } })
                                  }
                                  className="accent-cyan-500"
                                />
                                <span>Enable Night / Office / Custom DND Schedule</span>
                              </label>

                              <div className="space-y-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={schedule.nightEnabled}
                                      onChange={(e) =>
                                        onConfigureAutoReply({ schedule: { ...schedule, nightEnabled: e.target.checked } })
                                      }
                                      className="accent-cyan-500"
                                    />
                                    <span>Night Hours ({schedule.nightStart} – {schedule.nightEnd})</span>
                                  </label>
                                  <select
                                    value={schedule.nightAction}
                                    onChange={(e) =>
                                      onConfigureAutoReply({
                                        schedule: { ...schedule, nightAction: e.target.value as 'quiet_reply' | 'dnd_skip' },
                                      })
                                    }
                                    className="rounded-lg border border-slate-300 dark:border-white/10 bg-transparent px-2 py-1"
                                  >
                                    <option value="quiet_reply">Brief night reply</option>
                                    <option value="dnd_skip">DND (Skip reply)</option>
                                  </select>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={schedule.officeEnabled}
                                      onChange={(e) =>
                                        onConfigureAutoReply({ schedule: { ...schedule, officeEnabled: e.target.checked } })
                                      }
                                      className="accent-cyan-500"
                                    />
                                    <span>Office Hours ({schedule.officeStart} – {schedule.officeEnd})</span>
                                  </label>
                                  <select
                                    value={schedule.officeAction}
                                    onChange={(e) =>
                                      onConfigureAutoReply({
                                        schedule: { ...schedule, officeAction: e.target.value as 'professional_reply' | 'custom_reply' },
                                      })
                                    }
                                    className="rounded-lg border border-slate-300 dark:border-white/10 bg-transparent px-2 py-1"
                                  >
                                    <option value="professional_reply">Work / Crisp tone</option>
                                    <option value="custom_reply">Custom office note</option>
                                  </select>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={schedule.customDndEnabled}
                                      onChange={(e) =>
                                        onConfigureAutoReply({ schedule: { ...schedule, customDndEnabled: e.target.checked } })
                                      }
                                      className="accent-cyan-500"
                                    />
                                    <span>Custom DND ({schedule.customDndStart} – {schedule.customDndEnd})</span>
                                  </label>
                                  <select
                                    value={schedule.customDndAction}
                                    onChange={(e) =>
                                      onConfigureAutoReply({
                                        schedule: { ...schedule, customDndAction: e.target.value as 'dnd_skip' | 'custom_reply' },
                                      })
                                    }
                                    className="rounded-lg border border-slate-300 dark:border-white/10 bg-transparent px-2 py-1"
                                  >
                                    <option value="dnd_skip">Pause during window</option>
                                    <option value="custom_reply">Custom DND message</option>
                                  </select>
                                </div>
                              </div>

                              {/* Quick Reply Templates */}
                              <div className="space-y-2 border-t border-slate-200 dark:border-white/10 pt-3">
                                <div className="font-medium text-slate-900 dark:text-slate-100">Quick Reply Templates</div>
                                {quickTemplates.map((tpl) => (
                                  <div
                                    key={tpl.id}
                                    className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-2"
                                  >
                                    <label className="flex items-start gap-2 min-w-0 flex-1 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={tpl.enabled}
                                        onChange={(e) => {
                                          const nextList = quickTemplates.map((t) =>
                                            t.id === tpl.id ? { ...t, enabled: e.target.checked } : t,
                                          );
                                          onConfigureAutoReply({ quickTemplates: nextList });
                                        }}
                                        className="mt-0.5 accent-cyan-500"
                                      />
                                      <span className="min-w-0">
                                        <span className="block font-medium text-slate-800 dark:text-slate-200 truncate">
                                          Keywords: {tpl.triggerKeywords}
                                        </span>
                                        <span className="block text-slate-600 dark:text-slate-400 break-words">
                                          Reply: {tpl.replyText}
                                        </span>
                                      </span>
                                    </label>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onConfigureAutoReply({
                                          quickTemplates: quickTemplates.filter((t) => t.id !== tpl.id),
                                        })
                                      }
                                      className="text-rose-600 dark:text-rose-300 cursor-pointer shrink-0"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                ))}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                  <input
                                    type="text"
                                    value={tplKeywordsDraft}
                                    onChange={(e) => setTplKeywordsDraft(e.target.value)}
                                    placeholder="Keywords (e.g. price, fees, timing)"
                                    className="h-9 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-3 text-xs"
                                  />
                                  <input
                                    type="text"
                                    value={tplReplyDraft}
                                    onChange={(e) => setTplReplyDraft(e.target.value)}
                                    placeholder="Fixed reply when keyword matches"
                                    className="h-9 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-3 text-xs"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!tplKeywordsDraft.trim() || !tplReplyDraft.trim()) {
                                      setActionHint('Enter trigger keywords and a reply message.');
                                      return;
                                    }
                                    onConfigureAutoReply({
                                      quickTemplates: [
                                        ...quickTemplates,
                                        {
                                          id: `tpl_${Date.now()}`,
                                          triggerKeywords: tplKeywordsDraft.trim(),
                                          replyText: tplReplyDraft.trim(),
                                          enabled: true,
                                        },
                                      ],
                                    });
                                    setTplKeywordsDraft('');
                                    setTplReplyDraft('');
                                    setActionHint('Quick reply template added.');
                                  }}
                                  className="dm-press inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-medium text-cyan-800 dark:text-cyan-200 cursor-pointer"
                                >
                                  <Plus size={13} /> Add Template
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Message History & Logs */}
                        <div className="px-4 py-3.5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                              <Clock size={14} className="text-cyan-500" />
                              <span>Message History &amp; Logs ({filteredLogs.length})</span>
                            </span>
                            <div className="flex items-center gap-2">
                              {onExportBackup && (
                                <button
                                  type="button"
                                  onClick={onExportBackup}
                                  className="min-h-[36px] rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                                >
                                  Export
                                </button>
                              )}
                              {autoReplyState.logs.length > 0 && (
                                <button
                                  type="button"
                                  onClick={onClearAutoReplyLog}
                                  className="min-h-[36px] rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-700 dark:text-rose-300 cursor-pointer"
                                >
                                  CLEAR LOG
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-black/30 p-0.5 text-xs">
                            {(['all', 'sent', 'prepared', 'failed', 'skipped'] as const).map((statusId) => (
                              <button
                                key={statusId}
                                type="button"
                                onClick={() => setLogFilter(statusId)}
                                className={`min-h-[32px] rounded-lg px-2.5 capitalize cursor-pointer ${
                                  logFilter === statusId
                                    ? 'bg-cyan-500/20 text-cyan-800 dark:text-cyan-200 font-medium'
                                    : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {statusId}
                              </button>
                            ))}
                          </div>

                          {filteredLogs.length === 0 ? (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              No matching AI Max auto-reply or skip events logged yet.
                            </p>
                          ) : (
                            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                              {filteredLogs.slice(0, 12).map((item) => (
                                <div
                                  key={item.id}
                                  className="rounded-xl border border-slate-200 dark:border-white/10 bg-white/85 dark:bg-black/35 px-3.5 py-2.5 text-xs sm:text-sm"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{item.sender}</span>
                                    <span
                                      className={`shrink-0 text-xs font-medium capitalize ${
                                        item.status === 'sent'
                                          ? 'text-emerald-700 dark:text-emerald-300'
                                          : item.status === 'prepared'
                                            ? 'text-cyan-700 dark:text-cyan-300'
                                            : item.status === 'skipped'
                                              ? 'text-slate-500 dark:text-slate-400'
                                              : 'text-rose-700 dark:text-rose-300'
                                      }`}
                                    >
                                      {item.status}
                                    </span>
                                  </div>
                                  {item.incoming && (
                                    <p className="mt-1 truncate text-xs text-slate-600 dark:text-slate-400">In: {item.incoming}</p>
                                  )}
                                  {item.reply && (
                                    <p className="mt-0.5 truncate text-xs text-cyan-700 dark:text-cyan-300">Reply: {item.reply}</p>
                                  )}
                                  {item.note && (
                                    <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">{item.note}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    );
                  })()}
                </Group>
              </div>
            )}

            {section === 'permissions' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-white/[0.03] p-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">Android System Permissions</div>
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                      Live permission states checked from Android. Special system toggles open Android Settings.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onRefreshBackgroundStatus();
                        setActionHint('Refreshed Android permission status.');
                      }}
                      className="cyber-3d-btn inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <RefreshCw size={11} /> Refresh
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onGrantFullPermissions();
                        setActionHint(
                          bridge
                            ? 'Requested all runtime Android permissions.'
                            : 'Android permission dialogs open inside the installed APK.',
                        );
                      }}
                      className="cyber-3d-btn cyber-3d-cyan-active rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-[11px] font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                    >
                      Grant Runtime All
                    </button>
                  </div>
                </div>

                <Group title="Required & optional permissions">
                  {[
                    {
                      id: 'microphone',
                      title: 'Microphone',
                      granted: Boolean(permissionStatus?.microphone ?? backgroundStatus?.micPermissionGranted),
                      desc: 'Required for Live Voice calls and voice commands.',
                      onAction: () =>
                        bridge?.requestFullPermissions
                          ? bridge.requestFullPermissions()
                          : setActionHint('Microphone permission prompt opens inside the Android APK.'),
                    },
                    {
                      id: 'contacts',
                      title: 'Contacts',
                      granted: Boolean(permissionStatus?.contacts),
                      desc: 'Look up contact names when sending WhatsApp drafts.',
                      onAction: () =>
                        bridge?.requestFullPermissions
                          ? bridge.requestFullPermissions()
                          : setActionHint('Contacts permission prompt opens inside the Android APK.'),
                    },
                    {
                      id: 'notifications',
                      title: 'Notifications (Android 13+)',
                      granted: Boolean(permissionStatus?.notifications),
                      desc: 'Shows persistent Auto-Reply service and draft alerts.',
                      onAction: () =>
                        bridge?.requestFullPermissions
                          ? bridge.requestFullPermissions()
                          : setActionHint('Notification permission opens inside the Android APK.'),
                    },
                    {
                      id: 'notificationAccess',
                      title: 'Notification Access',
                      granted: Boolean(permissionStatus?.notificationAccess ?? autoReplyState.notificationAccessGranted),
                      desc: 'Lets Auto-Reply answer incoming WhatsApp notifications in background.',
                      onAction: () =>
                        bridge?.openNotificationAccessSettings
                          ? bridge.openNotificationAccessSettings()
                          : setActionHint('Notification Access opens in Android Settings inside the APK.'),
                    },
                    {
                      id: 'accessibilityAccess',
                      title: 'Accessibility Service',
                      granted: Boolean(permissionStatus?.accessibilityAccess ?? autoReplyState.directReplyAccessGranted),
                      desc: 'Detects and replies directly inside open WhatsApp chats.',
                      onAction: () =>
                        bridge?.openAccessibilitySettings
                          ? bridge.openAccessibilitySettings()
                          : setActionHint('Accessibility Service opens in Android Settings inside the APK.'),
                    },
                    {
                      id: 'overlay',
                      title: 'Display Over Other Apps',
                      granted: Boolean(permissionStatus?.overlay ?? nativeState.floatingControlsAllowed),
                      desc: 'Allows floating live voice controls while using other apps.',
                      onAction: () =>
                        bridge?.openFloatingSettings
                          ? bridge.openFloatingSettings()
                          : setActionHint('Overlay permission opens inside the Android APK.'),
                    },
                    {
                      id: 'batteryUnrestricted',
                      title: 'Battery Optimization Exemption',
                      granted: Boolean(permissionStatus?.batteryUnrestricted ?? backgroundStatus?.batteryOptimizationIgnored),
                      desc: 'Prevents Android Doze from pausing Auto-Reply in background.',
                      onAction: () =>
                        bridge?.openBatteryOptimizationSettings
                          ? bridge.openBatteryOptimizationSettings()
                          : setActionHint('Battery optimization settings open inside the Android APK.'),
                    },
                    {
                      id: 'speechRecognition',
                      title: 'Speech Recognition',
                      granted: Boolean(permissionStatus?.speechRecognition ?? backgroundStatus?.speechRecognizerAvailable),
                      desc: 'Android speech-to-text recognition for Hindi, Bengali, and English.',
                      onAction: () =>
                        bridge?.openSpeechRecognitionSettings
                          ? bridge.openSpeechRecognitionSettings()
                          : setActionHint('Speech recognition settings open inside the Android APK.'),
                    },
                    {
                      id: 'internetAccess',
                      title: 'Internet Access',
                      granted: Boolean(
                        permissionStatus?.internetAccess ??
                          backgroundStatus?.internetConnected ??
                          (typeof navigator !== 'undefined' && navigator.onLine),
                      ),
                      desc: 'Required for Gemini replies and live audio.',
                      onAction: () =>
                        bridge?.openSettings
                          ? bridge.openSettings()
                          : onRefreshBackgroundStatus(),
                    },
                  ].map((perm) => (
                    <Row key={perm.id} label={perm.title} description={perm.desc}>
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9px] font-mono uppercase ${
                            perm.granted
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {perm.granted ? <CheckCircle2 size={10} /> : <ShieldAlert size={10} />}
                          {perm.granted ? 'Granted' : 'Required'}
                        </span>
                        <button
                          type="button"
                          onClick={perm.onAction}
                          className="rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer"
                        >
                          {perm.granted ? 'Manage' : 'Enable'}
                        </button>
                      </div>
                    </Row>
                  ))}
                </Group>
              </div>
            )}

            {section === 'privacy' && (
              <div className="space-y-5">
                <Group
                  title={`What ${BRAND_NAME} can sense`}
                  hint={`Blocking a capability stops ${BRAND_NAME} from using it. Voice still needs microphone access while you talk.`}
                >
                  {PRIVACY_CAPABILITIES.map((cap) => {
                    const info = PERMISSION_METADATA[cap];
                    const decision = ext.permissions[cap] ?? 'ask';
                    return (
                      <Row key={cap} label={info.label} description={info.description}>
                        <div className="flex items-center gap-2">
                          <span className={`hidden text-[9px] font-mono uppercase sm:inline ${RISK_TONE[info.risk]}`}>
                            {info.risk}
                          </span>
                          <Choice
                            label={`${info.label} permission`}
                            value={decision}
                            options={DECISION_OPTIONS}
                            onChange={(d) => setPermission(cap, d)}
                          />
                        </div>
                      </Row>
                    );
                  })}
                </Group>

                <Group
                  title="Vault & Screen Lock"
                  icon={Fingerprint}
                  hint="Add a 4-to-8 digit PIN and optional Biometric Unlock to protect DARK MASK AI."
                >
                  <ToggleRow
                    label="Require PIN on app launch"
                    description={
                      ext.appLockPin
                        ? 'Locks the workspace behind an Obsidian Vault screen until unlocked.'
                        : 'Save a 4-to-8 digit PIN below first to activate Screen Lock.'
                    }
                    checked={Boolean(ext.appLockEnabled && ext.appLockPin)}
                    onChange={(enabled) => {
                      if (enabled && !/^\d{4,8}$/.test(ext.appLockPin || '')) {
                        setPinMessage('Enter a 4-to-8 digit PIN below and tap Save PIN first.');
                        return;
                      }
                      onExtChange({ appLockEnabled: enabled });
                      setPinMessage(enabled ? 'Screen Lock enabled.' : 'Screen Lock disabled.');
                    }}
                  />
                  <ToggleRow
                    label="Biometric Unlock (Fingerprint / Face)"
                    description={
                      bridge?.isBiometricAvailable?.()
                        ? 'Allow unlocking the Obsidian Vault using device biometrics.'
                        : 'Enable a Lock PIN first (biometrics activate on supported Android devices).'
                    }
                    checked={Boolean(ext.biometricLockEnabled && ext.appLockPin)}
                    onChange={(biometricLockEnabled) => {
                      if (biometricLockEnabled && !/^\d{4,8}$/.test(ext.appLockPin || '')) {
                        setPinMessage('Save a backup 4-to-8 digit PIN below first.');
                        return;
                      }
                      onExtChange({ biometricLockEnabled });
                      setActionHint(
                        biometricLockEnabled
                          ? 'Biometric Vault Unlock enabled.'
                          : 'Biometric Vault Unlock disabled.',
                      );
                    }}
                  />
                  <div className="px-4 py-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        aria-label="Security PIN"
                        value={pinDraft}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 8);
                          setPinDraft(digits);
                          setPinMessage(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (!/^\d{4,8}$/.test(pinDraft)) {
                              setPinMessage('Use 4 to 8 numeric digits for your PIN.');
                              return;
                            }
                            onExtChange({ appLockPin: pinDraft, appLockEnabled: true });
                            setPinMessage('Security PIN saved and Screen Lock enabled.');
                          }
                        }}
                        placeholder={ext.appLockPin ? 'Enter new 4-8 digit PIN' : 'Set 4-8 digit PIN'}
                        className="min-w-0 flex-1 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-black/35 px-3 py-2 font-mono text-sm text-slate-900 dark:text-white outline-none focus:border-cyan-400/50"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!/^\d{4,8}$/.test(pinDraft)) {
                            setPinMessage('Use 4 to 8 numeric digits for your PIN.');
                            return;
                          }
                          onExtChange({ appLockPin: pinDraft, appLockEnabled: true });
                          setPinMessage('Security PIN saved and Screen Lock enabled.');
                        }}
                        className="dm-press min-h-[40px] rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-3.5 py-1.5 text-sm font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                      >
                        Save PIN
                      </button>
                      {ext.appLockPin && onLockNow && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onLockNow();
                          }}
                          className="dm-press min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 px-3.5 py-1.5 text-sm font-medium text-slate-800 dark:text-slate-200 hover:border-cyan-400/50 cursor-pointer"
                        >
                          <Lock size={14} /> Lock now
                        </button>
                      )}
                      {ext.appLockPin && (
                        <button
                          type="button"
                          onClick={() => {
                            setPinDraft('');
                            onExtChange({ appLockEnabled: false, appLockPin: '', biometricLockEnabled: false });
                            setPinMessage('Security PIN removed.');
                          }}
                          className="min-h-[40px] rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-1.5 text-sm text-rose-700 dark:text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {pinMessage && <p className="text-xs text-cyan-700 dark:text-cyan-300">{pinMessage}</p>}
                  </div>
                </Group>

                <Group title="Device data & permissions">
                  <Row label="Clear conversation history" description="Delete saved chat turns stored locally on this phone.">
                    <button
                      type="button"
                      onClick={onClearHistory}
                      className="min-h-[40px] rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-1.5 text-sm text-rose-700 dark:text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                    >
                      Clear
                    </button>
                  </Row>
                  <Row label="Android app settings" description="Manage Microphone, Contacts and Notifications in Android.">
                    <button
                      type="button"
                      onClick={() => {
                        if (!bridge?.openSettings) {
                          setActionHint('Android App Settings opens natively inside the installed APK.');
                          return;
                        }
                        bridge.openSettings();
                      }}
                      className="min-h-[40px] rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-3.5 py-1.5 text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                    >
                      Open
                    </button>
                  </Row>
                </Group>

                <Note>
                  Your Gemini API key is encrypted inside Android Keystore and never leaves the native layer in plain text.
                  WhatsApp Auto-Reply never reads private messages unless you explicitly enable it AND grant Android Notification Access.
                </Note>
              </div>
            )}

            {section === 'presence' && (
              <div className="space-y-5">
                <Group title="Away Detection" icon={Bell}>
                  <SliderRow
                    label="Count me as away after"
                    value={ext.awayAfterMin}
                    min={2}
                    max={60}
                    unit=" min"
                    onChange={(v) => onExtChange({ awayAfterMin: v })}
                  />
                  <ToggleRow
                    label="Check in when I'm away"
                    description="A gentle one-line check after a long break."
                    checked={ext.awayCheckin}
                    onChange={(v) => onExtChange({ awayCheckin: v })}
                  />
                  <ToggleRow
                    label="Welcome me back"
                    description="A short greeting when you return."
                    checked={ext.returnGreeting}
                    onChange={(v) => onExtChange({ returnGreeting: v })}
                  />
                </Group>
                <Group title="Automatic Do Not Disturb" icon={Moon}>
                  <ToggleRow
                    label="During full-screen apps and games"
                    checked={ext.autoDndFullscreen}
                    onChange={(v) => onExtChange({ autoDndFullscreen: v })}
                  />
                  <ToggleRow
                    label="During meetings and calls"
                    checked={ext.autoDndMeetings}
                    onChange={(v) => onExtChange({ autoDndMeetings: v })}
                  />
                  <ToggleRow
                    label="While recording audio or video"
                    checked={ext.autoDndRecording}
                    onChange={(v) => onExtChange({ autoDndRecording: v })}
                  />
                </Group>
              </div>
            )}

            {section === 'character' && (
              <div className="space-y-5">
                <Group title="Character">
                  <Row
                    label="Character Studio"
                    description="Change view, import local PMX models, adjust pose and physics."
                  >
                    <button
                      type="button"
                      onClick={onOpenStudio}
                      className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <Wrench size={12} /> Open
                    </button>
                  </Row>

                  <ToggleRow
                    label="Choose graphics automatically"
                    description="Balance battery and visual quality automatically. Turn off to pick Low, Medium or High."
                    checked={ext.qualityAuto}
                    onChange={(enabled) => {
                      onExtChange({ qualityAuto: enabled });
                      if (enabled) {
                        setQualityDraft('balanced');
                        patchNative({ quality: 'balanced' });
                      }
                    }}
                  />

                  <Row
                    label="Graphics preset"
                    description="Low saves battery at 30 fps. Medium and High increase sharpness."
                  >
                    <div role="group" aria-label="Graphics preset" className="flex gap-1">
                      {([
                        ['low', 'Low'],
                        ['balanced', 'Medium'],
                        ['high', 'High'],
                      ] as const).map(([quality, label]) => (
                        <button
                          key={quality}
                          type="button"
                          disabled={ext.qualityAuto}
                          aria-pressed={qualityDraft === quality}
                          onClick={() => {
                            setQualityDraft(quality);
                            if (qualitySelectRef.current) qualitySelectRef.current.value = quality;
                            patchNative({ quality });
                          }}
                          className="min-h-[36px] rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-800 dark:text-white aria-pressed:border-cyan-500 aria-pressed:bg-cyan-500/15 aria-pressed:text-cyan-800 dark:aria-pressed:text-white disabled:opacity-40 cursor-pointer"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <select
                      id="quality"
                      ref={qualitySelectRef}
                      value={qualityDraft}
                      onChange={(e) => {
                        const q = e.target.value as NativeState['quality'];
                        setQualityDraft(q);
                        patchNative({ quality: q });
                      }}
                      className="hidden"
                      aria-hidden="true"
                    >
                      <option value="low">Low</option>
                      <option value="balanced">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </Row>

                  <SliderRow
                    label="Realism"
                    description="0% is flat anime shading. Higher adds skin depth and studio reflections."
                    value={Math.round(ext.realism * 100)}
                    min={0}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => onExtChange({ realism: v / 100 })}
                  />

                  <ToggleRow
                    label="Eyes follow touch"
                    checked={ext.eyeFollowCursor}
                    onChange={(v) => onExtChange({ eyeFollowCursor: v })}
                  />

                  <ToggleRow
                    label="Real cloth"
                    description="Clothes move naturally when a 3D PMX character is loaded."
                    checked={ext.clothEnabled}
                    onChange={(v) => onExtChange({ clothEnabled: v })}
                  />

                  {ext.clothEnabled && (
                    <SliderRow
                      label="Cloth looseness"
                      description="How much the fabric swings away from her body."
                      value={Math.round(ext.clothLooseness * 100)}
                      min={0}
                      max={200}
                      step={10}
                      unit="%"
                      onChange={(v) => onExtChange({ clothLooseness: v / 100 })}
                    />
                  )}

                  <SliderRow
                    label="Shine"
                    description="Reflection highlights on the character (not screen brightness)."
                    value={ext.characterShine}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => onExtChange({ characterShine: v })}
                  />
                </Group>

                <Group
                  title="Floating companion"
                  hint="Floating voice controls and behavior while using other Android apps."
                >
                  <ToggleRow
                    label="Enable floating voice controls"
                    description={`Allows ${BRAND_NAME} to run app switching while behind another app.`}
                    checked={Boolean(nativeState.floatingControlsAllowed)}
                    onChange={() => {
                      if (!bridge?.openFloatingSettings) {
                        setActionHint('Floating overlay permission opens inside the Android APK.');
                        return;
                      }
                      bridge.openFloatingSettings();
                    }}
                  />
                  <Row label="Interaction mode">
                    <select
                      aria-label="Companion interaction mode"
                      value={ext.companionMode}
                      onChange={(e) => {
                        const mode = e.target.value as MobileExtendedSettings['companionMode'];
                        onExtChange({ companionMode: mode, uiHidden: mode === 'hidden' });
                      }}
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2 py-1.5 text-[11px] text-slate-900 dark:text-white"
                    >
                      <option value="passive">Passive</option>
                      <option value="interactive">Interactive</option>
                      <option value="focus">Focus</option>
                      <option value="hidden">Hidden</option>
                      <option value="gaming">Gaming</option>
                    </select>
                  </Row>
                  <SliderRow
                    label="Size"
                    value={Math.round(ext.companionScale * 100)}
                    min={40}
                    max={250}
                    step={5}
                    unit="%"
                    onChange={(v) => onExtChange({ companionScale: v / 100 })}
                  />
                  <Row label="In full-screen apps and games">
                    <select
                      aria-label="Full-screen behaviour"
                      value={ext.fullscreenBehavior}
                      onChange={(e) =>
                        onExtChange({
                          fullscreenBehavior: e.target.value as MobileExtendedSettings['fullscreenBehavior'],
                        })
                      }
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
                    >
                      <option value="game_aware">Hide in games</option>
                      <option value="hide">Always hide</option>
                      <option value="notifications_only">Only for alerts</option>
                      <option value="always">Stay visible</option>
                    </select>
                  </Row>
                  <Row label="How lively">
                    <select
                      aria-label="Companion liveliness"
                      value={ext.interactionLevel}
                      onChange={(e) =>
                        onExtChange({
                          interactionLevel: e.target.value as MobileExtendedSettings['interactionLevel'],
                        })
                      }
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
                    >
                      <option value="minimal">Calm</option>
                      <option value="normal">Normal</option>
                      <option value="playful">Playful</option>
                    </select>
                  </Row>
                  <SliderRow
                    label="Stand out from the wallpaper"
                    value={Math.round(ext.standOut * 100)}
                    min={0}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => onExtChange({ standOut: v / 100 })}
                  />
                </Group>
              </div>
            )}

            {section === 'system' && (
              <div className="space-y-5">
                <Group title="Android native bridge">
                  <Row
                    label={bridge ? 'Running' : 'Browser preview'}
                    description={
                      bridge
                        ? 'Keystore encryption, Gemini Live provisioning & Android actions active.'
                        : 'Open inside the Android APK to use native chat, TTS and app actions.'
                    }
                  >
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[9px] font-mono uppercase ${
                        bridge
                          ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {bridge ? 'Native APK' : 'Preview'}
                    </span>
                  </Row>
                </Group>
                <Group
                  title="Runtime services & telemetry"
                  hint="Live Android service state for Live Voice and WhatsApp Auto-Reply."
                >
                  <Row
                    label="Live voice foreground service"
                    description={
                      backgroundStatus?.liveServiceRunning
                        ? 'Running with persistent notification.'
                        : 'Starts automatically during an active Live Voice session.'
                    }
                  >
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      {backgroundStatus?.liveServiceRunning ? 'Running' : 'Standby'}
                    </span>
                  </Row>
                  <Row
                    label="WhatsApp Auto-Reply service"
                    description={
                      backgroundStatus?.foregroundServiceRunning
                        ? 'Active foreground service protecting background auto-replies.'
                        : 'Enable Auto-Reply in PC control & safety to start background protection.'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onRefreshBackgroundStatus();
                        setSection('agent');
                      }}
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer"
                    >
                      Configure
                    </button>
                  </Row>
                </Group>
                <Group title="Developer">
                  <ToggleRow
                    label="Debug view"
                    description="Shows internal avatar and native diagnostics below."
                    checked={ext.debugView}
                    onChange={(v) => onExtChange({ debugView: v })}
                  />
                  <ToggleRow
                    label="Verbose log files"
                    description="Includes detailed trace events during this session."
                    checked={ext.verboseLogs}
                    onChange={(v) => onExtChange({ verboseLogs: v })}
                  />
                </Group>
                <Group title="Setup">
                  <Row
                    label="Run the welcome setup again"
                    description="Walks through character, models, permissions and preferences."
                  >
                    <button
                      type="button"
                      onClick={onRestartOnboarding}
                      className="cyber-3d-btn min-h-[36px] rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                    >
                      Start
                    </button>
                  </Row>
                </Group>
                <output
                  id="diagnostics"
                  className={
                    ext.debugView || ext.verboseLogs
                      ? 'block rounded-xl border border-slate-300 dark:border-white/10 bg-slate-900 dark:bg-black/60 p-3 font-mono text-xs text-slate-200 dark:text-slate-300 break-all'
                      : 'hidden'
                  }
                >
                  {diagnosticsJson}
                </output>
              </div>
            )}

            {section === 'owners' && (
              <div className="space-y-5">
                <div className="rounded-2xl border border-amber-500/25 bg-slate-50/95 dark:bg-white/[0.03] p-4">
                  <div className="flex items-center gap-3.5">
                    <img
                      src={darkMaskLogo}
                      alt={BRAND_NAME}
                      className="h-12 w-12 shrink-0 rounded-xl object-cover ring-1 ring-amber-400/50"
                    />
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold tracking-wide text-slate-900 dark:text-white">
                        Owners &amp; Developers
                      </h3>
                      <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
                        Verified creators, official YouTube channels &amp; community WhatsApp groups.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Equal side-by-side Creator Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <article className="flex flex-col justify-between gap-4 rounded-2xl border border-amber-500/30 bg-white dark:bg-white/[0.03] p-4 shadow-sm">
                    <div className="flex items-start gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/12 font-display text-sm font-bold text-amber-700 dark:text-amber-300">
                        SK
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-amber-700 dark:text-amber-300">Official Owner</div>
                        <h4 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                          SK SEFA OFFICIAL
                        </h4>
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                          Lead Creator &amp; Founder YouTube Channel
                        </p>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => openExternalUrl(FOUNDER_YOUTUBE_URL)}
                        className="dm-press flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-sm font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <YouTubeBrandIcon size={17} className="shrink-0" />
                          <span className="truncate">Subscribe · SK SEFA OFFICIAL</span>
                        </span>
                        <ExternalLink size={14} className="shrink-0" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openExternalUrl(WHATSAPP_GROUP_1_URL)}
                        className="dm-press flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-2 text-sm font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <WhatsAppBrandIcon size={16} className="shrink-0" />
                          <span className="truncate">Join WhatsApp Group 01</span>
                        </span>
                        <ExternalLink size={14} className="shrink-0" />
                      </button>
                    </div>
                  </article>

                  <article className="flex flex-col justify-between gap-4 rounded-2xl border border-cyan-500/30 bg-white dark:bg-white/[0.03] p-4 shadow-sm">
                    <div className="flex items-start gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-cyan-500/35 bg-cyan-500/12 font-display text-sm font-bold text-cyan-700 dark:text-cyan-300">
                        HC
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-cyan-700 dark:text-cyan-300">Official Co-Developer</div>
                        <h4 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                          HACKINGCYBER
                        </h4>
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                          Co-Developer &amp; Tech Community Channel
                        </p>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => openExternalUrl(YOUTUBE_CHANNEL_URL)}
                        className="dm-press flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-sm font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <YouTubeBrandIcon size={17} className="shrink-0" />
                          <span className="truncate">Subscribe · HACKINGCYBER</span>
                        </span>
                        <ExternalLink size={14} className="shrink-0" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openExternalUrl(WHATSAPP_GROUP_2_URL)}
                        className="dm-press flex w-full min-h-[44px] items-center justify-between gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-2 text-sm font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <WhatsAppBrandIcon size={16} className="shrink-0" />
                          <span className="truncate">Join WhatsApp Group 02</span>
                        </span>
                        <ExternalLink size={14} className="shrink-0" />
                      </button>
                    </div>
                  </article>
                </div>

                {ext.whatsappChannelUrl && isValidWhatsAppChannelUrl(ext.whatsappChannelUrl) && (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/8 px-4 py-3.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <WhatsAppBrandIcon size={18} className="shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">Official Announcements Channel</div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 truncate">Updates, APK builds &amp; announcements</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openExternalUrl(ext.whatsappChannelUrl!)}
                      className="dm-press min-h-[40px] rounded-xl border border-amber-500/45 bg-amber-500/15 px-3.5 text-sm font-medium text-amber-800 dark:text-amber-200 shrink-0 cursor-pointer"
                    >
                      Join
                    </button>
                  </div>
                )}

                <Note tone="info">
                  Official owner and developer links are locked to their verified channels.
                </Note>
              </div>
            )}

            {section === 'about' && (
              <div className="space-y-5">
                <div className="flex items-center gap-3.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-white/[0.03] p-4">
                  <img
                    src={darkMaskLogo}
                    alt={`${BRAND_NAME} logo`}
                    className="h-14 w-14 shrink-0 rounded-xl object-cover ring-1 ring-cyan-500/40"
                  />
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold tracking-wider text-slate-900 dark:text-white">
                      {BRAND_NAME}
                    </h3>
                    <p className="text-[11px] font-mono uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                      Developed by {DEVELOPER_CREDIT} &amp; HACKINGCYBER
                    </p>
                  </div>
                </div>

                <Group title={BRAND_NAME}>
                  <Row label="Version">
                    <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {nativeState.version || (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '2.0.0-rc.5')}
                    </span>
                  </Row>
                  <Row label="AI">
                    <span className="text-[11px] text-slate-700 dark:text-slate-300">Google Gemini, with your own key</span>
                  </Row>
                  <Row label="Device control">
                    <span className="text-[11px] text-slate-700 dark:text-slate-300">Android intents &amp; drafts, permission-checked</span>
                  </Row>
                  <Row label="Owners & Developers" description="Official creator YouTube channels & WhatsApp groups.">
                    <button
                      type="button"
                      onClick={() => setSection('owners')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-[11px] font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                    >
                      <Users size={12} /> Open
                    </button>
                  </Row>
                </Group>

                <Group title="Official Channels & Community" hint="Direct links to both official YouTube channels and WhatsApp groups.">
                  <Row label="SK SEFA OFFICIAL" description="Official Owner YouTube Channel">
                    <button
                      type="button"
                      onClick={() => openExternalUrl(FOUNDER_YOUTUBE_URL)}
                      className="inline-flex items-center gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-[11px] font-medium text-red-700 dark:text-red-300 hover:bg-red-500/20 cursor-pointer"
                    >
                      <YouTubeBrandIcon size={15} />
                      <span>YouTube</span>
                      <ExternalLink size={11} />
                    </button>
                  </Row>
                  <Row label="HACKINGCYBER" description="Official Co-Developer YouTube Channel">
                    <button
                      type="button"
                      onClick={() => openExternalUrl(YOUTUBE_CHANNEL_URL)}
                      className="inline-flex items-center gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-[11px] font-medium text-red-700 dark:text-red-300 hover:bg-red-500/20 cursor-pointer"
                    >
                      <YouTubeBrandIcon size={15} />
                      <span>YouTube</span>
                      <ExternalLink size={11} />
                    </button>
                  </Row>
                  <div className="px-3.5 py-3 sm:px-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <WhatsAppBrandIcon size={16} />
                        <div>
                          <div className="text-xs text-slate-900 dark:text-slate-100">Official WhatsApp Channel</div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-500">
                            {ext.whatsappChannelUrl
                              ? 'Configured — tap Open to visit your WhatsApp Channel.'
                              : 'Official community updates & announcements channel.'}
                          </div>
                        </div>
                      </div>
                      {ext.whatsappChannelUrl && isValidWhatsAppChannelUrl(ext.whatsappChannelUrl) && (
                        <button
                          type="button"
                          onClick={() => openExternalUrl(ext.whatsappChannelUrl!)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 cursor-pointer"
                        >
                          <WhatsAppBrandIcon size={13} />
                          <span>Open</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <Row label="Community WhatsApp Groups" description="Join the official community groups.">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openExternalUrl(WHATSAPP_GROUP_1_URL)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-700 dark:text-emerald-300 cursor-pointer"
                      >
                        <WhatsAppBrandIcon size={12} /> Group 1
                      </button>
                      <button
                        type="button"
                        onClick={() => openExternalUrl(WHATSAPP_GROUP_2_URL)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-700 dark:text-emerald-300 cursor-pointer"
                      >
                        <WhatsAppBrandIcon size={12} /> Group 2
                      </button>
                    </div>
                  </Row>
                </Group>

                <Group
                  title="Third-Party Open-Source Attributions"
                  hint="Compatible architecture and safeguards adapted with required attribution."
                >
                  <Row
                    label="MARK LVIII (58) — JARVIS"
                    description="By FatihMakes · Licensed under CC BY-NC 4.0 (Non-Commercial Attribution). Referenced for dependency-ordered multi-file autonomous builds, secret/config safeguards, reversible undo snapshots, citation checks, and HUD telemetry ring design."
                  >
                    <button
                      type="button"
                      onClick={() => openExternalUrl('https://github.com/FatihMakes/Mark-LVIII')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-[11px] font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                    >
                      <span>GitHub</span>
                      <ExternalLink size={11} />
                    </button>
                  </Row>
                </Group>

                {actionHint && null}
                <Note tone="warn">
                  <AlertTriangle size={12} className="mr-1 inline" />
                  Characters you import stay on this device. Many fan-made models forbid redistribution, so {BRAND_NAME} never
                  uploads or shares them.
                </Note>
                <Note tone="ok">
                  <Check size={12} className="mr-1 inline" />
                  <Eye size={12} className="mr-1 inline" /> Everything runs locally on your phone except requests to the AI
                  provider you chose.
                </Note>
                <Note>
                  <MonitorSmartphone size={12} className="mr-1 inline" /> Tip: touch-drag rotates the 3D view and pinch/buttons
                  adjust framing in Character Studio.
                </Note>
              </div>
            )}
          </div>
          )}
        </div>

        {/* Auto-dismissing floating toast bar */}
        {actionHint && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 right-4 z-30 flex items-center justify-between gap-3 rounded-2xl border border-cyan-500/40 bg-slate-900/95 dark:bg-[#0c1424]/95 px-4 py-3 text-sm text-white shadow-2xl backdrop-blur-md"
          >
            <span className="truncate">{actionHint}</span>
            <button
              type="button"
              onClick={() => setActionHint(null)}
              aria-label="Dismiss notification"
              className="text-xs font-medium text-cyan-300 hover:text-white cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>
    </>
  );
}
