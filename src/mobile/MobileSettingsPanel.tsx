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
  Crown,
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
  MOBILE_MODELS,
  PERMISSION_METADATA,
  getMobileBridge,
  getModelAvailability,
  openExternalUrl,
  type BackgroundStatus,
  type MobileExtendedSettings,
  type NativeState,
  type PermissionStatus,
  type WhatsAppAutoReplyState,
} from './mobileTypes';
import { MobileVipSettings, type AutoReplyPatch, type VipSubTab } from './MobileVipSettings';

export type MobileSettingsSection =
  | 'vip'
  | 'general'
  | 'ai'
  | 'agent'
  | 'privacy'
  | 'presence'
  | 'character'
  | 'system'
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
  initialVipSubTab?: VipSubTab;
  onOpenStudio: () => void;
  onRestartOnboarding: () => void;
  diagnosticsJson: string;
  themeColor: string;
  autoReplyState: WhatsAppAutoReplyState;
  backgroundStatus: BackgroundStatus | null;
  permissionStatus: PermissionStatus | null;
  onConfigureAutoReply: (patch: AutoReplyPatch) => void;
  onClearAutoReplyLog: () => void;
  onMinimizeToBackground: () => void;
  onHideInterface: () => void;
  onRefreshBackgroundStatus: () => void;
  onGrantFullPermissions: () => void;
  onTestAiVoice: (sampleText: string) => void;
}

const SECTIONS: { id: MobileSettingsSection; label: string; icon: typeof Power; vip?: boolean }[] = [
  { id: 'vip', label: 'VIP Settings', icon: Crown, vip: true },
  { id: 'general', label: 'General', icon: Power },
  { id: 'ai', label: 'AI models & keys', icon: Brain },
  { id: 'agent', label: 'Safety & actions', icon: ShieldCheck },
  { id: 'privacy', label: 'Privacy', icon: Lock },
  { id: 'presence', label: 'Presence', icon: Bell },
  { id: 'character', label: 'Character & companion', icon: Sparkles },
  { id: 'system', label: 'System', icon: Cpu },
  { id: 'about', label: 'About', icon: Info },
];

const DECISION_OPTIONS: [Decision, string][] = [
  ['allow', 'Allow'],
  ['ask', 'Ask'],
  ['deny', 'Block'],
];

const RISK_TONE = {
  low: 'text-emerald-300/80',
  medium: 'text-amber-300/80',
  high: 'text-rose-300/80',
} as const;

const AVAILABILITY_TONE: Record<ModelAvailability, string> = {
  available: 'text-emerald-300 border-emerald-400/25 bg-emerald-400/10',
  unverified: 'text-slate-300 border-white/10 bg-white/5',
  unavailable: 'text-rose-300 border-rose-400/25 bg-rose-400/10',
  not_configured: 'text-amber-300 border-amber-400/25 bg-amber-400/10',
  disabled: 'text-slate-500 border-white/5 bg-white/[0.02]',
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
  'ACCESS_CAMERA',
];

const MESSAGE_MODES: [MessageConfirmationMode, string][] = [
  ['always_confirm', 'Always ask before sending'],
  ['confirm_new_recipients', 'Ask for new recipients'],
  ['trusted_without_confirmation', 'Trusted contacts send without asking'],
  ['never_without_preview', 'Always show a preview'],
];

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h4 className="text-[10px] font-mono uppercase tracking-widest text-slate-600 dark:text-slate-400">{title}</h4>
        {hint && <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>}
      </div>
      <div className="divide-y divide-slate-200 dark:divide-white/5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-white/[0.03]">{children}</div>
    </section>
  );
}

