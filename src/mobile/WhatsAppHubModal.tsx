import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Download,
  ExternalLink,
  History,
  MessageSquare,
  PauseCircle,
  PlayCircle,
  Power,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { BRAND_NAME, WhatsAppBrandIcon } from '../components/ChannelIcons';
import {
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
  onClearAutoReplyLog: () => void;
  onClearIncomingMessages: () => void;
  onOpenPermissions: () => void;
  onApproveDraft?: (incomingId: string, replyText: string) => void;
  onToggleChatPause?: (sender: string, paused: boolean) => void;
  onToggleChatDraft?: (sender: string, draftOnly: boolean) => void;
  onSendDailyDigest?: () => void;
  onExportBackup?: () => void;
}

type HubTab = 'messages' | 'logs';
type MessageFilter = 'all' | 'pending' | 'sent' | 'skipped';

function formatMessageTime(ts: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatAppName(pkg: string): string {
  return pkg === 'com.whatsapp.w4b' ? 'WA Business' : 'WhatsApp';
}

function normalizeContactKey(name: string): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function statusMetaColor(status: string): string {
  if (status === 'sent') return 'text-emerald-600 dark:text-emerald-300';
  if (status === 'prepared') return 'text-cyan-600 dark:text-cyan-300';
  if (status === 'pending') return 'text-amber-600 dark:text-amber-300';
  if (status === 'skipped') return 'text-slate-500 dark:text-slate-400';
  if (status === 'failed') return 'text-rose-600 dark:text-rose-300';
  return 'text-slate-500 dark:text-slate-400';
}

function ToggleSwitch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`cyber-switch-track shrink-0 border ${
        on
          ? 'bg-cyan-500 border-cyan-400'
          : 'bg-slate-300 dark:bg-white/15 border-slate-300 dark:border-white/15'
      }`}
    >
      <span
        className={`cyber-switch-thumb bg-white shadow-sm ${
          on ? 'translate-x-[18px]' : 'translate-x-0'
        }`}
      />
    </span>
  );
}

