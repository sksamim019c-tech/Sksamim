import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  History,
  KeyRound,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Package,
  PhoneCall,
  PhoneOff,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import type { LiveState } from '../../lib/audio';
import {
  autocompleteTerminalInput,
  formatTermuxPromptPath,
} from './termux/sessionManager';
import {
  TERMUX_API_TOOLS,
  inspectIntegrationCredential,
  verifyTextMatchesSha256Hex,
  type TermuxBridgeDiagnostics,
} from './termux/termuxApiBridge';
import type { PackagePreflightReport } from './termux/packageManager';
import type {
  HostToolchainStatus,
  SavedTerminalCommand,
  StudioProject,
  TerminalAiPlan,
  TerminalDownloadItem,
  TerminalEntry,
  TerminalInstallRecord,
} from './types';

interface TerminalPaneProps {
  project?: StudioProject;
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
  termuxDiagnostics?: TermuxBridgeDiagnostics | null;
  onRequestTermuxPermission?: () => Promise<{ granted: boolean }>;
  onInspectPackage?: (pkgName: string) => Promise<PackagePreflightReport | null>;
  onExplainError?: (entry: TerminalEntry) => void;
  onApplyErrorFix?: (entry: TerminalEntry) => void;
  onLaunchTermux?: (command: string) => void;
  savedCommands?: SavedTerminalCommand[];
  onSaveCommand?: (label: string, command: string) => void;
  onDeleteSavedCommand?: (id: string) => void;
  sessions?: Array<{ id: string; title: string; running?: boolean; planning?: boolean }>;
  activeSessionId?: string;
  onSelectSession?: (id: string) => void;
  onNewSession?: () => void;
  onCloseSession?: (id: string) => void;
}

type TerminalSubTab = 'shell' | 'history' | 'toolchains' | 'api';

const WAVE_OFFSETS = [0.35, 0.55, 0.85, 0.6, 0.95, 0.7, 1.0, 0.8, 0.9, 0.65, 0.82, 0.5, 0.72, 0.4];

