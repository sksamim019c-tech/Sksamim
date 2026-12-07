import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CodeReviewFinding } from './aiProtocol';
import { analyzeCodeDiagnostics } from './diagnostics';
import type { OfficeSectionId, PreviewConsoleLine, StudioProject } from './types';

interface DebuggerPaneProps {
  project: StudioProject;
  runtimeLogs: PreviewConsoleLine[];
  aiBusy: boolean;
  canUndo: boolean;
  deepReviewLoading: boolean;
  deepReviewSummary: string;
  deepReviewFindings: CodeReviewFinding[];
  deepReviewError: string | null;
  onRunDeepReview: () => void;
  onUndoWorkspace: () => void;
  onJumpToLocation: (path: string, line: number) => void;
  onFixWithAi: (summaryPrompt: string) => void;
  onRunCommand: (cmd: string) => void;
  onClearRuntimeLogs: () => void;
  onNavigateSection: (section: OfficeSectionId) => void;
}

type FilterKind = 'all' | 'error' | 'warning' | 'runtime';

export const DebuggerPane: React.FC<DebuggerPaneProps> = ({
  project,
  runtimeLogs,
  aiBusy,
  canUndo,
  deepReviewLoading,
  deepReviewSummary,
  deepReviewFindings,
  deepReviewError,
  onRunDeepReview,
  onUndoWorkspace,
  onJumpToLocation,
  onFixWithAi,
  onRunCommand,
  onClearRuntimeLogs,
  onNavigateSection,
}) => {
  const [filter, setFilter] = useState<FilterKind>('all');

  const staticIssues = useMemo(() => {
    const out: Array<{
      id: string;
      path: string;
      line: number;
      col: number;
      severity: 'error' | 'warning' | 'info';
      message: string;
    }> = [];
    for (const node of project.nodes) {
      if (node.kind !== 'file' || node.path.startsWith('dist/')) continue;
      const diags = analyzeCodeDiagnostics(node.content || '', node.language || 'text');
      diags.forEach((d, idx) => {
        out.push({
          id: `${node.path}:${d.line}:${d.col}:${idx}`,
          path: node.path,
          line: d.line,
          col: d.col,
          severity: d.severity,
          message: d.message,
        });
      });
    }
    return out;
  }, [project.nodes]);

  const errorsCount = staticIssues.filter((i) => i.severity === 'error').length;
  const warningsCount = staticIssues.filter((i) => i.severity !== 'error').length;
  const runtimeErrCount = runtimeLogs.filter((l) => l.level === 'error').length;

  const filteredStatic = useMemo(() => {
    if (filter === 'runtime') return [];
    if (filter === 'error') return staticIssues.filter((i) => i.severity === 'error');
    if (filter === 'warning') return staticIssues.filter((i) => i.severity !== 'error');
    return staticIssues;
  }, [filter, staticIssues]);

  const showRuntimeSection = filter === 'all' || filter === 'runtime';

  const handleFixAll = () => {
    const issueLines = staticIssues
      .slice(0, 15)
      .map((i) => `${i.path}:${i.line} [${i.severity}] ${i.message}`);
    const runtimeErrLines = runtimeLogs
      .filter((l) => l.level === 'error')
      .slice(-8)
      .map((l) => `[preview error] ${l.text}`);
    const combined = [...issueLines, ...runtimeErrLines].join('\n');
    onFixWithAi(
      `Debug and fix every issue across project "${project.name}". Return complete updated FILE: blocks.\n\nDetected issues:\n${combined || 'Run a full reliability audit across all project files.'}`,
    );
  };

  return (
    <div className="cyber-panel-enter h-full min-h-0 overflow-y-auto bg-slate-50 dark:bg-[#050811] text-slate-900 dark:text-slate-100 p-3 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-4">
        {/* Header Bar */}
        <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bug size={16} className="text-cyan-500" />
              <h2 className="font-display text-base sm:text-lg font-bold">
                Project Debugger &amp; Runtime Console
              </h2>
            </div>
            <p className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {errorsCount} static error(s) · {warningsCount} warning(s) · {runtimeErrCount} preview error(s)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canUndo && (
              <button
                type="button"
                onClick={onUndoWorkspace}
                className="cyber-3d-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/12 px-3 text-xs font-mono font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/22 cursor-pointer"
              >
                <RotateCcw size={13} />
                <span>Undo</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onRunCommand('lint');
                onNavigateSection('ide');
              }}
              className="cyber-3d-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3 text-xs font-mono font-semibold hover:border-cyan-500/45 cursor-pointer"
            >
              <Play size={13} />
              <span>Run Lint</span>
            </button>
            <button
              type="button"
              disabled={deepReviewLoading || aiBusy}
              onClick={onRunDeepReview}
              className="cyber-3d-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-indigo-500/45 bg-indigo-500/15 px-3 text-xs font-mono font-bold text-indigo-800 dark:text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40 cursor-pointer"
            >
              {deepReviewLoading ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
              <span>{deepReviewLoading ? 'Auditing...' : 'Deep AI Audit'}</span>
            </button>
            <button
              type="button"
              disabled={aiBusy || (staticIssues.length === 0 && runtimeErrCount === 0)}
              onClick={handleFixAll}
              className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-cyan-500/50 bg-cyan-500/18 px-3.5 text-xs font-mono font-bold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/28 disabled:opacity-40 cursor-pointer"
            >
              <Sparkles size={13} />
              <span>AI Fix All Issues</span>
            </button>
          </div>
        </section>

        {(deepReviewSummary || deepReviewFindings.length > 0 || deepReviewError) && (
          <section className="rounded-2xl border border-indigo-500/35 bg-white dark:bg-[#070c17] overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 px-4 py-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                <ShieldCheck size={14} />
                <span>Deep AI Code Audit</span>
              </span>
              {deepReviewFindings.length > 0 && (
                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {deepReviewFindings.length} finding(s)
                </span>
              )}
            </div>
            {deepReviewError ? (
              <div className="p-4 text-xs font-mono text-rose-600 dark:text-rose-300">
                {deepReviewError}
              </div>
            ) : (
              <div>
                {deepReviewSummary && (
                  <div className="border-b border-slate-200 dark:border-white/10 bg-indigo-500/5 px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200">
                    {deepReviewSummary}
                  </div>
                )}
                {deepReviewFindings.length === 0 ? (
                  <div className="flex items-center gap-2 p-4 text-xs text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 size={15} />
                    <span>No critical logic or security issues detected by Deep AI Audit.</span>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-white/10">
                    {deepReviewFindings.map((f, idx) => (
                      <div
                        key={`${f.path}-${idx}`}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 font-mono">
                            <span
                              className={`uppercase font-bold ${
                                f.severity === 'critical'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : f.severity === 'warning'
                                    ? 'text-amber-600 dark:text-amber-300'
                                    : 'text-cyan-600 dark:text-cyan-300'
                              }`}
                            >
                              {f.severity}
                            </span>
                            <span className="truncate font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                              {f.path}{f.line ? `:${f.line}` : ''}
                            </span>
                          </div>
                          <div className="text-slate-700 dark:text-slate-200">{f.issue}</div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            Hint: {f.fixHint}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onJumpToLocation(f.path, f.line || 1)}
                            className="cyber-3d-btn inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-2.5 text-[11px] font-mono hover:border-cyan-500/45 cursor-pointer"
                          >
                            <ExternalLink size={11} />
                            <span>Open</span>
                          </button>
                          <button
                            type="button"
                            disabled={aiBusy}
                            onClick={() =>
                              onFixWithAi(
                                `Apply this code audit fix in ${f.path}${f.line ? ` around line ${f.line}` : ''}:\nIssue: ${f.issue}\nGuidance: ${f.fixHint}`,
                              )
                            }
                            className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-cyan-500/45 bg-cyan-500/12 px-2.5 text-[11px] font-mono font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/22 cursor-pointer"
                          >
                            <Sparkles size={11} />
                            <span>Apply Fix</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Interactive Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Debugger filter tabs">
          {(
            [
              { id: 'all', label: `All (${staticIssues.length + runtimeLogs.length})` },
              { id: 'error', label: `Errors (${errorsCount})` },
              { id: 'warning', label: `Warnings (${warningsCount})` },
              { id: 'runtime', label: `Runtime Console (${runtimeLogs.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`cyber-3d-btn min-h-[36px] rounded-lg border px-3 text-xs font-mono font-semibold tabular-nums cursor-pointer ${
                filter === tab.id
                  ? 'cyber-3d-cyan-active border-cyan-500/50 bg-cyan-500/18 text-cyan-800 dark:text-cyan-200'
                  : 'border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] text-slate-600 dark:text-slate-300'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Static Workspace Diagnostics */}
        {filter !== 'runtime' && (
          <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] overflow-hidden">
            <div className="border-b border-slate-200 dark:border-white/10 px-4 py-2.5 text-xs font-mono font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Workspace Static Analysis
            </div>
            {filteredStatic.length === 0 ? (
              <div className="flex items-center gap-2 p-4 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 size={16} />
                <span>No issues matching this filter across all source files.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-white/10">
                {filteredStatic.map((issue) => (
                  <div
                    key={issue.id}
                    className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 font-mono">
                        <AlertTriangle
                          size={13}
                          className={issue.severity === 'error' ? 'text-rose-500 shrink-0' : 'text-amber-400 shrink-0'}
                        />
                        <span
                          className={
                            issue.severity === 'error'
                              ? 'text-rose-600 dark:text-rose-400 font-bold uppercase'
                              : 'text-amber-600 dark:text-amber-300 font-bold uppercase'
                          }
                        >
                          {issue.severity}
                        </span>
                        <span className="truncate font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                          {issue.path}:{issue.line}:{issue.col}
                        </span>
                      </div>
                      <div className="pl-5 text-slate-600 dark:text-slate-300">{issue.message}</div>
                    </div>

                    <div className="flex items-center gap-1.5 pl-5 sm:pl-0 shrink-0">
                      <button
                        type="button"
                        onClick={() => onJumpToLocation(issue.path, issue.line)}
                        className="cyber-3d-btn inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-2.5 text-[11px] font-mono hover:border-cyan-500/45 cursor-pointer"
                      >
                        <ExternalLink size={11} />
                        <span>Open Line</span>
                      </button>
                      <button
                        type="button"
                        disabled={aiBusy}
                        onClick={() =>
                          onFixWithAi(
                            `Fix this ${issue.severity} in ${issue.path} at line ${issue.line}: ${issue.message}`,
                          )
                        }
                        className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-cyan-500/45 bg-cyan-500/12 px-2.5 text-[11px] font-mono font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/22 cursor-pointer"
                      >
                        <Sparkles size={11} />
                        <span>Fix</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Captured Preview Console Output */}
        {showRuntimeSection && (
          <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 px-4 py-2.5">
              <span className="text-xs font-mono font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Captured Website Preview Logs
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateSection('preview')}
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-700 dark:text-cyan-300 hover:underline cursor-pointer"
                >
                  <Globe size={12} />
                  <span>Open Preview</span>
                </button>
                {runtimeLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearRuntimeLogs}
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 size={12} />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            </div>

            {runtimeLogs.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                No console logs or runtime errors recorded from Live Preview yet.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-white/10 font-mono text-xs">
                {runtimeLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className={`flex items-start justify-between gap-3 px-4 py-2 ${
                      entry.level === 'error'
                        ? 'bg-rose-500/5 text-rose-700 dark:text-rose-300'
                        : entry.level === 'warn'
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <div className="min-w-0 break-words">
                      <span className="uppercase font-bold mr-2">[{entry.level}]</span>
                      <span>{entry.text}</span>
                    </div>
                    {entry.level === 'error' && (
                      <button
                        type="button"
                        disabled={aiBusy}
                        onClick={() =>
                          onFixWithAi(
                            `Fix this runtime error occurring inside Live Preview of project "${project.name}": ${entry.text}`,
                          )
                        }
                        className="cyber-3d-btn shrink-0 rounded border border-cyan-500/45 bg-cyan-500/12 px-2 py-0.5 text-[10px] text-cyan-800 dark:text-cyan-200 cursor-pointer"
                      >
                        Fix Error
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
