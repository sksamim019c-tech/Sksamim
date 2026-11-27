import React, { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Bell,
  CheckCircle2,
  Cpu,
  Crown,
  Loader2,
  MessageSquare,
  Mic,
  PauseCircle,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Volume2,
  Wifi,
  Zap,
} from 'lucide-react';
import { BRAND_NAME } from '../components/ChannelIcons';
import {
  VOICES,
  getMobileBridge,
  type BackgroundStatus,
  type MobileExtendedSettings,
  type NativeState,
  type PermissionStatus,
  type ReplyOutputMode,
  type WhatsAppAutoReplyState,
} from './mobileTypes';

export type VipSubTab = 'dashboard' | 'autochat' | 'voice' | 'permissions';

export interface AutoReplyPatch {
  enabled?: boolean;
  autoSend?: boolean;
  includeGroups?: boolean;
  notificationReplyEnabled?: boolean;
  directReplyEnabled?: boolean;
  backgroundServiceEnabled?: boolean;
  autoDetectEnabled?: boolean;
  duplicateProtectionEnabled?: boolean;
  pausedUntil?: number;
  pauseMinutes?: number;
  ruleMode?: 'all' | 'only_selected' | 'except_selected';
  selectedConversations?: string[];
}

interface MobileVipSettingsProps {
  initialSubTab?: VipSubTab;
  nativeState: NativeState;
  ext: MobileExtendedSettings;
  onExtChange: (patch: Partial<MobileExtendedSettings>) => void;
  onPatchNative: (overrides: Record<string, unknown>) => void;
  autoReplyState: WhatsAppAutoReplyState;
  backgroundStatus: BackgroundStatus | null;
  permissionStatus: PermissionStatus | null;
  onConfigureAutoReply: (patch: AutoReplyPatch) => void;
  onClearAutoReplyLog: () => void;
  onMinimizeToBackground: () => void;
  onRefreshBackgroundStatus: () => void;
  onGrantFullPermissions: () => void;
  onTestAiVoice: (sampleText: string) => void;
  languageDraft: NativeState['language'];
  setLanguageDraft: (lang: NativeState['language']) => void;
  spokenDraft: boolean;
  setSpokenDraft: (spoken: boolean) => void;
  languageSelectRef?: React.RefObject<HTMLSelectElement | null>;
  spokenCheckRef?: React.RefObject<HTMLInputElement | null>;
  activeSubTab: VipSubTab;
  onSubTabChange: (tab: VipSubTab) => void;
}

function VipCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div>
        <h4 className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-600 dark:text-amber-300/90">
          {title}
        </h4>
        {subtitle && <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">{subtitle}</p>}
      </div>
      <div className="divide-y divide-slate-200 dark:divide-cyan-500/10 rounded-xl border border-slate-200 dark:border-cyan-400/20 bg-white/95 dark:bg-[#070b14]/90 shadow-lg">
        {children}
      </div>
    </section>
  );
}

function VipRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 sm:flex-nowrap sm:gap-4 sm:px-4">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{label}</div>
        {description && (
          <div className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-400">{description}</div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function VipSwitch({
  checked,
  onChange,
  label,
  id,
  inputRef,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  id?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className="relative inline-flex min-h-[44px] min-w-[48px] items-center justify-end cursor-pointer">
      {id ? (
        <input
          id={id}
          ref={inputRef}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-label={label}
          className="sr-only"
        />
      ) : null}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`h-6 w-11 rounded-full p-0.5 transition-colors duration-200 cursor-pointer border ${
          checked
            ? 'bg-emerald-500 border-emerald-400/60 shadow-[0_0_12px_rgba(16,185,129,0.4)]'
            : 'bg-slate-300 dark:bg-slate-800 border-slate-400/30 dark:border-white/15'
        }`}
      >
        <span
          className={`block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform duration-200 ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </label>
  );
}

function VipToggleRow({
  label,
  description,
  checked,
  onChange,
  id,
  inputRef,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  id?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <VipRow label={label} description={description}>
      <VipSwitch checked={checked} onChange={onChange} label={label} id={id} inputRef={inputRef} />
    </VipRow>
  );
}

function StatusTile({
  label,
  value,
  tone,
  detail,
  icon: Icon,
  onClick,
}: {
  label: string;
  value: string;
  tone: 'green' | 'amber' | 'red';
  detail: string;
  icon: typeof Activity;
  onClick?: () => void;
}) {
  const palette =
    tone === 'green'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : tone === 'amber'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
        : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300';
  const dot = tone === 'green' ? 'bg-emerald-400' : tone === 'amber' ? 'bg-amber-400' : 'bg-rose-400';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-[76px] flex-col justify-between rounded-xl border p-3 text-left transition hover:brightness-110 cursor-pointer ${palette}`}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider opacity-90">
          <Icon size={12} />
          <span>{label}</span>
        </span>
        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase">
          <span className={`h-2 w-2 rounded-full ${dot}`} />
          {value}
        </span>
      </div>
      <span className="mt-1.5 block text-[11px] leading-snug text-slate-700 dark:text-slate-300/90">{detail}</span>
    </button>
  );
}