function formatDurationCompact(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const TerminalPane: React.FC<TerminalPaneProps> = ({
  project,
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
  termuxDiagnostics = null,
  onRequestTermuxPermission,
  onInspectPackage,
  onExplainError,
  onApplyErrorFix,
  onLaunchTermux,
  savedCommands = [],
  onSaveCommand,
  onDeleteSavedCommand,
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
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [copiedSetupCmd, setCopiedSetupCmd] = useState(false);
  const [localSavedCommands, setLocalSavedCommands] = useState<SavedTerminalCommand[]>([
    { id: 'preset-test', label: 'Run tests', command: 'test', category: 'test' },
    { id: 'preset-py', label: 'Python version', command: 'python3 --version', category: 'runtime' },
    { id: 'preset-node', label: 'Node version', command: 'node -v', category: 'runtime' },
    { id: 'preset-git', label: 'Git status', command: 'git status', category: 'git' },
    { id: 'preset-ls', label: 'List files', command: 'ls -la', category: 'build' },
  ]);
  const [ctrlActive, setCtrlActive] = useState(false);
  const [altActive, setAltActive] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  // Toolchains search / pre-install inspect state
  const [pkgQuery, setPkgQuery] = useState('');
  const [pkgChecking, setPkgChecking] = useState(false);
  const [pkgReport, setPkgReport] = useState<PackagePreflightReport | null>(null);

  // Termux:API permission & generic SHA-256 Digest Inspector state
  const [permStatusText, setPermStatusText] = useState<string | null>(null);
  const [digestInput, setDigestInput] = useState('');
  const [verifyCandidate, setVerifyCandidate] = useState('');
  const [digestMatchResult, setDigestMatchResult] = useState<'idle' | 'match' | 'mismatch'>('idle');

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (subTab === 'shell') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [entries.length, pendingPlan, downloads.length, subTab]);

  const slug =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'workspace';

  const promptPath = useMemo(() => formatTermuxPromptPath(slug, cwd), [slug, cwd]);

  const submitCommand = (cmd: string) => {
    const trimmed = cmd.trim();
    if (!trimmed) return;
    setInput('');
    setHistoryCursor(-1);
    setSuggestions([]);
    setCtrlActive(false);
    setAltActive(false);
    setSubTab('shell');
    onRunCommand(trimmed);
  };

  const navigateHistory = (direction: 'up' | 'down') => {
    if (!commandHistory.length) return;
    if (direction === 'up') {
      const nextIdx =
        historyCursor === -1 ? commandHistory.length - 1 : Math.max(0, historyCursor - 1);
      setHistoryCursor(nextIdx);
      setInput(commandHistory[nextIdx] || '');
      return;
    }
    if (historyCursor === -1) return;
    const nextIdx = historyCursor + 1;
    if (nextIdx >= commandHistory.length) {
      setHistoryCursor(-1);
      setInput('');
    } else {
      setHistoryCursor(nextIdx);
      setInput(commandHistory[nextIdx] || '');
    }
  };

  const triggerAutocomplete = () => {
    if (!project) return;
    const res = autocompleteTerminalInput(input, project, cwd);
    setInput(res.completed);
    setSuggestions(res.suggestions);
    inputRef.current?.focus();
  };

  const applySuggestion = (sugg: string) => {
    const endsWithSpace = /\s$/.test(input);
    const parts = input.split(/\s+/);
    if (parts.length <= 1 && !endsWithSpace) {
      setInput(`${sugg.trim()} `);
    } else {
      const argPrefix = endsWithSpace ? '' : parts[parts.length - 1];
      const base = endsWithSpace ? input : input.slice(0, input.length - argPrefix.length);
      setInput(`${base}${sugg}`);
    }
    setSuggestions([]);
    inputRef.current?.focus();
  };

  const insertExtraToken = (token: string) => {
    setInput((prev) => `${prev}${token}`);
    setSuggestions([]);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.ctrlKey || ctrlActive) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      setCtrlActive(false);
      if (running || planning) {
        onStopExecution();
      } else {
        setInput('');
      }
      return;
    }
    if ((e.ctrlKey || ctrlActive) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setCtrlActive(false);
      onClearTerminal();
      return;
    }
    if ((e.ctrlKey || ctrlActive) && e.key.toLowerCase() === 'u') {
      e.preventDefault();
      setCtrlActive(false);
      setInput('');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      triggerAutocomplete();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      navigateHistory('up');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      navigateHistory('down');
    }
  };

  const activeDownloads = downloads.filter(
    (d) =>
      d.status === 'queued' ||
      d.status === 'verifying' ||
      d.status === 'downloading' ||
      d.status === 'installing',
  );

  const detectedRuntimes = useMemo(() => {
    if (!hostEnv?.tools) return [];
    const list = Object.entries(hostEnv.tools) as Array<
      [string, { available: boolean; version: string }]
    >;
    return list
      .filter(([, meta]) => meta.available)
      .map(([name, meta]) => `${name} ${meta.version.replace(/^[A-Za-z]+\s+/, '')}`);
  }, [hostEnv]);

  const digestReport = useMemo(
    () => (digestInput.trim() ? inspectIntegrationCredential(digestInput) : null),
    [digestInput],
  );

  const callActive = callState === 'listening' || callState === 'speaking';
  const callConnecting = callState === 'connecting';

  const effectiveSavedCommands = savedCommands.length > 0 ? savedCommands : localSavedCommands;
  const effectiveConnectionStatus =
    hostEnv?.hostMode === 'termux-host'
      ? 'connected'
      : termuxDiagnostics?.connectionStatus || 'unavailable';

  const handleSaveCurrentCommand = () => {
    const candidate = (input.trim() || commandHistory[commandHistory.length - 1] || '').trim();
    if (!candidate) return;
    const label = candidate.length > 22 ? `${candidate.slice(0, 20)}...` : candidate;
    if (onSaveCommand) {
      onSaveCommand(label, candidate);
      return;
    }
    setLocalSavedCommands((prev) => {
      if (prev.some((c) => c.command === candidate)) return prev;
      return [...prev, { id: `saved_${Date.now()}`, label, command: candidate, category: 'custom' }];
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#000000] text-slate-100 font-sans select-text">
      {/* Termux Title & Connection Status Bar */}
      <div className="flex items-center justify-between gap-3 border-b border-cyan-500/25 bg-[#05080e] px-3 py-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-cyan-400/50 bg-cyan-500/15 text-cyan-300 shrink-0">
            <Terminal size={15} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-sans text-xs sm:text-sm font-semibold text-cyan-100 whitespace-nowrap">
                Termux
              </span>
              <button
                type="button"
                onClick={() => setSubTab('api')}
                title="Open Termux setup wizard"
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium cursor-pointer shrink-0 ${
                  effectiveConnectionStatus === 'connected'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : effectiveConnectionStatus === 'needs-setup'
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                      : 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    effectiveConnectionStatus === 'connected'
                      ? 'bg-emerald-400'
                      : effectiveConnectionStatus === 'needs-setup'
                        ? 'bg-amber-400'
                        : 'bg-rose-400'
                  }`}
                />
                <span>
                  {effectiveConnectionStatus === 'connected'
                    ? 'Connected'
                    : effectiveConnectionStatus === 'needs-setup'
                      ? 'Setup needed'
                      : 'Not linked'}
                </span>
              </button>
              <span className="hidden sm:inline font-mono text-[11px] text-emerald-400 truncate max-w-[170px]">
                {promptPath}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {hostEnv?.hostMode === 'termux-host'
                ? 'Native Termux host shell'
                : termuxDiagnostics?.environment === 'android-apk'
                  ? `Android APK bridge · Termux ${termuxDiagnostics.termuxInstalled ? 'installed' : 'missing'}`
                  : detectedRuntimes.length > 0
                    ? detectedRuntimes.slice(0, 4).join(' · ')
                    : 'Linux shell + native Termux bridge'}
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
              title={aiMode ? 'AI Natural Command Mode Active' : 'Raw Linux Shell Mode'}
              className="cyber-3d-btn inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-[#09101d] px-2 text-[10px] font-semibold text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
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
              className="cyber-3d-btn cyber-3d-rose-active inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-500/60 bg-rose-500/20 px-2.5 text-[10px] font-bold text-rose-200 cursor-pointer whitespace-nowrap shrink-0"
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
            className="cyber-3d-btn inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-[#0a0f18] text-slate-300 hover:border-cyan-400/50 hover:text-white cursor-pointer shrink-0"
          >
            <Trash2 size={13} />
          </button>

          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore TERMUX' : 'Maximize TERMUX'}
              aria-label={isMaximized ? 'Restore TERMUX' : 'Maximize TERMUX'}
              className="cyber-3d-btn inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-[#0a0f18] text-slate-300 hover:border-cyan-400/50 hover:text-white cursor-pointer shrink-0"
            >
              {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}

          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title="Hide TERMUX panel"
              className="cyber-3d-btn inline-flex min-h-[34px] items-center rounded-lg border border-white/15 bg-[#0a0f18] px-2 text-[10px] font-semibold text-slate-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {/* Multi-Session Bash Tabs + Segmented Views */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-white/10 bg-[#04060a] px-2.5 py-1 text-[10px] shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto min-w-0">
          {sessions.map((s) => {
            const isActive = s.id === activeSessionId;
            return (
              <div
                key={s.id}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 shrink-0 transition-colors ${
                  isActive
                    ? 'border-cyan-400/65 bg-cyan-500/15 text-cyan-100'
                    : 'border-white/10 bg-[#0a0d14] text-slate-400 hover:text-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectSession?.(s.id);
                    setSubTab('shell');
                  }}
                  className="inline-flex items-center gap-1.5 cursor-pointer font-semibold whitespace-nowrap"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      s.running || s.planning
                        ? 'bg-amber-400'
                        : isActive
                          ? 'bg-emerald-400'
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
              className="cyber-3d-btn inline-flex items-center gap-1 rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 py-1 text-[10px] font-semibold text-cyan-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus size={10} />
              <span>New</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('shell')}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'shell'
                ? 'border-cyan-400/65 bg-cyan-500/18 text-cyan-100 font-semibold'
                : 'border-white/10 bg-[#0a0d14] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal size={10} />
            <span className="tabular-nums">Terminal ({entries.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('toolchains')}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'toolchains'
                ? 'border-cyan-400/65 bg-cyan-500/18 text-cyan-100 font-semibold'
                : 'border-white/10 bg-[#0a0d14] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Package size={10} />
            <span className="tabular-nums">Toolchains ({declaredTermuxPackages.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('api')}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'api'
                ? 'border-cyan-400/65 bg-cyan-500/18 text-cyan-100 font-semibold'
                : 'border-white/10 bg-[#0a0d14] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Cpu size={10} />
            <span>Setup &amp; API</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'history'
                ? 'border-cyan-400/65 bg-cyan-500/18 text-cyan-100 font-semibold'
                : 'border-white/10 bg-[#0a0d14] text-slate-400 hover:text-slate-200'
            }`}
          >
            <History size={10} />
            <span className="tabular-nums">History ({commandHistory.length})</span>
          </button>
        </div>
      </div>

      {/* Compact Single-Row Voice AI & Quick Tools Strip (Preserves terminal scrollback room) */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#05080d] px-2.5 py-1.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {onToggleTerminalVoice && (
            <div className="relative flex items-center justify-center shrink-0">
              <button
                type="button"
                onClick={onToggleTerminalVoice}
                aria-label={terminalMicActive ? 'Stop AI Termux Voice Mic' : 'Activate 3D AI Termux Voice Mic'}
                aria-pressed={terminalMicActive}
                className={`cyber-mic-core-btn flex h-9 w-9 items-center justify-center rounded-full border cursor-pointer ${
                  terminalMicActive
                    ? 'cyber-mic-core-btn--listening border-rose-400/80 text-rose-100'
                    : 'border-cyan-400/70 text-cyan-200'
                }`}
              >
                {terminalMicActive ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
            </div>
          )}

          <div className="flex h-3.5 items-end gap-0.5 shrink-0" aria-hidden="true">
            {WAVE_OFFSETS.map((mult, idx) => {
              const activeLevel = terminalMicActive
                ? Math.max(0.22, Math.min(1, voiceLevel * 1.15 * mult + 0.15))
                : planning || running || voiceSpeaking
                  ? 0.25 + ((idx % 4) + 1) * 0.15 * mult
                  : 0.16;
              return (
                <span
                  key={idx}
                  className={`cyber-wave-bar h-3.5 w-[2px] rounded-full ${
                    terminalMicActive
                      ? 'bg-rose-400'
                      : planning || voiceSpeaking
                        ? 'bg-violet-400'
                        : 'bg-cyan-400/60'
                  }`}
                  style={{ transform: `scaleY(${activeLevel.toFixed(2)})` }}
                />
              );
            })}
          </div>

          <span className="text-[11px] text-slate-300 truncate">
            {terminalMicActive
              ? 'Listening — speak full instruction in Hindi, English or Hinglish...'
              : planning
                ? 'AI checking environment & resolving official package...'
                : running
                  ? 'Executing in shell...'
                  : voiceSpeaking
                    ? 'AI speaking result...'
                    : voicePartial
                      ? `"${voicePartial}"`
                      : 'Voice AI Ready — e.g. "Python install karo" or type Linux commands'}
          </span>
        </div>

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
                title="Upload Screenshot, ZIP, Code or Android Layout"
                aria-label="Upload File or Image in TERMUX"
                className="cyber-3d-btn inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-blue-400/40 bg-blue-500/12 px-2 text-[10px] font-semibold text-blue-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Upload size={12} />
                <span className="hidden sm:inline">Upload</span>
              </button>
            </>
          )}

          {onToggleVoiceCall && (
            <button
              type="button"
              onClick={onToggleVoiceCall}
              aria-pressed={callActive || callConnecting}
              className={`cyber-3d-btn inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-[10px] font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                callActive
                  ? 'cyber-3d-emerald-active border-emerald-400/75 bg-emerald-500/20 text-emerald-100'
                  : callConnecting
                    ? 'cyber-3d-amber-active border-amber-400/70 bg-amber-500/18 text-amber-100'
                    : 'border-violet-400/50 bg-violet-500/15 text-violet-100'
              }`}
            >
              {callActive ? <PhoneOff size={12} /> : <PhoneCall size={12} />}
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

      {/* Real Download / Verification Progress Indicator (Compositor scaleX) */}
      {activeDownloads.length > 0 && (
        <div className="border-b border-cyan-500/25 bg-[#040912] px-3 py-1.5 space-y-1 shrink-0">
          {activeDownloads.map((item) => (
            <div key={item.id} className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-cyan-200">
                <span className="truncate font-semibold">
                  {item.label} · {item.status} · {item.source}
                </span>
                <span className="tabular-nums">{Math.round(item.progress)}%</span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-slate-900">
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

      {/* Pending Confirmation Plan Card with Pre-Install Check Details */}
      {pendingPlan && (
        <div className="cyber-panel-enter border-b border-cyan-400/45 bg-[#050b14] px-3 py-2.5 text-xs space-y-2 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-cyan-300">
                <ShieldCheck size={13} />
                <span>Pre-Execution Verification Plan</span>
                <span className="text-[10px] font-normal text-slate-400">
                  · {pendingPlan.packageManager.toUpperCase()} · {pendingPlan.riskLevel} risk
                </span>
              </div>
              <p className="mt-1 text-slate-100 leading-snug">{pendingPlan.understoodIntent}</p>
              {pendingPlan.explanation && (
                <p className="mt-0.5 text-[11px] text-slate-300">{pendingPlan.explanation}</p>
              )}
            </div>
            {onCancelPlan && (
              <button
                type="button"
                onClick={onCancelPlan}
                aria-label="Cancel Plan"
                className="rounded-lg border border-white/15 bg-white/5 p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {pendingPlan.preflightReports && pendingPlan.preflightReports.length > 0 && (
            <div className="rounded-lg border border-emerald-500/25 bg-black/70 p-2 space-y-1 text-[11px]">
              {pendingPlan.preflightReports.map((rep) => (
                <div key={`${rep.officialPkgName}-${rep.requestedName}`} className="space-y-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-emerald-300">
                      {rep.officialPkgName} <span className="text-cyan-300">{rep.version}</span>
                    </span>
                    <span
                      className={`text-[10px] font-semibold ${
                        rep.alreadyInstalled ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {rep.alreadyInstalled
                        ? `Already installed (${rep.installedVersion})`
                        : `Available via ${rep.repoSource}`}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {rep.description} · Deps:{' '}
                    {rep.dependencies.length ? rep.dependencies.slice(0, 4).join(', ') : 'none'} ·{' '}
                    {rep.compatibility}
                  </div>
                </div>
              ))}
            </div>
          )}

          {pendingPlan.commands.length > 0 && (
            <div className="rounded-lg border border-cyan-500/25 bg-black px-2.5 py-1.5 text-[11px] text-emerald-300 space-y-0.5">
              {pendingPlan.commands.map((cmdLine, i) => (
                <div key={`${cmdLine}-${i}`} className="truncate">
                  $ {cmdLine}
                </div>
              ))}
            </div>
          )}

          {pendingPlan.discovery?.items && pendingPlan.discovery.items.length > 0 && (
            <div className="rounded-lg border border-cyan-500/20 bg-black/80 p-2 space-y-1.5 max-h-32 overflow-y-auto">
              <div className="flex items-center justify-between text-[10px] text-cyan-300">
                <span>Repository: {pendingPlan.discovery.trustedSource}</span>
                <span className="tabular-nums">{pendingPlan.discovery.items.length} result(s)</span>
              </div>
              {pendingPlan.discovery.items.map((item) => (
                <div
                  key={item.name}
                  className="flex items-start justify-between gap-2 rounded border border-white/10 bg-[#06090f] px-2 py-1 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100 truncate">
                      {item.name} <span className="text-cyan-300">{item.version}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 line-clamp-2">
                      {item.description || item.runtimeCompatibility}
                    </div>
                  </div>
                  {pendingPlan.action === 'search' && (
                    <button
                      type="button"
                      onClick={() => submitCommand(item.installCommand)}
                      className="shrink-0 rounded border border-emerald-500/50 bg-emerald-500/20 px-2 py-1 text-[10px] font-bold text-emerald-200 cursor-pointer whitespace-nowrap"
                    >
                      Install
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] text-cyan-300/80">
              Speak &ldquo;Haan install karo&rdquo; / &ldquo;Nahi&rdquo; or tap:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {onLaunchTermux && pendingPlan.packageManager === 'pkg' && pendingPlan.commands[0] && (
                <button
                  type="button"
                  onClick={() => onLaunchTermux(pendingPlan.commands[0])}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 text-[11px] font-semibold text-amber-200 cursor-pointer whitespace-nowrap"
                >
                  <ExternalLink size={11} />
                  <span>Run in Termux App</span>
                </button>
              )}
              {onCancelPlan && (
                <button
                  type="button"
                  onClick={onCancelPlan}
                  className="min-h-[34px] rounded-lg border border-white/15 bg-white/5 px-2.5 text-[11px] text-slate-300 cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
              )}
              {onApprovePlan && pendingPlan.commands.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApprovePlan(pendingPlan)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-400/65 bg-emerald-500/25 px-3 text-[11px] font-bold text-emerald-100 cursor-pointer whitespace-nowrap"
                >
                  <Check size={12} />
                  <span>Confirm &amp; Execute</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Saved Runnable Command Strip */}
      {subTab === 'shell' && effectiveSavedCommands.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/10 bg-[#03060c] px-3 py-1.5 shrink-0">
          <span className="text-[10px] font-medium text-slate-400 shrink-0">Saved:</span>
          {effectiveSavedCommands.map((item) => (
            <div
              key={item.id}
              className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/25 bg-[#080f1c] px-2 py-1 text-[11px] shrink-0"
            >
              <button
                type="button"
                disabled={running || planning}
                onClick={() => submitCommand(item.command)}
                title={`Run ${item.command}`}
                className="inline-flex items-center gap-1 font-medium text-cyan-200 hover:text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <Play size={10} className="text-cyan-400 shrink-0" />
                <span>{item.label}</span>
              </button>
              {onDeleteSavedCommand && item.category === 'custom' && (
                <button
                  type="button"
                  onClick={() => onDeleteSavedCommand(item.id)}
                  aria-label={`Delete saved command ${item.label}`}
                  className="text-slate-500 hover:text-rose-400 cursor-pointer"
                >
                  <X size={10} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Main Content Area */}
      {subTab === 'shell' ? (
        <div
          onClick={() => inputRef.current?.focus()}
          className="flex-1 min-h-0 overflow-y-auto bg-[#000000] px-3 py-2.5 text-xs font-mono leading-relaxed space-y-1.5"
        >
          {entries.length === 0 ? (
            <div className="text-slate-300 space-y-2 py-1 font-sans">
              <div className="text-emerald-400 font-semibold">Termux ready</div>
              <div className="text-[11px] text-slate-400">
                Run real commands (<code className="font-mono text-cyan-300">ls</code>, <code className="font-mono text-cyan-300">test</code>, <code className="font-mono text-cyan-300">pkg search python</code>, <code className="font-mono text-cyan-300">termux-battery-status</code>) or tap a saved command above.
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1 font-mono">
                {['pwd', 'ls', 'test', 'pkg search python', 'python3 --version', 'help'].map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      submitCommand(ex);
                    }}
                    className="rounded-lg border border-white/15 bg-[#0a0f18] px-2.5 py-1 text-[10px] text-cyan-300 hover:border-cyan-400/50 cursor-pointer whitespace-nowrap"
                  >
                    $ {ex}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            entries.map((entry) => (
              <div key={entry.id} className="space-y-1">
                {entry.kind === 'input' ? (
                  <div className="whitespace-pre-wrap break-words font-mono">
                    <span className="text-emerald-400 font-semibold">
                      {formatTermuxPromptPath(slug, entry.cwd ?? cwd)}
                    </span>{' '}
                    <span className="text-cyan-400 font-bold">$</span>{' '}
                    <span className="text-white">{entry.text}</span>
                  </div>
                ) : (
                  <pre
                    className={`whitespace-pre-wrap break-words font-mono ${
                      entry.kind === 'stderr'
                        ? 'text-rose-400'
                        : entry.kind === 'success'
                          ? 'text-emerald-400'
                          : entry.kind === 'info'
                            ? 'text-cyan-300/90'
                            : 'text-slate-200'
                    }`}
                  >
                    {entry.text}
                  </pre>
                )}

                {(typeof entry.exitCode === 'number' || entry.status === 'running') && entry.kind !== 'input' && (
                  <div className="flex items-center gap-2 text-[10px] font-mono tabular-nums text-slate-500">
                    <span
                      className={
                        entry.status === 'running'
                          ? 'text-amber-300'
                          : entry.exitCode === 0
                            ? 'text-emerald-400/80'
                            : 'text-rose-400/90'
                      }
                    >
                      {entry.status === 'running'
                        ? '[running...]'
                        : `[exit ${entry.exitCode}${typeof entry.durationMs === 'number' ? ` · ${entry.durationMs}ms` : ''}]`}
                    </span>
                  </div>
                )}

                {entry.kind === 'stderr' && (onExplainError || onApplyErrorFix) && (
                  <div className="flex flex-wrap items-center gap-1.5 font-sans">
                    {onExplainError && (
                      <button
                        type="button"
                        disabled={explainingId === entry.id}
                        onClick={async (e) => {
                          e.stopPropagation();
                          setExplainingId(entry.id);
                          try {
                            await onExplainError(entry);
                          } finally {
                            setExplainingId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 cursor-pointer whitespace-nowrap"
                      >
                        <Sparkles size={11} />
                        <span>{explainingId === entry.id ? 'Diagnosing...' : 'Diagnose error'}</span>
                      </button>
                    )}
                    {onApplyErrorFix && (
                      <button
                        type="button"
                        disabled={fixingId === entry.id}
                        onClick={async (e) => {
                          e.stopPropagation();
                          setFixingId(entry.id);
                          try {
                            await onApplyErrorFix(entry);
                          } finally {
                            setFixingId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/50 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 cursor-pointer whitespace-nowrap"
                      >
                        <Wrench size={11} />
                        <span>{fixingId === entry.id ? 'Applying...' : 'Apply fix'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>
      ) : subTab === 'api' ? (
        <div className="flex-1 min-h-0 overflow-y-auto bg-[#030508] p-3 text-xs space-y-3">
          {/* Interactive Termux Setup Wizard */}
          <div className="rounded-2xl border border-cyan-500/30 bg-[#070b12] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-cyan-200 flex items-center gap-2">
                <Cpu size={14} className="text-cyan-400" />
                <span>Termux bridge setup wizard</span>
              </div>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  effectiveConnectionStatus === 'connected'
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                    : effectiveConnectionStatus === 'needs-setup'
                      ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                      : 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                }`}
              >
                {effectiveConnectionStatus === 'connected'
                  ? 'Connected'
                  : effectiveConnectionStatus === 'needs-setup'
                    ? 'Needs setup'
                    : 'Not installed'}
              </span>
            </div>

            <div className="space-y-2 text-[11px]">
              {/* Step 1 */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/70 px-3 py-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-100">1. Install Termux app</div>
                  <div className="text-[10px] text-slate-400">
                    Package <code className="font-mono text-cyan-300">com.termux</code> ({termuxDiagnostics?.termuxVersion || 'not detected'})
                  </div>
                </div>
                <span
                  className={`shrink-0 text-[10px] font-semibold ${
                    termuxDiagnostics?.termuxInstalled ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {termuxDiagnostics?.termuxInstalled ? 'Ready' : 'Missing'}
                </span>
              </div>

              {/* Step 2 */}
              <div className="rounded-xl border border-white/10 bg-black/70 px-3 py-2 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-100">2. Enable external app commands</div>
                    <div className="text-[10px] text-slate-400">
                      Set <code className="font-mono text-cyan-300">allow-external-apps = true</code> inside Termux
                    </div>
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-semibold ${
                      termuxDiagnostics?.allowExternalAppsStatus === 'configured'
                        ? 'text-emerald-400'
                        : termuxDiagnostics?.allowExternalAppsStatus === 'blocked'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {termuxDiagnostics?.allowExternalAppsStatus === 'configured'
                      ? 'Verified'
                      : termuxDiagnostics?.allowExternalAppsStatus === 'blocked'
                        ? 'Blocked'
                        : 'Check needed'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#05080d] px-2.5 py-1.5">
                  <code className="font-mono text-[10px] text-emerald-300 truncate">
                    mkdir -p ~/.termux && echo &quot;allow-external-apps = true&quot; &gt;&gt; ~/.termux/termux.properties && termux-reload-settings
                  </code>
                  <button
                    type="button"
                    onClick={async () => {
                      const cmd = 'mkdir -p ~/.termux && echo "allow-external-apps = true" >> ~/.termux/termux.properties && termux-reload-settings';
                      try {
                        await navigator.clipboard.writeText(cmd);
                        setCopiedSetupCmd(true);
                        setTimeout(() => setCopiedSetupCmd(false), 1600);
                      } catch {
                        /* ignore */
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-[10px] font-medium text-cyan-200 shrink-0 cursor-pointer"
                  >
                    <Copy size={10} />
                    <span>{copiedSetupCmd ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              {/* Step 3 */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/70 px-3 py-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-100">3. Grant RUN_COMMAND permission</div>
                  <div className="text-[10px] text-slate-400">
                    Allows DARK MASK AI to run real shell scripts in Android Termux
                  </div>
                </div>
                {onRequestTermuxPermission && !termuxDiagnostics?.runCommandPermissionGranted ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await onRequestTermuxPermission();
                      setPermStatusText(
                        res.granted
                          ? 'RUN_COMMAND permission granted cleanly.'
                          : 'Grant "Run commands in Termux environment" in Android App Settings.',
                      );
                    }}
                    className="rounded-lg border border-cyan-400/55 bg-cyan-500/20 px-2.5 py-1 text-[10px] font-semibold text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Grant permission
                  </button>
                ) : (
                  <span
                    className={`shrink-0 text-[10px] font-semibold ${
                      termuxDiagnostics?.runCommandPermissionGranted ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {termuxDiagnostics?.runCommandPermissionGranted ? 'Granted' : 'Pending'}
                  </span>
                )}
              </div>
            </div>

            {permStatusText && (
              <div className="text-[11px] text-cyan-300">{permStatusText}</div>
            )}

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-xl border border-white/10 bg-black/60 px-2.5 py-1.5">
                <span className="text-slate-400">Termux:API:</span>{' '}
                <span className={termuxDiagnostics?.termuxApiInstalled ? 'text-emerald-300' : 'text-amber-300'}>
                  {termuxDiagnostics?.termuxApiInstalled ? `Installed (${termuxDiagnostics.termuxApiVersion})` : 'Optional'}
                </span>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/60 px-2.5 py-1.5">
                <span className="text-slate-400">Arch / OS:</span>{' '}
                <span className="text-cyan-200 font-mono text-[10px]">
                  {termuxDiagnostics?.androidRelease || hostEnv?.platform || 'browser'}
                </span>
              </div>
            </div>
          </div>

          {/* Clickable Termux:API Hardware Commands */}
          <div className="rounded-xl border border-white/10 bg-[#070b12] p-3 space-y-2">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
              Supported Termux:API Commands (Android Device)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {TERMUX_API_TOOLS.map((tool) => (
                <button
                  key={tool.command}
                  type="button"
                  onClick={() =>
                    submitCommand(
                      tool.exampleArgs.length
                        ? `${tool.command} ${tool.exampleArgs.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`
                        : tool.command,
                    )
                  }
                  className="text-left rounded-lg border border-cyan-500/25 bg-black/75 px-2.5 py-2 hover:border-cyan-400/60 cursor-pointer"
                >
                  <div className="text-[11px] font-bold text-cyan-300">{tool.command}</div>
                  <div className="text-[10px] text-slate-400 truncate">{tool.purpose}</div>
                </button>
              ))}
            </div>
          </div>

          {/* SHA-256 Digest & Credential Format Inspector (No hardcoded secrets) */}
          <div className="rounded-xl border border-white/10 bg-[#070b12] p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-300">
              <KeyRound size={13} />
              <span>Integration Token / SHA-256 Digest Inspector</span>
            </div>
            <p className="text-[10px] text-slate-400 leading-relaxed">
              Paste a credential or 64-character hex fingerprint below to inspect its format and verify SHA-256 digests locally without storing secrets.
            </p>
            <input
              type="text"
              value={digestInput}
              onChange={(e) => {
                setDigestInput(e.target.value);
                setDigestMatchResult('idle');
              }}
              placeholder="Paste SHA-256 hex digest (64 chars) or token to inspect..."
              aria-label="SHA-256 digest or token input"
              className="w-full rounded-lg border border-white/15 bg-black px-2.5 py-1.5 text-[11px] text-slate-100 outline-none focus:border-cyan-400/60"
            />
            {digestReport && (
              <div className="rounded-lg border border-cyan-500/25 bg-black/80 p-2 text-[10px] space-y-1">
                <div className="font-bold text-cyan-200">
                  Type: {digestReport.kind} ({digestReport.bitLength} bits)
                </div>
                <div className="text-slate-200">{digestReport.summary}</div>
                <div className="text-slate-400">{digestReport.guidance}</div>

                {digestReport.isValidSha256Format && (
                  <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
                    <input
                      type="text"
                      value={verifyCandidate}
                      onChange={(e) => {
                        setVerifyCandidate(e.target.value);
                        setDigestMatchResult('idle');
                      }}
                      placeholder="Enter text/token to verify against SHA-256..."
                      className="min-w-0 flex-1 rounded border border-white/15 bg-[#090d14] px-2 py-1 text-[10px] text-slate-100 outline-none"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await verifyTextMatchesSha256Hex(verifyCandidate, digestInput);
                        setDigestMatchResult(ok ? 'match' : 'mismatch');
                      }}
                      className="rounded border border-cyan-400/50 bg-cyan-500/15 px-2 py-1 text-[10px] font-semibold text-cyan-200 cursor-pointer whitespace-nowrap"
                    >
                      Verify SHA-256
                    </button>
                    {digestMatchResult !== 'idle' && (
                      <span
                        className={
                          digestMatchResult === 'match'
                            ? 'text-emerald-400 font-bold'
                            : 'text-rose-400 font-bold'
                        }
                      >
                        {digestMatchResult === 'match' ? 'SHA-256 MATCH' : 'NO MATCH'}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : subTab === 'history' ? (
        <div className="flex-1 min-h-0 overflow-y-auto bg-[#030508] p-3 text-xs space-y-3">
          {/* Clickable Command History */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-300 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <History size={12} className="text-cyan-400" />
                <span>Command history ({commandHistory.length})</span>
              </span>
              <span className="text-[10px] text-slate-500">Tap any command to run again</span>
            </div>
            {commandHistory.length === 0 ? (
              <p className="text-[11px] text-slate-500">No commands executed yet.</p>
            ) : (
              <div className="space-y-1.5">
                {[...commandHistory].reverse().slice(0, 30).map((cmdText, idx) => (
                  <div
                    key={`${cmdText}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#070b12] px-3 py-2 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => submitCommand(cmdText)}
                      className="min-w-0 flex-1 text-left font-mono text-cyan-200 hover:text-white truncate cursor-pointer"
                    >
                      $ {cmdText}
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setInput(cmdText);
                          setSubTab('shell');
                          inputRef.current?.focus();
                        }}
                        className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300 hover:text-white cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => submitCommand(cmdText)}
                        className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-200 cursor-pointer"
                      >
                        <Play size={10} />
                        <span>Run</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="text-[11px] font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
              <Download size={12} className="text-cyan-400" />
              <span className="tabular-nums">Package verifications ({downloads.length})</span>
            </div>
            {downloads.length === 0 ? (
              <p className="text-[11px] text-slate-500">No registry downloads triggered yet.</p>
            ) : (
              <div className="space-y-1.5">
                {downloads.map((d) => (
                  <div
                    key={d.id}
                    className="rounded-lg border border-white/10 bg-[#070b12] px-3 py-2 text-[11px] space-y-0.5"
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
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#070b12] px-3 py-2 text-[11px]"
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
        <div className="flex-1 min-h-0 overflow-y-auto bg-[#030508] px-3 py-2.5 text-xs space-y-3">
          {/* Interactive Pre-Install Package Check & Official Termux Search */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const clean = pkgQuery.trim();
              if (!clean) return;
              if (onInspectPackage) {
                setPkgChecking(true);
                try {
                  const res = await onInspectPackage(clean);
                  setPkgReport(res);
                } finally {
                  setPkgChecking(false);
                }
              } else {
                submitCommand(`pkg search ${clean}`);
              }
            }}
            className="flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-black p-1.5"
          >
            <Search size={13} className="text-cyan-400 ml-1 shrink-0" />
            <input
              type="text"
              value={pkgQuery}
              onChange={(e) => setPkgQuery(e.target.value)}
              placeholder="Check package before install (e.g. python, node.js, git, ssh)..."
              className="min-w-0 flex-1 bg-transparent text-[11px] text-slate-100 outline-none placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={!pkgQuery.trim() || pkgChecking}
              className="rounded border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-1 text-[10px] font-bold text-cyan-200 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              {pkgChecking ? 'Checking...' : 'Pre-Check'}
            </button>
          </form>

          {pkgReport && (
            <div className="rounded-lg border border-emerald-500/30 bg-[#060b12] p-2.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-emerald-300">
                  {pkgReport.officialPkgName} ({pkgReport.version})
                </span>
                <span className={pkgReport.alreadyInstalled ? 'text-emerald-400' : 'text-amber-300'}>
                  {pkgReport.alreadyInstalled ? `Installed: ${pkgReport.installedVersion}` : pkgReport.repoSource}
                </span>
              </div>
              <div className="text-[10px] text-slate-300">{pkgReport.explanation}</div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[10px] text-slate-400 truncate">
                  Verify: <code>{pkgReport.verifyCommand}</code>
                </span>
                <button
                  type="button"
                  onClick={() => submitCommand(pkgReport.installCommand)}
                  className="rounded border border-emerald-400/55 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-bold text-emerald-100 cursor-pointer whitespace-nowrap"
                >
                  Run {pkgReport.installCommand}
                </button>
              </div>
            </div>
          )}

          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200 flex items-start gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>
              Runtime transparency: Browser dev server runs real host CLIs in an isolated sandbox; Android APK dispatches real commands to <code className="text-amber-100">com.termux</code> when installed with <code className="text-amber-100">allow-external-apps=true</code>.
            </span>
          </div>

          {hostEnv?.tools && (
            <div className="rounded-lg border border-cyan-500/20 bg-[#070b12] p-2.5 space-y-1.5">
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
                    className={`rounded border px-2 py-1 truncate ${
                      info.available
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                        : 'border-white/10 bg-black/60 text-slate-500'
                    }`}
                  >
                    {tool}: {info.available ? info.version : 'not installed'}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {['python', 'nodejs', 'git', 'php', 'openjdk-17', 'clang', 'openssh', 'termux-api'].map((tool) => {
              const declared = declaredTermuxPackages.some((t) => t.name === tool);
              return (
                <button
                  key={tool}
                  type="button"
                  onClick={() => submitCommand(declared ? 'pkg ls' : `pkg install ${tool}`)}
                  className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] cursor-pointer whitespace-nowrap ${
                    declared
                      ? 'border-emerald-500/50 bg-emerald-500/18 text-emerald-200'
                      : 'border-white/15 bg-[#09101c] text-slate-200 hover:border-cyan-400/40'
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
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#070b12] px-3 py-2 text-[11px]"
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
                        className="rounded border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[10px] text-cyan-200 cursor-pointer whitespace-nowrap"
                      >
                        Run in Termux
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => submitCommand(`pkg uninstall ${item.name}`)}
                      className="rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[10px] text-rose-200 cursor-pointer whitespace-nowrap"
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

      {/* Inline Tab Autocomplete Chips */}
      {suggestions.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto border-t border-cyan-500/20 bg-[#04080f] px-2.5 py-1 text-[10px] shrink-0">
          <span className="text-slate-500 shrink-0">TAB:</span>
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => applySuggestion(s)}
              className="rounded border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-cyan-200 hover:bg-cyan-500/20 cursor-pointer whitespace-nowrap"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Authentic Termux Extra-Keys Bar */}
      <div className="flex items-center gap-1 overflow-x-auto border-t border-white/10 bg-[#080b10] px-2 py-1 text-[10px] shrink-0">
        <button
          type="button"
          onClick={() => {
            setSuggestions([]);
            setCtrlActive(false);
            setAltActive(false);
            if (pendingPlan && onCancelPlan) onCancelPlan();
            inputRef.current?.focus();
          }}
          className="rounded border border-white/15 bg-[#0e131b] px-2 py-1 font-bold text-slate-300 hover:border-cyan-400/50 cursor-pointer shrink-0"
        >
          ESC
        </button>
        <button
          type="button"
          onClick={triggerAutocomplete}
          className="rounded border border-cyan-500/35 bg-cyan-500/10 px-2 py-1 font-bold text-cyan-200 hover:bg-cyan-500/20 cursor-pointer shrink-0"
        >
          TAB
        </button>
        <button
          type="button"
          onClick={() => {
            if (ctrlActive && (running || planning)) {
              setCtrlActive(false);
              onStopExecution();
              return;
            }
            setCtrlActive((v) => !v);
            inputRef.current?.focus();
          }}
          className={`rounded border px-2 py-1 font-bold cursor-pointer shrink-0 ${
            ctrlActive
              ? 'border-cyan-400 bg-cyan-500/30 text-cyan-100'
              : 'border-white/15 bg-[#0e131b] text-slate-300'
          }`}
        >
          CTRL
        </button>
        {ctrlActive && (
          <button
            type="button"
            onClick={() => {
              setCtrlActive(false);
              if (running || planning) onStopExecution();
              else setInput('');
              inputRef.current?.focus();
            }}
            className="rounded border border-rose-500/50 bg-rose-500/20 px-2 py-1 font-bold text-rose-200 cursor-pointer shrink-0"
          >
            ^C
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setAltActive((v) => !v);
            inputRef.current?.focus();
          }}
          className={`rounded border px-2 py-1 font-bold cursor-pointer shrink-0 ${
            altActive
              ? 'border-violet-400 bg-violet-500/30 text-violet-100'
              : 'border-white/15 bg-[#0e131b] text-slate-300'
          }`}
        >
          ALT
        </button>
        {['/', '-', '|', '~'].map((ch) => (
          <button
            key={ch}
            type="button"
            onClick={() => insertExtraToken(ch)}
            className="rounded border border-white/15 bg-[#0e131b] px-2.5 py-1 font-bold text-slate-200 hover:border-cyan-400/50 cursor-pointer shrink-0"
          >
            {ch}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            navigateHistory('up');
            inputRef.current?.focus();
          }}
          aria-label="Previous command"
          className="rounded border border-white/15 bg-[#0e131b] px-2 py-1 font-bold text-slate-200 hover:border-cyan-400/50 cursor-pointer shrink-0"
        >
          ↑
        </button>
        <button
          type="button"
          onClick={() => {
            navigateHistory('down');
            inputRef.current?.focus();
          }}
          aria-label="Next command"
          className="rounded border border-white/15 bg-[#0e131b] px-2 py-1 font-bold text-slate-200 hover:border-cyan-400/50 cursor-pointer shrink-0"
        >
          ↓
        </button>
      </div>

      {/* Pure-Black Termux Command Prompt Footer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitCommand(input);
        }}
        className="flex items-center gap-2 border-t border-cyan-500/20 bg-[#000000] px-3 py-2 shrink-0"
      >
        <span className="font-mono text-xs font-bold text-emerald-400 shrink-0">
          {aiMode ? 'AI$' : '$'}
        </span>
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (suggestions.length) setSuggestions([]);
          }}
          onKeyDown={handleKeyDown}
          aria-label="Terminal command input"
          placeholder={
            aiMode
              ? 'Type shell command or ask AI...'
              : 'Enter Linux command (ls, test, python3, git)...'
          }
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-white outline-none placeholder:text-slate-500"
        />
        <button
          type="button"
          onClick={handleSaveCurrentCommand}
          disabled={!input.trim() && commandHistory.length === 0}
          title="Save command button"
          aria-label="Save command"
          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-[#0a0f18] px-2 text-[11px] font-medium text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
        >
          <BookmarkPlus size={12} />
          <span className="hidden sm:inline">Save</span>
        </button>
        <button
          type="submit"
          disabled={!input.trim() || running || planning}
          className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-cyan-400/55 bg-cyan-500/20 px-3 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/30 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Play size={11} />
          <span>Run</span>
        </button>
      </form>
    </div>
  );
};
