import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  ExternalLink,
  History,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Package,
  PhoneCall,
  PhoneOff,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { LiveState } from '../../lib/audio';
import type {
  HostToolchainStatus,
  TerminalAiPlan,
  TerminalDownloadItem,
  TerminalEntry,
  TerminalInstallRecord,
} from './types';

interface TerminalPaneProps {
  projectName: string;
  cwd: string;
  entries: TerminalEntry[];
  commandHistory: string[];
  running: boolean;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onMinimize?: () => void;
  onRunCommand: (cmd: string) => void;
  onStopExecution: () => void;
  onClearTerminal: () => void;
  aiMode?: boolean;
  onToggleAiMode?: () => void;
  planning?: boolean;
  pendingPlan?: TerminalAiPlan | null;
  onApprovePlan?: (plan: TerminalAiPlan) => void;
  onCancelPlan?: () => void;
  downloads?: TerminalDownloadItem[];
  installHistory?: TerminalInstallRecord[];
  declaredTermuxPackages?: Array<{ name: string; version: string; note?: string }>;
  terminalMicActive?: boolean;
  voiceLevel?: number;
  voicePartial?: string;
  voiceSpeaking?: boolean;
  onToggleTerminalVoice?: () => void;
  callState?: LiveState;
  callSeconds?: number;
  onToggleVoiceCall?: () => void;
  onTriggerFileUpload?: (files: FileList) => void;
  hostEnv?: HostToolchainStatus | null;
  onExplainError?: (entry: TerminalEntry) => void;
  onLaunchTermux?: (command: string) => void;
  sessions?: Array<{ id: string; title: string; running?: boolean; planning?: boolean }>;
  activeSessionId?: string;
  onSelectSession?: (id: string) => void;
  onNewSession?: () => void;
  onCloseSession?: (id: string) => void;
}

type TerminalSubTab = 'shell' | 'history' | 'toolchains';

const WAVE_OFFSETS = [0.35, 0.55, 0.85, 0.6, 0.95, 0.7, 1.0, 0.8, 0.9, 0.65, 0.82, 0.5, 0.72, 0.4];

