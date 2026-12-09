import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bot,
  Box,
  CheckCircle2,
  Code2,
  Download,
  EyeOff,
  FileCode2,
  FolderUp,
  Globe,
  Loader2,
  Package,
  PhoneCall,
  Plus,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { CyberScene3D, type CyberHudBackdrop, type CyberSceneMode } from './CyberScene3D';
import { analyzeCodeDiagnostics } from './diagnostics';
import type {
  OfficeSectionId,
  PreviewConsoleLine,
  ProjectTemplateId,
  StudioProject,
} from './types';
import { parsePackageDependencies } from './zipService';

export interface AutoBuildPanelState {
  running: boolean;
  phase: string;
  message: string;
  summary: string;
  files: Array<{
    path: string;
    action: string;
    state: 'waiting' | 'writing' | 'done' | 'fixing' | 'failed';
    bytes?: number;
  }>;
  reviewProblems: Array<{ path: string; problem: string }>;
  error: string | null;
}

interface OfficeDashboardPaneProps {
  projects: StudioProject[];
  activeProject: StudioProject;
  runtimeLogs: PreviewConsoleLine[];
  aiBusy: boolean;
  hudBackdrop: CyberHudBackdrop;
  canUndo: boolean;
  undoLabel: string;
  autoBuildState: AutoBuildPanelState;
  onChangeHudBackdrop: (backdrop: CyberHudBackdrop) => void;
  onUndoWorkspace: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (name: string, template: ProjectTemplateId) => void;
  onBuildWithAi: (prompt: string) => void;
  onAutonomousBuild: (prompt: string) => void;
  onNavigateSection: (section: OfficeSectionId) => void;
  onImportFiles: (files: FileList, inspectAfterUpload: boolean) => void;
  onImportZip: (file: File, inspectAfterUpload: boolean) => void;
  onExportZip: () => void;
  onExportDistHtml: () => void;
}

const STARTER_CARDS: Array<{
  template: ProjectTemplateId;
  title: string;
  desc: string;
  defaultName: string;
}> = [
  {
    template: 'landing-page',
    title: 'Landing page',
    desc: 'Responsive conversion-ready hero, feature grid, pricing, SEO tags, dark/light toggle & tested interactions.',
    defaultName: 'Product Landing Page',
  },
  {
    template: 'admin-dashboard',
    title: 'Admin dashboard',
    desc: 'Operations dashboard with metrics, interactive charts, search filters, audit logs, and SQL schema.',
    defaultName: 'Operations Admin Dashboard',
  },
  {
    template: 'pwa-app',
    title: 'Installable PWA app',
    desc: 'Offline-capable Progressive Web App with manifest.json, service worker sw.js, and unit tests.',
    defaultName: 'My PWA App',
  },
  {
    template: 'game-app',
    title: 'Interactive HTML5 game',
    desc: 'Smooth arcade canvas game with touch controls, local high score, audio feedback & unit tests.',
    defaultName: 'Cyber Pulse Game',
  },
  {
    template: 'api-app',
    title: 'REST API playground',
    desc: 'Endpoint tester with request builder, schema validation, live JSON response inspector & tests.',
    defaultName: 'API Explorer App',
  },
  {
    template: 'management-system',
    title: 'Management system',
    desc: 'Interactive task & inventory tracker with SQL schema, local persistence, and live filters.',
    defaultName: 'Ops Management System',
  },
  {
    template: 'login-system',
    title: 'Secure auth portal',
    desc: 'Authentication portal with validation, session preview, and auth SQL schema.',
    defaultName: 'Auth Portal',
  },
  {
    template: 'portfolio-site',
    title: 'Personal website',
    desc: 'Responsive multi-section creator portfolio with filterable grid & contact form.',
    defaultName: 'My Personal Website',
  },
  {
    template: 'web-app',
    title: 'Web app starter',
    desc: 'Interactive HTML5, CSS3 & modular JavaScript workspace with live preview and unit tests.',
    defaultName: 'Interactive Web App',
  },
  {
    template: 'kotlin-android',
    title: 'Kotlin Android App',
    desc: 'Modern Kotlin data models & Compose/Android service module with live syntax checking.',
    defaultName: 'Kotlin Cyber Module',
  },
  {
    template: 'python-cli',
    title: 'Python Tool',
    desc: 'Clean Python entry module with requirements.txt package tracking.',
    defaultName: 'Python Utility',
  },
  {
    template: 'java-cli',
    title: 'Java Project',
    desc: 'Object-oriented Java src/Main.java workspace ready for ZIP export.',
    defaultName: 'Java Core Service',
  },
  {
    template: 'c-app',
    title: 'C Systems',
    desc: 'Standard C workspace with syntax & delimiter linting.',
    defaultName: 'C Systems App',
  },
  {
    template: 'cpp-app',
    title: 'C++ Engine',
    desc: 'Modern C++ starter with vector & STL inspection.',
    defaultName: 'C++ Module',
  },
];

