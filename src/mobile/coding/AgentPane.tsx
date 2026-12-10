import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileCode2,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Plus,
  Send,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import type { LiveState } from '../../lib/audio';
import type { StreamingEditorFile } from './CodeEditorPane';
import type { StudioApiKeyRequirement } from './studioSecrets';
import type { CodingMessage, ReferenceImageItem, StudioNode } from './types';

export interface StudioLinkAttachment {
  id: string;
  url: string;
  mode: 'button' | 'reference';
}

interface AgentPaneProps {
  projectName: string;
  streamingFile: StreamingEditorFile | null;
  activeFile: StudioNode | null;
  streamingCompletedPaths: string[];
  busy: boolean;
  statusLine: string;
  latestUserInstruction: string;
  latestAgentSummary: string;
  voiceListening: boolean;
  voicePartial: string;
  voiceSpeaking: boolean;
  callState: LiveState;
  callSeconds: number;
  clarificationPrompt: string | null;
  pendingApiKeyRequest: StudioApiKeyRequirement | null;
  referenceImages: ReferenceImageItem[];
  attachedLinks: StudioLinkAttachment[];
  draftText: string | null;
  onConsumeDraftText: () => void;
  onOpenFileInCode: (path: string) => void;
  onSendInstruction: (prompt: string, source?: 'text' | 'voice') => void;
  onStopGeneration: () => void;
  onAttachPhotos: (files: FileList) => void;
  onRemovePhoto: (id: string) => void;
  onAddLink: (url: string, mode: 'button' | 'reference') => void;
  onRemoveLink: (id: string) => void;
  onToggleMic: () => void;
  onToggleCall: () => void;
  onStopSpeaking: () => void;
  onDismissClarification: () => void;
  onSubmitApiKey: (service: string, keyValue: string) => Promise<void>;
  onDismissApiKeyRequest: () => void;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function extractLatestInstructionFromChat(
  messages: CodingMessage[],
  callTranscript: CodingMessage[],
): string {
  const lastChatUser = [...messages].reverse().find((m) => m.role === 'user');
  const lastCallUser = [...callTranscript].reverse().find((m) => m.role === 'user');
  if (lastCallUser && (!lastChatUser || lastCallUser.at >= lastChatUser.at)) {
    return lastCallUser.text;
  }
  return lastChatUser?.text || '';
}

export function extractConciseAgentSummary(
  messages: CodingMessage[],
  callTranscript: CodingMessage[],
): string {
  const lastModel = [...messages].reverse().find((m) => m.role === 'model');
  const lastCallModel = [...callTranscript].reverse().find((m) => m.role === 'model');
  const candidate =
    lastCallModel && (!lastModel || lastCallModel.at >= lastModel.at)
      ? lastCallModel
      : lastModel;
  if (!candidate?.text) return '';

  const cleaned = candidate.text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/(?:^|\n)\s*(?:FILE|File|Path|DELETE_FILE|RENAME_FILE|INSTALL_PACKAGE|NEED_API_KEY|FETCH_PRODUCT_PHOTOS)\s*:[^\n]*/g, ' ')
    .replace(/[*_`#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return candidate.proposedFiles?.length
      ? `Updated ${candidate.proposedFiles.map((p) => p.path).slice(0, 3).join(', ')}. Preview is ready.`
      : '';
  }
  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.slice(0, 2).join(' ').slice(0, 220);
}

export const AgentPane: React.FC<AgentPaneProps> = ({
  projectName,
  streamingFile,
  activeFile,
  streamingCompletedPaths,
  busy,
  statusLine,
  latestUserInstruction,
  latestAgentSummary,
  voiceListening,
  voicePartial,
  voiceSpeaking,
  callState,
  callSeconds,
  clarificationPrompt,
  pendingApiKeyRequest,
  referenceImages,
  attachedLinks,
  draftText,
  onConsumeDraftText,
  onOpenFileInCode,
  onSendInstruction,
  onStopGeneration,
  onAttachPhotos,
  onRemovePhoto,
  onAddLink,
  onRemoveLink,
  onToggleMic,
  onToggleCall,
  onStopSpeaking,
  onDismissClarification,
  onSubmitApiKey,
  onDismissApiKeyRequest,
}) => {
  const [input, setInput] = useState('');
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [linkComposerOpen, setLinkComposerOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkMode, setLinkMode] = useState<'button' | 'reference'>('button');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [savingApiKey, setSavingApiKey] = useState(false);
  const [autoFollowScroll, setAutoFollowScroll] = useState(true);

  const codeViewportRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (draftText) {
      setInput(draftText);
      onConsumeDraftText();
    }
  }, [draftText, onConsumeDraftText]);

  const displayedPath = streamingFile?.path || activeFile?.path || '';
  const displayedCode = useMemo(() => {
    if (streamingFile) return streamingFile.content;
    if (activeFile?.kind === 'file') {
      const content = activeFile.content || '';
      if (content.startsWith('data:image/')) {
        return `// Binary WebP image asset: ${activeFile.path}\n// Ready for responsive UI rendering & export.`;
      }
      return content;
    }
    return '';
  }, [activeFile, streamingFile]);

  const codeLines = useMemo(() => {
    if (!displayedCode) return [];
    return displayedCode.split('\n');
  }, [displayedCode]);

  const totalLines = codeLines.length;
  const isStreamingCode = Boolean(streamingFile);

  // Smooth smart auto-scroll to cursor head when streaming code line-by-line
  useEffect(() => {
    const el = codeViewportRef.current;
    if (!el || !autoFollowScroll) return;
    el.scrollTop = el.scrollHeight;
  }, [totalLines, displayedPath, autoFollowScroll]);

  const handleCodeScroll = () => {
    const el = codeViewportRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoFollowScroll(distanceFromBottom < 48);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = input.trim();
    if (!clean && referenceImages.length === 0 && attachedLinks.length === 0) return;
    const linkDirectives = attachedLinks
      .map((l) =>
        l.mode === 'button'
          ? `Wire link as real interactive button/CTA: ${l.url}`
          : `Use link as design & layout inspiration only (do not copy proprietary branding/text): ${l.url}`,
      )
      .join('\n');
    const finalPrompt = [clean || 'Build with the attached references.', linkDirectives]
      .filter(Boolean)
      .join('\n');
    setInput('');
    setAttachMenuOpen(false);
    setLinkComposerOpen(false);
    setAutoFollowScroll(true);
    onSendInstruction(finalPrompt, 'text');
  };

  const handleSaveInlineKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingApiKeyRequest || !apiKeyDraft.trim() || savingApiKey) return;
    setSavingApiKey(true);
    try {
      await onSubmitApiKey(pendingApiKeyRequest.service, apiKeyDraft.trim());
      setApiKeyDraft('');
    } finally {
      setSavingApiKey(false);
    }
  };

  const effectiveStatus = voiceListening
    ? 'Listening'
    : busy
      ? statusLine || 'Planning'
      : statusLine || 'Done';

  return (
    <div
      aria-label="AI Agent Code Workspace"
      className="flex h-full min-h-0 flex-col bg-[#050811] text-slate-100 font-sans"
    >
      {/* Code-First File Header: Clickable active filename opens in Code tab */}
      <div className="flex items-center justify-between gap-2 border-b border-cyan-500/20 bg-[#070b16] px-3 py-1.5 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${
              isStreamingCode || busy
                ? 'bg-cyan-400 animate-pulse'
                : effectiveStatus === 'Done'
                  ? 'bg-emerald-400'
                  : 'bg-slate-500'
            }`}
          />
          {displayedPath ? (
            <button
              type="button"
              onClick={() => onOpenFileInCode(displayedPath)}
              title={`Open ${displayedPath} in Code editor`}
              className="inline-flex items-center gap-1.5 min-w-0 font-mono text-xs font-semibold text-cyan-300 hover:text-cyan-200 underline-offset-2 hover:underline cursor-pointer"
            >
              <FileCode2 size={13} className="shrink-0 text-cyan-400" />
              <span className="truncate">{displayedPath}</span>
            </button>
          ) : (
            <span className="font-mono text-xs text-slate-400 truncate">
              {projectName} · workspace ready
            </span>
          )}
          {streamingCompletedPaths.length > 0 && (
            <span className="hidden sm:inline font-mono text-[10px] text-slate-400 tabular-nums">
              +{streamingCompletedPaths.length} written
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {totalLines > 0 && (
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {totalLines} {totalLines === 1 ? 'line' : 'lines'}
            </span>
          )}
          {voiceSpeaking && (
            <button
              type="button"
              onClick={onStopSpeaking}
              className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200 cursor-pointer"
            >
              Mute AI
            </button>
          )}
        </div>
      </div>

      {/* Main Live Code Surface (NO chat bubbles; ONLY live code with line numbers & moving cursor) */}
      <div
        ref={codeViewportRef}
        onScroll={handleCodeScroll}
        className="flex-1 min-h-0 overflow-auto bg-[#04070f] font-mono text-[12px] leading-[1.55] text-slate-200 select-text"
      >
        {totalLines === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center">
            <div className="max-w-sm space-y-1 font-mono text-xs text-slate-500">
              <div className="text-slate-300">// AI Agent Ready — {projectName}</div>
              <div>Speak, call, or type a build command below to stream live code.</div>
            </div>
          </div>
        ) : (
          <div className="min-w-max py-2">
            {codeLines.map((lineText, idx) => {
              const isLastLine = idx === totalLines - 1;
              return (
                <div
                  key={idx}
                  className={`flex px-2 ${
                    isStreamingCode && isLastLine ? 'bg-cyan-500/10' : ''
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="w-10 shrink-0 select-none pr-3 text-right text-[11px] text-slate-600 tabular-nums"
                  >
                    {idx + 1}
                  </span>
                  <span className="whitespace-pre text-slate-100">
                    {lineText}
                    {isStreamingCode && isLastLine && (
                      <span
                        aria-hidden="true"
                        className="ml-0.5 inline-block h-3.5 w-1.5 align-middle bg-cyan-400 animate-pulse"
                      />
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Slim Status & Summary Strip Directly Below Code (zero heavy cards/bubbles) */}
      <div className="border-t border-cyan-500/20 bg-[#070b16] px-3 py-2 space-y-1 shrink-0">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0 truncate text-slate-300">
            <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500 mr-1.5">
              You
            </span>
            <span>
              {voicePartial
                ? `"${voicePartial}"`
                : latestUserInstruction || 'Waiting for instruction'}
            </span>
          </div>
          <span
            className={`shrink-0 font-mono text-[11px] font-semibold ${
              busy || voiceListening
                ? 'text-cyan-300'
                : effectiveStatus === 'Done'
                  ? 'text-emerald-300'
                  : 'text-slate-400'
            }`}
          >
            {effectiveStatus}
          </span>
        </div>

        {clarificationPrompt && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-amber-200">
            <span className="line-clamp-2">{clarificationPrompt}</span>
            <button
              type="button"
              onClick={onDismissClarification}
              className="shrink-0 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Dismiss question"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {pendingApiKeyRequest && (
          <form
            onSubmit={(e) => void handleSaveInlineKey(e)}
            className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]"
          >
            <KeyRound size={13} className="text-amber-300 shrink-0" />
            <span className="text-amber-200">
              {pendingApiKeyRequest.label}: {pendingApiKeyRequest.reason}
            </span>
            <div className="flex w-full items-center gap-1.5 mt-1">
              <input
                type="password"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={pendingApiKeyRequest.placeholder}
                aria-label={pendingApiKeyRequest.label}
                autoComplete="off"
                className="flex-1 min-w-0 h-9 rounded-lg border border-amber-500/40 bg-[#0b1222] px-2.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={!apiKeyDraft.trim() || savingApiKey}
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-cyan-600 px-3 text-xs font-semibold text-white disabled:opacity-45 cursor-pointer shrink-0"
              >
                <ShieldCheck size={13} />
                <span>{savingApiKey ? 'Saving' : 'Save key'}</span>
              </button>
              <button
                type="button"
                onClick={onDismissApiKeyRequest}
                aria-label="Skip API key"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                <X size={13} />
              </button>
            </div>
          </form>
        )}

        {!pendingApiKeyRequest && !clarificationPrompt && latestAgentSummary && !busy && (
          <div className="line-clamp-2 text-[11px] leading-snug text-slate-400">
            {latestAgentSummary}
          </div>
        )}
      </div>

      {/* Attachment Preview Row (only when photos/links staged) */}
      {(referenceImages.length > 0 || attachedLinks.length > 0) && (
        <div className="flex items-center gap-2 overflow-x-auto border-t border-white/10 bg-[#080d1a] px-3 py-1.5 shrink-0">
          {referenceImages.map((img) => (
            <div
              key={img.id}
              className="flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-[#0c1426] pr-1.5 overflow-hidden shrink-0"
            >
              <img src={img.dataUrl} alt={img.name} className="h-7 w-7 object-cover" />
              <span className="max-w-[90px] truncate text-[10px] font-mono text-slate-200">
                {img.name}
              </span>
              <button
                type="button"
                onClick={() => onRemovePhoto(img.id)}
                aria-label={`Remove ${img.name}`}
                className="text-slate-400 hover:text-rose-400 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          {attachedLinks.map((lnk) => (
            <div
              key={lnk.id}
              className="flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-[#0c1426] px-2 py-1 shrink-0"
            >
              <Link2 size={11} className="text-cyan-400 shrink-0" />
              <span className="max-w-[140px] truncate text-[10px] font-mono text-slate-200">
                {lnk.url}
              </span>
              <span className="text-[9px] text-cyan-300">
                {lnk.mode === 'button' ? 'btn' : 'ref'}
              </span>
              <button
                type="button"
                onClick={() => onRemoveLink(lnk.id)}
                aria-label={`Remove ${lnk.url}`}
                className="text-slate-400 hover:text-rose-400 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Compact Inline Attach Drawer for Photos / Links */}
      {attachMenuOpen && (
        <div className="border-t border-cyan-500/25 bg-[#091020] px-3 py-2 space-y-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAttachMenuOpen(false);
                photoInputRef.current?.click();
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/15 bg-[#0d1629] px-3 text-xs font-medium text-slate-200 hover:border-cyan-500/50 cursor-pointer"
            >
              <ImageIcon size={14} className="text-cyan-400" />
              <span>Add Photos</span>
            </button>
            <button
              type="button"
              onClick={() => setLinkComposerOpen((v) => !v)}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/15 bg-[#0d1629] px-3 text-xs font-medium text-slate-200 hover:border-cyan-500/50 cursor-pointer"
            >
              <Link2 size={14} className="text-cyan-400" />
              <span>Attach Link</span>
            </button>
          </div>

          {linkComposerOpen && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="url"
                value={linkUrlInput}
                onChange={(e) => setLinkUrlInput(e.target.value)}
                placeholder="https://youtube.com/... or reference URL"
                className="flex-1 min-w-[180px] h-10 rounded-lg border border-white/15 bg-[#060b16] px-2.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
              />
              <select
                aria-label="Link usage mode"
                value={linkMode}
                onChange={(e) => setLinkMode(e.target.value === 'reference' ? 'reference' : 'button')}
                className="h-10 rounded-lg border border-white/15 bg-[#060b16] px-2 text-xs text-slate-200 outline-none"
              >
                <option value="button">Use as button</option>
                <option value="reference">Design inspiration</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const cleanUrl = linkUrlInput.trim();
                  if (!/^https?:\/\//i.test(cleanUrl)) return;
                  onAddLink(cleanUrl, linkMode);
                  setLinkUrlInput('');
                  setLinkComposerOpen(false);
                  setAttachMenuOpen(false);
                }}
                className="h-10 rounded-lg bg-cyan-600 px-3 text-xs font-semibold text-white cursor-pointer"
              >
                Add
              </button>
            </div>
          )}
        </div>
      )}

      {/* Single Clean Input Bar: Attach (+), Text Input, Mic, Call Toggle, Send */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 border-t border-cyan-500/20 bg-[#060a15] px-2.5 py-2 shrink-0"
      >
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) onAttachPhotos(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => setAttachMenuOpen((v) => !v)}
          aria-label="Attach photos or link"
          aria-expanded={attachMenuOpen}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-[#0c1426] text-slate-200 hover:border-cyan-400 cursor-pointer"
        >
          <Plus size={18} />
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            callState !== 'disconnected'
              ? 'Type code note while calling...'
              : 'Tell AI Agent what to build or fix...'
          }
          aria-label="AI Agent instruction"
          className="h-11 flex-1 min-w-0 rounded-xl border border-white/15 bg-[#0b1222] px-3 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-400"
        />

        <button
          type="button"
          onClick={onToggleMic}
          aria-label={voiceListening ? 'Stop voice input' : 'Start voice input'}
          aria-pressed={voiceListening}
          className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border cursor-pointer ${
            voiceListening
              ? 'border-rose-500 bg-rose-600 text-white'
              : 'border-white/15 bg-[#0c1426] text-slate-200 hover:border-cyan-400'
          }`}
        >
          {voiceListening ? <MicOff size={17} /> : <Mic size={17} />}
        </button>

        <button
          type="button"
          onClick={onToggleCall}
          aria-label={callState !== 'disconnected' ? 'End live call' : 'Start live call'}
          aria-pressed={callState !== 'disconnected'}
          className={`inline-flex h-11 shrink-0 items-center justify-center gap-1 rounded-xl border px-2.5 text-[11px] font-semibold cursor-pointer ${
            callState !== 'disconnected'
              ? 'border-emerald-400/60 bg-emerald-600 text-white'
              : 'border-white/15 bg-[#0c1426] text-slate-200 hover:border-cyan-400'
          }`}
        >
          {callState !== 'disconnected' ? (
            <>
              <PhoneOff size={14} />
              <span className="font-mono tabular-nums">{formatTimer(callSeconds)}</span>
            </>
          ) : (
            <PhoneCall size={16} />
          )}
        </button>

        {busy ? (
          <button
            type="button"
            onClick={onStopGeneration}
            aria-label="Stop agent"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-500 cursor-pointer"
          >
            <Square size={15} />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() && referenceImages.length === 0 && attachedLinks.length === 0}
            aria-label="Send instruction"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-cyan-600 text-white hover:bg-cyan-500 disabled:opacity-45 cursor-pointer"
          >
            <Send size={16} />
          </button>
        )}
      </form>
    </div>
  );
};