function formatDurationCompact(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const TerminalPane: React.FC<TerminalPaneProps> = ({
  projectName,
  cwd,
  entries,
  commandHistory,
  running,
  isMaximized,
  onToggleMaximize,
  onMinimize,
  onRunCommand,
  onStopExecution,
  onClearTerminal,
  aiMode = true,
  onToggleAiMode,
  planning = false,
  pendingPlan = null,
  onApprovePlan,
  onCancelPlan,
  downloads = [],
  installHistory = [],
  declaredTermuxPackages = [],
  terminalMicActive = false,
  voiceLevel = 0,
  voicePartial = '',
  voiceSpeaking = false,
  onToggleTerminalVoice,
  callState = 'disconnected',
  callSeconds = 0,
  onToggleVoiceCall,
  onTriggerFileUpload,
  hostEnv = null,
  onExplainError,
  onLaunchTermux,
  sessions = [],
  activeSessionId = '',
  onSelectSession,
  onNewSession,
  onCloseSession,
}) => {
  const [input, setInput] = useState('');
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const [subTab, setSubTab] = useState<TerminalSubTab>('shell');
  const [explainingId, setExplainingId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (subTab === 'shell') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [entries.length, pendingPlan, downloads.length, subTab]);

  const submitCommand = (cmd: string) => {
    const trimmed = cmd.trim();
    if (!trimmed) return;
    setInput('');
    setHistoryCursor(-1);
    setSubTab('shell');
    onRunCommand(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!commandHistory.length) return;
      const nextIdx =
        historyCursor === -1 ? commandHistory.length - 1 : Math.max(0, historyCursor - 1);
      setHistoryCursor(nextIdx);
      setInput(commandHistory[nextIdx] || '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyCursor === -1) return;
      const nextIdx = historyCursor + 1;
      if (nextIdx >= commandHistory.length) {
        setHistoryCursor(-1);
        setInput('');
      } else {
        setHistoryCursor(nextIdx);
        setInput(commandHistory[nextIdx] || '');
      }
    }
  };

  const slug =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'workspace';

  const activeDownloads = downloads.filter(
    (d) =>
      d.status === 'queued' ||
      d.status === 'verifying' ||
      d.status === 'downloading' ||
      d.status === 'installing',
  );

  const detectedRuntimes = useMemo(() => {
    if (!hostEnv?.tools) return [];
    const entries = Object.entries(hostEnv.tools) as Array<
      [string, { available: boolean; version: string }]
    >;
    return entries
      .filter(([, meta]) => meta.available)
      .map(([name, meta]) => `${name} ${meta.version.replace(/^[A-Za-z]+\s+/, '')}`);
  }, [hostEnv]);

  const callActive = callState === 'listening' || callState === 'speaking';
  const callConnecting = callState === 'connecting';

  return (
    <div className="cyber-glass-workstation flex h-full min-h-0 flex-col text-slate-100 font-mono">
      {/* Sleek Cyber TERMUX Header */}
      <div className="flex items-center justify-between gap-2 border-b border-cyan-500/25 bg-[#030711]/95 px-3 py-2 shrink-0 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-cyan-400/45 bg-cyan-500/15 text-cyan-300 shadow-[0_0_16px_rgba(34,211,238,0.22)] shrink-0">
            <Terminal size={15} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-xs sm:text-sm font-bold tracking-wider text-cyan-200 whitespace-nowrap">
                TERMUX
              </span>
              <span className="text-[10px] text-slate-400 truncate max-w-[140px]">
                ~/{slug}/{cwd}
              </span>
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              {detectedRuntimes.length > 0
                ? detectedRuntimes.slice(0, 4).join(' · ')
                : 'Workspace JS Worker · Native Android Termux Bridge'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleAiMode && (
            <button
              type="button"
              role="switch"
              aria-checked={aiMode}
              onClick={onToggleAiMode}
              title={aiMode ? 'AI Autonomous Mode Active' : 'Direct Shell Mode'}
              className="cyber-3d-btn inline-flex min-h-[36px] items-center gap-2 rounded-xl border border-cyan-500/35 bg-[#091224] px-2.5 text-[10px] font-semibold text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className={aiMode ? 'text-cyan-300' : 'text-slate-400'}>
                {aiMode ? 'AI Auto' : 'Shell'}
              </span>
              <span
                className={`cyber-switch-track border ${
                  aiMode
                    ? 'border-cyan-400/60 bg-cyan-500/30'
                    : 'border-white/20 bg-slate-800'
                }`}
              >
                <span
                  className="cyber-switch-thumb"
                  style={{
                    transform: aiMode ? 'translateX(18px)' : 'translateX(0px)',
                    backgroundColor: aiMode ? '#22d3ee' : '#94a3b8',
                  }}
                />
              </span>
            </button>
          )}

          {(running || planning) && (
            <button
              type="button"
              onClick={onStopExecution}
              className="cyber-3d-btn cyber-3d-rose-active inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-rose-500/60 bg-rose-500/20 px-2.5 text-[10px] font-bold text-rose-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Square size={10} />
              <span>Stop</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClearTerminal}
            title="Clear TERMUX"
            aria-label="Clear TERMUX"
            className="cyber-3d-btn inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-[#09101f] text-slate-300 hover:border-cyan-400/50 hover:text-white cursor-pointer shrink-0"
          >
            <Trash2 size={13} />
          </button>

          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore TERMUX' : 'Maximize TERMUX'}
              aria-label={isMaximized ? 'Restore TERMUX' : 'Maximize TERMUX'}
              className="cyber-3d-btn inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-[#09101f] text-slate-300 hover:border-cyan-400/50 hover:text-white cursor-pointer shrink-0"
            >
              {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}

          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title="Minimize TERMUX panel"
              className="cyber-3d-btn inline-flex min-h-[36px] items-center rounded-xl border border-white/15 bg-[#09101f] px-2.5 text-[10px] font-semibold text-slate-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {/* Multi-Session TERMUX Tab Bar + Segmented View Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#040914]/90 px-3 py-1.5 text-[10px] shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto min-w-0">
          {sessions.map((s) => {
            const isActive = s.id === activeSessionId;
            return (
              <div
                key={s.id}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 shrink-0 transition-colors ${
                  isActive
                    ? 'border-cyan-400/60 bg-cyan-500/18 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.18)]'
                    : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectSession?.(s.id)}
                  className="inline-flex items-center gap-1.5 cursor-pointer font-semibold whitespace-nowrap"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      s.running || s.planning
                        ? 'bg-amber-400'
                        : isActive
                          ? 'bg-cyan-400'
                          : 'bg-slate-600'
                    }`}
                  />
                  <span>{s.title}</span>
                </button>
                {sessions.length > 1 && onCloseSession && (
                  <button
                    type="button"
                    onClick={() => onCloseSession(s.id)}
                    aria-label={`Close ${s.title}`}
                    className="text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            );
          })}
          {onNewSession && (
            <button
              type="button"
              onClick={onNewSession}
              title="Open another TERMUX session"
              className="cyber-3d-btn inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-semibold text-cyan-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus size={10} />
              <span>New</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('shell')}
            className={`cyber-3d-btn inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'shell'
                ? 'cyber-3d-cyan-active border-cyan-400/60 bg-cyan-500/18 text-cyan-100'
                : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal size={10} />
            <span className="tabular-nums">Console ({entries.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`cyber-3d-btn inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'history'
                ? 'cyber-3d-cyan-active border-cyan-400/60 bg-cyan-500/18 text-cyan-100'
                : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
            }`}
          >
            <History size={10} />
            <span className="tabular-nums">History ({installHistory.length + downloads.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('toolchains')}
            className={`cyber-3d-btn inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'toolchains'
                ? 'cyber-3d-cyan-active border-cyan-400/60 bg-cyan-500/18 text-cyan-100'
                : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Package size={10} />
            <span className="tabular-nums">Toolchains ({declaredTermuxPackages.length})</span>
          </button>
        </div>
      </div>

      {/* Prominent Single 3D Animated AI Voice Hero Deck */}
      <div className="cyber-glass-card mx-2.5 mt-2 rounded-2xl border border-cyan-500/30 px-3 py-2.5 shrink-0">
        <div className="flex items-center justify-between gap-3">
          {/* ONE Hero 3D Animated AI Microphone */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {onToggleTerminalVoice && (
              <div className="cyber-mic-orb-shell shrink-0">
                <span
                  aria-hidden="true"
                  className={`cyber-mic-orb-ring ${terminalMicActive ? 'cyber-mic-orb-ring--active' : ''}`}
                />
                {terminalMicActive && <span aria-hidden="true" className="cyber-mic-ripple" />}
                <button
                  type="button"
                  onClick={onToggleTerminalVoice}
                  aria-label={terminalMicActive ? 'Stop AI Termux Voice Mic' : 'Activate 3D AI Termux Voice Mic'}
                  aria-pressed={terminalMicActive}
                  className={`cyber-mic-core-btn flex h-12 w-12 items-center justify-center rounded-full border cursor-pointer ${
                    terminalMicActive
                      ? 'cyber-mic-core-btn--listening border-rose-400/80 text-rose-100'
                      : 'border-cyan-400/70 text-cyan-200'
                  }`}
                >
                  {terminalMicActive ? <MicOff size={20} /> : <Mic size={20} />}
                </button>
              </div>
            )}

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-cyan-200 truncate">
                  {terminalMicActive
                    ? 'Listening (Listen-first) — Complete your instruction cleanly'
                    : planning
                      ? 'AI Understanding Intent...'
                      : running
                        ? 'Executing Real Command...'
                        : voiceSpeaking
                          ? 'AI Speaking Result...'
                          : 'AI Voice Command & Coding Control'}
                </span>
              </div>

              {/* Reactive GPU Compositor Waveform */}
              <div className="flex items-center gap-2">
                <div
                  aria-hidden="true"
                  className="flex h-4 items-end gap-0.5 shrink-0"
                >
                  {WAVE_OFFSETS.map((mult, idx) => {
                    const activeLevel = terminalMicActive
                      ? Math.max(0.22, Math.min(1, voiceLevel * 1.15 * mult + 0.15))
                      : planning || running || voiceSpeaking
                        ? 0.25 + ((idx % 4) + 1) * 0.15 * mult
                        : 0.18;
                    return (
                      <span
                        key={idx}
                        className={`cyber-wave-bar h-4 w-[2.5px] rounded-full ${
                          terminalMicActive
                            ? 'bg-rose-400'
                            : planning || voiceSpeaking
                              ? 'bg-violet-400'
                              : 'bg-cyan-400/65'
                        }`}
                        style={{ transform: `scaleY(${activeLevel.toFixed(2)})` }}
                      />
                    );
                  })}
                </div>
                <span className="text-[10px] text-slate-400 truncate">
                  {terminalMicActive
                    ? 'Sun raha hoon — apni poori baat bolein (waiting for complete phrase)...'
                    : voicePartial
                      ? `"${voicePartial}"`
                      : 'Tap Mic: "Termux mein Python aur Git install kar do"'}
                </span>
              </div>
            </div>
          </div>

          {/* Right Primary Pair: Two-Way AI Call + Android File Upload */}
          <div className="flex items-center gap-1.5 shrink-0">
            {onTriggerFileUpload && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,.zip,.html,.htm,.css,.js,.ts,.xml,.txt,.java,.kt,.py,.json,.sql"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      onTriggerFileUpload(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Upload UI Screenshot, ZIP Archive, XML or Code"
                  aria-label="Upload File or Image in TERMUX"
                  className="cyber-3d-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-blue-400/40 bg-blue-500/14 px-2.5 text-[10px] font-bold text-blue-100 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload size={14} />
                  <span className="hidden sm:inline">Upload</span>
                </button>
              </>
            )}

            {onToggleVoiceCall && (
              <button
                type="button"
                onClick={onToggleVoiceCall}
                aria-pressed={callActive || callConnecting}
                title={
                  callActive
                    ? 'End active live two-way AI call'
                    : callConnecting
                      ? 'Cancel connecting AI Voice Call'
                      : 'Start Two-Way AI Voice Call'
                }
                className={`cyber-3d-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-[10px] font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                  callActive
                    ? 'cyber-3d-emerald-active border-emerald-400/75 bg-emerald-500/22 text-emerald-100'
                    : callConnecting
                      ? 'cyber-3d-amber-active border-amber-400/70 bg-amber-500/20 text-amber-100'
                      : 'cyber-3d-cyan-active border-violet-400/50 bg-violet-500/18 text-violet-100'
                }`}
              >
                {callActive ? <PhoneOff size={14} /> : <PhoneCall size={14} />}
                <span className="tabular-nums">
                  {callActive
                    ? `LIVE ${formatDurationCompact(callSeconds)}`
                    : callConnecting
                      ? 'CONNECTING...'
                      : 'CALL AI'}
                </span>
              </button>
            )}
          </div>
        </div>

        {(planning || running) && (
          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-900/90">
            <div className="cyber-progress-indeterminate h-full w-1/2 rounded-full bg-gradient-to-r from-cyan-400 via-blue-500 to-violet-500" />
          </div>
        )}
      </div>

      {/* Live Downloads / Install Steps Progress Banner (Compositor scaleX) */}
      {activeDownloads.length > 0 && (
        <div className="mx-2.5 mt-1.5 rounded-xl border border-cyan-500/25 bg-[#071121] px-3 py-2 space-y-1.5 shrink-0">
          {activeDownloads.map((item) => (
            <div key={item.id} className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-cyan-200">
                <span className="truncate font-semibold">
                  {item.label} · {item.status} · {item.source}
                </span>
                <span className="tabular-nums">{Math.round(item.progress)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                <div
                  className="cyber-progress-bar-fill h-full w-full bg-gradient-to-r from-cyan-400 via-blue-400 to-emerald-400"
                  style={{
                    transform: `scaleX(${Math.max(0.04, Math.min(1, item.progress / 100))})`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pending Confirmation Plan Card */}
      {pendingPlan && (
        <div className="cyber-panel-enter cyber-glass-card mx-2.5 mt-2 rounded-2xl border border-cyan-400/50 p-3 text-xs space-y-2 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-cyan-300">
                <ShieldCheck size={13} />
                <span>AI Terminal Execution Plan</span>
                <span className="text-[10px] font-normal text-slate-400">
                  · {pendingPlan.packageManager.toUpperCase()} · {pendingPlan.riskLevel} risk
                </span>
              </div>
              <p className="mt-1 text-slate-100 leading-snug">{pendingPlan.understoodIntent}</p>
              {pendingPlan.explanation && (
                <p className="mt-0.5 text-[11px] text-slate-400">{pendingPlan.explanation}</p>
              )}
            </div>
            {onCancelPlan && (
              <button
                type="button"
                onClick={onCancelPlan}
                aria-label="Cancel Plan"
                className="cyber-3d-btn rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {pendingPlan.commands.length > 0 && (
            <div className="rounded-xl border border-cyan-500/20 bg-black/60 px-2.5 py-2 text-[11px] text-emerald-300 space-y-0.5">
              {pendingPlan.commands.map((cmdLine, i) => (
                <div key={`${cmdLine}-${i}`} className="truncate">
                  $ {cmdLine}
                </div>
              ))}
            </div>
          )}

          {pendingPlan.discovery?.items && pendingPlan.discovery.items.length > 0 && (
            <div className="rounded-xl border border-cyan-500/20 bg-black/45 p-2 space-y-1.5 max-h-36 overflow-y-auto">
              <div className="flex items-center justify-between text-[10px] text-cyan-300">
                <span>Verified source: {pendingPlan.discovery.trustedSource}</span>
                <span className="tabular-nums">{pendingPlan.discovery.items.length} found</span>
              </div>
              {pendingPlan.discovery.items.map((item) => (
                <div
                  key={item.name}
                  className="flex items-start justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100 truncate">
                      {item.name} <span className="text-cyan-300">{item.version}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 line-clamp-2">
                      {item.description || item.runtimeCompatibility}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      License: {item.license} · {item.runtimeCompatibility}
                    </div>
                  </div>
                  {pendingPlan.action === 'search' && (
                    <button
                      type="button"
                      onClick={() => submitCommand(item.installCommand)}
                      className="cyber-3d-btn cyber-3d-emerald-active shrink-0 rounded-lg border border-emerald-500/50 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-bold text-emerald-200 cursor-pointer whitespace-nowrap"
                    >
                      Install
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="text-[10px] text-cyan-300/80">
              Speak &ldquo;Haan install karo&rdquo; or &ldquo;Nahi&rdquo;, or tap a button:
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {onLaunchTermux && pendingPlan.packageManager === 'pkg' && pendingPlan.commands[0] && (
                <button
                  type="button"
                  onClick={() => onLaunchTermux(pendingPlan.commands[0])}
                  className="cyber-3d-btn inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-amber-500/45 bg-amber-500/15 px-3 text-[11px] font-semibold text-amber-200 cursor-pointer whitespace-nowrap"
                >
                  <ExternalLink size={11} />
                  <span>Run in Termux App</span>
                </button>
              )}
              {onCancelPlan && (
                <button
                  type="button"
                  onClick={onCancelPlan}
                  className="cyber-3d-btn min-h-[36px] rounded-xl border border-white/15 bg-white/5 px-3 text-[11px] text-slate-300 cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
              )}
              {onApprovePlan && pendingPlan.commands.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApprovePlan(pendingPlan)}
                  className="cyber-3d-btn cyber-3d-emerald-active inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-emerald-400/60 bg-emerald-500/22 px-3.5 text-[11px] font-bold text-emerald-100 cursor-pointer whitespace-nowrap"
                >
                  <Check size={12} />
                  <span>Confirm &amp; Execute</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {subTab === 'shell' ? (
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 text-xs leading-relaxed space-y-1.5">
          {entries.length === 0 ? (
            <div className="cyber-glass-card rounded-2xl border border-white/10 p-3.5 text-slate-300 space-y-2.5">
              <p className="text-slate-300 leading-relaxed">
                DARK MASK AI TERMUX ready. Tap the 3D Mic above to speak naturally in English, Hindi, or Bengali, or run commands below.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'python3 --version',
                  'install chart.js',
                  'install python',
                  'lint',
                ].map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => submitCommand(ex)}
                    className="cyber-3d-btn rounded-xl border border-cyan-500/35 bg-cyan-500/12 px-2.5 py-1.5 text-[10px] font-semibold text-cyan-200 cursor-pointer whitespace-nowrap"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            entries.map((entry) => (
              <div key={entry.id} className="space-y-1">
                <pre
                  className={`whitespace-pre-wrap break-words font-mono ${
                    entry.kind === 'input'
                      ? 'text-cyan-300 font-semibold'
                      : entry.kind === 'stderr'
                        ? 'text-rose-400'
                        : entry.kind === 'success'
                          ? 'text-emerald-400'
                          : entry.kind === 'info'
                            ? 'text-slate-400'
                            : 'text-slate-200'
                  }`}
                >
                  {entry.kind === 'input'
                    ? `${entry.cwd ? `/${entry.cwd}` : '~'} $ ${entry.text}`
                    : entry.text}
                </pre>
                {(typeof entry.exitCode === 'number' || entry.status === 'running') && entry.kind !== 'input' && (
                  <div className="flex items-center gap-2 text-[9px] font-mono tabular-nums text-slate-400">
                    <span
                      className={
                        entry.status === 'running'
                          ? 'text-amber-300'
                          : entry.exitCode === 0
                            ? 'text-emerald-400/85'
                            : 'text-rose-400/90'
                      }
                    >
                      {entry.status === 'running'
                        ? '[running...]'
                        : `[exit ${entry.exitCode}${typeof entry.durationMs === 'number' ? ` · ${entry.durationMs}ms` : ''}]`}
                    </span>
                  </div>
                )}
                {entry.kind === 'stderr' && onExplainError && (
                  <button
                    type="button"
                    disabled={explainingId === entry.id}
                    onClick={async () => {
                      setExplainingId(entry.id);
                      try {
                        await onExplainError(entry);
                      } finally {
                        setExplainingId(null);
                      }
                    }}
                    className="cyber-3d-btn cyber-3d-amber-active inline-flex items-center gap-1 rounded-xl border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[10px] font-semibold text-amber-200 cursor-pointer whitespace-nowrap"
                  >
                    <Sparkles size={10} />
                    <span>{explainingId === entry.id ? 'Diagnosing...' : 'AI Explain & Fix'}</span>
                  </button>
                )}
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>
      ) : subTab === 'history' ? (
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 text-xs space-y-3">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1.5">
              <Download size={11} />
              <span className="tabular-nums">Package Verifications ({downloads.length})</span>
            </div>
            {downloads.length === 0 ? (
              <p className="text-[11px] text-slate-500">No registry downloads triggered yet.</p>
            ) : (
              <div className="space-y-1.5">
                {downloads.map((d) => (
                  <div
                    key={d.id}
                    className="cyber-glass-card rounded-xl border border-white/10 px-3 py-2 text-[11px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100 truncate">{d.label}</span>
                      <span
                        className={`text-[10px] uppercase tabular-nums shrink-0 ${
                          d.status === 'failed'
                            ? 'text-rose-400'
                            : d.status === 'completed'
                              ? 'text-emerald-300'
                              : 'text-cyan-300'
                        }`}
                      >
                        {d.status} · {Math.round(d.progress)}%
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      Source: {d.source}
                      {typeof d.bytes === 'number' ? ` · ${d.bytes} bytes` : ''}
                      {d.destPath ? ` · Saved: ${d.destPath}` : ''}
                      {d.httpStatus ? ` · HTTP ${d.httpStatus}` : ''}
                    </div>
                    {d.errorMessage ? (
                      <div className="text-[10px] text-rose-400 truncate">{d.errorMessage}</div>
                    ) : d.detail ? (
                      <div className="text-[10px] text-cyan-300/80 truncate">{d.detail}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1.5">
              <History size={11} />
              <span className="tabular-nums">Execution History ({installHistory.length})</span>
            </div>
            {installHistory.length === 0 ? (
              <p className="text-[11px] text-slate-500">No package installations recorded yet.</p>
            ) : (
              <div className="space-y-1.5">
                {installHistory.map((rec) => (
                  <div
                    key={rec.id}
                    className="cyber-glass-card flex items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-100 truncate">
                        {rec.packageName} {rec.version ? `@${rec.version}` : ''}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate tabular-nums">
                        {rec.manager} · {rec.command} · {new Date(rec.at).toLocaleTimeString()}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-[10px] font-bold uppercase ${
                        rec.status === 'failed' ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {rec.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 text-xs space-y-3">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 flex items-start gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>
              Runtime transparency: Browser dev server executes supported CLIs directly in an isolated sandbox; Android APK dispatches real commands to <code className="text-amber-100">com.termux</code> when installed with <code className="text-amber-100">allow-external-apps=true</code>.
            </span>
          </div>

          {hostEnv?.tools && (
            <div className="cyber-glass-card rounded-xl border border-cyan-500/20 p-2.5 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-cyan-300 font-bold">
                Host Sandbox Runtimes ({hostEnv.platform}/{hostEnv.arch})
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[10px]">
                {(
                  Object.entries(hostEnv.tools) as Array<
                    [string, { available: boolean; version: string }]
                  >
                ).map(([tool, info]) => (
                  <div
                    key={tool}
                    className={`rounded-lg border px-2 py-1 truncate ${
                      info.available
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                        : 'border-white/10 bg-white/[0.03] text-slate-500'
                    }`}
                  >
                    {tool}: {info.available ? info.version : 'not installed'}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {['python', 'nodejs', 'git', 'php', 'openjdk-17', 'clang'].map((tool) => {
              const declared = declaredTermuxPackages.some((t) => t.name === tool);
              return (
                <button
                  key={tool}
                  type="button"
                  onClick={() => submitCommand(declared ? 'pkg ls' : `pkg install ${tool}`)}
                  className={`cyber-3d-btn min-h-[36px] rounded-xl border px-3 text-[11px] cursor-pointer whitespace-nowrap ${
                    declared
                      ? 'cyber-3d-emerald-active border-emerald-500/50 bg-emerald-500/18 text-emerald-200'
                      : 'border-white/15 bg-[#091224] text-slate-200'
                  }`}
                >
                  {declared ? `${tool} · Declared` : `+ pkg install ${tool}`}
                </button>
              );
            })}
          </div>

          {declaredTermuxPackages.length > 0 && (
            <div className="space-y-1.5">
              {declaredTermuxPackages.map((item) => (
                <div
                  key={item.name}
                  className="cyber-glass-card flex items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-emerald-300">{item.name}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {item.note || `pkg install ${item.name}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onLaunchTermux && (
                      <button
                        type="button"
                        onClick={() => onLaunchTermux(`pkg install -y ${item.name}`)}
                        className="cyber-3d-btn rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[10px] text-cyan-200 cursor-pointer whitespace-nowrap"
                      >
                        Run in Termux
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => submitCommand(`pkg uninstall ${item.name}`)}
                      className="cyber-3d-btn rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[10px] text-rose-200 cursor-pointer whitespace-nowrap"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Clean Command Input Footer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitCommand(input);
        }}
        className="flex items-center gap-2 border-t border-cyan-500/20 bg-[#030711] px-3 py-2 shrink-0"
      >
        <span className="text-xs font-bold text-cyan-400 shrink-0">{aiMode ? 'AI$' : '$'}</span>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Terminal command input"
          placeholder={
            aiMode
              ? 'Speak via mic or type goal / shell command...'
              : 'Enter shell command (ls, check, run, python3, gcc)...'
          }
          className="min-w-0 flex-1 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={!input.trim() || running || planning}
          className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-cyan-400/55 bg-cyan-500/20 px-3 text-[11px] font-bold text-cyan-100 hover:bg-cyan-500/30 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Play size={11} />
          <span>Run</span>
        </button>
      </form>
    </div>
  );
};
