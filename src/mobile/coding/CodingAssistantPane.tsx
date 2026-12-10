import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCheck2,
  Globe,
  ImagePlus,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Paperclip,
  PhoneCall,
  PhoneOff,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { LiveState } from '../../lib/audio';
import {
  extractWorkspaceOperations,
  type DeepResearchResult,
  type WorkspaceOperations,
} from './aiProtocol';
import type {
  CodingMessage,
  ProposedFilePatch,
  ReferenceImageItem,
  StudioVoiceSettings,
  VoiceConversationPhase,
} from './types';

interface CodingAssistantPaneProps {
  messages: CodingMessage[];
  streamingText: string;
  busy: boolean;
  agentStatusText?: string | null;
  voiceListening: boolean;
  voicePartial: string;
  voiceLevel: number;
  voiceSpeaking: boolean;
  voicePhase?: VoiceConversationPhase;
  voiceError: string | null;
  callState?: LiveState;
  callSeconds?: number;
  onToggleVoiceCall?: () => void;
  clarificationPrompt: string | null;
  voiceSettings: StudioVoiceSettings;
  selectedModel: string;
  hasSelection: boolean;
  hasDiagnostics: boolean;
  isMaximized?: boolean;
  canUndo?: boolean;
  undoLabel?: string;
  researchLoading?: boolean;
  researchResult?: DeepResearchResult | null;
  researchError?: string | null;
  referenceImages?: ReferenceImageItem[];
  draftVoiceText?: string | null;
  onConsumeDraftVoiceText?: () => void;
  onAttachUploadFiles?: (files: FileList) => void;
  onRemoveReferenceImage?: (id: string) => void;
  onToggleMaximize?: () => void;
  onSendPrompt: (text: string, source?: 'text' | 'voice') => void;
  onStopGeneration: () => void;
  onToggleMic: () => void;
  onStopSpeaking: () => void;
  onClearChat: () => void;
  onApplyPatches: (patches: ProposedFilePatch[]) => void;
  onApplyOperations?: (ops: WorkspaceOperations) => void;
  onUpdateVoiceSettings: (patch: Partial<StudioVoiceSettings>) => void;
  onUpdateModel: (model: string) => void;
  onDismissClarification: () => void;
  onRunQuickFix: () => void;
  onUndoWorkspace?: () => void;
  onRunResearch?: (query: string) => void;
  onClearResearch?: () => void;
}

const QUICK_ACTIONS = [
  {
    label: 'Generate',
    prompt: 'Generate complete clean code for the active file feature.',
  },
  {
    label: 'Debug',
    prompt: 'Debug the current workspace code, identify root causes, and return fixed files.',
  },
  {
    label: 'Explain',
    prompt: 'Explain how the active file works step by step clearly.',
  },
  {
    label: 'Optimize',
    prompt: 'Optimize performance, memory usage, and readability of the active file.',
  },
  {
    label: 'Refactor',
    prompt: 'Refactor the active code into clean modular functions and best practices.',
  },
  {
    label: 'Website',
    prompt: 'Build a responsive modern HTML, CSS, and JavaScript web application in index.html, styles.css, and app.js.',
  },
  {
    label: 'API / DB',
    prompt: 'Show a clean, secure REST API + database integration module for this project.',
  },
  {
    label: 'Android',
    prompt: 'Provide clean Android (Java/Kotlin) integration code matching best practices.',
  },
];