const QUICK_AI_BUILDS = [
  'Build a complete 3D-inspired Cyber Admin Dashboard with sidebar navigation, revenue & user charts, user management table, and schema.sql.',
  'Create a complete secure Login + Registration + Role Dashboard portal in HTML, CSS, JS, and SQL.',
  'Create a sleek personal portfolio website with dark & cyan studio theme, projects showcase, skills section, and working contact form.',
  'Inspect my current files, clean up the UI layout, fix any bugs, and optimize mobile responsiveness.',
];

export const OfficeDashboardPane: React.FC<OfficeDashboardPaneProps> = ({
  projects,
  activeProject,
  runtimeLogs,
  aiBusy,
  hudBackdrop,
  canUndo,
  undoLabel,
  autoBuildState,
  onChangeHudBackdrop,
  onUndoWorkspace,
  onSelectProject,
  onCreateProject,
  onBuildWithAi,
  onAutonomousBuild,
  onNavigateSection,
  onImportFiles,
  onImportZip,
  onExportZip,
  onExportDistHtml,
}) => {
  const [aiPrompt, setAiPrompt] = useState('');
  const [inspectAfterUpload, setInspectAfterUpload] = useState(true);
  const [useAutonomousAgent, setUseAutonomousAgent] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [showCyberStage, setShowCyberStage] = useState(true);

  const filesRef = useRef<HTMLInputElement | null>(null);
  const folderRef = useRef<HTMLInputElement | null>(null);
  const zipRef = useRef<HTMLInputElement | null>(null);

  const stats = useMemo(() => {
    const sourceFiles = activeProject.nodes.filter(
      (n) => n.kind === 'file' && !n.path.startsWith('dist/'),
    );
    let errors = 0;
    let warnings = 0;
    for (const f of sourceFiles) {
      const diags = analyzeCodeDiagnostics(f.content || '', f.language || 'text');
      for (const d of diags) {
        if (d.severity === 'error') errors += 1;
        else warnings += 1;
      }
    }
    const npmCount = Object.keys(parsePackageDependencies(activeProject)).length;
    const reqFile = activeProject.nodes.find((n) => n.kind === 'file' && n.path === 'requirements.txt');
    const pipCount = (reqFile?.content || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean).length;
    return {
      filesCount: sourceFiles.length,
      errors,
      warnings,
      packagesCount: npmCount + pipCount,
      runtimeErrors: runtimeLogs.filter((l) => l.level === 'error').length,
    };
  }, [activeProject, runtimeLogs]);

  const handleAiBuildSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = aiPrompt.trim();
    if (!trimmed) return;
    setAiPrompt('');
    if (useAutonomousAgent) {
      onAutonomousBuild(trimmed);
    } else {
      onBuildWithAi(trimmed);
    }
  };

  const cyberMode: CyberSceneMode = aiBusy || autoBuildState.running
    ? 'generating'
    : stats.errors > 0 || stats.runtimeErrors > 0
      ? 'error'
      : 'idle';

  return (
    <div className="cyber-panel-enter h-full min-h-0 overflow-y-auto bg-slate-50 dark:bg-[#040710] text-slate-900 dark:text-slate-100 p-3 sm:p-6 font-sans">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Workspace Hero Header + 3D Cyber Neural Core */}
        <section className="rounded-2xl border border-slate-200 dark:border-cyan-500/25 bg-white dark:bg-[#060b16] p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
            <div className={`${showCyberStage ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3 min-w-0`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-cyan-700 dark:text-cyan-400">
                  DARK MASK AI · Coding Studio
                </div>
                <button
                  type="button"
                  onClick={() => setShowCyberStage((v) => !v)}
                  className="cyber-3d-btn inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-cyan-500/30 bg-slate-100 dark:bg-cyan-500/10 px-2 py-1 text-[10px] font-mono text-slate-700 dark:text-cyan-200 hover:border-cyan-400 cursor-pointer"
                >
                  {showCyberStage ? <EyeOff size={11} /> : <Box size={11} />}
                  <span>{showCyberStage ? 'Hide 3D Stage' : 'Show 3D Stage'}</span>
                </button>
              </div>
              <h2 className="font-display text-lg sm:text-xl font-bold truncate">
                {activeProject.name}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Full-stack 3D cyber development environment with visible multi-file code generation, live website preview, AI voice engineer, debugger, and instant ZIP/HTML release tools.
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigateSection('voice-call')}
                  className="cyber-3d-btn cyber-3d-emerald-active inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border border-emerald-500/55 bg-emerald-500/18 px-3.5 py-2 text-xs font-mono font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/28 cursor-pointer whitespace-nowrap"
                >
                  <PhoneCall size={15} />
                  <span>Start AI Voice Call</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateSection('ide')}
                  className="cyber-3d-btn inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 px-3 py-2 text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 hover:border-cyan-500/45 cursor-pointer whitespace-nowrap"
                >
                  <Code2 size={14} />
                  <span>Open IDE</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateSection('preview')}
                  className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-cyan-500/45 bg-cyan-500/12 px-3 py-2 text-xs font-mono font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/22 cursor-pointer whitespace-nowrap"
                >
                  <Globe size={14} />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  onClick={onExportDistHtml}
                  className="cyber-3d-btn inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-3 py-2 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500/45 cursor-pointer whitespace-nowrap"
                >
                  <Download size={14} />
                  <span>Dist HTML</span>
                </button>
                <button
                  type="button"
                  onClick={onExportZip}
                  className="cyber-3d-btn inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-3 py-2 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500/45 cursor-pointer whitespace-nowrap"
                >
                  <Archive size={14} />
                  <span>Export ZIP</span>
                </button>
              </div>
            </div>

            {showCyberStage && (
              <div className="lg:col-span-5 space-y-1.5">
                <CyberScene3D
                  mode={cyberMode}
                  hudBackdrop={hudBackdrop}
                  fileCount={stats.filesCount}
                  errorCount={stats.errors}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[10px] uppercase tracking-wider text-slate-500 dark:text-cyan-300/80 tabular-nums">
                  <span>
                    ENGINE · {cyberMode === 'generating' ? 'SYNTHESIZING CODE' : cyberMode === 'error' ? 'DIAGNOSTIC ALERT' : 'NEURAL STANDBY'}
                  </span>
                  <div className="flex items-center gap-1" role="group" aria-label="3D HUD backdrop style">
                    {(['grid', 'hex', 'stars'] as const).map((bg) => (
                      <button
                        key={bg}
                        type="button"
                        onClick={() => onChangeHudBackdrop(bg)}
                        className={`rounded border px-1.5 py-0.5 text-[9px] font-mono uppercase cursor-pointer ${
                          hudBackdrop === bg
                            ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-800 dark:text-cyan-200 font-bold'
                            : 'border-slate-300 dark:border-white/15 text-slate-500 dark:text-slate-400 hover:border-cyan-500/40'
                        }`}
                      >
                        {bg}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 4-Card Workspace Metrics Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => onNavigateSection('ide')}
            className="cyber-card-hover rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-3 text-left hover:border-cyan-500/45 cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>Source files</span>
              <FileCode2 size={14} className="text-cyan-500" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">{stats.filesCount}</div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Open code editor
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection('debugger')}
            className="cyber-card-hover rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-3 text-left hover:border-cyan-500/45 cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>Diagnostics</span>
              <AlertTriangle
                size={14}
                className={stats.errors > 0 ? 'text-rose-500' : 'text-emerald-500'}
              />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">
              {stats.errors} <span className="text-sm font-normal text-slate-500">/ {stats.warnings} warn</span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Open debugger
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection('packages')}
            className="cyber-card-hover rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-3 text-left hover:border-cyan-500/45 cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>Dependencies</span>
              <Package size={14} className="text-cyan-500" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">{stats.packagesCount}</div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Manage npm &amp; pip packages
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection('preview')}
            className="cyber-card-hover rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-3 text-left hover:border-cyan-500/45 cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>Runtime logs</span>
              <Globe size={14} className={stats.runtimeErrors > 0 ? 'text-rose-500' : 'text-emerald-500'} />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">
              {runtimeLogs.length} <span className="text-sm font-normal text-slate-500">({stats.runtimeErrors} err)</span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Inspect live preview
            </div>
          </button>
        </section>

        {/* AI Natural-Language Project Builder + Upload & Inspect */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bot size={16} className="text-cyan-500" />
                <h3 className="font-display text-sm font-bold">Ask AI to Build or Upgrade Any Project</h3>
              </div>
              <div className="flex items-center gap-1.5">
                {canUndo && (
                  <button
                    type="button"
                    onClick={onUndoWorkspace}
                    title={undoLabel ? `Undo: ${undoLabel}` : 'Undo last AI change'}
                    className="cyber-3d-btn inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/12 px-2.5 py-1 text-[10px] font-mono font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/22 cursor-pointer"
                  >
                    <RotateCcw size={11} />
                    <span>Undo Last AI Edit</span>
                  </button>
                )}
              </div>
            </div>
            <form onSubmit={handleAiBuildSubmit} className="space-y-2.5">
              <textarea
                rows={3}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="Describe what to build, modify, or fix across your project (e.g., 'Create my personal developer website with projects, bio, and dark theme')..."
                className="w-full rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-[#0b1220] p-3 text-xs outline-none focus:border-cyan-500"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useAutonomousAgent}
                    onChange={(e) => setUseAutonomousAgent(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  <span>Autonomous Multi-File Agent (Plan → Write → Cross-Check)</span>
                </label>
                <button
                  type="submit"
                  disabled={aiBusy || autoBuildState.running || !aiPrompt.trim()}
                  className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-cyan-500/50 bg-cyan-500/18 px-4 text-xs font-mono font-bold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/28 disabled:opacity-40 cursor-pointer"
                >
                  {autoBuildState.running ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  <span>
                    {autoBuildState.running
                      ? 'Building...'
                      : aiBusy
                        ? 'Working...'
                        : useAutonomousAgent
                          ? 'Auto Agent Build'
                          : 'Build With AI'}
                  </span>
                </button>
              </div>
            </form>

            {(autoBuildState.running || autoBuildState.files.length > 0 || autoBuildState.error) && (
              <div className="rounded-xl border border-cyan-500/30 bg-slate-50 dark:bg-[#050a14] p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider">
                  <span className="text-cyan-700 dark:text-cyan-300 font-bold">
                    {autoBuildState.phase ? `PHASE: ${autoBuildState.phase}` : 'AGENT BUILD'}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 truncate">
                    {autoBuildState.message}
                  </span>
                </div>
                {autoBuildState.summary && (
                  <p className="text-[11px] text-slate-700 dark:text-slate-300">
                    {autoBuildState.summary}
                  </p>
                )}
                {autoBuildState.files.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {autoBuildState.files.map((f) => (
                      <div
                        key={f.path}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0a1120] px-2.5 py-1.5 font-mono text-[10px]"
                      >
                        <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                          {f.path}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 shrink-0 uppercase ${
                            f.state === 'done'
                              ? 'text-emerald-600 dark:text-emerald-300'
                              : f.state === 'failed'
                                ? 'text-rose-600 dark:text-rose-300'
                                : f.state === 'fixing'
                                  ? 'text-amber-600 dark:text-amber-300'
                                  : 'text-cyan-600 dark:text-cyan-300'
                          }`}
                        >
                          {(f.state === 'writing' || f.state === 'fixing') && (
                            <Loader2 size={10} className="animate-spin" />
                          )}
                          {f.state === 'done' && <CheckCircle2 size={10} />}
                          <span>{f.state}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {autoBuildState.error && (
                  <div className="text-[11px] font-mono text-rose-600 dark:text-rose-300">
                    {autoBuildState.error}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 pt-1">
              {QUICK_AI_BUILDS.map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={aiBusy || autoBuildState.running}
                  onClick={() => (useAutonomousAgent ? onAutonomousBuild(p) : onBuildWithAi(p))}
                  className="cyber-card-hover block w-full rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] px-3 py-2 text-left text-[11px] text-slate-700 dark:text-slate-300 hover:border-cyan-500/40 cursor-pointer"
                >
                  {p}
                </button>
              ))}
            </div>
          </section>

          {/* Project File / Folder / ZIP Upload & AI Inspection */}
          <section
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const files = e.dataTransfer.files;
              if (!files?.length) return;
              if (files.length === 1 && files[0].name.toLowerCase().endsWith('.zip')) {
                onImportZip(files[0], inspectAfterUpload);
              } else {
                onImportFiles(files, inspectAfterUpload);
              }
            }}
            className={`lg:col-span-5 rounded-2xl border p-4 flex flex-col justify-between space-y-3 transition ${
              isDragging
                ? 'border-cyan-400 bg-cyan-500/10'
                : 'border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17]'
            }`}
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Upload size={16} className="text-cyan-500" />
                <h3 className="font-display text-sm font-bold">Upload &amp; Inspect Existing Project</h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Drop source files or a ZIP project here, or choose files/folders from your phone or computer so AI can inspect errors and upgrade them.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => filesRef.current?.click()}
                className="cyber-3d-btn flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3 text-xs font-mono font-semibold hover:border-cyan-500/45 cursor-pointer"
              >
                <Upload size={14} />
                <span>Upload Project Files</span>
              </button>
              <button
                type="button"
                onClick={() => folderRef.current?.click()}
                className="cyber-3d-btn flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3 text-xs font-mono font-semibold hover:border-cyan-500/45 cursor-pointer"
              >
                <FolderUp size={14} />
                <span>Upload Folder</span>
              </button>
              <button
                type="button"
                onClick={() => zipRef.current?.click()}
                className="cyber-3d-btn cyber-3d-cyan-active flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-cyan-500/45 bg-cyan-500/12 px-3 text-xs font-mono font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/22 cursor-pointer"
              >
                <Archive size={14} />
                <span>Import Project ZIP</span>
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={inspectAfterUpload}
                onChange={(e) => setInspectAfterUpload(e.target.checked)}
                className="accent-cyan-500"
              />
              <span>Automatically ask AI to inspect &amp; audit after upload</span>
            </label>

            <input
              ref={filesRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) onImportFiles(e.target.files, inspectAfterUpload);
                e.target.value = '';
              }}
            />
            <input
              ref={folderRef}
              type="file"
              multiple
              {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) onImportFiles(e.target.files, inspectAfterUpload);
                e.target.value = '';
              }}
            />
            <input
              ref={zipRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportZip(f, inspectAfterUpload);
                e.target.value = '';
              }}
            />
          </section>
        </div>

        {/* Starter Templates Grid */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-sans text-xs font-semibold text-slate-700 dark:text-slate-200">
              Starter templates
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {STARTER_CARDS.map((card) => (
              <div
                key={card.template}
                className="cyber-card-hover flex flex-col justify-between rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-3.5"
              >
                <div>
                  <div className="font-display text-sm font-bold">{card.title}</div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {card.desc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onCreateProject(card.defaultName, card.template);
                    onNavigateSection('ide');
                  }}
                  className="cyber-3d-btn mt-3 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3 text-xs font-mono font-semibold hover:border-cyan-500/45 cursor-pointer"
                >
                  <Plus size={13} />
                  <span>Create {card.title}</span>
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* All Workspace Projects List */}
        {projects.length > 0 && (
          <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-4 space-y-2.5">
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Saved Projects ({projects.length})
            </h3>
            <div className="divide-y divide-slate-200 dark:divide-white/10">
              {projects.map((p) => {
                const count = p.nodes.filter((n) => n.kind === 'file').length;
                const isActive = p.id === activeProject.id;
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        {p.name}
                        {isActive && (
                          <span className="ml-2 font-mono text-[10px] text-cyan-600 dark:text-cyan-400">
                            · ACTIVE
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {p.template} · {count} file(s)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProject(p.id);
                        onNavigateSection('ide');
                      }}
                      className="cyber-3d-btn rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3 py-1.5 font-mono text-[11px] font-semibold hover:border-cyan-500/45 cursor-pointer shrink-0"
                    >
                      {isActive ? 'Open IDE' : 'Switch & Open'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
