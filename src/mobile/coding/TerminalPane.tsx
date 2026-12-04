import React, { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Play,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { TerminalEntry } from './types';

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
}) => {
  const [input, setInput] = useState('');
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries]);

  const submitCommand = (cmd: string) => {
    const trimmed = cmd.trim();
    if (!trimmed) return;
    setInput('');
    setHistoryCursor(-1);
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

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-950 text-slate-100 font-mono">
      {/* Terminal Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#050811] px-3 py-1.5 shrink-0">
        <div className="flex items-center gap-2 text-xs">
          <Terminal size={13} className="text-cyan-400" />
          <span className="font-semibold text-slate-200">Terminal</span>
          <span className="text-[11px] text-slate-400">
            ~/{slug}/{cwd}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {['ls', 'check', 'run', 'build', 'test', 'help'].map((quick) => (
            <button
              key={quick}
              type="button"
              onClick={() => submitCommand(quick)}
              disabled={running}
              className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300 hover:border-cyan-400/40 hover:text-cyan-300 disabled:opacity-40 cursor-pointer"
            >
              {quick}
            </button>
          ))}
          {running && (
            <button
              type="button"
              onClick={onStopExecution}
              className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-500/20 px-2 py-0.5 text-[10px] text-rose-200 cursor-pointer"
            >
              <Square size={10} />
              <span>Stop</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClearTerminal}
            title="Clear Terminal"
            aria-label="Clear Terminal"
            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <Trash2 size={13} />
          </button>
          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore terminal' : 'Maximize terminal'}
              className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title="Minimize terminal panel"
              className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {/* Output Log */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 text-xs leading-relaxed space-y-1">
        {entries.length === 0 ? (
          <div className="text-slate-500">
            Isolated project shell ready. Type &ldquo;help&rdquo; or tap a quick command above.
          </div>
        ) : (
          entries.map((entry) => (
            <pre
              key={entry.id}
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
              {entry.kind === 'input' ? `${entry.cwd ? `/${entry.cwd}` : '~'} $ ${entry.text}` : entry.text}
            </pre>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Command Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitCommand(input);
        }}
        className="flex items-center gap-2 border-t border-white/10 bg-[#050811] px-3 py-1.5 shrink-0"
      >
        <span className="text-xs font-bold text-cyan-400">$</span>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Terminal command input"
          placeholder="Enter command (ls, check, run, build, test, help)..."
          className="min-w-0 flex-1 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={!input.trim() || running}
          className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 cursor-pointer"
        >
          <Play size={11} />
          <span>Run</span>
        </button>
      </form>
    </div>
  );
};