export function MobileVipSettings({
  nativeState,
  ext,
  onExtChange,
  onPatchNative,
  autoReplyState,
  backgroundStatus,
  permissionStatus,
  onConfigureAutoReply,
  onClearAutoReplyLog,
  onMinimizeToBackground,
  onRefreshBackgroundStatus,
  onGrantFullPermissions,
  onTestAiVoice,
  languageDraft,
  setLanguageDraft,
  spokenDraft,
  setSpokenDraft,
  languageSelectRef,
  spokenCheckRef,
  activeSubTab,
  onSubTabChange,
}: MobileVipSettingsProps) {
  const bridge = getMobileBridge();
  const [contactsDraft, setContactsDraft] = useState((autoReplyState.selectedConversations || []).join(', '));
  const [vipHint, setVipHint] = useState<string | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    setContactsDraft((autoReplyState.selectedConversations || []).join(', '));
  }, [autoReplyState.selectedConversations]);

  useEffect(() => {
    if (activeSubTab !== 'voice' || !navigator.mediaDevices?.enumerateDevices) return;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setMics(list.filter((d) => d.kind === 'audioinput')))
      .catch(() => undefined);
  }, [activeSubTab]);

  const notifReplyEnabled = autoReplyState.notificationReplyEnabled !== false;
  const directReplyEnabled = autoReplyState.directReplyEnabled !== false;
  const autoDetectEnabled = autoReplyState.autoDetectEnabled !== false;
  const duplicateProtectionEnabled = autoReplyState.duplicateProtectionEnabled !== false;
  const backgroundServiceEnabled = autoReplyState.backgroundServiceEnabled !== false;

  const textReplyEnabled = nativeState.textReplyEnabled !== false;
  const replyOutputMode: ReplyOutputMode =
    nativeState.replyOutputMode ||
    (spokenDraft && !textReplyEnabled ? 'voice_only' : spokenDraft ? 'text_and_voice' : 'text_only');
  const voiceSpeed = Number((nativeState.voiceSpeed ?? 1.0).toFixed(2));
  const incomingVoiceRecognition = nativeState.incomingVoiceRecognition !== false;
  const autoVoiceResponse = nativeState.autoVoiceResponse !== false;

  // Derived VIP Automation Dashboard states (honest native truth, never faked)
  const hasChannel = Boolean(
    (notifReplyEnabled && autoReplyState.notificationAccessGranted) ||
      (directReplyEnabled && autoReplyState.directReplyAccessGranted),
  );
  const autoChatTone: 'green' | 'amber' | 'red' = !autoReplyState.enabled
    ? 'red'
    : autoReplyState.paused || !autoDetectEnabled
      ? 'amber'
      : !bridge || (nativeState.keyConfigured && hasChannel)
        ? 'green'
        : 'red';
  const autoChatLabel = !autoReplyState.enabled
    ? 'OFF'
    : autoReplyState.paused
      ? 'PAUSED'
      : !autoDetectEnabled
        ? 'DETECT OFF'
        : bridge && (!nativeState.keyConfigured || !hasChannel)
          ? 'SETUP'
          : 'ACTIVE';
  const autoChatDetail = !autoReplyState.enabled
    ? 'Master switch OFF — incoming WhatsApp messages ignored.'
    : autoReplyState.paused
      ? 'Temporarily paused until you resume.'
      : !autoDetectEnabled
        ? 'Automatic message detection is paused in Auto Chat.'
        : bridge && !nativeState.keyConfigured
          ? 'Add Gemini API key in AI Models & Keys.'
          : bridge && !hasChannel
            ? 'Enable Notification or Accessibility access.'
            : 'Auto-reply ready across WhatsApp channels.';

  const voiceReplyTone: 'green' | 'amber' | 'red' = nativeState.dndManual
    ? 'amber'
    : spokenDraft
      ? 'green'
      : 'red';
  const voiceReplyLabel = nativeState.dndManual
    ? 'DND MUTED'
    : replyOutputMode === 'voice_only'
      ? 'VOICE ONLY'
      : replyOutputMode === 'text_and_voice'
        ? 'VOICE + TEXT'
        : 'TEXT ONLY';

  const notifGranted = Boolean(permissionStatus?.notificationAccess ?? autoReplyState.notificationAccessGranted);
  const notifConnected = Boolean(autoReplyState.listenerConnected ?? backgroundStatus?.listenerConnected);
  const notifTone: 'green' | 'amber' | 'red' = notifConnected ? 'green' : notifGranted ? 'amber' : 'red';
  const notifStatusLabel = notifConnected ? 'CONNECTED' : notifGranted ? 'GRANTED' : 'MISSING';

  const a11yGranted = Boolean(permissionStatus?.accessibilityAccess ?? autoReplyState.directReplyAccessGranted);
  const a11yConnected = Boolean(autoReplyState.accessibilityConnected ?? backgroundStatus?.accessibilityConnected);
  const a11yTone: 'green' | 'amber' | 'red' = a11yConnected ? 'green' : a11yGranted ? 'amber' : 'red';
  const a11yStatusLabel = a11yConnected ? 'CONNECTED' : a11yGranted ? 'GRANTED' : 'MISSING';

  const bgRunning = Boolean(backgroundStatus?.foregroundServiceRunning ?? autoReplyState.foregroundServiceRunning);
  const bgTone: 'green' | 'amber' | 'red' = bgRunning ? 'green' : backgroundServiceEnabled && autoReplyState.enabled ? 'amber' : 'red';
  const bgLabel = bgRunning ? 'ACTIVE' : backgroundServiceEnabled && autoReplyState.enabled ? 'STANDBY' : 'OFF';

  const providerTone: 'green' | 'amber' | 'red' = nativeState.providerErrorCode
    ? 'red'
    : nativeState.keyVerified
      ? 'green'
      : nativeState.keyConfigured
        ? 'amber'
        : 'red';
  const providerLabel = nativeState.providerErrorCode
    ? 'ERROR'
    : nativeState.keyVerified
      ? 'VERIFIED'
      : nativeState.keyConfigured
        ? 'READY'
        : 'NO KEY';

  const applyOutputMode = (mode: ReplyOutputMode) => {
    const nextSpoken = mode === 'voice_only' || mode === 'text_and_voice';
    const nextText = mode === 'text_only' || mode === 'text_and_voice';
    setSpokenDraft(nextSpoken);
    onPatchNative({
      replyOutputMode: mode,
      spokenReplies: nextSpoken,
      textReplyEnabled: nextText,
    });
  };

  const sampleVoiceText = () => {
    const lang = languageDraft || nativeState.language;
    if (lang === 'bn-IN') {
      return 'Ami DARK MASK AI. Tomar AI voice settings ready ache.';
    }
    if (lang === 'en-IN' || lang === 'en-US') {
      return 'I am DARK MASK AI. Your VIP voice system is active and ready.';
    }
    return 'Main DARK MASK AI hoon. Aapki VIP voice settings bilkul ready hain.';
  };

  // Real Android 9-permission definitions (never faked ON)
  const vipPermissions = [
    {
      id: 'notificationAccess',
      title: 'Notification Access',
      granted: notifGranted,
      why: 'Reads incoming WhatsApp notifications to reply while WhatsApp is closed.',
      actionLabel: notifGranted ? 'ON · Manage' : 'Enable Permission',
      onAction: () => {
        if (!bridge?.openNotificationAccessSettings) {
          setVipHint('Notification Access opens in Android System Settings inside the installed APK.');
          return;
        }
        bridge.openNotificationAccessSettings();
      },
    },
    {
      id: 'accessibilityAccess',
      title: 'Accessibility Service',
      granted: a11yGranted,
      why: 'Detects incoming messages and auto-sends directly inside open WhatsApp chats.',
      actionLabel: a11yGranted ? 'ON · Manage' : 'Enable Permission',
      onAction: () => {
        if (!bridge?.openAccessibilitySettings) {
          setVipHint('Accessibility Service opens in Android Settings inside the installed APK.');
          return;
        }
        bridge.openAccessibilitySettings();
      },
    },
    {
      id: 'microphone',
      title: 'Microphone Permission',
      granted: Boolean(permissionStatus?.microphone ?? backgroundStatus?.micPermissionGranted),
      why: 'Captures live voice calls, wake-word detection, and spoken commands.',
      actionLabel: permissionStatus?.microphone ? 'ON · Granted' : 'Enable Permission',
      onAction: () => {
        if (!bridge?.requestFullPermissions) {
          setVipHint('Android Microphone permission is granted natively inside the APK.');
          return;
        }
        bridge.requestFullPermissions();
      },
    },
    {
      id: 'speechRecognition',
      title: 'Speech Recognition Permission',
      granted: Boolean(permissionStatus?.speechRecognition),
      why: 'Converts your incoming Hindi, Bengali, and English voice commands into text.',
      actionLabel: permissionStatus?.speechRecognition ? 'ON · Ready' : 'Enable Permission',
      onAction: () => {
        if (!bridge) {
          setVipHint('Android Speech Recognition checks SpeechRecognizer availability & Mic access in the APK.');
          return;
        }
        if (!permissionStatus?.microphone && bridge.requestFullPermissions) {
          bridge.requestFullPermissions();
        } else if (bridge.openSpeechRecognitionSettings) {
          bridge.openSpeechRecognitionSettings();
        } else {
          bridge.openSettings();
        }
      },
    },
    {
      id: 'foregroundService',
      title: 'Foreground Service',
      granted: Boolean(permissionStatus?.foregroundService),
      why: 'Keeps background Auto-Reply & Live Voice persistent with a status notification.',
      actionLabel: permissionStatus?.foregroundService ? (bgRunning ? 'ON · Running' : 'ON · Ready') : 'Enable Permission',
      onAction: () => {
        if (!bridge?.requestFullPermissions) {
          setVipHint('Foreground Service stays alive in Android inside the APK.');
          return;
        }
        bridge.requestFullPermissions();
      },
    },
    {
      id: 'backgroundOperation',
      title: 'Background Operation',
      granted: Boolean(permissionStatus?.backgroundOperation),
      why: 'Allows instant WhatsApp auto-replies when DARK MASK AI is minimized.',
      actionLabel: permissionStatus?.backgroundOperation ? 'ON · Allowed' : 'Enable Permission',
      onAction: () => {
        if (!bridge) {
          setVipHint('Background operation policy is managed in Android Power & App Settings inside the APK.');
          return;
        }
        if (bridge.openBatteryOptimizationSettings) bridge.openBatteryOptimizationSettings();
        else bridge.openSettings();
      },
    },
    {
      id: 'batteryUnrestricted',
      title: 'Battery Optimization Exemption',
      granted: Boolean(permissionStatus?.batteryUnrestricted ?? backgroundStatus?.batteryOptimizationIgnored),
      why: 'Prevents Android Doze from killing WhatsApp Auto-Reply after screen lock.',
      actionLabel:
        permissionStatus?.batteryUnrestricted ?? backgroundStatus?.batteryOptimizationIgnored
          ? 'ON · Unrestricted'
          : 'Enable Permission',
      onAction: () => {
        if (!bridge?.openBatteryOptimizationSettings) {
          setVipHint('Battery Optimization Exemption opens natively in the Android APK.');
          return;
        }
        bridge.openBatteryOptimizationSettings();
      },
    },
    {
      id: 'notifications',
      title: 'Notification Permission',
      granted: Boolean(permissionStatus?.notifications),
      why: 'Android 13+ permission required to display prepared drafts & active service alerts.',
      actionLabel: permissionStatus?.notifications ? 'ON · Granted' : 'Enable Permission',
      onAction: () => {
        if (!bridge?.requestFullPermissions) {
          setVipHint('Notification permission prompt runs inside the Android APK.');
          return;
        }
        bridge.requestFullPermissions();
      },
    },
    {
      id: 'internetAccess',
      title: 'Internet Access',
      granted: Boolean(permissionStatus?.internetAccess ?? backgroundStatus?.internetConnected ?? (typeof navigator !== 'undefined' && navigator.onLine)),
      why: 'Required for Gemini AI replies, YouTube links, and realtime voice sessions.',
      actionLabel:
        (permissionStatus?.internetAccess ?? backgroundStatus?.internetConnected ?? (typeof navigator !== 'undefined' && navigator.onLine))
          ? 'ON · Online'
          : 'Enable Permission',
      onAction: () => {
        if (bridge?.openSettings) {
          bridge.openSettings();
        } else {
          onRefreshBackgroundStatus();
          setVipHint('Check device Wi-Fi or mobile data connectivity.');
        }
      },
    },
  ];

  const grantedPermCount = vipPermissions.filter((p) => p.granted).length;

  return (
    <div className="space-y-4">
      {/* Futuristic VIP Hero Header */}
      <div className="relative overflow-hidden rounded-2xl border border-amber-400/35 bg-gradient-to-br from-[#0b1222] via-[#091526] to-[#131021] p-4 text-white shadow-[0_12px_36px_rgba(6,182,212,0.16)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-gradient-to-br from-amber-400/25 to-cyan-500/20 text-amber-300 shadow-inner">
              <Crown size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-display text-base font-bold tracking-wider uppercase text-white">
                  {BRAND_NAME} VIP Control
                </h3>
                <span className="rounded border border-amber-400/50 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-mono font-bold tracking-widest text-amber-300 uppercase">
                  VIP
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-300">
                Centralized Auto Chat, AI Voice Message System, Automation Dashboard &amp; Permissions
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              onRefreshBackgroundStatus();
              setVipHint('Refreshed live Android VIP status.');
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-[11px] font-mono font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
          >
            <RefreshCw size={13} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Sub-navigation tabs */}
        <div
          role="tablist"
          aria-label="VIP settings sections"
          className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-1.5"
        >
          {(
            [
              ['dashboard', 'Dashboard', Activity],
              ['autochat', 'Auto Chat', MessageSquare],
              ['voice', 'Voice Reply', Volume2],
              ['permissions', `Permissions (${grantedPermCount}/9)`, ShieldCheck],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = activeSubTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSubTabChange(id)}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-mono font-semibold transition cursor-pointer ${
                  active
                    ? 'border-amber-400/60 bg-gradient-to-r from-amber-400/20 to-cyan-500/20 text-white shadow'
                    : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                }`}
              >
                <Icon size={13} className={active ? 'text-amber-300' : 'text-cyan-300'} />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {vipHint && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2.5 text-[11px] text-cyan-800 dark:text-cyan-200">
          {vipHint}
        </div>
      )}

      {/* SUB-TAB 1: VIP AUTOMATION DASHBOARD */}
      {activeSubTab === 'dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <StatusTile
              label="Auto Chat Status"
              value={autoChatLabel}
              tone={autoChatTone}
              detail={autoChatDetail}
              icon={MessageSquare}
              onClick={() => onSubTabChange('autochat')}
            />
            <StatusTile
              label="Voice Reply Status"
              value={voiceReplyLabel}
              tone={voiceReplyTone}
              detail={`${nativeState.voiceName || 'Aoede'} · ${voiceSpeed}x · ${languageDraft}`}
              icon={Volume2}
              onClick={() => onSubTabChange('voice')}
            />
            <StatusTile
              label="Notification Listener"
              value={notifStatusLabel}
              tone={notifTone}
              detail={
                notifConnected
                  ? 'Bound and monitoring WhatsApp notifications.'
                  : notifGranted
                    ? 'Permission granted — waiting for Android rebind.'
                    : 'Tap to grant Notification Access in Android.'
              }
              icon={Bell}
              onClick={() => onSubTabChange('permissions')}
            />
            <StatusTile
              label="Accessibility Service"
              value={a11yStatusLabel}
              tone={a11yTone}
              detail={
                a11yConnected
                  ? 'Connected for open WhatsApp chat detection & reply.'
                  : a11yGranted
                    ? 'Enabled — awaiting Accessibility bind.'
                    : 'Tap to enable Direct In-Chat Reply access.'
              }
              icon={Zap}
              onClick={() => onSubTabChange('permissions')}
            />
            <StatusTile
              label="Background Service"
              value={bgLabel}
              tone={bgTone}
              detail={
                bgRunning
                  ? 'Foreground service running persistently in background.'
                  : 'Starts automatically when Auto-Reply + Background are ON inside APK.'
              }
              icon={Cpu}
              onClick={() => onSubTabChange('autochat')}
            />
            <StatusTile
              label="AI Provider Status"
              value={providerLabel}
              tone={providerTone}
              detail={
                nativeState.providerErrorCode
                  ? `Provider issue: ${nativeState.providerErrorCode}`
                  : nativeState.keyConfigured
                    ? `Model: ${nativeState.model}`
                    : 'Add Gemini API key in AI Models & Keys.'
              }
              icon={Wifi}
            />
          </div>

          <VipCard title="Instant VIP Master Switches" subtitle="One-tap toggle for primary automation channels.">
            <VipToggleRow
              label="Auto Reply Master Switch"
              description="Turns WhatsApp automatic AI replies ON or OFF immediately."
              checked={autoReplyState.enabled}
              onChange={(enabled) => onConfigureAutoReply({ enabled })}
            />
            <VipToggleRow
              label="Notification-Based Reply"
              description="Auto-reply from incoming WhatsApp notifications when WhatsApp is closed."
              checked={notifReplyEnabled}
              onChange={(notificationReplyEnabled) => onConfigureAutoReply({ notificationReplyEnabled })}
            />
            <VipToggleRow
              label="In-App WhatsApp Reply"
              description="Detect and reply directly inside open WhatsApp conversations."
              checked={directReplyEnabled}
              onChange={(directReplyEnabled) => onConfigureAutoReply({ directReplyEnabled })}
            />
            <VipToggleRow
              label="AI Voice Reply"
              description="Speak AI responses aloud using your configured voice, language & speed."
              checked={spokenDraft}
              onChange={(v) => {
                setSpokenDraft(v);
                onPatchNative({
                  spokenReplies: v,
                  replyOutputMode: v ? (textReplyEnabled ? 'text_and_voice' : 'voice_only') : 'text_only',
                });
              }}
            />
          </VipCard>
        </div>
      )}

      {/* SUB-TAB 2: AUTO CHAT CONTROLS */}
      {activeSubTab === 'autochat' && (
        <div className="space-y-4">
          <VipCard
            title="Auto Chat Controls"
            subtitle="Complete control over WhatsApp notification replies, in-app direct replies, cooldown & chat filters."
          >
            <VipToggleRow
              label="Auto Reply ON/OFF"
              description="Master switch. When OFF, all automatic WhatsApp replies stop immediately."
              checked={autoReplyState.enabled}
              onChange={(enabled) => onConfigureAutoReply({ enabled })}
            />

            {autoReplyState.enabled && (
              <VipRow
                label="WhatsApp Auto Reply Pause"
                description={
                  autoReplyState.paused
                    ? autoReplyState.pausedUntil && autoReplyState.pausedUntil > 0
                      ? `Paused until ${new Date(autoReplyState.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
                      : 'Paused until you tap Active.'
                    : 'Quickly pause incoming auto-replies for 15m, 1h, or indefinitely.'
                }
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onConfigureAutoReply({ pauseMinutes: 0 })}
                    className={`min-h-[38px] rounded-lg border px-2.5 py-1 text-[10px] font-mono uppercase cursor-pointer ${
                      !autoReplyState.paused
                        ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-700 dark:text-emerald-200'
                        : 'border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Active
                  </button>
                  <button
                    type="button"
                    onClick={() => onConfigureAutoReply({ pauseMinutes: 15 })}
                    className="min-h-[38px] rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-2.5 py-1 text-[10px] font-mono uppercase text-slate-700 dark:text-slate-300 hover:border-amber-400/50 cursor-pointer"
                  >
                    15m
                  </button>
                  <button
                    type="button"
                    onClick={() => onConfigureAutoReply({ pauseMinutes: 60 })}
                    className="min-h-[38px] rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-2.5 py-1 text-[10px] font-mono uppercase text-slate-700 dark:text-slate-300 hover:border-amber-400/50 cursor-pointer"
                  >
                    1h
                  </button>
                  <button
                    type="button"
                    onClick={() => onConfigureAutoReply({ pauseMinutes: -1 })}
                    className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[10px] font-mono uppercase cursor-pointer ${
                      autoReplyState.paused && (!autoReplyState.pausedUntil || autoReplyState.pausedUntil < 0)
                        ? 'border-amber-500/50 bg-amber-500/20 text-amber-800 dark:text-amber-200'
                        : 'border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <PauseCircle size={11} />
                    Pause
                  </button>
                </div>
              </VipRow>
            )}

            <VipToggleRow
              label="Notification-Based Reply"
              description="Handles incoming WhatsApp messages via Android Notification Listener when app is closed."
              checked={notifReplyEnabled}
              onChange={(notificationReplyEnabled) => onConfigureAutoReply({ notificationReplyEnabled })}
            />
            <VipToggleRow
              label="In-App WhatsApp Reply"
              description="Detects and replies automatically inside open WhatsApp chats via Accessibility Service."
              checked={directReplyEnabled}
              onChange={(directReplyEnabled) => onConfigureAutoReply({ directReplyEnabled })}
            />
            <VipToggleRow
              label="Background Auto Reply Service"
              description="Keeps Android Foreground Service active so minimized auto-reply stays instant."
              checked={backgroundServiceEnabled}
              onChange={(backgroundServiceEnabled) => onConfigureAutoReply({ backgroundServiceEnabled })}
            />
            <VipToggleRow
              label="Auto-Send Generated Replies"
              description="Sends directly into WhatsApp; turn OFF to only prepare drafts for review."
              checked={autoReplyState.autoSend}
              onChange={(autoSend) => onConfigureAutoReply({ autoSend })}
            />
            <VipToggleRow
              label="Automatic Message Detection"
              description="Automatically scans incoming WhatsApp text streams; ignores system & call banners."
              checked={autoDetectEnabled}
              onChange={(autoDetectEnabled) => onConfigureAutoReply({ autoDetectEnabled })}
            />
            <VipToggleRow
              label="Duplicate Reply Protection"
              description="Blocks repeat triggers within 45s & rapid cooldowns (self-echo loop shield stays always active)."
              checked={duplicateProtectionEnabled}
              onChange={(duplicateProtectionEnabled) => onConfigureAutoReply({ duplicateProtectionEnabled })}
            />
            <VipToggleRow
              label="Reply in Group Chats"
              description="Leave OFF to auto-reply only to direct 1-on-1 conversations."
              checked={autoReplyState.includeGroups}
              onChange={(includeGroups) => onConfigureAutoReply({ includeGroups })}
            />

            <VipRow label="Minimize to Background" description="Move DARK MASK AI behind WhatsApp while Auto Reply keeps running.">
              <button
                type="button"
                onClick={() => {
                  if (!bridge?.minimizeToBackground) {
                    setVipHint('Android minimize runs inside the installed APK.');
                    return;
                  }
                  onMinimizeToBackground();
                }}
                className="min-h-[40px] rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-[11px] font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
              >
                Run in Background
              </button>
            </VipRow>
          </VipCard>

          <VipCard
            title="Chat Selection & Exclusion"
            subtitle="Filter exactly which WhatsApp contacts or groups receive automatic AI replies."
          >
            <VipRow label="Conversation filter mode">
              <div
                role="radiogroup"
                aria-label="Chat selection mode"
                className="flex rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-black/40 p-0.5"
              >
                {(
                  [
                    ['all', 'All chats'],
                    ['only_selected', 'Only selected'],
                    ['except_selected', 'Exclude list'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={(autoReplyState.conversationRuleMode || 'all') === mode}
                    onClick={() => onConfigureAutoReply({ ruleMode: mode })}
                    className={`min-h-[36px] rounded-md px-2.5 py-1 text-[11px] cursor-pointer ${
                      (autoReplyState.conversationRuleMode || 'all') === mode
                        ? 'bg-cyan-600 text-white dark:bg-cyan-500/25 dark:text-cyan-100 font-medium'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </VipRow>

            {(autoReplyState.conversationRuleMode === 'only_selected' ||
              autoReplyState.conversationRuleMode === 'except_selected') && (
              <div className="px-3.5 py-3 sm:px-4 space-y-2">
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {autoReplyState.conversationRuleMode === 'only_selected'
                    ? 'Only reply to these contacts or groups (comma-separated):'
                    : 'Never auto-reply to these contacts or groups (comma-separated):'}
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label="Conversation filter contacts"
                    value={contactsDraft}
                    onChange={(e) => setContactsDraft(e.target.value)}
                    placeholder="Rahul, Office Group, Maa"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-black/40 px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const list = contactsDraft
                        .split(/[,\n]+/)
                        .map((s) => s.trim())
                        .filter(Boolean);
                      onConfigureAutoReply({ selectedConversations: list });
                      setVipHint(
                        list.length
                          ? `Saved ${list.length} conversation filter rule(s).`
                          : 'Conversation filter list cleared.',
                      );
                    }}
                    className="min-h-[40px] rounded-lg border border-cyan-500/45 bg-cyan-500/15 px-3.5 py-1.5 text-[11px] font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                  >
                    Apply
                  </button>
                </div>
              </div>
            )}

            <div className="px-3.5 py-3 sm:px-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-800 dark:text-slate-200">
                  Recent auto-replies ({autoReplyState.logs.length})
                </span>
                {autoReplyState.logs.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearAutoReplyLog}
                    className="text-[10px] font-mono uppercase text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                  >
                    Clear log
                  </button>
                )}
              </div>
              {autoReplyState.logs.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No auto-replies yet. Enable Auto-Reply, grant Notification or Accessibility Access, and save a Gemini key.
                </p>
              ) : (
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {autoReplyState.logs.slice(0, 8).map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/35 px-2.5 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-slate-900 dark:text-slate-100">{item.sender}</span>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-mono uppercase ${
                            item.status === 'sent'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : item.status === 'prepared'
                                ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-slate-600 dark:text-slate-400">In: {item.incoming}</p>
                      {item.reply && <p className="mt-0.5 truncate text-cyan-700 dark:text-cyan-200">Reply: {item.reply}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </VipCard>
        </div>
      )}

      {/* SUB-TAB 3: AI VOICE MESSAGE SYSTEM */}
      {activeSubTab === 'voice' && (
        <div className="space-y-4">
          <VipCard
            title="AI Voice Message System"
            subtitle="All reply output modes, voice character, speaking speed, language, test button & voice recognition."
          >
            <VipRow
              label="Reply Output Mode"
              description="Choose Voice-Only, Text + Voice, or Text-Only replies."
            >
              <div
                role="radiogroup"
                aria-label="Reply output mode"
                className="flex rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-black/40 p-0.5"
              >
                {(
                  [
                    ['text_and_voice', 'Text + Voice'],
                    ['voice_only', 'Voice Only'],
                    ['text_only', 'Text Only'],
                  ] as const
                ).map(([mode, text]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={replyOutputMode === mode}
                    onClick={() => applyOutputMode(mode)}
                    className={`min-h-[36px] rounded-md px-2.5 py-1 text-[11px] cursor-pointer ${
                      replyOutputMode === mode
                        ? 'bg-cyan-600 text-white dark:bg-cyan-500/25 dark:text-cyan-100 font-medium'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </VipRow>

            <VipToggleRow
              id="spoken"
              inputRef={spokenCheckRef}
              label="AI Voice Reply ON/OFF"
              description="Automatically speak replies aloud using Android voice / TTS."
              checked={spokenDraft}
              onChange={(v) => {
                setSpokenDraft(v);
                const nextMode: ReplyOutputMode = v ? (textReplyEnabled ? 'text_and_voice' : 'voice_only') : 'text_only';
                onPatchNative({
                  spokenReplies: v,
                  textReplyEnabled: v ? textReplyEnabled : true,
                  replyOutputMode: nextMode,
                });
              }}
            />

            <VipToggleRow
              label="Text Reply ON/OFF"
              description="Show full text response cards on screen alongside or without voice."
              checked={textReplyEnabled}
              onChange={(nextText) => {
                const nextSpoken = nextText ? spokenDraft : true;
                setSpokenDraft(nextSpoken);
                const nextMode: ReplyOutputMode =
                  nextText && nextSpoken ? 'text_and_voice' : !nextText ? 'voice_only' : 'text_only';
                onPatchNative({
                  textReplyEnabled: nextText,
                  spokenReplies: nextSpoken,
                  replyOutputMode: nextMode,
                });
              }}
            />

            <VipRow label="Original AI Voice Selection" description="Gemini Live voice character & personality delivery.">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Original AI Voice"
                  value={nativeState.voiceName || 'Aoede'}
                  onChange={(e) => onPatchNative({ voiceName: e.target.value })}
                  className="min-h-[40px] rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-black/40 px-2.5 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
                >
                  {VOICES.map(([v, note]) => (
                    <option key={v} value={v}>
                      {note ? `${v} — ${note}` : v}
                    </option>
                  ))}
                </select>
                <div className="flex rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-black/40 p-0.5">
                  {(
                    [
                      ['natural', 'Natural'],
                      ['anime', 'Lively'],
                    ] as const
                  ).map(([styleId, label]) => (
                    <button
                      key={styleId}
                      type="button"
                      onClick={() => onPatchNative({ speakingStyle: styleId })}
                      className={`min-h-[34px] rounded-md px-2 py-1 text-[11px] cursor-pointer ${
                        (nativeState.speakingStyle || 'anime') === styleId
                          ? 'bg-cyan-600 text-white dark:bg-cyan-500/25 dark:text-cyan-100 font-medium'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </VipRow>

            <VipRow label="Voice Pitch" description="Fine-tune voice tone brightness.">
              <select
                aria-label="Voice pitch"
                value={String(nativeState.voicePitch ?? 0)}
                onChange={(e) => onPatchNative({ voicePitch: Number(e.target.value) })}
                className="min-h-[40px] rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-black/40 px-2.5 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
              >
                {[
                  [0, 'Normal'],
                  [1, '+1 (slightly higher)'],
                  [2, '+2 (bright)'],
                  [3, '+3 (lively)'],
                  [4, '+4'],
                  [5, '+5 (max)'],
                ].map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </VipRow>

            <div className="px-3.5 py-3 sm:px-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">Voice Speed Control</div>
                <span className="text-[11px] font-mono text-cyan-700 dark:text-cyan-300">{voiceSpeed.toFixed(2)}x</span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                Adjust speech playback tempo from 0.70x slower to 1.50x faster.
              </p>
              <input
                type="range"
                aria-label="Voice speed"
                min={0.7}
                max={1.5}
                step={0.05}
                value={voiceSpeed}
                onChange={(e) => onPatchNative({ voiceSpeed: Number(e.target.value) })}
                className="mt-2 w-full accent-cyan-500 cursor-pointer"
              />
            </div>

            <VipRow label="Voice Language Select" description="Primary language & speech output locale.">
              <select
                id="language"
                ref={languageSelectRef}
                aria-label="Language"
                value={languageDraft}
                onChange={(e) => {
                  const val = e.target.value as NativeState['language'];
                  setLanguageDraft(val);
                  onPatchNative({ language: val });
                }}
                className="min-h-[40px] rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-black/40 px-2.5 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
              >
                <option value="hi-IN">Hindi / Hinglish (Default)</option>
                <option value="bn-IN">Bengali (Romanized / বাংলা)</option>
                <option value="en-IN">English (India)</option>
                <option value="en-US">English (US)</option>
                <option value="auto">Auto-detect (Hindi default)</option>
              </select>
            </VipRow>

            <VipRow
              label="Test AI Voice"
              description={
                nativeState.dndManual
                  ? 'Do Not Disturb is active — disable DND in General to hear speech.'
                  : 'Play a live sample using your chosen language, pitch, and speed.'
              }
            >
              <button
                type="button"
                disabled={testingVoice}
                onClick={() => {
                  if (nativeState.dndManual) {
                    setVipHint('Do Not Disturb is ON — turn off DND in Settings → General to test voice.');
                    return;
                  }
                  setTestingVoice(true);
                  const sample = sampleVoiceText();
                  onTestAiVoice(sample);
                  setVipHint(`Playing AI Voice sample (${languageDraft}, ${voiceSpeed.toFixed(2)}x)…`);
                  setTimeout(() => setTestingVoice(false), 1400);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-400/50 bg-gradient-to-r from-amber-500/20 to-cyan-500/20 px-3.5 py-2 text-[11px] font-mono font-semibold text-amber-800 dark:text-amber-200 hover:brightness-110 disabled:opacity-50 cursor-pointer"
              >
                {testingVoice ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                <span>Test AI Voice</span>
              </button>
            </VipRow>
          </VipCard>

          <VipCard
            title="Voice Recognition & Auto Response"
            subtitle="Controls hands-free incoming speech capture, automatic spoken answers, and wake phrase."
          >
            <VipToggleRow
              label="Incoming Voice Message Recognition"
              description="Allow DARK MASK AI to listen via mic & Android SpeechRecognizer for voice messages."
              checked={incomingVoiceRecognition}
              onChange={(v) => onPatchNative({ incomingVoiceRecognition: v })}
            />
            <VipToggleRow
              label="Automatic Voice Message Response"
              description="Automatically speak the answer aloud right after you send a voice command or query."
              checked={autoVoiceResponse}
              onChange={(v) => onPatchNative({ autoVoiceResponse: v })}
            />
            <VipRow label="Spoken action announcements" description="What gets spoken while launching apps or setting alarms.">
              <div
                role="radiogroup"
                aria-label="Spoken task updates"
                className="flex rounded-lg border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-black/40 p-0.5"
              >
                {(
                  [
                    ['all', 'All'],
                    ['important', 'Important'],
                    ['none', 'Silent'],
                  ] as const
                ).map(([opt, label]) => (
                  <button
                    key={opt}
                    type="button"
                    role="radio"
                    aria-checked={ext.speakTaskUpdates === opt}
                    onClick={() => onExtChange({ speakTaskUpdates: opt })}
                    className={`min-h-[36px] rounded-md px-2.5 py-1 text-[11px] cursor-pointer ${
                      ext.speakTaskUpdates === opt
                        ? 'bg-cyan-600 text-white dark:bg-cyan-500/25 dark:text-cyan-100 font-medium'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </VipRow>

            <VipToggleRow
              label="Wake Word Listening"
              description={`Hands-free trigger phrase ("${ext.wakePhrase}") while ${BRAND_NAME} is open.`}
              checked={ext.wakeWordEnabled}
              onChange={(v) => onExtChange({ wakeWordEnabled: v })}
            />
            <VipRow label="Wake Phrase">
              <input
                type="text"
                aria-label="Wake phrase"
                value={ext.wakePhrase}
                onChange={(e) => onExtChange({ wakePhrase: e.target.value })}
                placeholder="hey dark mask"
                className="w-40 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-black/40 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-400"
              />
            </VipRow>
            <VipRow
              label="Microphone Input"
              description={mics.length ? `${mics.length} device(s) found` : 'System default microphone'}
            >
              <select
                aria-label="Microphone"
                value={ext.micDeviceId}
                onChange={(e) => onExtChange({ micDeviceId: e.target.value })}
                className="max-w-[11rem] min-h-[40px] rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-black/40 px-2.5 py-1.5 text-[11px] text-slate-900 dark:text-white outline-none cursor-pointer"
              >
                <option value="">System default</option>
                {mics.map((m, i) => (
                  <option key={m.deviceId || i} value={m.deviceId}>
                    {m.label || `Microphone ${i + 1}`}
                  </option>
                ))}
              </select>
            </VipRow>
            <div className="px-3.5 py-3 sm:px-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-900 dark:text-slate-100">Wake-Word Sensitivity</span>
                <span className="text-[11px] font-mono text-cyan-700 dark:text-cyan-300">{ext.sensitivity}%</span>
              </div>
              <input
                type="range"
                aria-label="Wake-word sensitivity"
                min={0}
                max={100}
                value={ext.sensitivity}
                onChange={(e) => onExtChange({ sensitivity: Number(e.target.value) })}
                className="mt-2 w-full accent-cyan-500 cursor-pointer"
              />
            </div>
          </VipCard>
        </div>
      )}

      {/* SUB-TAB 4: VIP PERMISSIONS CENTER */}
      {activeSubTab === 'permissions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-cyan-400/25 bg-slate-50 dark:bg-[#080d18] p-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Radio size={14} className="text-cyan-500" />
                <span>
                  Android System Permissions ({grantedPermCount} of {vipPermissions.length} Active)
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                Statuses reflect real Android checks — never shown ON until confirmed by Android.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onGrantFullPermissions();
                setVipHint(
                  bridge
                    ? 'Requested all Android runtime permissions. Special system toggles open Android Settings.'
                    : 'Permission requests open native Android dialogs inside the APK.',
                );
              }}
              className="min-h-[44px] rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-3.5 py-2 text-[11px] font-mono font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
            >
              Grant Runtime All
            </button>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-white/10 rounded-xl border border-slate-200 dark:border-cyan-400/20 bg-white/95 dark:bg-[#070b14]/90 shadow-lg">
            {vipPermissions.map((perm) => (
              <div
                key={perm.id}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 sm:flex-nowrap sm:px-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase ${
                        perm.granted
                          ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-rose-500/45 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {perm.granted ? <CheckCircle2 size={10} /> : <ShieldAlert size={10} />}
                      {perm.granted ? 'ON' : 'OFF'}
                    </span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">{perm.title}</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-slate-600 dark:text-slate-400">{perm.why}</p>
                </div>

                <button
                  type="button"
                  onClick={perm.onAction}
                  className={`min-h-[44px] shrink-0 rounded-xl border px-3 py-2 text-[11px] font-mono font-semibold transition cursor-pointer ${
                    perm.granted
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                      : 'border-amber-500/45 bg-amber-500/15 text-amber-800 dark:text-amber-200 hover:bg-amber-500/25'
                  }`}
                >
                  {perm.actionLabel}
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.03] px-3.5 py-2.5 text-[11px] text-slate-600 dark:text-slate-400">
            <SlidersHorizontal size={13} className="shrink-0 text-cyan-500" />
            <span>
              Tip: After enabling Notification or Accessibility Access in Android Settings, return here and tap Refresh to verify the green ON badge.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
