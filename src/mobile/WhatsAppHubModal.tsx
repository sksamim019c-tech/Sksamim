import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  History,
  MessageSquare,
  Mic,
  Play,
  Power,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { BRAND_NAME, WhatsAppBrandIcon } from '../components/ChannelIcons';
import {
  VOICES,
  getMobileBridge,
  type AutoReplyPatch,
  type NativeState,
  type WhatsAppAutoReplyState,
  type WhatsAppIncomingMessageItem,
} from './mobileTypes';

interface WhatsAppHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  autoReplyState: WhatsAppAutoReplyState;
  nativeState: NativeState;
  onConfigureAutoReply: (patch: AutoReplyPatch) => void;
  onConfigure: (payload: Record<string, unknown>) => void;
  onClearAutoReplyLog: () => void;
  onClearIncomingMessages: () => void;
  onTestAiVoice: (sampleText: string) => void;
  onOpenPermissions: () => void;
}

type HubTab = 'messages' | 'logs';
type MessageFilter = 'all' | 'voice_ready' | 'sent';

function formatMessageTime(ts: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatDurationLabel(ms?: number): string {
  if (!ms || ms <= 0) return '';
  const secs = Math.max(1, Math.round(ms / 1000));
  return `${secs}s`;
}

function formatAppName(pkg: string): string {
  return pkg === 'com.whatsapp.w4b' ? 'WA Business' : 'WhatsApp';
}

function statusBadgeTone(status: string): string {
  if (status === 'sent') {
    return 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
  }
  if (status === 'prepared') {
    return 'border-cyan-500/40 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300';
  }
  if (status === 'failed') {
    return 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300';
  }
  return 'border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-400';
}

export function WhatsAppHubModal({
  isOpen,
  onClose,
  autoReplyState,
  nativeState,
  onConfigureAutoReply,
  onConfigure,
  onClearAutoReplyLog,
  onClearIncomingMessages,
  onTestAiVoice,
  onOpenPermissions,
}: WhatsAppHubModalProps) {
  const bridge = getMobileBridge();
  const [activeTab, setActiveTab] = useState<HubTab>('messages');
  const [filter, setFilter] = useState<MessageFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);

  const incomingMessages = autoReplyState.incomingMessages ?? [];
  const activeVoiceName =
    autoReplyState.voiceReplyVoiceName || nativeState.voiceName || 'Aoede';

  const filteredMessages = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return incomingMessages.filter((item) => {
      if (filter === 'voice_ready' && !item.audioFile && item.voiceStatus !== 'prepared') {
        return false;
      }
      if (filter === 'sent' && item.voiceStatus !== 'sent' && item.textStatus !== 'sent') {
        return false;
      }
      if (!query) return true;
      return (
        item.sender.toLowerCase().includes(query) ||
        item.message.toLowerCase().includes(query) ||
        (item.voiceReplyText || '').toLowerCase().includes(query) ||
        (item.textReply || '').toLowerCase().includes(query)
      );
    });
  }, [filter, incomingMessages, searchQuery]);

  if (!isOpen) return null;

  const handleVoiceSelectChange = (nextVoice: string) => {
    onConfigureAutoReply({ voiceReplyVoiceName: nextVoice });
    onConfigure({ voiceName: nextVoice });
    setActionFeedback(`AI reply voice updated to ${nextVoice}.`);
  };

  const handleOpenWhatsApp = (pkg = 'com.whatsapp', sender = '') => {
    if (bridge?.openWhatsAppChat) {
      bridge.openWhatsAppChat(pkg, sender);
      setActionFeedback(sender ? `Opening WhatsApp for ${sender}.` : 'Opening WhatsApp.');
      return;
    }
    setActionFeedback('Direct WhatsApp launch runs inside the Android APK.');
  };

  const handlePlayVoiceClip = (item: WhatsAppIncomingMessageItem) => {
    if (!item.audioFile) {
      setActionFeedback('No generated voice clip available for this message yet.');
      return;
    }
    if (bridge?.playWhatsAppVoiceClip) {
      bridge.playWhatsAppVoiceClip(item.audioFile);
      setActionFeedback(`Playing ${item.voiceName || activeVoiceName} reply audio for ${item.sender}.`);
      return;
    }
    setActionFeedback('Native .m4a voice playback runs inside the Android APK.');
  };

  const handleSendPreparedVoice = (item: WhatsAppIncomingMessageItem) => {
    if (!item.audioFile) {
      setActionFeedback('Generate an AI voice reply first before sending.');
      return;
    }
    if (bridge?.sendPreparedWhatsAppVoiceClip) {
      bridge.sendPreparedWhatsAppVoiceClip(item.id, item.audioFile, item.pkg || 'com.whatsapp');
      setActionFeedback(`Opening WhatsApp voice share for ${item.sender}.`);
      return;
    }
    setActionFeedback('WhatsApp voice dispatch runs inside the Android APK.');
  };

  const handleGenerateVoiceNow = (item: WhatsAppIncomingMessageItem) => {
    if (bridge?.generateWhatsAppVoiceReplyNow) {
      setBusyMessageId(item.id);
      bridge.generateWhatsAppVoiceReplyNow(
        item.id,
        item.sender,
        item.message,
        item.pkg || 'com.whatsapp',
      );
      setActionFeedback(`Synthesizing ${activeVoiceName} AI voice reply for ${item.sender}…`);
      window.setTimeout(() => setBusyMessageId(null), 1800);
      return;
    }
    setActionFeedback('Gemini native audio generation runs inside the Android APK.');
  };

  return (
    <div className="fixed inset-0 z-[92] flex items-end sm:items-center justify-center bg-slate-900/65 dark:bg-black/80 p-2 sm:p-5 backdrop-blur-md">
      <section
        role="dialog"
        aria-modal="true"
        aria-label="WhatsApp Voice Auto-Reply & Incoming Messages Hub"
        className="cyber-modal-enter flex h-[92dvh] max-h-[92dvh] sm:h-auto sm:max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#070b14] text-slate-900 dark:text-slate-100 shadow-2xl"
      >
        {/* Header */}
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 px-4 py-3 sm:px-5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
              <WhatsAppBrandIcon size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                WhatsApp Hub · AI Voice &amp; Messages
              </h2>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                Independent Text &amp; Voice Auto-Reply + live captured messages inside {BRAND_NAME}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenWhatsApp('com.whatsapp', '')}
              className="cyber-3d-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-medium text-emerald-800 dark:text-emerald-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ExternalLink size={14} />
              <span className="hidden sm:inline">Open WhatsApp</span>
            </button>
            <button
              type="button"
              aria-label="Close WhatsApp Hub"
              onClick={onClose}
              className="cyber-3d-btn flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Independent Controls Strip */}
        <div className="border-b border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-white/[0.02] px-4 py-3 sm:px-5 space-y-3 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {/* Independent Text Auto-Reply Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={autoReplyState.enabled}
              onClick={() => onConfigureAutoReply({ enabled: !autoReplyState.enabled })}
              className={`flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                autoReplyState.enabled
                  ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-900 dark:text-emerald-100'
                  : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap">
                  <MessageSquare size={13} className="shrink-0" />
                  <span>Text Auto-Reply</span>
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {autoReplyState.enabled ? 'ON · Existing mode active' : 'OFF · Silent'}
                </div>
              </div>
              <span className="shrink-0 font-mono text-[10px] font-bold uppercase">
                {autoReplyState.enabled ? 'ON' : 'OFF'}
              </span>
            </button>

            {/* Independent AI Voice Auto-Reply Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(autoReplyState.voiceReplyEnabled)}
              onClick={() =>
                onConfigureAutoReply({ voiceReplyEnabled: !autoReplyState.voiceReplyEnabled })
              }
              className={`flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                autoReplyState.voiceReplyEnabled
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-900 dark:text-cyan-100'
                  : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap">
                  <Mic size={13} className="shrink-0" />
                  <span>AI Voice Auto-Reply</span>
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {autoReplyState.voiceReplyEnabled ? `ON · ${activeVoiceName}` : 'OFF · Tap to enable'}
                </div>
              </div>
              <span className="shrink-0 font-mono text-[10px] font-bold uppercase">
                {autoReplyState.voiceReplyEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            {/* Selectable AI Voice */}
            <div className="flex min-h-[48px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-2.5 py-1.5">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="wa-hub-voice-select"
                  className="block text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400"
                >
                  AI Reply Voice
                </label>
                <select
                  id="wa-hub-voice-select"
                  aria-label="WhatsApp AI reply voice"
                  value={activeVoiceName}
                  onChange={(e) => handleVoiceSelectChange(e.target.value)}
                  className="w-full bg-transparent text-xs font-semibold text-slate-900 dark:text-white outline-none cursor-pointer"
                >
                  {VOICES.map(([v, desc]) => (
                    <option key={v} value={v} className="bg-white dark:bg-slate-900">
                      {desc ? `${v} (${desc})` : v}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                aria-label="Preview AI reply voice"
                onClick={() =>
                  onTestAiVoice(`Namaste! Main ${BRAND_NAME} hoon. Aapka WhatsApp AI voice reply ready hai.`)
                }
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
              >
                <Play size={13} />
              </button>
            </div>

            {/* Auto-Dispatch Voice Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={autoReplyState.voiceReplyAutoSend !== false}
              onClick={() =>
                onConfigureAutoReply({
                  voiceReplyAutoSend: autoReplyState.voiceReplyAutoSend === false,
                })
              }
              className={`flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                autoReplyState.voiceReplyAutoSend !== false
                  ? 'border-amber-500/45 bg-amber-500/12 text-amber-900 dark:text-amber-100'
                  : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap">
                  <Volume2 size={13} className="shrink-0" />
                  <span>Auto-Share Audio</span>
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {autoReplyState.voiceReplyAutoSend !== false
                    ? 'Auto-send unlocked / 1-tap notify'
                    : 'Notify & save in inbox only'}
                </div>
              </div>
              <span className="shrink-0 font-mono text-[10px] font-bold uppercase">
                {autoReplyState.voiceReplyAutoSend !== false ? 'AUTO' : 'NOTIFY'}
              </span>
            </button>
          </div>

          {/* Honest Android / WhatsApp Limitation Notice + Permissions CTA */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/8 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <p className="leading-snug">
                Android notifications only support silent background text replies. When Voice Auto-Reply is ON,{' '}
                {BRAND_NAME} generates real Gemini audio (.m4a) and auto-dispatches via Accessibility when unlocked
                (or posts a 1-tap <strong>Send AI Voice</strong> notification when locked).
              </p>
            </div>
            {(!autoReplyState.notificationAccessGranted ||
              !autoReplyState.directReplyAccessGranted ||
              !nativeState.floatingControlsAllowed) && (
              <button
                type="button"
                onClick={onOpenPermissions}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck size={13} /> Setup Permissions
              </button>
            )}
          </div>

          {actionFeedback && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-800 dark:text-cyan-200">
              <span className="truncate">{actionFeedback}</span>
              <button
                type="button"
                onClick={() => setActionFeedback(null)}
                className="text-[10px] font-mono uppercase opacity-75 hover:opacity-100 cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>

        {/* Navigation Tabs + Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 px-4 py-2.5 sm:px-5 shrink-0">
          <div className="inline-flex rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-black/40 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('messages')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap cursor-pointer ${
                activeTab === 'messages'
                  ? 'bg-white dark:bg-cyan-500/20 text-slate-900 dark:text-cyan-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <MessageSquare size={13} />
              <span>Incoming Messages ({incomingMessages.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('logs')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap cursor-pointer ${
                activeTab === 'logs'
                  ? 'bg-white dark:bg-cyan-500/20 text-slate-900 dark:text-cyan-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <History size={13} />
              <span>Delivery History ({autoReplyState.logs.length})</span>
            </button>
          </div>

          {activeTab === 'messages' ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex items-center">
                <Search size={13} className="pointer-events-none absolute left-2.5 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter sender or message…"
                  aria-label="Search captured WhatsApp messages"
                  className="h-9 w-44 sm:w-52 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] pl-8 pr-2.5 text-xs text-slate-900 dark:text-white outline-none focus:border-cyan-400"
                />
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/30 p-0.5 text-[11px]">
                {(
                  [
                    ['all', 'All'],
                    ['voice_ready', 'Voice Ready'],
                    ['sent', 'Sent'],
                  ] as [MessageFilter, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFilter(id)}
                    className={`min-h-[32px] rounded-md px-2.5 font-medium whitespace-nowrap cursor-pointer ${
                      filter === id
                        ? 'bg-cyan-500/20 text-cyan-800 dark:text-cyan-200'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {incomingMessages.length > 0 && (
                <button
                  type="button"
                  onClick={onClearIncomingMessages}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-700 dark:text-rose-300 whitespace-nowrap cursor-pointer"
                >
                  <Trash2 size={12} /> Clear
                </button>
              )}
            </div>
          ) : (
            autoReplyState.logs.length > 0 && (
              <button
                type="button"
                onClick={onClearAutoReplyLog}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-700 dark:text-rose-300 whitespace-nowrap cursor-pointer"
              >
                <Trash2 size={12} /> Clear Logs
              </button>
            )
          )}
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {activeTab === 'messages' ? (
            filteredMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 dark:border-white/15 bg-slate-50/70 dark:bg-white/[0.02] px-6 py-12 text-center">
                <MessageSquare size={28} className="text-slate-400 dark:text-slate-500 mb-3" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {incomingMessages.length === 0
                    ? 'No captured WhatsApp messages yet'
                    : 'No messages match this filter'}
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {incomingMessages.length === 0
                    ? `Keep Notification Access enabled so ${BRAND_NAME} captures real incoming WhatsApp messages here with AI voice playback, one-tap send, and direct WhatsApp launch.`
                    : 'Try clearing your search or switching back to the All filter.'}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenWhatsApp('com.whatsapp', '')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-xs font-medium text-emerald-800 dark:text-emerald-200 cursor-pointer"
                  >
                    <ExternalLink size={14} /> Open WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={onOpenPermissions}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-4 text-xs font-medium cursor-pointer"
                  >
                    <Power size={14} /> Check Access
                  </button>
                </div>
              </div>
            ) : (
              filteredMessages.map((item) => {
                const dur = formatDurationLabel(item.audioDurationMs);
                const isBusy = busyMessageId === item.id;
                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/85 dark:bg-white/[0.03] p-3.5 sm:p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {item.sender}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatAppName(item.pkg)}
                          {item.isGroup ? ' · Group' : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 tabular-nums text-[10px] font-mono">
                        {item.textStatus !== 'none' && (
                          <span className={`rounded-md border px-1.5 py-0.5 uppercase ${statusBadgeTone(item.textStatus)}`}>
                            Text: {item.textStatus}
                          </span>
                        )}
                        {item.voiceStatus !== 'none' && (
                          <span className={`rounded-md border px-1.5 py-0.5 uppercase ${statusBadgeTone(item.voiceStatus)}`}>
                            Voice: {item.voiceStatus}
                          </span>
                        )}
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatMessageTime(item.at)}
                        </span>
                      </div>
                    </div>

                    <p className="rounded-xl border border-slate-200/80 dark:border-white/5 bg-white dark:bg-black/30 px-3 py-2 text-xs sm:text-sm leading-relaxed text-slate-800 dark:text-slate-200 break-words">
                      {item.message}
                    </p>

                    {(item.textReply || item.voiceReplyText) && (
                      <div className="space-y-1.5 text-xs">
                        {item.textReply && (
                          <div className="text-emerald-700 dark:text-emerald-300">
                            <span className="font-mono text-[10px] uppercase mr-1.5">Text Reply:</span>
                            <span>{item.textReply}</span>
                          </div>
                        )}
                        {item.voiceReplyText && (
                          <div className="text-cyan-700 dark:text-cyan-300">
                            <span className="font-mono text-[10px] uppercase mr-1.5">
                              AI Voice ({item.voiceName || activeVoiceName}
                              {dur ? ` · ${dur}` : ''}):
                            </span>
                            <span>{item.voiceReplyText}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {item.note && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.note}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {item.audioFile ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handlePlayVoiceClip(item)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-3 text-xs font-medium text-cyan-800 dark:text-cyan-200 whitespace-nowrap cursor-pointer"
                          >
                            <Play size={13} />
                            <span>Play Voice{dur ? ` (${dur})` : ''}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSendPreparedVoice(item)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3 text-xs font-medium text-emerald-800 dark:text-emerald-200 whitespace-nowrap cursor-pointer"
                          >
                            <Send size={13} />
                            <span>Send AI Voice</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleGenerateVoiceNow(item)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-3 text-xs font-medium text-cyan-800 dark:text-cyan-200 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          <Sparkles size={13} />
                          <span>{isBusy ? 'Generating…' : `Generate ${activeVoiceName} Voice`}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenWhatsApp(item.pkg || 'com.whatsapp', item.sender)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                      >
                        <ExternalLink size={13} />
                        <span>Open in WhatsApp</span>
                      </button>
                    </div>
                  </article>
                );
              })
            )
          ) : autoReplyState.logs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/15 px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              No text or voice auto-reply events logged yet.
            </div>
          ) : (
            <div className="space-y-2">
              {autoReplyState.logs.map((entry) => (
                <article
                  key={entry.id}
                  className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/85 dark:bg-white/[0.03] px-3.5 py-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      {entry.sender}
                    </span>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums font-mono text-[10px]">
                      <span className={`rounded-md border px-1.5 py-0.5 uppercase ${statusBadgeTone(entry.status)}`}>
                        {entry.status}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatMessageTime(entry.at)}
                      </span>
                    </div>
                  </div>
                  {entry.incoming && (
                    <p className="text-slate-600 dark:text-slate-400 break-words">
                      In: {entry.incoming}
                    </p>
                  )}
                  {entry.reply && (
                    <p className="text-emerald-700 dark:text-emerald-300 break-words">
                      Out: {entry.reply}
                    </p>
                  )}
                  {entry.note && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{entry.note}</p>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