export const CodingAssistantPane: React.FC<CodingAssistantPaneProps> = ({
  messages,
  streamingText,
  busy,
  agentStatusText = null,
  voiceListening,
  voicePartial,
  voiceLevel,
  voiceSpeaking,
  voicePhase = 'idle',
  voiceError,
  callState = 'disconnected',
  callSeconds = 0,
  onToggleVoiceCall,
  clarificationPrompt,
  voiceSettings,
  selectedModel,
  hasSelection,
  hasDiagnostics,
  isMaximized,
  canUndo = false,
  undoLabel = '',
  researchLoading = false,
  researchResult = null,
  researchError = null,
  referenceImages = [],
  draftVoiceText,
  onConsumeDraftVoiceText,
  onAttachUploadFiles,
  onRemoveReferenceImage,
  onToggleMaximize,
  onSendPrompt,
  onStopGeneration,
  onToggleMic,
  onStopSpeaking,
  onClearChat,
  onApplyPatches,
  onApplyOperations,
  onUpdateVoiceSettings,
  onUpdateModel,
  onDismissClarification,
  onRunQuickFix,
  onUndoWorkspace,
  onRunResearch,
  onClearResearch,
}) => {
  const [input, setInput] = useState('');
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [appliedMsgIds, setAppliedMsgIds] = useState<Set<string>>(() => new Set());
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdTriggeredRef = useRef(false);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    if (draftVoiceText && draftVoiceText.trim()) {
      setInput((prev) => (prev.trim() ? `${prev.trim()} ${draftVoiceText.trim()}` : draftVoiceText.trim()));
      onConsumeDraftVoiceText?.();
    }
  }, [draftVoiceText, onConsumeDraftVoiceText]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText, voicePartial, clarificationPrompt]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if ((!trimmed && referenceImages.length === 0) || busy) return;
    setInput('');
    onSendPrompt(
      trimmed || 'Analyze the attached image(s) and generate complete responsive code replicating the UI design.',
      'text',
    );
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      /* ignore */
    }
  };

  const lastUserPrompt = [...messages].reverse().find((m) => m.role === 'user')?.text || '';
  const callActive = callState === 'listening' || callState === 'speaking';
  const callConnecting = callState === 'connecting';
  const callMins = String(Math.floor(callSeconds / 60)).padStart(2, '0');
  const callSecs = String(callSeconds % 60).padStart(2, '0');
  const statusLine =
    agentStatusText ||
    (voiceListening
      ? 'Listening'
      : callActive
        ? `Live call ${callMins}:${callSecs}`
        : callConnecting
          ? 'Connecting call'
          : busy || voicePhase === 'processing' || voicePhase === 'understanding' || voicePhase === 'generating'
            ? 'Thinking'
            : voiceSpeaking || voicePhase === 'speaking'
              ? 'Speaking'
              : 'Ready');

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100 font-sans">
      {/* Assistant Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#080c16] px-3 py-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles size={14} className="text-cyan-600 dark:text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold truncate">Coding Agent</span>
              <span
                aria-label={`Agent status: ${statusLine}`}
                className="text-[11px] font-medium text-cyan-700 dark:text-cyan-300 truncate"
              >
                · {statusLine}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <select
            aria-label="Coding Assistant AI Model"
            value={selectedModel}
            onChange={(e) => onUpdateModel(e.target.value)}
            className="h-7 max-w-[115px] rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0d1424] px-1.5 text-[11px] font-sans outline-none"
          >
            <option value="auto">Auto (Best)</option>
            <option value="gemini-4-hydrogen">Gemini 4 Hydrogen</option>
            <option value="gemini-3.5-flash">Gemini 3.5 Flash</option>
            <option value="gemini-3.8-flash">Gemini 3.8 Flash</option>
            <option value="gemini-3.1-pro-preview">Gemini 3.1 Pro</option>
            <option value="gemini-2.5-flash">Gemini 2.5 Flash</option>
          </select>

          {canUndo && onUndoWorkspace && (
            <button
              type="button"
              onClick={onUndoWorkspace}
              title={undoLabel ? `Undo: ${undoLabel}` : 'Undo last edit'}
              aria-label="Undo last edit"
              className="inline-flex h-7 items-center gap-1 rounded border border-amber-500/45 bg-amber-500/12 px-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 cursor-pointer"
            >
              <RotateCcw size={11} />
              <span className="hidden sm:inline">Undo</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowVoiceSettings((v) => !v)}
            title="Voice Coding Audio Settings (AEC / Noise Suppression / VAD)"
            aria-expanded={showVoiceSettings}
            className={`cyber-3d-btn inline-flex h-7 w-7 items-center justify-center rounded border cursor-pointer ${
              showVoiceSettings
                ? 'cyber-3d-cyan-active border-cyan-500/50 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
            }`}
          >
            <SlidersHorizontal size={12} />
          </button>

          <button
            type="button"
            onClick={onClearChat}
            title="Clear Coding Chat History"
            aria-label="Clear Coding Chat History"
            className="cyber-3d-btn inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 dark:border-white/10 text-slate-500 hover:text-rose-500 cursor-pointer"
          >
            <Trash2 size={12} />
          </button>

          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore AI Assistant' : 'Maximize AI Assistant'}
              className="cyber-3d-btn inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              {isMaximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            </button>
          )}
        </div>
      </div>

      {/* Independent Voice Audio & AEC Settings Drawer */}
      {showVoiceSettings && (
        <div className="cyber-panel-enter border-b border-slate-200 dark:border-white/10 bg-slate-100/90 dark:bg-[#0b1220] p-3 text-xs space-y-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <span className="font-sans text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
              Voice and noise filter settings
            </span>
            <select
              aria-label="Coding Voice Recognition Language"
              value={voiceSettings.language}
              onChange={(e) =>
                onUpdateVoiceSettings({
                  language: e.target.value as StudioVoiceSettings['language'],
                })
              }
              className="rounded border border-slate-300 dark:border-white/15 bg-white dark:bg-[#070b14] px-2 py-0.5 text-[11px] font-mono"
            >
              <option value="en-US">English (US)</option>
              <option value="en-IN">English (India)</option>
              <option value="hi-IN">Hindi / Hinglish</option>
              <option value="bn-IN">Bengali</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceSettings.speakReplies}
                onChange={(e) => onUpdateVoiceSettings({ speakReplies: e.target.checked })}
              />
              <span>Speak answers aloud</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceSettings.continuousLoop || voiceSettings.voiceInputMode === 'continuous'}
                onChange={(e) =>
                  onUpdateVoiceSettings({
                    continuousLoop: e.target.checked,
                    voiceInputMode: e.target.checked ? 'continuous' : 'push-to-talk',
                  })
                }
              />
              <span>Continuous listening</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(voiceSettings.reviewBeforeSend)}
                onChange={(e) => onUpdateVoiceSettings({ reviewBeforeSend: e.target.checked })}
              />
              <span>Review before sending</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceSettings.noiseSuppression}
                onChange={(e) => onUpdateVoiceSettings({ noiseSuppression: e.target.checked })}
              />
              <span>Noise suppression</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceSettings.echoCancellation}
                onChange={(e) => onUpdateVoiceSettings({ echoCancellation: e.target.checked })}
              />
              <span>Echo cancellation</span>
            </label>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
              Voice Sensitivity ({voiceSettings.vadSensitivity}%)
            </span>
            <input
              type="range"
              min={20}
              max={95}
              value={voiceSettings.vadSensitivity}
              onChange={(e) =>
                onUpdateVoiceSettings({ vadSensitivity: Number(e.target.value) })
              }
              className="w-full accent-cyan-500"
            />
          </div>
        </div>
      )}

      {/* Quick Coding Prompts */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 dark:border-white/10 px-3 py-2 font-sans shrink-0">
        {hasDiagnostics && (
          <button
            type="button"
            onClick={onRunQuickFix}
            disabled={busy}
            className="cyber-3d-btn cyber-3d-amber-active inline-flex items-center gap-1 rounded-xl border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0 cursor-pointer"
          >
            Fix errors
          </button>
        )}
        {onRunResearch && (
          <button
            type="button"
            disabled={busy || researchLoading}
            onClick={() => {
              const q = input.trim() || lastUserPrompt || 'Best practices and up-to-date docs for this project stack';
              onRunResearch(q);
            }}
            className="cyber-3d-btn inline-flex items-center gap-1 rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-2.5 py-1 text-[11px] font-medium text-cyan-700 dark:text-cyan-200 shrink-0 disabled:opacity-40 cursor-pointer"
          >
            {researchLoading ? <Loader2 size={10} className="animate-spin" /> : <Globe size={10} />}
            <span>Research</span>
          </button>
        )}
        {QUICK_ACTIONS.map((qa) => (
          <button
            key={qa.label}
            type="button"
            disabled={busy}
            onClick={() =>
              onSendPrompt(
                hasSelection ? `${qa.prompt} Focus on my selected snippet.` : qa.prompt,
                'text',
              )
            }
            className="cyber-3d-btn rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-cyan-500/40 shrink-0 disabled:opacity-40 cursor-pointer"
          >
            {qa.label}
          </button>
        ))}
      </div>

      {(researchLoading || researchResult || researchError) && (
        <div className="border-b border-indigo-500/30 bg-indigo-500/5 px-3 py-2 text-xs space-y-1.5 shrink-0 max-h-48 overflow-y-auto">
          <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
            <span className="inline-flex items-center gap-1.5">
              {researchLoading ? <Loader2 size={11} className="animate-spin" /> : <Globe size={11} />}
              <span>{researchLoading ? 'Running Grounded Web Research...' : researchResult?.summary || 'Research Brief'}</span>
            </span>
            {onClearResearch && !researchLoading && (
              <button
                type="button"
                onClick={onClearResearch}
                className="text-slate-500 hover:text-rose-500 cursor-pointer"
                aria-label="Close research brief"
              >
                <X size={12} />
              </button>
            )}
          </div>
          {researchError && <div className="text-[11px] font-mono text-rose-600 dark:text-rose-300">{researchError}</div>}
          {researchResult?.report && (
            <div className="whitespace-pre-wrap text-[11px] text-slate-700 dark:text-slate-200 leading-relaxed">
              {researchResult.report}
            </div>
          )}
          {researchResult?.sources && researchResult.sources.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {researchResult.sources.map((src) => (
                <a
                  key={src.index}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-indigo-500/35 bg-white dark:bg-[#0d1424] px-2 py-0.5 text-[10px] font-mono text-indigo-700 dark:text-indigo-200 hover:border-cyan-500/50"
                >
                  <span>[{src.index}]</span>
                  <span className="max-w-[140px] truncate">{src.title}</span>
                  <ExternalLink size={9} />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Chat Conversation Stream */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 && !streamingText && (
          <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0d1424] p-3.5 text-xs space-y-2">
            <div className="font-semibold text-cyan-700 dark:text-cyan-300">
              DARK MASK AI — Coding Assistant
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Ask me to build multi-file apps, fix errors in your editor, explain code, refactor logic, or use the dedicated Coding Voice Mic below for hands-free spoken coding assistance.
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const isApplied = appliedMsgIds.has(msg.id);
          return (
            <div
              key={msg.id}
              className={`rounded-xl border p-3 text-xs leading-relaxed ${
                isUser
                  ? 'ml-4 border-cyan-500/35 bg-cyan-500/10 text-slate-900 dark:text-cyan-50'
                  : msg.error
                    ? 'mr-2 border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                    : 'mr-2 border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1322] text-slate-800 dark:text-slate-100'
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 font-sans text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-semibold">
                  {isUser ? (msg.source === 'voice' ? 'You (Voice)' : 'You') : 'Coding AI'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopy(msg.id, msg.text)}
                    className="inline-flex items-center gap-1 hover:text-cyan-500 cursor-pointer"
                  >
                    {copiedId === msg.id ? <CheckCircle2 size={11} /> : <Copy size={11} />}
                    <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                  </button>
                  {msg.error && lastUserPrompt && (
                    <button
                      type="button"
                      onClick={() => onSendPrompt(lastUserPrompt, 'text')}
                      className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-300 hover:underline cursor-pointer"
                    >
                      <RotateCcw size={11} />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              </div>

              {msg.images && msg.images.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {msg.images.map((img, idx) => (
                    <img
                      key={`${msg.id}-img-${idx}`}
                      src={img.dataUrl}
                      alt={img.name}
                      className="h-16 w-24 rounded-lg border border-cyan-500/35 object-cover"
                    />
                  ))}
                </div>
              )}

              <div className="whitespace-pre-wrap break-words font-sans">{msg.text}</div>

              {(() => {
                const ops = extractWorkspaceOperations(msg.text, null);
                const patches = msg.proposedFiles?.length ? msg.proposedFiles : ops.patches;
                const totalOps =
                  patches.length + ops.deletes.length + ops.renames.length + ops.installs.length;
                if (totalOps === 0) return null;
                const summaryParts: string[] = [];
                if (patches.length) summaryParts.push(`${patches.length} file(s)`);
                if (ops.installs.length) summaryParts.push(`${ops.installs.length} pkg`);
                if (ops.renames.length) summaryParts.push(`${ops.renames.length} rename`);
                if (ops.deletes.length) summaryParts.push(`${ops.deletes.length} delete`);
                return (
                  <div className="mt-2.5 pt-2 border-t border-slate-200 dark:border-white/10 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (onApplyOperations) {
                          onApplyOperations({ ...ops, patches });
                        } else if (patches.length) {
                          onApplyPatches(patches);
                        }
                        setAppliedMsgIds((prev) => new Set(prev).add(msg.id));
                      }}
                      className={`cyber-3d-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-mono font-semibold transition cursor-pointer ${
                        isApplied
                          ? 'cyber-3d-emerald-active border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'cyber-3d-cyan-active border-cyan-500/45 bg-cyan-500/15 text-cyan-700 dark:text-cyan-200 hover:bg-cyan-500/25'
                      }`}
                    >
                      <FileCheck2 size={13} />
                      <span>
                        {isApplied
                          ? `Applied (${summaryParts.join(' · ')})`
                          : `Apply to Project (${summaryParts.join(' · ')})`}
                      </span>
                    </button>
                  </div>
                );
              })()}
            </div>
          );
        })}

        {streamingText && (() => {
          const fileMatches = [...streamingText.matchAll(/(?:FILE|File|Path)\s*:\s*`?([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)`?/g)];
          const activeFileTag = fileMatches.length ? fileMatches[fileMatches.length - 1][1] : null;
          const lineCount = streamingText.split('\n').length;
          return (
            <div className="mr-2 rounded-2xl border border-cyan-500/35 bg-white dark:bg-[#0c1322] p-3 text-xs leading-relaxed">
              <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-cyan-600 dark:text-cyan-300">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Loader2 size={11} className="animate-spin" />
                  <span>{activeFileTag ? `Writing ${activeFileTag}...` : 'Writing code...'}</span>
                </span>
                <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">{lineCount} lines</span>
              </div>
              <div className="whitespace-pre-wrap break-words font-mono text-[11px]">{streamingText}</div>
            </div>
          );
        })()}

        {busy && !streamingText && (
          <div className="mr-2 flex items-center gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1322] px-3 py-2.5 text-xs font-mono text-slate-600 dark:text-slate-300">
            <Loader2 size={14} className="animate-spin text-cyan-500" />
            <span>Analyzing workspace &amp; generating solution...</span>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Live Voice Status / Clarification Banner */}
      {(voiceListening || voiceSpeaking || (voicePhase !== 'idle' && voicePhase !== 'complete') || voiceError || clarificationPrompt) && (
        <div className="cyber-panel-enter border-t border-slate-200 dark:border-white/10 bg-slate-100/90 dark:bg-[#0a1222] px-3 py-2 text-xs space-y-1.5 shrink-0">
          {!voiceListening && !voiceSpeaking && (voicePhase === 'processing' || voicePhase === 'understanding' || voicePhase === 'generating') && (
            <div className="flex items-center gap-2 font-mono text-[11px] text-cyan-700 dark:text-cyan-300">
              <Loader2 size={12} className="animate-spin shrink-0" />
              <span>Voice phase: {voicePhase}...</span>
            </div>
          )}
          {voiceListening && (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Mic size={13} className="text-rose-500 shrink-0" />
                <span className="font-mono text-[11px] text-cyan-700 dark:text-cyan-300 truncate">
                  {voicePartial ? `"${voicePartial}"` : 'Listening (Noise & Echo filter ON)...'}
                </span>
              </div>
              <div className="h-2 w-16 overflow-hidden rounded-full bg-slate-300 dark:bg-white/10 shrink-0">
                <div
                  className="h-full bg-cyan-500 transition-all duration-75"
                  style={{ width: `${Math.min(100, Math.round(voiceLevel * 100))}%` }}
                />
              </div>
            </div>
          )}

          {voiceSpeaking && (
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                <Volume2 size={13} />
                <span>Speaking answer aloud...</span>
              </span>
              <button
                type="button"
                onClick={onStopSpeaking}
                className="cyber-3d-btn cyber-3d-rose-active inline-flex items-center gap-1 rounded border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 text-[10px] font-mono text-rose-700 dark:text-rose-200 cursor-pointer"
              >
                <VolumeX size={11} />
                <span>Stop Voice</span>
              </button>
            </div>
          )}

          {clarificationPrompt && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
              <span>{clarificationPrompt}</span>
              <button
                type="button"
                onClick={onDismissClarification}
                className="font-mono text-[10px] underline shrink-0 cursor-pointer"
              >
                OK
              </button>
            </div>
          )}

          {voiceError && (
            <div className="text-[11px] text-rose-600 dark:text-rose-300">{voiceError}</div>
          )}
        </div>
      )}

      {/* Attached Reference Images Bar */}
      {referenceImages.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto border-t border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-[#081020] px-2.5 py-1.5 shrink-0">
          {referenceImages.map((img) => (
            <div
              key={img.id}
              className="relative flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-white dark:bg-[#0d162a] p-1 pr-6 text-[10px] shrink-0"
            >
              <img
                src={img.dataUrl}
                alt={img.name}
                className="h-8 w-8 rounded object-cover"
              />
              <span className="max-w-[90px] truncate font-mono text-slate-700 dark:text-slate-200">
                {img.name}
              </span>
              {onRemoveReferenceImage && (
                <button
                  type="button"
                  onClick={() => onRemoveReferenceImage(img.id)}
                  aria-label={`Remove ${img.name}`}
                  className="absolute right-1 top-1 rounded p-0.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onSendPrompt(
                'Inspect the attached UI screenshot(s) carefully and generate complete, responsive HTML, CSS, and JavaScript files inside this project matching the visual layout and palette.',
                'text',
              )
            }
            className="cyber-3d-btn cyber-3d-cyan-active inline-flex items-center gap-1 rounded-lg border border-cyan-500/45 bg-cyan-500/15 px-2.5 py-1 text-[10px] font-mono font-bold text-cyan-700 dark:text-cyan-200 shrink-0 cursor-pointer"
          >
            <ImagePlus size={12} />
            <span>Clone UI to Code</span>
          </button>
        </div>
      )}

      {/* Unified Input: Type, Tap/Hold Mic, or Start Live Call */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 border-t border-slate-200 dark:border-white/10 bg-white dark:bg-[#080c16] p-2 shrink-0"
      >
        <input
          ref={uploadInputRef}
          type="file"
          multiple
          accept="image/*,.xml,.txt,.html,.htm,.css,.js,.mjs,.jsx,.ts,.tsx,.java,.kt,.kts,.py,.sql,.json,.md,.zip"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              onAttachUploadFiles?.(e.target.files);
            }
            e.target.value = '';
          }}
        />
        {onAttachUploadFiles && (
          <button
            type="button"
            onClick={() => uploadInputRef.current?.click()}
            title="Attach screenshot or file"
            aria-label="Upload Image or File"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:border-cyan-500/50 hover:text-cyan-400 cursor-pointer"
          >
            <Paperclip size={15} />
          </button>
        )}

        <button
          type="button"
          onPointerDown={() => {
            holdTriggeredRef.current = false;
            if (!voiceListening) {
              holdTimerRef.current = window.setTimeout(() => {
                holdTriggeredRef.current = true;
                suppressNextClickRef.current = true;
                onToggleMic();
              }, 350);
            }
          }}
          onPointerUp={() => {
            if (holdTimerRef.current !== null) {
              window.clearTimeout(holdTimerRef.current);
              holdTimerRef.current = null;
            }
            if (holdTriggeredRef.current && voiceListening) {
              suppressNextClickRef.current = true;
              onToggleMic();
            }
            holdTriggeredRef.current = false;
          }}
          onPointerCancel={() => {
            if (holdTimerRef.current !== null) {
              window.clearTimeout(holdTimerRef.current);
              holdTimerRef.current = null;
            }
            holdTriggeredRef.current = false;
          }}
          onClick={() => {
            if (suppressNextClickRef.current) {
              suppressNextClickRef.current = false;
              return;
            }
            onToggleMic();
          }}
          aria-label="Coding Studio Microphone"
          aria-pressed={voiceListening}
          title={voiceListening ? 'Tap to stop listening' : 'Tap or hold to speak'}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition cursor-pointer ${
            voiceListening
              ? 'border-rose-500 bg-rose-500/20 text-rose-600 dark:text-rose-300'
              : 'border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-cyan-600 dark:text-cyan-400 hover:border-cyan-500/50'
          }`}
        >
          {voiceListening ? <MicOff size={16} /> : <Mic size={16} />}
        </button>

        {onToggleVoiceCall && (
          <button
            type="button"
            onClick={onToggleVoiceCall}
            aria-label={callActive ? 'End Live Call' : 'Start Live Call'}
            aria-pressed={callActive || callConnecting}
            title={callActive ? `Live call (${callMins}:${callSecs}) — tap to end` : 'Start Live Call with coding agent'}
            className={`flex h-10 shrink-0 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition cursor-pointer ${
              callActive
                ? 'border-rose-500/60 bg-rose-500/20 text-rose-600 dark:text-rose-200'
                : callConnecting
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-200'
                  : 'border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-cyan-600 dark:text-cyan-300 hover:border-cyan-500/50'
            }`}
          >
            {callActive ? <PhoneOff size={14} /> : <PhoneCall size={14} />}
            <span className="hidden sm:inline">{callActive ? 'End' : callConnecting ? '...' : 'Call'}</span>
          </button>
        )}

        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="Ask Coding AI"
          placeholder={
            voiceListening
              ? voicePartial || 'Listening...'
              : 'Describe what to build, fix, or update...'
          }
          className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0d1424] px-3 py-2 text-xs font-sans text-slate-900 dark:text-white outline-none placeholder:text-slate-500"
        />

        {busy ? (
          <button
            type="button"
            onClick={onStopGeneration}
            aria-label="Stop AI response"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-rose-500/50 bg-rose-500/15 text-rose-600 dark:text-rose-300 cursor-pointer"
          >
            <Square size={14} />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() && referenceImages.length === 0}
            aria-label="Send coding instruction"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-cyan-500/50 bg-cyan-500/20 text-cyan-700 dark:text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40 cursor-pointer"
          >
            <Send size={15} />
          </button>
        )}
      </form>
    </div>
  );
};
