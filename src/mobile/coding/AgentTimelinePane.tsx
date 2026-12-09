import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileDiff,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AgentStepItem,
  PendingDiffProposal,
  StudioLogEntry,
  StudioLogLevel,
} from './types';

function formatElapsedMs(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatClock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export const AgentTimelinePane: React.FC<{
  steps: AgentStepItem[];
  compact?: boolean;
}> = ({ steps, compact = false }) => {
  const [collapsed, setCollapsed] = useState(false);
  if (!steps.length) return null;

  return (
    <div
      aria-label="Agent build timeline"
      className="rounded-2xl border border-cyan-500/25 bg-white dark:bg-[#080e1c] p-3 text-xs space-y-2"
    >
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles size={14} className="text-cyan-500 shrink-0" />
          <span className="font-sans font-semibold text-slate-900 dark:text-slate-100 truncate">
            Agent timeline
          </span>
          <span className="text-[11px] font-sans text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            {steps.filter((s) => s.status === 'done').length}/{steps.length} steps
          </span>
        </div>
        {collapsed ? (
          <ChevronRight size={14} className="text-slate-400 shrink-0" />
        ) : (
          <ChevronDown size={14} className="text-slate-400 shrink-0" />
        )}
      </button>

      {!collapsed && (
        <ol className={`space-y-2 ${compact ? 'max-h-40 overflow-y-auto pr-1' : ''}`}>
          {steps.map((step) => {
            const elapsed = (step.finishedAt || Date.now()) - step.startedAt;
            return (
              <li
                key={step.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#050914] px-3 py-2"
              >
                <div className="flex items-start gap-2 min-w-0">
                  {step.status === 'running' ? (
                    <Loader2 size={14} className="mt-0.5 text-cyan-500 animate-spin shrink-0" />
                  ) : step.status === 'done' ? (
                    <CheckCircle2 size={14} className="mt-0.5 text-emerald-500 shrink-0" />
                  ) : step.status === 'error' ? (
                    <XCircle size={14} className="mt-0.5 text-rose-500 shrink-0" />
                  ) : (
                    <Clock size={14} className="mt-0.5 text-slate-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-sans font-medium text-slate-900 dark:text-slate-100 truncate">
                      {step.label}
                    </div>
                    {step.detail && (
                      <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {step.detail}
                      </div>
                    )}
                  </div>
                </div>
                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0 mt-0.5">
                  {step.status === 'pending' ? 'Queued' : formatElapsedMs(elapsed)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

export const ProLogsPanel: React.FC<{
  logs: StudioLogEntry[];
  onClear: () => void;
  onClose?: () => void;
}> = ({ logs, onClear, onClose }) => {
  const [levelFilter, setLevelFilter] = useState<'all' | StudioLogLevel>('all');
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const [collapsedSteps, setCollapsedSteps] = useState<Set<string>>(() => new Set());

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (levelFilter !== 'all' && entry.level !== levelFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        (entry.stepLabel || '').toLowerCase().includes(q) ||
        (entry.detail || '').toLowerCase().includes(q)
      );
    });
  }, [levelFilter, logs, query]);

  const groupedByStep = useMemo(() => {
    const groups: Array<{ stepLabel: string; entries: StudioLogEntry[] }> = [];
    const indexByLabel = new Map<string, number>();
    for (const item of filtered) {
      const label = item.stepLabel || 'General';
      const existingIdx = indexByLabel.get(label);
      if (existingIdx !== undefined) {
        groups[existingIdx].entries.push(item);
      } else {
        indexByLabel.set(label, groups.length);
        groups.push({ stepLabel: label, entries: [item] });
      }
    }
    return groups;
  }, [filtered]);

  const handleCopyAll = async () => {
    const payload = filtered
      .map(
        (l) =>
          `[${formatClock(l.at)}] [${l.level.toUpperCase()}]${l.stepLabel ? ` (${l.stepLabel})` : ''} ${l.message}${l.detail ? `\n  ${l.detail}` : ''}`,
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(payload || '(empty logs)');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore clipboard failures */
    }
  };

  return (
    <div
      aria-label="Pro logs panel"
      className="flex flex-col rounded-2xl border border-cyan-500/25 bg-white dark:bg-[#070c17] text-xs overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 p-3">
        <div className="flex items-center gap-2">
          <span className="font-sans font-semibold text-slate-900 dark:text-slate-100">
            Activity logs
          </span>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            ({filtered.length})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'info', 'warning', 'error'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setLevelFilter(lvl)}
              className={`rounded-lg border px-2 py-1 text-[11px] font-sans font-medium capitalize cursor-pointer ${
                levelFilter === lvl
                  ? 'border-cyan-500/60 bg-cyan-500/18 text-cyan-700 dark:text-cyan-200'
                  : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400'
              }`}
            >
              {lvl}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void handleCopyAll()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/10 px-2 py-1 text-[11px] font-sans text-slate-600 dark:text-slate-300 hover:border-cyan-500/45 cursor-pointer"
          >
            {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/10 px-2 py-1 text-[11px] font-sans text-slate-600 dark:text-slate-300 hover:text-rose-500 cursor-pointer"
          >
            <Trash2 size={12} />
            <span>Clear</span>
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close logs panel"
              className="rounded-lg border border-slate-200 dark:border-white/10 p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="border-b border-slate-200 dark:border-white/10 px-3 py-2">
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#050914] px-2.5 py-1.5">
          <Search size={13} className="text-slate-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search logs..."
            aria-label="Search logs"
            className="min-w-0 flex-1 bg-transparent font-sans text-xs text-slate-900 dark:text-slate-100 outline-none placeholder:text-slate-400"
          />
        </div>
      </div>

      <div className="max-h-56 overflow-y-auto p-3 space-y-2 bg-slate-950 text-slate-200">
        {groupedByStep.length === 0 ? (
          <div className="font-sans text-xs text-slate-500">No matching activity logs.</div>
        ) : (
          groupedByStep.map((group) => {
            const isCollapsed = collapsedSteps.has(group.stepLabel);
            return (
              <div
                key={group.stepLabel}
                className="rounded-xl border border-white/10 bg-[#050914] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedSteps((prev) => {
                      const next = new Set(prev);
                      if (next.has(group.stepLabel)) next.delete(group.stepLabel);
                      else next.add(group.stepLabel);
                      return next;
                    })
                  }
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left font-sans text-[11px] font-medium text-cyan-200 hover:bg-white/5 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    <span className="truncate">{group.stepLabel}</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                    {group.entries.length}
                  </span>
                </button>
                {!isCollapsed && (
                  <div className="border-t border-white/10 px-2.5 py-1.5 space-y-1 font-mono text-[11px]">
                    {group.entries.map((entry) => (
                      <div key={entry.id} className="leading-snug">
                        <span className="text-slate-500 mr-1.5 tabular-nums">
                          {formatClock(entry.at)}
                        </span>
                        <span
                          className={`mr-1.5 font-semibold ${
                            entry.level === 'error'
                              ? 'text-rose-400'
                              : entry.level === 'warning'
                                ? 'text-amber-300'
                                : 'text-cyan-300'
                          }`}
                        >
                          [{entry.level}]
                        </span>
                        <span className="text-slate-200 break-words">{entry.message}</span>
                        {entry.detail && (
                          <div className="pl-4 text-[10px] text-slate-400 whitespace-pre-wrap break-words">
                            {entry.detail}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export const DiffReviewModal: React.FC<{
  proposal: PendingDiffProposal | null;
  canUndo: boolean;
  onApply: () => void;
  onCancel: () => void;
  onUndoLast?: () => void;
}> = ({ proposal, canUndo, onApply, onCancel, onUndoLast }) => {
  if (!proposal) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Review changes before applying"
      className="fixed inset-0 z-[97] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
    >
      <div className="flex max-h-[86dvh] w-full max-w-2xl flex-col rounded-2xl border border-cyan-500/40 bg-[#080d1a] text-slate-100 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 p-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileDiff size={16} className="text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-sans text-sm font-semibold text-white truncate">
                Review changes before applying
              </div>
              <div className="font-sans text-xs text-slate-400 truncate">
                {proposal.summary}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel diff review"
            className="rounded-xl border border-white/15 p-1.5 text-slate-400 hover:text-white cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          {proposal.items.map((item) => (
            <div
              key={item.path}
              className="rounded-2xl border border-white/10 bg-[#040812] overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#0a1222] px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-sans text-[10px] font-semibold ${
                      item.action === 'create'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-cyan-500/20 text-cyan-200'
                    }`}
                  >
                    {item.action === 'create' ? 'New file' : 'Modified'}
                  </span>
                  <span className="font-mono text-xs text-slate-100 truncate">{item.path}</span>
                </div>
                <div className="font-mono text-[11px] tabular-nums shrink-0 space-x-2">
                  <span className="text-emerald-400">+{item.addedLines}</span>
                  <span className="text-rose-400">-{item.removedLines}</span>
                </div>
              </div>
              <div className="max-h-48 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed">
                {item.diffLines.length === 0 ? (
                  <div className="text-slate-500">No textual line changes detected.</div>
                ) : (
                  item.diffLines.map((line, idx) => (
                    <div
                      key={`${item.path}-${idx}`}
                      className={`whitespace-pre-wrap break-all px-1.5 rounded ${
                        line.type === 'add'
                          ? 'bg-emerald-500/12 text-emerald-300'
                          : line.type === 'remove'
                            ? 'bg-rose-500/12 text-rose-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  '}
                      {line.text}
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#050914] p-3">
          {canUndo && onUndoLast ? (
            <button
              type="button"
              onClick={onUndoLast}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/45 bg-amber-500/12 px-3 py-2 font-sans text-xs font-medium text-amber-200 cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>Undo previous</span>
            </button>
          ) : (
            <span className="font-sans text-xs text-slate-400">
              Snapshot saved automatically so you can undo anytime.
            </span>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-white/15 px-3 py-2 font-sans text-xs font-medium text-slate-300 hover:bg-white/5 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onApply}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/60 bg-cyan-500/20 px-3.5 py-2 font-sans text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
            >
              <Check size={14} />
              <span>Apply {proposal.items.length} file(s)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const DestructiveConfirmModal: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, description, confirmLabel = 'Delete', onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[98] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-rose-500/45 bg-[#080d1a] p-4 text-slate-100 shadow-2xl space-y-3">
        <div className="flex items-center gap-2 text-rose-300">
          <AlertTriangle size={17} className="shrink-0" />
          <h2 className="font-sans text-sm font-semibold">{title}</h2>
        </div>
        <p className="font-sans text-xs text-slate-300 leading-relaxed">{description}</p>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-white/15 px-3 py-1.5 font-sans text-xs font-medium text-slate-300 hover:bg-white/5 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-xl border border-rose-500/60 bg-rose-600 px-3.5 py-1.5 font-sans text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
