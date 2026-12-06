import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Download,
  ExternalLink,
  History,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Package,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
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
  onToggleTerminalVoice?: () => void;
  onExplainError?: (entry: TerminalEntry) => void;
  onLaunchTermux?: (command: string) => void;
  sessions?: Array<{ id: string; title: string; running?: boolean; planning?: boolean }>;
  activeSessionId?: string;
  onSelectSession?: (id: string) => void;
  onNewSession?: () => void;
  onCloseSession?: (id: string) => void;
}

type TerminalSubTab = 'shell' | 'history' | 'toolchains';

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
  onToggleTerminalVoice,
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

  useEffect(() => {
    if (subTab === 'shell') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [entries, pendingPlan, downloads.length, subTab]);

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

  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';
  const activeDownloads = downloads.filter((d) =>
    d.status === 'queued' || d.status === 'verifying' || d.status === 'downloading' || d.status === 'installing',
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-950 text-slate-100 font-mono">
      {/* TERMUX Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 bg-[#050811] px-3 py-1.5 shrink-0">
        <div className="flex items-center gap-2 text-xs min-w-0">
          <Terminal size={13} className="text-cyan-400 shrink-0" />
          <span className="font-bold tracking-wider text-cyan-200 whitespace-nowrap">TERMUX</span>
          <span className="text-[11px] text-slate-400 truncate max-w-[140px]">
            ~/{slug}/{cwd}
          </span>
          {onToggleAiMode && (
            <button
              type="button"
              onClick={onToggleAiMode}
              title={aiMode ? 'Natural Language + Shell Active' : 'Raw Shell Only'}
              className={`cyber-3d-btn inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-bold cursor-pointer whitespace-nowrap ${
                aiMode
                  ? 'cyber-3d-cyan-active border-cyan-500/55 bg-cyan-500/18 text-cyan-200'
                  : 'border-white/15 bg-white/5 text-slate-300'
              }`}
            >
              <Bot size={11} />
              <span>{aiMode ? 'AI + Shell' : 'Shell Only'}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {['ls', 'check', 'run', 'build', 'test', 'help'].map((quick) => (
            <button
              key={quick}
              type="button"
              onClick={() => submitCommand(quick)}
              disabled={running || planning}
              className="cyber-3d-btn rounded-lg border border-white/15 bg-[#0c1322] px-2 py-0.5 text-[10px] text-slate-300 hover:border-cyan-400/45 hover:text-cyan-200 disabled:opacity-40 cursor-pointer"
            >
              {quick}
            </button>
          ))}
          {(running || planning) && (
            <button
              type="button"
              onClick={onStopExecution}
              className="cyber-3d-btn cyber-3d-rose-active inline-flex items-center gap-1 rounded-lg border border-rose-500/55 bg-rose-500/20 px-2 py-0.5 text-[10px] text-rose-200 cursor-pointer"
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
            className="cyber-3d-btn rounded-lg border border-white/10 bg-[#0c1322] p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <Trash2 size={12} />
          </button>
          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore TERMUX' : 'Maximize TERMUX'}
              className="cyber-3d-btn rounded-lg border border-white/10 bg-[#0c1322] p-1 text-slate-400 hover:text-white cursor-pointer"
            >
              {isMaximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            </button>
          )}
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title="Minimize TERMUX panel"
              className="cyber-3d-btn rounded-lg border border-white/10 bg-[#0c1322] px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-white cursor-pointer"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {/* Multi-Session TERMUX Tabs */}
      {sessions.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto border-b border-white/10 bg-[#04070f] px-2.5 py-1 text-[10px] shrink-0">
          {sessions.map((s) => {
            const isActive = s.id === activeSessionId;
            return (
              <div
                key={s.id}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 shrink-0 ${
                  isActive
                    ? 'border-cyan-500/55 bg-cyan-500/18 text-cyan-200'
                    : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectSession?.(s.id)}
                  className="inline-flex items-center gap-1 cursor-pointer font-semibold"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      s.running || s.planning
                        ? 'bg-amber-400 animate-pulse'
                        : isActive
                          ? 'bg-cyan-400'
                          : 'bg-slate-500'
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
              className="cyber-3d-btn inline-flex items-center gap-1 rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 cursor-pointer shrink-0"
            >
              <Plus size={10} />
              <span>New Termux</span>
            </button>
          )}
        </div>
      )}

      {/* Sub-navigation Strip */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#070b15] px-3 py-1 text-[10px] shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSubTab('shell')}
            className={`cyber-3d-btn inline-flex items-center gap-1 rounded-md border px-2 py-0.5 cursor-pointer ${
              subTab === 'shell'
                ? 'cyber-3d-cyan-active border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal size={10} />
            <span>Console ({entries.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`cyber-3d-btn inline-flex items-center gap-1 rounded-md border px-2 py-0.5 cursor-pointer ${
              subTab === 'history'
                ? 'cyber-3d-cyan-active border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
            }`}
          >
            <History size={10} />
            <span>History &amp; Downloads ({installHistory.length + downloads.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('toolchains')}
            className={`cyber-3d-btn inline-flex items-center gap-1 rounded-md border px-2 py-0.5 cursor-pointer ${
              subTab === 'toolchains'
                ? 'cyber-3d-cyan-active border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Package size={10} />
            <span>Toolchains ({declaredTermuxPackages.length})</span>
          </button>
        </div>
        {planning && (
          <span className="text-cyan-300 animate-pulse">AI Analyzing Instruction...</span>
        )}
      </div>

      {/* Live Downloads / Install Steps Banner */}
      {activeDownloads.length > 0 && (
        <div className="border-b border-cyan-500/20 bg-cyan-950/20 px-3 py-1.5 space-y-1 shrink-0">
          {activeDownloads.map((item) => (
            <div key={item.id} className="space-y-0.5">
              <div className="flex items-center justify-between text-[10px] text-cyan-200">
                <span className="truncate font-semibold">
                  {item.label} · {item.status} ({item.source})
                </span>
                <span className="tabular-nums">{Math.round(item.progress)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-transform duration-200"
                  style={{ width: `${Math.max(4, Math.min(100, item.progress))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pending Confirmation Plan Card */}
      {pendingPlan && (
        <div className="cyber-panel-enter mx-3 mt-2 rounded-xl border border-cyan-500/45 bg-[#091224] p-3 text-xs space-y-2 shrink-0 shadow-[0_8px_24px_rgba(6,182,212,0.16)]">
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
                className="cyber-3d-btn rounded-lg border border-white/10 bg-white/5 p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {pendingPlan.commands.length > 0 && (
            <div className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[11px] text-emerald-300 space-y-0.5">
              {pendingPlan.commands.map((cmdLine, i) => (
                <div key={`${cmdLine}-${i}`} className="truncate">
                  $ {cmdLine}
                </div>
              ))}
            </div>
          )}

          {pendingPlan.discovery?.items && pendingPlan.discovery.items.length > 0 && (
            <div className="rounded-lg border border-cyan-500/20 bg-black/30 p-2 space-y-1.5 max-h-36 overflow-y-auto">
              <div className="flex items-center justify-between text-[10px] text-cyan-300">
                <span>
                  Verified from {pendingPlan.discovery.trustedSource}
                </span>
                <span>{pendingPlan.discovery.items.length} result(s)</span>
              </div>
              {pendingPlan.discovery.items.map((item) => (
                <div
                  key={item.name}
                  className="flex items-start justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px]"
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
                      className="cyber-3d-btn cyber-3d-emerald-active shrink-0 rounded-lg border border-emerald-500/50 bg-emerald-500/20 px-2 py-1 text-[10px] font-bold text-emerald-200 cursor-pointer"
                    >
                      Install
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
            {onLaunchTermux && pendingPlan.packageManager === 'pkg' && pendingPlan.commands[0] && (
              <button
                type="button"
                onClick={() => onLaunchTermux(pendingPlan.commands[0])}
                className="cyber-3d-btn inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer"
              >
                <ExternalLink size={11} />
                <span>Open in Termux</span>
              </button>
            )}
            {onCancelPlan && (
              <button
                type="button"
                onClick={onCancelPlan}
                className="cyber-3d-btn rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-[11px] text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
            )}
            {onApprovePlan && pendingPlan.commands.length > 0 && (
              <button
                type="button"
                onClick={() => onApprovePlan(pendingPlan)}
                className="cyber-3d-btn cyber-3d-emerald-active inline-flex items-center gap-1 rounded-lg border border-emerald-500/55 bg-emerald-500/22 px-3 py-1 text-[11px] font-bold text-emerald-200 cursor-pointer"
              >
                <Check size={12} />
                <span>Confirm &amp; Execute</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {subTab === 'shell' ? (
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 text-xs leading-relaxed space-y-1.5">
          {entries.length === 0 ? (
            <div className="text-slate-400 space-y-1">
              <p>DARK MASK AI TERMUX Ready. Speak or type naturally (e.g. &ldquo;Install chart.js&rdquo;, &ldquo;Install Python&rdquo;, &ldquo;Fix syntax errors&rdquo;) or run shell commands.</p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {['install chart.js', 'install python', 'search state management', 'lint'].map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => submitCommand(ex)}
                    className="cyber-3d-btn rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[10px] text-cyan-200 cursor-pointer"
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
                    className="cyber-3d-btn cyber-3d-amber-active inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 cursor-pointer"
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
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 text-xs space-y-3">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1.5">
              <Download size={11} />
              <span>Package Verification &amp; Downloads ({downloads.length})</span>
            </div>
            {downloads.length === 0 ? (
              <p className="text-[11px] text-slate-500">No registry downloads or verifications triggered yet.</p>
            ) : (
              <div className="space-y-1.5">
                {downloads.map((d) => (
                  <div key={d.id} className="rounded-lg border border-white/10 bg-[#09101f] px-2.5 py-2 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-100">{d.label}</span>
                      <span className="text-[10px] text-cyan-300 uppercase">{d.status} · {Math.round(d.progress)}%</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">Source: {d.source} {d.detail ? `· ${d.detail}` : ''}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1.5">
              <History size={11} />
              <span>Install &amp; Toolchain History ({installHistory.length})</span>
            </div>
            {installHistory.length === 0 ? (
              <p className="text-[11px] text-slate-500">No packages installed or removed in this session yet.</p>
            ) : (
              <div className="space-y-1.5">
                {installHistory.map((rec) => (
                  <div key={rec.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#09101f] px-2.5 py-1.5 text-[11px]">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-100 truncate">
                        {rec.packageName} {rec.version ? `@${rec.version}` : ''}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {rec.manager} · {rec.command} · {new Date(rec.at).toLocaleTimeString()}
                      </div>
                    </div>
                    <span className={`shrink-0 text-[10px] font-bold uppercase ${rec.status === 'failed' ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {rec.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 text-xs space-y-3">
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-2.5 text-[11px] text-amber-200 flex items-start gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>
              Runtime transparency: Browser &amp; Android WebView execute JavaScript locally in an isolated Worker and map npm packages via esm.sh. Native ELF toolchains (Python, Node.js CLI, PHP, OpenJDK 17, Git) are tracked in <code className="text-amber-100">.termux-packages.json</code> and launched in Android Termux when installed.
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {['python', 'nodejs', 'git', 'php', 'openjdk-17', 'clang'].map((tool) => {
              const declared = declaredTermuxPackages.some((t) => t.name === tool);
              return (
                <button
                  key={tool}
                  type="button"
                  onClick={() => submitCommand(declared ? `pkg ls` : `pkg install ${tool}`)}
                  className={`cyber-3d-btn rounded-lg border px-2.5 py-1 text-[11px] cursor-pointer ${
                    declared
                      ? 'cyber-3d-emerald-active border-emerald-500/50 bg-emerald-500/18 text-emerald-200'
                      : 'border-white/15 bg-white/5 text-slate-200'
                  }`}
                >
                  {declared ? `${tool} (Declared)` : `+ pkg install ${tool}`}
                </button>
              );
            })}
          </div>

          {declaredTermuxPackages.length > 0 && (
            <div className="space-y-1.5">
              {declaredTermuxPackages.map((item) => (
                <div key={item.name} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#09101f] px-2.5 py-2 text-[11px]">
                  <div className="min-w-0">
                    <div className="font-semibold text-emerald-300">{item.name}</div>
                    <div className="text-[10px] text-slate-400 truncate">{item.note || `pkg install ${item.name}`}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onLaunchTermux && (
                      <button
                        type="button"
                        onClick={() => onLaunchTermux(`pkg install ${item.name}`)}
                        className="cyber-3d-btn rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] text-cyan-200 cursor-pointer"
                      >
                        Termux
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => submitCommand(`pkg uninstall ${item.name}`)}
                      className="cyber-3d-btn rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-200 cursor-pointer"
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

      {/* Command Input + Voice Mic */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitCommand(input);
        }}
        className="flex items-center gap-1.5 border-t border-white/10 bg-[#050811] px-2.5 py-1.5 shrink-0"
      >
        <span className="text-xs font-bold text-cyan-400">{aiMode ? 'AI$' : '$'}</span>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Terminal command input"
          placeholder={
            aiMode
              ? 'Ask in English/Hindi/Bengali or enter command (install python, ls, check)...'
              : 'Enter shell command (ls, check, run, build, test, npm install, pkg install)...'
          }
          className="min-w-0 flex-1 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-500"
        />
        {onToggleTerminalVoice && (
          <button
            type="button"
            onClick={onToggleTerminalVoice}
            title={terminalMicActive ? 'Stop Terminal Voice Input' : 'Speak Command to AI Termux'}
            aria-label={terminalMicActive ? 'Stop Terminal Voice Input' : 'Speak Command to AI Termux'}
            className={`cyber-3d-btn inline-flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer shrink-0 ${
              terminalMicActive
                ? 'cyber-3d-rose-active border-rose-500/60 bg-rose-500/22 text-rose-200'
                : 'border-white/15 bg-[#0d1526] text-cyan-300'
            }`}
          >
            {terminalMicActive ? <MicOff size={13} /> : <Mic size={13} />}
          </button>
        )}
        <button
          type="submit"
          disabled={!input.trim() || running || planning}
          className="cyber-3d-btn cyber-3d-cyan-active inline-flex h-8 items-center gap-1 rounded-lg border border-cyan-500/50 bg-cyan-500/18 px-2.5 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/28 disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Play size={11} />
          <span>Run</span>
        </button>
      </form>
    </div>
  );
};