const Row: React.FC<{ label: string; description?: string; children: ReactNode }> = ({ label, description, children }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 sm:flex-nowrap sm:gap-4 sm:px-4">
    <div className="min-w-0 flex-1">
      <div className="text-xs text-slate-900 dark:text-slate-100">{label}</div>
      {description && <div className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-500">{description}</div>}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`h-5 w-10 rounded-full p-0.5 transition-colors duration-200 cursor-pointer ${checked ? 'bg-cyan-500' : 'bg-slate-300 dark:bg-white/10'}`}
    >
      <div className={`h-4 w-4 transform rounded-full bg-white shadow-md transition duration-200 ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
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
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-slate-300 dark:border-white/10 bg-slate-200/70 dark:bg-black/30 p-0.5">
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={`rounded-md px-2 py-1 text-[11px] transition cursor-pointer ${
            value === id
              ? 'bg-cyan-600 text-white dark:bg-cyan-500/20 dark:text-cyan-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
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
    <div className="px-3.5 py-3 sm:px-4">
      <div className="flex items-center justify-between">
        <div className="text-xs text-slate-900 dark:text-slate-100">{label}</div>
        <span className="text-[11px] font-mono text-cyan-700 dark:text-cyan-300">
          {draft}
          {unit}
        </span>
      </div>
      {description && <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-500">{description}</div>}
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
        className="mt-2 w-full accent-cyan-500 cursor-pointer"
      />
    </div>
  );
}

function Note({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'ok'; children: ReactNode }) {
  const styles =
    tone === 'warn'
      ? 'border-amber-400/30 bg-amber-500/10 text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/5 dark:text-amber-200/90'
      : tone === 'ok'
        ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/20 dark:bg-emerald-400/5 dark:text-emerald-200/90'
        : 'border-cyan-500/25 bg-cyan-500/10 text-slate-700 dark:border-cyan-400/10 dark:bg-cyan-400/[0.04] dark:text-slate-300';
  return <div className={`rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${styles}`}>{children}</div>;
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
  initialVipSubTab = 'dashboard',
  onOpenStudio,
  onRestartOnboarding,
  diagnosticsJson,
  themeColor,
  autoReplyState,
  backgroundStatus,
  permissionStatus,
  onConfigureAutoReply,
  onClearAutoReplyLog,
  onMinimizeToBackground,
  onHideInterface,
  onRefreshBackgroundStatus,
  onGrantFullPermissions,
  onTestAiVoice,
}: MobileSettingsPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<MobileSettingsSection>(initialSection);
  const [vipSubTab, setVipSubTab] = useState<VipSubTab>(initialVipSubTab);
  const [role, setRole] = useState<'brain' | 'live' | 'background'>('brain');
  const [keyDraft, setKeyDraft] = useState('');
  const [modelDraft, setModelDraft] = useState(nativeState.model);
  const [liveModelDraft, setLiveModelDraft] = useState(nativeState.liveModel);
  const [qualityDraft, setQualityDraft] = useState<NativeState['quality']>(nativeState.quality);
  const [languageDraft, setLanguageDraft] = useState<NativeState['language']>(nativeState.language);
  const [spokenDraft, setSpokenDraft] = useState<boolean>(nativeState.spokenReplies);
  const [actionHint, setActionHint] = useState<string | null>(null);
  const [channelUrlDraft, setChannelUrlDraft] = useState(ext.whatsappChannelUrl || '');
  const [channelUrlError, setChannelUrlError] = useState<string | null>(null);

  const keyInputRef = useRef<HTMLInputElement>(null);
  const modelInputRef = useRef<HTMLInputElement>(null);
  const liveModelInputRef = useRef<HTMLInputElement>(null);
  const qualitySelectRef = useRef<HTMLSelectElement>(null);
  const languageSelectRef = useRef<HTMLSelectElement>(null);
  const spokenCheckRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
      setVipSubTab(initialVipSubTab);
    }
  }, [isOpen, initialSection, initialVipSubTab]);

  useEffect(() => {
    setChannelUrlDraft(ext.whatsappChannelUrl || '');
  }, [ext.whatsappChannelUrl]);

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
      textReplyEnabled: nativeState.textReplyEnabled !== false,
      replyOutputMode: nativeState.replyOutputMode || (spokenVal ? 'text_and_voice' : 'text_only'),
      voiceSpeed: nativeState.voiceSpeed ?? 1.0,
      incomingVoiceRecognition: nativeState.incomingVoiceRecognition !== false,
      autoVoiceResponse: nativeState.autoVoiceResponse !== false,
      voiceName: nativeState.voiceName || 'Aoede',
      speakingStyle: nativeState.speakingStyle || 'anime',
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

  const accent =
    themeColor === 'crimson' || themeColor === 'rose'
      ? 'text-rose-300'
      : themeColor === 'emerald'
        ? 'text-emerald-300'
        : themeColor === 'gold'
          ? 'text-amber-300'
          : 'text-cyan-300';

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
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="flex items-center gap-3 min-w-0">
            <Settings size={18} className={accent} />
            <div className="min-w-0">
              <h3 className="font-display text-lg font-medium tracking-tight text-slate-900 dark:text-white">Settings</h3>
              <p className="text-[11px] text-slate-500">Changes save automatically</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onRefreshBackgroundStatus();
                setSection('vip');
              }}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-mono font-bold tracking-wider uppercase transition cursor-pointer ${
                section === 'vip'
                  ? 'border-amber-400 bg-gradient-to-r from-amber-500/25 to-cyan-500/25 text-amber-700 dark:text-amber-200 shadow-[0_0_16px_rgba(245,158,11,0.28)]'
                  : 'border-amber-400/50 bg-gradient-to-r from-amber-500/15 to-cyan-500/15 text-amber-700 dark:text-amber-300 hover:brightness-110'
              }`}
            >
              <Crown size={13} className="text-amber-500 dark:text-amber-300" />
              <span>VIP</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="rounded-xl border border-slate-200 dark:border-white/5 bg-slate-100 dark:bg-white/5 p-2 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Hidden DOM compatibility hooks when active tab does not render those controls visibly */}
        <div className="hidden" aria-hidden="true">
          {section !== 'ai' && (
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
          {section !== 'character' && (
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
          {!(section === 'vip' && vipSubTab === 'voice') && (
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

        {/* Two-column body matching screenshots on both mobile & desktop */}
        <div className="flex min-h-0 flex-1 flex-row">
          <nav
            aria-label="Settings sections"
            className="flex w-[134px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-slate-200 dark:border-white/5 p-2 sm:w-52 sm:p-3"
          >
            {SECTIONS.map(({ id, label, icon: Icon, vip }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (id === 'vip') onRefreshBackgroundStatus();
                  setSection(id);
                }}
                aria-current={section === id ? 'page' : undefined}
                className={`flex min-h-[42px] items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] sm:text-xs transition cursor-pointer ${
                  vip
                    ? section === 'vip'
                      ? 'border border-amber-400/60 bg-gradient-to-r from-amber-500/20 to-cyan-500/20 text-amber-800 dark:text-amber-100 font-semibold shadow'
                      : 'border border-amber-400/35 bg-gradient-to-r from-amber-500/10 to-cyan-500/10 text-amber-700 dark:text-amber-200 font-medium hover:brightness-110'
                    : section === id
                      ? 'bg-cyan-500/15 text-slate-900 dark:bg-white/10 dark:text-white font-medium'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Icon size={13} className={`shrink-0 ${vip ? 'text-amber-500 dark:text-amber-300' : section === id ? accent : ''}`} />
                  <span className="leading-tight truncate">{label}</span>
                </span>
                {vip && (
                  <span className="rounded border border-amber-400/50 bg-amber-400/20 px-1 py-0.5 text-[8px] font-mono font-bold uppercase text-amber-700 dark:text-amber-200">
                    PRO
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3.5 sm:p-6">
            {section === 'vip' && (
              <MobileVipSettings
                nativeState={nativeState}
                ext={ext}
                onExtChange={onExtChange}
                onPatchNative={patchNative}
                autoReplyState={autoReplyState}
                backgroundStatus={backgroundStatus}
                permissionStatus={permissionStatus}
                onConfigureAutoReply={onConfigureAutoReply}
                onClearAutoReplyLog={onClearAutoReplyLog}
                onMinimizeToBackground={onMinimizeToBackground}
                onRefreshBackgroundStatus={onRefreshBackgroundStatus}
                onGrantFullPermissions={onGrantFullPermissions}
                onTestAiVoice={onTestAiVoice}
                languageDraft={languageDraft}
                setLanguageDraft={setLanguageDraft}
                spokenDraft={spokenDraft}
                setSpokenDraft={setSpokenDraft}
                languageSelectRef={languageSelectRef}
                spokenCheckRef={spokenCheckRef}
                activeSubTab={vipSubTab}
                onSubTabChange={setVipSubTab}
              />
            )}

            {section === 'general' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/40 bg-gradient-to-r from-amber-500/12 via-cyan-500/10 to-slate-900/5 dark:from-amber-500/15 dark:to-cyan-500/15 p-3.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Crown size={18} className="shrink-0 text-amber-500 dark:text-amber-300" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        VIP Settings &amp; Auto Chat Control
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        Manage WhatsApp Auto-Reply, AI Voice System, Live Status Dashboard &amp; Permissions in one place.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onRefreshBackgroundStatus();
                      setSection('vip');
                    }}
                    className="min-h-[40px] shrink-0 rounded-xl border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-[11px] font-mono font-bold uppercase text-amber-800 dark:text-amber-200 hover:brightness-110 cursor-pointer"
                  >
                    Open VIP Settings
                  </button>
                </div>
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
                <Group title={`How chatty ${BRAND_NAME} is`}>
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
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-slate-200/70 dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer"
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
                      className="rounded-lg border border-slate-300 dark:border-white/10 bg-slate-200/70 dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer"
                    >
                      Minimize
                    </button>
                  </Row>
                </Group>
                {actionHint && <Note>{actionHint}</Note>}
              </div>
            )}

            {section === 'ai' && (
              <div className="space-y-5">
                <Group title="Keys">
                  <div className="space-y-2.5 px-3.5 py-3 sm:px-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <KeyRound size={14} className="shrink-0 text-indigo-300" />
                        <div className="min-w-0">
                          <div className="text-xs text-slate-100">Google Gemini API key</div>
                          <div className="text-[11px] text-slate-500">
                            Stored encrypted in Android Keystore. It is never shown again.
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-mono uppercase ${
                          nativeState.keyConfigured
                            ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
                            : 'border-amber-400/25 bg-amber-400/10 text-amber-300'
                        }`}
                      >
                        {nativeState.keyConfigured ? 'Saved' : 'Missing'}
                      </span>
                    </div>

                    <div className="flex gap-2">
                      <input
                        id="key"
                        ref={keyInputRef}
                        type="password"
                        value={keyDraft}
                        onChange={(e) => setKeyDraft(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleSaveAction()}
                        autoComplete="off"
                        spellCheck={false}
                        aria-label="Gemini API key"
                        placeholder={nativeState.keyConfigured ? 'Paste a new key to replace it' : 'Paste your Gemini API key'}
                        className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-white outline-none focus:border-indigo-400/50"
                      />
                      <button
                        id="save"
                        type="button"
                        onClick={handleSaveAction}
                        disabled={settingsBusy}
                        className="min-w-18 rounded-lg border border-indigo-400/25 bg-indigo-500/15 px-3 text-[10px] font-mono uppercase text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40 cursor-pointer"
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
                        className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-mono uppercase text-slate-300 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                      >
                        Check key &amp; model
                      </button>
                      {nativeState.keyConfigured && (
                        <button
                          type="button"
                          onClick={onClearKey}
                          disabled={settingsBusy}
                          className="flex items-center gap-1 rounded-lg border border-rose-400/20 bg-rose-500/10 px-2.5 py-1 text-[10px] font-mono uppercase text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                        >
                          <Trash2 size={10} /> Remove key
                        </button>
                      )}
                    </div>

                    <p
                      id="settings-status"
                      role="status"
                      aria-live="polite"
                      className={`text-[11px] ${
                        /error|invalid|missing|suspended|denied|failed|could not|exceeded/i.test(settingsStatus)
                          ? 'text-rose-300'
                          : settingsStatus
                            ? 'text-emerald-300'
                            : 'hidden'
                      }`}
                    >
                      {settingsStatus}
                    </p>
                  </div>
                </Group>

                <section className="space-y-2">
                  <h4 className="text-[10px] font-mono uppercase tracking-widest text-slate-400">Which model does what</h4>
                  <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 sm:p-4">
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
                            className={`rounded-xl border px-2 py-1.5 text-left transition cursor-pointer ${
                              role === r
                                ? 'border-cyan-400/50 bg-cyan-400/10'
                                : 'border-white/5 bg-white/[0.03] hover:bg-white/[0.07]'
                            }`}
                          >
                            <span className="flex items-center gap-1 text-[9px] font-mono uppercase tracking-widest text-slate-400">
                              <Icon size={10} /> {label}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-white">
                              {labelForModel(selectedId)}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <p className="text-[10px] text-slate-400">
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
                              ? 'border-cyan-400/50 bg-cyan-400/10'
                              : 'border-white/5 bg-white/[0.03] hover:bg-white/[0.07]'
                          }`}
                        >
                          <span className="mt-0.5 w-3.5 shrink-0 text-cyan-300">
                            {currentRoleModelId === 'auto' && <Check size={14} />}
                          </span>
                          <span>
                            <span className="block text-xs font-medium text-white">Auto (recommended)</span>
                            <span className="block text-[10px] text-slate-400">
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
                                ? 'border-cyan-400/50 bg-cyan-400/10'
                                : 'border-white/5 bg-white/[0.03] hover:bg-white/[0.07]'
                            }`}
                          >
                            <span className="mt-0.5 w-3.5 shrink-0 text-cyan-300">
                              {selected && <Check size={14} />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-medium text-white">{model.displayName}</span>
                                <Cloud size={10} className="shrink-0 text-slate-500" />
                                {model.vision && <Eye size={10} className="shrink-0 text-slate-400" />}
                                {model.tools && <Wrench size={10} className="shrink-0 text-slate-400" />}
                              </span>
                              <span className="mt-0.5 block truncate text-[10px] text-slate-400">
                                Google Gemini · {model.tier} · {model.description}
                              </span>
                            </span>
                            <span
                              className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[8px] font-mono uppercase ${AVAILABILITY_TONE[availability]}`}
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
                        <label className="mb-1 block text-[9px] font-mono uppercase tracking-wider text-slate-500">
                          Brain model ID
                        </label>
                        <input
                          id="model"
                          ref={modelInputRef}
                          value={modelDraft}
                          onChange={(e) => setModelDraft(e.target.value)}
                          onBlur={() => modelDraft.trim() && patchNative({ model: modelDraft.trim() })}
                          className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-cyan-400/50"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[9px] font-mono uppercase tracking-wider text-slate-500">
                          Voice Live model ID
                        </label>
                        <input
                          id="live-model"
                          ref={liveModelInputRef}
                          value={liveModelDraft}
                          onChange={(e) => setLiveModelDraft(e.target.value)}
                          onBlur={() => liveModelDraft.trim() && patchNative({ liveModel: liveModelDraft.trim() })}
                          className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-cyan-400/50"
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2">
                      <span>
                        <span className="block text-[11px] text-white">Switch automatically if a model fails</span>
                        <span className="block text-[10px] text-slate-400">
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
                      <p className={`text-[10px] ${availabilityMessage.ok ? 'text-emerald-300' : 'text-slate-400'}`}>
                        {availabilityMessage.text}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onTestModel(modelDraft === 'auto' ? 'gemini-3.5-flash' : modelDraft)}
                        disabled={settingsBusy}
                        className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[10px] font-mono uppercase text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                      >
                        <Zap size={11} /> Test
                      </button>
                      <button
                        type="button"
                        onClick={onCheckAvailability}
                        disabled={settingsBusy}
                        className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[10px] font-mono uppercase text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                      >
                        <RefreshCw size={11} /> Check availability
                      </button>
                    </div>

                    {modelTestResult && (
                      <p className={`text-[11px] ${modelTestResult.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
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
                      className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-[11px] text-white outline-none cursor-pointer"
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
                        className="w-40 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-400/50"
                      />
                    </Row>
                  )}
                </Group>
                <Note>
                  WhatsApp Auto-Reply &amp; Android Permission Center live exclusively inside{' '}
                  <button
                    type="button"
                    onClick={() => {
                      onRefreshBackgroundStatus();
                      setSection('vip');
                    }}
                    className="font-semibold text-amber-700 dark:text-amber-300 underline cursor-pointer"
                  >
                    VIP Settings
                  </button>
                  .
                </Note>
                {actionHint && <Note>{actionHint}</Note>}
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

                <Group title="Device data & permissions">
                  <Row label="Clear conversation history" description="Delete saved chat turns stored locally on this phone.">
                    <button
                      type="button"
                      onClick={onClearHistory}
                      className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-200 hover:bg-rose-500/20 cursor-pointer"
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
                      className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      Open
                    </button>
                  </Row>
                </Group>

                {actionHint && <Note>{actionHint}</Note>}
                <Note>
                  Your Gemini API key is encrypted inside Android Keystore and never leaves the native layer in plain text.
                  WhatsApp Auto-Reply never reads private messages unless you explicitly enable it AND grant Android Notification Access.
                </Note>
              </div>
            )}

            {section === 'presence' && (
              <div className="space-y-5">
                <Group title="When you step away">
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
                <Group title="Automatic do not disturb">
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
                      className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 cursor-pointer"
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
                          className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-white aria-pressed:border-cyan-400 aria-pressed:bg-cyan-400/15 disabled:opacity-40 cursor-pointer"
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
                      className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-[11px] text-white"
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
                      className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-[11px] text-white outline-none cursor-pointer"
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
                      className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-[11px] text-white outline-none cursor-pointer"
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
                  hint="Live Android service state. Auto-Reply, AI Voice & System Permissions are managed centrally in VIP Settings."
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
                    label="VIP Automation Dashboard"
                    description="Open VIP Settings for Auto Chat, Notification/Accessibility status, AI Voice, and 9 Android Permissions."
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onRefreshBackgroundStatus();
                        setSection('vip');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-200 hover:brightness-110 cursor-pointer"
                    >
                      <Crown size={12} /> Open VIP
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
                      className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      Start
                    </button>
                  </Row>
                </Group>
                {actionHint && <Note>{actionHint}</Note>}
                <output
                  id="diagnostics"
                  className={
                    ext.debugView
                      ? 'block rounded-xl border border-white/10 bg-black/50 p-3 font-mono text-[10px] text-slate-400 break-all'
                      : 'hidden'
                  }
                >
                  {diagnosticsJson}
                </output>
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
                      Developed by {DEVELOPER_CREDIT}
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
                </Group>

                <Group title="Official Channels & Community" hint="Direct links to official YouTube and WhatsApp channels.">
                  <Row label="Official YouTube Channel" description="Subscribe for updates, tutorials, and cybersecurity tools.">
                    <button
                      type="button"
                      onClick={() => openExternalUrl(YOUTUBE_CHANNEL_URL)}
                      className="inline-flex items-center gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-[11px] font-medium text-red-700 dark:text-red-300 hover:bg-red-500/20 cursor-pointer"
                    >
                      <YouTubeBrandIcon size={15} />
                      <span>Open Channel</span>
                      <ExternalLink size={11} />
                    </button>
                  </Row>
                  <Row label="Creator YouTube" description={DEVELOPER_CREDIT}>
                    <button
                      type="button"
                      onClick={() => openExternalUrl(FOUNDER_YOUTUBE_URL)}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <YouTubeBrandIcon size={14} />
                      <span>YouTube</span>
                    </button>
                  </Row>
                  <div className="px-3.5 py-3 sm:px-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <WhatsAppBrandIcon size={16} />
                        <div>
                          <div className="text-xs text-slate-900 dark:text-slate-100">Official WhatsApp Channel</div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-500">
                            {ext.whatsappChannelUrl
                              ? 'Configured — tap Open to visit your WhatsApp Channel.'
                              : 'Paste an HTTPS whatsapp.com channel link below to enable one-tap opening.'}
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
                    <div className="flex gap-2">
                      <input
                        type="url"
                        aria-label="WhatsApp Channel URL"
                        value={channelUrlDraft}
                        onChange={(e) => {
                          setChannelUrlDraft(e.target.value);
                          setChannelUrlError(null);
                        }}
                        placeholder="https://whatsapp.com/channel/..."
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:text-white outline-none focus:border-emerald-400/50"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const trimmed = channelUrlDraft.trim();
                          if (!isValidWhatsAppChannelUrl(trimmed)) {
                            setChannelUrlError('Use a valid https://whatsapp.com/ or https://wa.me/ URL.');
                            return;
                          }
                          setChannelUrlError(null);
                          onExtChange({ whatsappChannelUrl: trimmed });
                          setActionHint(trimmed ? 'WhatsApp Channel URL saved.' : 'WhatsApp Channel URL cleared.');
                        }}
                        className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                    {channelUrlError && <p className="text-[11px] text-rose-600 dark:text-rose-300">{channelUrlError}</p>}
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

                {actionHint && <Note>{actionHint}</Note>}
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
        </div>
      </div>
    </>
  );
}