export function WhatsAppHubModal({
  isOpen,
  onClose,
  autoReplyState,
  nativeState,
  onConfigureAutoReply,
  onClearAutoReplyLog,
  onClearIncomingMessages,
  onOpenPermissions,
  onApproveDraft,
  onToggleChatPause,
  onToggleChatDraft,
  onSendDailyDigest,
  onExportBackup,
}: WhatsAppHubModalProps) {
  const bridge = getMobileBridge();
  const [activeTab, setActiveTab] = useState<HubTab>('messages');
  const [filter, setFilter] = useState<MessageFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);

  useEffect(() => {
    if (!actionFeedback) return;
    const timer = window.setTimeout(() => setActionFeedback(null), 2800);
    return () => window.clearTimeout(timer);
  }, [actionFeedback]);

  const incomingMessages = autoReplyState.incomingMessages ?? [];
  const aiMaxOn = Boolean(autoReplyState.aiMaxEnabled ?? autoReplyState.enabled);
  const overrides = autoReplyState.contactRules?.overrides ?? {};

  const filteredMessages = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return incomingMessages.filter((item) => {
      if (
        filter === 'pending' &&
        item.textStatus !== 'pending' &&
        item.textStatus !== 'prepared' &&
        item.textStatus !== 'failed' &&
        item.textStatus !== 'none'
      ) {
        return false;
      }
      if (filter === 'sent' && item.textStatus !== 'sent') {
        return false;
      }
      if (filter === 'skipped' && item.textStatus !== 'skipped' && item.textStatus !== 'failed') {
        return false;
      }
      if (!query) return true;
      return (
        item.sender.toLowerCase().includes(query) ||
        item.message.toLowerCase().includes(query) ||
        (item.textReply || '').toLowerCase().includes(query)
      );
    });
  }, [filter, incomingMessages, searchQuery]);

  if (!isOpen) return null;

  const triggerHaptic = () => {
    try {
      navigator.vibrate?.(10);
      bridge?.vibrateLight?.();
    } catch {
      /* ignore */
    }
  };

  const handleOpenWhatsApp = (pkg = 'com.whatsapp', sender = '') => {
    triggerHaptic();
    if (bridge?.openWhatsAppChat) {
      bridge.openWhatsAppChat(pkg, sender);
      setActionFeedback(sender ? `Opening WhatsApp for ${sender}.` : 'Opening WhatsApp.');
      return;
    }
    setActionFeedback('Direct WhatsApp launch runs inside the Android APK.');
  };

  const handleCatchUpBacklog = () => {
    triggerHaptic();
    if (bridge?.catchUpWhatsAppBacklog) {
      bridge.catchUpWhatsAppBacklog();
      setActionFeedback('Scanning unanswered WhatsApp notifications & retry queue…');
      return;
    }
    setActionFeedback('Missed message catch-up runs inside the Android APK.');
  };

  const handleReplyNow = (item: WhatsAppIncomingMessageItem) => {
    triggerHaptic();
    if (bridge?.replyToWhatsAppMessageNow) {
      setBusyMessageId(item.id);
      bridge.replyToWhatsAppMessageNow(
        item.id,
        item.sender,
        item.message,
        item.pkg || 'com.whatsapp',
      );
      setActionFeedback(`Generating instant reply for ${item.sender}…`);
      window.setTimeout(() => setBusyMessageId(null), 1400);
      return;
    }
    setActionFeedback('Instant reply generation runs inside the Android APK.');
  };

  const handleApproveDraft = (item: WhatsAppIncomingMessageItem) => {
    triggerHaptic();
    if (onApproveDraft) {
      onApproveDraft(item.id, item.textReply || '');
      setActionFeedback(`Sending approved reply to ${item.sender}…`);
      return;
    }
    if (bridge?.approveWhatsAppDraft) {
      bridge.approveWhatsAppDraft(item.id, item.textReply || '');
      setActionFeedback(`Sending approved reply to ${item.sender}…`);
      return;
    }
    setActionFeedback('1-tap Draft approval sends via WhatsApp inside the Android APK.');
  };

  const toneLabel =
    autoReplyState.personalityMode === 'mirror'
      ? 'Mood Mirror'
      : (autoReplyState.personalityMode || 'mirror').replace(/^\w/, (c) => c.toUpperCase());

  const ccOn = Boolean(autoReplyState.ccDraftModeEnabled);
  const analytics = autoReplyState.analytics;
  const retryCount = analytics?.retryQueueCount ?? autoReplyState.retryQueueCount ?? 0;

  return (
    <div className="fixed inset-0 z-[92] flex items-end sm:items-center justify-center bg-slate-900/65 dark:bg-black/80 p-2 sm:p-5 backdrop-blur-md">
      <section
        role="dialog"
        aria-modal="true"
        aria-label="WhatsApp AI Max Hub"
        className="cyber-modal-enter flex h-[92dvh] max-h-[92dvh] sm:h-auto sm:max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#070b14] text-slate-900 dark:text-slate-100 shadow-2xl"
      >
        {/* Header */}
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 px-4 py-3.5 sm:px-5 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300">
              <WhatsAppBrandIcon size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                AI Max WhatsApp Hub
              </h2>
              <p className="truncate text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                {ccOn ? `CC Draft-Only · ${toneLabel}` : aiMaxOn ? `Active · ${toneLabel}` : 'Off'}
                {analytics ? ` · ${analytics.todayReplied} today` : ''}
                {retryCount > 0 ? ` · ${retryCount} queued` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onSendDailyDigest && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  onSendDailyDigest();
                  setActionFeedback(
                    autoReplyState.dailyDigestText || 'Posted today’s AI Max summary notification.',
                  );
                }}
                aria-label="Daily Digest"
                className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-3 text-sm font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                <Bell size={15} />
                <span className="hidden md:inline">Digest</span>
              </button>
            )}
            {onExportBackup && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  onExportBackup();
                  setActionFeedback('Preparing AI Max logs & rules backup (.json)…');
                }}
                aria-label="Export Backup"
                className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-3 text-sm font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                <Download size={15} />
                <span className="hidden md:inline">Export</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenWhatsApp('com.whatsapp', '')}
              className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 text-sm font-medium text-amber-800 dark:text-amber-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ExternalLink size={15} />
              <span className="hidden sm:inline">WhatsApp</span>
            </button>
            <button
              type="button"
              aria-label="Close WhatsApp Hub"
              onClick={onClose}
              className="dm-press flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Master AI Max Control + Catch Up */}
        <div className="border-b border-slate-200 dark:border-white/10 bg-slate-50/75 dark:bg-white/[0.02] px-4 py-3.5 sm:px-5 space-y-3 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={!ccOn && aiMaxOn}
              onClick={() => {
                triggerHaptic();
                const nextAiMax = !(!ccOn && aiMaxOn);
                onConfigureAutoReply({
                  aiMaxEnabled: nextAiMax,
                  enabled: nextAiMax,
                  ...(nextAiMax ? { ccDraftModeEnabled: false } : {}),
                });
              }}
              className={`dm-press flex min-h-[54px] items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                !ccOn && aiMaxOn
                  ? 'border-cyan-500/50 bg-cyan-500/12 text-slate-900 dark:text-cyan-100'
                  : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Sparkles size={18} className={!ccOn && aiMaxOn ? 'text-cyan-500 shrink-0' : 'text-slate-400 shrink-0'} />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">AI Max</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {ccOn ? 'Yielded to CC Draft-Only' : aiMaxOn ? 'Unified engine · Duplicate & miss guard ON' : 'Paused / Off'}
                  </div>
                </div>
              </div>
              <ToggleSwitch on={!ccOn && aiMaxOn} />
            </button>

            <button
              type="button"
              onClick={handleCatchUpBacklog}
              className="dm-press flex min-h-[54px] items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-left text-slate-900 dark:text-amber-100 cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <RefreshCw size={18} className="text-amber-500 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">Catch Up Missed Messages</div>
                  <div className="text-xs text-slate-600 dark:text-amber-200/80 truncate">
                    Scan unread notifications &amp; process retry queue
                  </div>
                </div>
              </div>
              <Zap size={16} className="text-amber-500 shrink-0" />
            </button>
          </div>

          {(!autoReplyState.notificationAccessGranted ||
            !autoReplyState.directReplyAccessGranted ||
            !nativeState.keyConfigured) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/8 px-3.5 py-2.5 text-sm text-amber-900 dark:text-amber-200">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-500" />
                <p className="text-xs sm:text-sm leading-snug">
                  {!nativeState.keyConfigured
                    ? 'Add your Gemini API key in Settings so instant AI Max replies can generate.'
                    : 'Enable Notification & Accessibility access so no incoming or open-chat message is missed.'}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenPermissions}
                className="dm-press inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck size={14} /> Setup Permissions
              </button>
            </div>
          )}

          {actionFeedback && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/12 px-3.5 py-2 text-sm text-cyan-800 dark:text-cyan-100">
              <span className="truncate">{actionFeedback}</span>
              <button
                type="button"
                onClick={() => setActionFeedback(null)}
                className="text-xs font-medium opacity-80 hover:opacity-100 cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>

        {/* Navigation Tabs + Search / Filter */}
        <div className="flex flex-col gap-2.5 border-b border-slate-200 dark:border-white/10 px-4 py-3 sm:px-5 shrink-0">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-black/40 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('messages')}
              className={`dm-press inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium whitespace-nowrap cursor-pointer ${
                activeTab === 'messages'
                  ? 'bg-white dark:bg-cyan-500/20 text-slate-900 dark:text-cyan-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <MessageSquare size={15} />
              <span>Inbox &amp; Drafts</span>
              <span className="font-mono text-xs opacity-75 tabular-nums">({incomingMessages.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('logs')}
              className={`dm-press inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium whitespace-nowrap cursor-pointer ${
                activeTab === 'logs'
                  ? 'bg-white dark:bg-cyan-500/20 text-slate-900 dark:text-cyan-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <History size={15} />
              <span>Activity &amp; Skips</span>
              <span className="font-mono text-xs opacity-75 tabular-nums">({autoReplyState.logs.length})</span>
            </button>
          </div>

          {activeTab === 'messages' ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search sender or message…"
                  aria-label="Search captured WhatsApp messages"
                  className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] pl-9 pr-3 text-sm text-slate-900 dark:text-white outline-none focus:border-cyan-400"
                />
              </div>
              <div className="inline-flex rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/30 p-1 text-xs">
                {(
                  [
                    ['all', 'All'],
                    ['pending', 'Review'],
                    ['sent', 'Sent'],
                    ['skipped', 'Skipped/Err'],
                  ] as [MessageFilter, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFilter(id)}
                    className={`min-h-[34px] rounded-lg px-2.5 font-medium whitespace-nowrap cursor-pointer ${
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
                  className="dm-press inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-medium text-rose-700 dark:text-rose-300 whitespace-nowrap cursor-pointer"
                >
                  <Trash2 size={14} /> Clear
                </button>
              )}
            </div>
          ) : (
            autoReplyState.logs.length > 0 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClearAutoReplyLog}
                  className="dm-press inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-medium text-rose-700 dark:text-rose-300 whitespace-nowrap cursor-pointer"
                >
                  <Trash2 size={14} /> Clear Logs
                </button>
              </div>
            )
          )}
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {activeTab === 'messages' ? (
            filteredMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 dark:border-white/15 bg-slate-50/70 dark:bg-white/[0.02] px-6 py-12 text-center">
                <MessageSquare size={30} className="text-slate-400 dark:text-slate-500 mb-3" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {incomingMessages.length === 0
                    ? 'No captured WhatsApp messages yet'
                    : 'No messages match this filter'}
                </h3>
                <p className="mt-1.5 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  {incomingMessages.length === 0
                    ? `Keep AI Max enabled with Notification Access so ${BRAND_NAME} captures and auto-replies without missing messages.`
                    : 'Try clearing your search or switching back to All.'}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenWhatsApp('com.whatsapp', '')}
                    className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 text-sm font-medium text-amber-800 dark:text-amber-200 cursor-pointer"
                  >
                    <ExternalLink size={15} /> Open WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={onOpenPermissions}
                    className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-4 text-sm font-medium cursor-pointer"
                  >
                    <Power size={15} /> Check Access
                  </button>
                </div>
              </div>
            ) : (
              filteredMessages.map((item) => {
                const isBusy = busyMessageId === item.id;
                const ov = overrides[normalizeContactKey(item.sender)];
                const isChatPaused = Boolean(ov?.paused);
                const isDraftMode = Boolean(ov?.draftOnly);
                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/85 dark:bg-white/[0.03] p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {item.sender}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatAppName(item.pkg)}
                          {item.isGroup ? ' · Group' : ''}
                          {isChatPaused ? ' · Chat Paused' : ''}
                          {isDraftMode ? ' · Draft Only' : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 tabular-nums text-xs">
                        {item.textStatus !== 'none' && (
                          <span className={`font-medium capitalize ${statusMetaColor(item.textStatus)}`}>
                            {item.textStatus}
                          </span>
                        )}
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {formatMessageTime(item.at)}
                        </span>
                      </div>
                    </div>

                    <p className="rounded-xl border border-slate-200/80 dark:border-white/5 bg-white dark:bg-black/30 px-3.5 py-2.5 text-sm leading-relaxed text-slate-800 dark:text-slate-100 break-words">
                      {item.message}
                    </p>

                    {item.textReply && (
                      <div className="text-sm text-cyan-700 dark:text-cyan-300">
                        <span className="font-medium mr-1.5">AI Reply:</span>
                        <span>{item.textReply}</span>
                      </div>
                    )}

                    {item.note && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">{item.note}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {item.textStatus === 'prepared' && item.textReply && (
                        <button
                          type="button"
                          onClick={() => handleApproveDraft(item)}
                          className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3.5 text-sm font-semibold text-emerald-800 dark:text-emerald-200 whitespace-nowrap cursor-pointer"
                        >
                          <Check size={15} />
                          <span>Approve &amp; Send</span>
                        </button>
                      )}
                      {item.textStatus !== 'sent' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleReplyNow(item)}
                          className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-3.5 text-sm font-medium text-cyan-800 dark:text-cyan-200 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          <Sparkles size={15} />
                          <span>{isBusy ? 'Generating…' : item.textStatus === 'prepared' ? 'Regenerate' : 'Reply Now'}</span>
                        </button>
                      )}
                      {onToggleChatPause && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic();
                            onToggleChatPause(item.sender, !isChatPaused);
                            setActionFeedback(
                              !isChatPaused
                                ? `AI Max paused only for ${item.sender}.`
                                : `Resumed AI Max for ${item.sender}.`,
                            );
                          }}
                          className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                        >
                          {isChatPaused ? <PlayCircle size={14} /> : <PauseCircle size={14} />}
                          <span>{isChatPaused ? 'Resume Chat' : 'Pause Chat'}</span>
                        </button>
                      )}
                      {onToggleChatDraft && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic();
                            onToggleChatDraft(item.sender, !isDraftMode);
                            setActionFeedback(
                              !isDraftMode
                                ? `Draft Mode ON for ${item.sender} (1-tap approve before sending).`
                                : `Auto-send restored for ${item.sender}.`,
                            );
                          }}
                          className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                        >
                          <span>{isDraftMode ? 'Draft: ON' : 'Draft Mode'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenWhatsApp(item.pkg || 'com.whatsapp', item.sender)}
                        className="dm-press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-3.5 text-sm font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                      >
                        <ExternalLink size={15} />
                        <span>Open Chat</span>
                      </button>
                    </div>
                  </article>
                );
              })
            )
          ) : autoReplyState.logs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/15 px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No AI Max replies, retries, or skipped events logged yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {autoReplyState.logs.map((entry) => (
                <article
                  key={entry.id}
                  className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/85 dark:bg-white/[0.03] px-4 py-3 text-sm space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      {entry.sender}
                    </span>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums text-xs">
                      <span className={`font-medium capitalize ${statusMetaColor(entry.status)}`}>
                        {entry.status}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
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
                    <p className="text-cyan-700 dark:text-cyan-300 break-words">
                      Out: {entry.reply}
                    </p>
                  )}
                  {entry.note && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{entry.note}</p>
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
