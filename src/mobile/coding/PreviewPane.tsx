import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  Download,
  ExternalLink,
  Globe,
  Hammer,
  ImagePlus,
  Maximize2,
  Minimize2,
  Monitor,
  Pencil,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Tablet,
  TerminalSquare,
  TestTube2,
  Wrench,
} from 'lucide-react';
import { buildPreviewHtmlFromProject } from './zipService';
import type { PreviewConsoleLine, ReferenceImageItem, StudioProject } from './types';

export type QuickStudioAction = 'test' | 'run' | 'edit' | 'fix' | 'build' | 'download';

interface PreviewPaneProps {
  project: StudioProject;
  refreshNonce?: number;
  isMaximized?: boolean;
  referenceImages?: ReferenceImageItem[];
  onAttachReferenceImage?: (files: FileList) => void;
  onOpenBrowserWindow?: () => void;
  onToggleMaximize?: () => void;
  onConsoleEvent?: (entry: PreviewConsoleLine) => void;
  onClearConsole?: () => void;
  onQuickAction?: (action: QuickStudioAction) => void;
}

export const PreviewPane: React.FC<PreviewPaneProps> = ({
  project,
  refreshNonce = 0,
  isMaximized,
  referenceImages = [],
  onAttachReferenceImage,
  onOpenBrowserWindow,
  onToggleMaximize,
  onConsoleEvent,
  onClearConsole,
  onQuickAction,
}) => {
  const [viewportMode, setViewportMode] = useState<'phone' | 'tablet' | 'desktop'>('desktop');
  const [refreshTick, setRefreshTick] = useState(0);
  const [consoleLines, setConsoleLines] = useState<PreviewConsoleLine[]>([]);
  const [showConsole, setShowConsole] = useState(false);
  const [compareMode, setCompareMode] = useState<'off' | 'side-by-side' | 'overlay'>('off');
  const [selectedRefIdx, setSelectedRefIdx] = useState(0);
  const [sliderPct, setSliderPct] = useState(50);
  const imgUploadRef = useRef<HTMLInputElement | null>(null);

  const bundle = useMemo(() => {
    void refreshTick;
    void refreshNonce;
    return buildPreviewHtmlFromProject(project);
  }, [project, refreshTick, refreshNonce]);

  const activeReference = referenceImages[Math.min(selectedRefIdx, Math.max(0, referenceImages.length - 1))] || null;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.source !== 'darkmask-preview') return;
      const level = String(event.data.level || 'log');
      const text = String(event.data.text || '');
      if (!text) return;
      const entry: PreviewConsoleLine = { id: Date.now() + Math.random(), level, text, at: Date.now() };
      setConsoleLines((prev) => [...prev.slice(-39), entry]);
      onConsoleEvent?.(entry);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onConsoleEvent]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-100 dark:bg-[#060911]">
      {/* Preview Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#080c16] px-2.5 py-1.5 text-xs shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Globe size={13} className="text-cyan-600 dark:text-cyan-400 shrink-0" />
          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
            {bundle.entryPath || 'Preview'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-sans">
          <button
            type="button"
            onClick={() => setViewportMode('phone')}
            title="Phone (375px)"
            aria-label="Phone (375px)"
            aria-pressed={viewportMode === 'phone'}
            className={`cyber-3d-btn inline-flex h-8 items-center gap-1 rounded-xl border px-2 text-[11px] font-medium cursor-pointer ${
              viewportMode === 'phone'
                ? 'cyber-3d-cyan-active border-cyan-500/45 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Smartphone size={13} />
            <span className="hidden md:inline">Phone</span>
          </button>
          <button
            type="button"
            onClick={() => setViewportMode('tablet')}
            title="Tablet (768px)"
            aria-label="Tablet (768px)"
            aria-pressed={viewportMode === 'tablet'}
            className={`cyber-3d-btn inline-flex h-8 items-center gap-1 rounded-xl border px-2 text-[11px] font-medium cursor-pointer ${
              viewportMode === 'tablet'
                ? 'cyber-3d-cyan-active border-cyan-500/45 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Tablet size={13} />
            <span className="hidden md:inline">Tablet</span>
          </button>
          <button
            type="button"
            onClick={() => setViewportMode('desktop')}
            title="Desktop (100%)"
            aria-label="Desktop (100%)"
            aria-pressed={viewportMode === 'desktop'}
            className={`cyber-3d-btn inline-flex h-8 items-center gap-1 rounded-xl border px-2 text-[11px] font-medium cursor-pointer ${
              viewportMode === 'desktop'
                ? 'cyber-3d-cyan-active border-cyan-500/45 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Monitor size={13} />
            <span className="hidden md:inline">Desktop</span>
          </button>

          {onAttachReferenceImage && (
            <>
              <input
                ref={imgUploadRef}
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    onAttachReferenceImage(e.target.files);
                    setCompareMode((curr) => (curr === 'off' ? 'side-by-side' : curr));
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => imgUploadRef.current?.click()}
                title="Upload Reference Screenshot for Visual Comparison"
                className="cyber-3d-btn inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-2 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 cursor-pointer"
              >
                <ImagePlus size={12} />
                <span className="hidden sm:inline">Ref Image</span>
              </button>
            </>
          )}

          {activeReference && (
            <button
              type="button"
              onClick={() =>
                setCompareMode((m) =>
                  m === 'off' ? 'side-by-side' : m === 'side-by-side' ? 'overlay' : 'off',
                )
              }
              title="Toggle Visual Design Comparison (Side-by-Side / Split Slider)"
              className={`cyber-3d-btn inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-mono cursor-pointer ${
                compareMode !== 'off'
                  ? 'cyber-3d-cyan-active border-cyan-500/45 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
              }`}
            >
              {compareMode === 'overlay' ? <SlidersHorizontal size={12} /> : <Columns2 size={12} />}
              <span>
                {compareMode === 'off'
                  ? 'Compare'
                  : compareMode === 'side-by-side'
                    ? 'Side-by-Side'
                    : 'Split Overlay'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setConsoleLines([]);
              onClearConsole?.();
              setRefreshTick((t) => t + 1);
            }}
            title="Refresh Preview"
            aria-label="Refresh Preview"
            className="cyber-3d-btn inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-2 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 cursor-pointer"
          >
            <RefreshCw size={12} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowConsole((v) => !v)}
            title="Toggle Preview Console"
            className={`cyber-3d-btn inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-mono cursor-pointer ${
              showConsole
                ? 'cyber-3d-cyan-active border-cyan-500/45 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
            }`}
          >
            <TerminalSquare size={12} />
            <span>{consoleLines.length}</span>
          </button>
          {onOpenBrowserWindow && (
            <button
              type="button"
              onClick={onOpenBrowserWindow}
              title="Open Expanded Browser Preview Window"
              aria-label="Open Expanded Browser Preview Window"
              className="cyber-3d-btn inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-cyan-500/40 cursor-pointer"
            >
              <ExternalLink size={13} />
            </button>
          )}
          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore preview pane' : 'Maximize preview pane'}
              className="cyber-3d-btn inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
        </div>
      </div>

      {onQuickAction && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-cyan-500/20 bg-slate-50 dark:bg-[#060b16] px-3 py-1.5 font-sans shrink-0">
          <button
            type="button"
            onClick={() => onQuickAction('test')}
            className="cyber-3d-btn inline-flex h-7 items-center gap-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-2.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/45 cursor-pointer whitespace-nowrap"
          >
            <TestTube2 size={11} />
            <span>Test</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickAction('run')}
            className="cyber-3d-btn cyber-3d-emerald-active inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-2.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer whitespace-nowrap"
          >
            <Play size={11} />
            <span>Run</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickAction('edit')}
            className="cyber-3d-btn inline-flex h-7 items-center gap-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-2.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/45 cursor-pointer whitespace-nowrap"
          >
            <Pencil size={11} />
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickAction('fix')}
            className="cyber-3d-btn cyber-3d-amber-active inline-flex h-7 items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 cursor-pointer whitespace-nowrap"
          >
            <Wrench size={11} />
            <span>Fix</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickAction('build')}
            className="cyber-3d-btn inline-flex h-7 items-center gap-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-2.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/45 cursor-pointer whitespace-nowrap"
          >
            <Hammer size={11} />
            <span>Build</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickAction('download')}
            className="cyber-3d-btn cyber-3d-cyan-active inline-flex h-7 items-center gap-1 rounded-lg border border-cyan-500/45 bg-cyan-500/15 px-2.5 text-[11px] font-medium text-cyan-700 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer whitespace-nowrap"
          >
            <Download size={11} />
            <span>Download</span>
          </button>
        </div>
      )}

      {/* Visual Compare Control Strip */}
      {compareMode !== 'off' && activeReference && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/25 bg-[#081224] px-3 py-1.5 text-[10px] text-cyan-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono font-bold uppercase">Visual Compare:</span>
            {referenceImages.length > 1 && (
              <select
                value={selectedRefIdx}
                onChange={(e) => setSelectedRefIdx(Number(e.target.value))}
                className="rounded border border-cyan-500/40 bg-[#040914] px-1.5 py-0.5 text-[10px] font-mono"
              >
                {referenceImages.map((img, i) => (
                  <option key={img.id} value={i}>
                    {img.name}
                  </option>
                ))}
              </select>
            )}
            <span className="text-slate-400 truncate">
              Honest fidelity: layout &amp; styling reconstructed from visual inspection; proprietary fonts/stock photos approximated locally.
            </span>
          </div>
          {compareMode === 'overlay' && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono">Split {sliderPct}%</span>
              <input
                type="range"
                min={0}
                max={100}
                value={sliderPct}
                onChange={(e) => setSliderPct(Number(e.target.value))}
                aria-label="Visual comparison split slider"
                className="w-28 accent-cyan-400"
              />
            </div>
          )}
        </div>
      )}

      {/* Sandboxed Viewport */}
      <div className="flex-1 min-h-0 flex items-center justify-center overflow-auto p-2 bg-slate-200/70 dark:bg-[#04070e]">
        {compareMode === 'side-by-side' && activeReference ? (
          <div className="grid h-full w-full grid-cols-1 md:grid-cols-2 gap-2">
            <div className="flex flex-col min-h-0 rounded-lg border border-cyan-500/35 bg-[#060b16] overflow-hidden">
              <div className="border-b border-white/10 px-2.5 py-1 text-[10px] font-mono text-cyan-300">
                Reference: {activeReference.name}
              </div>
              <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-2 bg-black/40">
                <img
                  src={activeReference.dataUrl}
                  alt={activeReference.name}
                  className="max-h-full max-w-full object-contain rounded"
                />
              </div>
            </div>
            <div className="flex flex-col min-h-0 rounded-lg border border-slate-300 dark:border-white/10 bg-white overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-900 px-2.5 py-1 text-[10px] font-mono text-emerald-300">
                Live Rendered Preview
              </div>
              <iframe
                key={`${refreshTick}-${refreshNonce}`}
                title="Live Website Preview"
                sandbox="allow-scripts allow-modals"
                referrerPolicy="no-referrer"
                srcDoc={bundle.html}
                className="h-full w-full border-0 bg-white flex-1"
              />
            </div>
          </div>
        ) : (
          <div
            className={`relative h-full bg-white shadow-xl overflow-hidden transition-all ${
              viewportMode === 'phone'
                ? 'w-[375px] max-w-full rounded-2xl border-4 border-slate-800'
                : viewportMode === 'tablet'
                  ? 'w-[768px] max-w-full rounded-2xl border-4 border-slate-700'
                  : 'w-full rounded-2xl border border-slate-300 dark:border-white/10'
            }`}
          >
            {compareMode === 'overlay' && activeReference && (
              <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden bg-slate-950/90 flex items-center justify-center">
                <img
                  src={activeReference.dataUrl}
                  alt={activeReference.name}
                  className="h-full w-full object-contain opacity-90"
                />
              </div>
            )}
            <div
              className="relative z-20 h-full w-full"
              style={
                compareMode === 'overlay' && activeReference
                  ? { clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }
                  : undefined
              }
            >
              <iframe
                key={`${refreshTick}-${refreshNonce}`}
                title="Live Website Preview"
                sandbox="allow-scripts allow-modals"
                referrerPolicy="no-referrer"
                srcDoc={bundle.html}
                className="h-full w-full border-0 bg-white"
              />
            </div>
            {compareMode === 'overlay' && activeReference && (
              <div
                className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)]"
                style={{ left: `${sliderPct}%` }}
              />
            )}
          </div>
        )}
      </div>

      {/* Live Preview Console */}
      {showConsole && (
        <div className="max-h-32 overflow-y-auto border-t border-slate-200 dark:border-white/10 bg-slate-950 px-3 py-1.5 font-mono text-[11px] text-slate-200 shrink-0">
          <div className="flex items-center justify-between font-sans text-[11px] font-medium text-slate-400 mb-1">
            <span>Preview console</span>
            <button
              type="button"
              onClick={() => {
                setConsoleLines([]);
                onClearConsole?.();
              }}
              className="hover:text-white cursor-pointer"
            >
              Clear
            </button>
          </div>
          {consoleLines.length === 0 ? (
            <div className="text-slate-500">No console messages from preview.</div>
          ) : (
            consoleLines.map((line) => (
              <div
                key={line.id}
                className={
                  line.level === 'error'
                    ? 'text-rose-400'
                    : line.level === 'warn'
                      ? 'text-amber-300'
                      : 'text-cyan-200'
                }
              >
                [{line.level}] {line.text}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
