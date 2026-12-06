import React, { useEffect, useRef, useState } from 'react';
import {
  Code2,
  Globe,
  Hand,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Send,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import type { LiveState } from '../../lib/audio';
import { CyberScene3D, type CyberSceneMode } from './CyberScene3D';
import type { CodingMessage, OfficeOperationLog, OfficeSectionId } from './types';

interface VoiceCallPaneProps {
  projectName: string;
  activePath: string | null;
  callState: LiveState;
  callSeconds: number;
  micMuted: boolean;
  speakerMuted: boolean;
  callError: string | null;
  transcript: CodingMessage[];
  operationsLog: OfficeOperationLog[];
  inputAnalyser: AnalyserNode | null;
  outputAnalyser: AnalyserNode | null;
  fallbackListening: boolean;
  onStartCall: () => void;
  onEndCall: () => void;
  onToggleMicMute: () => void;
  onToggleSpeakerMute: () => void;
  onInterrupt: () => void;
  onSendCallNote: (text: string) => void;
  onToggleTurnVoiceFallback: () => void;
  onNavigateSection: (section: OfficeSectionId) => void;
}

function formatCallDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const CALL_PROMPTS = [
  'Build a modern personal portfolio website with dark UI',
  'Inspect my project files and fix any errors',
  'Add responsive mobile navigation and animations',
  'Install canvas-confetti and wire it to our main button',
];

export const VoiceCallPane: React.FC<VoiceCallPaneProps> = ({
  projectName,
  activePath,
  callState,
  callSeconds,
  micMuted,
  speakerMuted,
  callError,
  transcript,
  operationsLog,
  inputAnalyser,
  outputAnalyser,
  fallbackListening,
  onStartCall,
  onEndCall,
  onToggleMicMute,
  onToggleSpeakerMute,
  onInterrupt,
  onSendCallNote,
  onToggleTurnVoiceFallback,
  onNavigateSection,
}) => {
  const [noteInput, setNoteInput] = useState('');
  const [bars, setBars] = useState<number[]>(() => Array.from({ length: 20 }, () => 8));
  const endRef = useRef<HTMLDivElement | null>(null);

  const isConnected = callState !== 'disconnected';

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript.length, operationsLog.length]);

  useEffect(() => {
    if (!isConnected) {
      setBars(Array.from({ length: 20 }, () => 8));
      return;
    }

    let rafId = 0;
    const sampleBuf = new Uint8Array(128);

    const tick = () => {
      const activeAnalyser =
        callState === 'speaking' ? outputAnalyser || inputAnalyser : inputAnalyser || outputAnalyser;
      if (activeAnalyser) {
        activeAnalyser.getByteFrequencyData(sampleBuf);
        const nextBars: number[] = [];
        const step = Math.max(1, Math.floor(sampleBuf.length / 20));
        for (let i = 0; i < 20; i++) {
          const val = sampleBuf[Math.min(sampleBuf.length - 1, i * step)] || 0;
          const pct = Math.max(10, Math.min(100, Math.round((val / 255) * 100)));
          nextBars.push(pct);
        }
        setBars(nextBars);
      } else {
        setBars(Array.from({ length: 20 }, (_, i) => (callState === 'connecting' ? 14 + (i % 4) * 6 : 12)));
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isConnected, callState, inputAnalyser, outputAnalyser]);

  const handleSubmitNote = (e: React.FormEvent) => {
    e.preventDefault();
    const text = noteInput.trim();
    if (!text) return;
    setNoteInput('');
    onSendCallNote(text);
  };

  const stateLabel =
    callState === 'connecting'
      ? 'DIALING LEAD DEVELOPER'
      : callState === 'speaking'
        ? 'AI DEVELOPER SPEAKING — SPEAK TO INTERRUPT'
        : callState === 'listening'
          ? micMuted
            ? 'CALL ON HOLD (MIC MUTED)'
            : 'LIVE CALL · LISTENING'
          : fallbackListening
            ? 'VOICE COMMAND ACTIVE'
            : 'READY FOR DIRECT PHONE CALL';

  const voiceLevel = isConnected
    ? Math.min(1, Math.max(0, Math.max(...bars) / 100))
    : fallbackListening
      ? 0.45
      : 0;

  const cyberMode: CyberSceneMode =
    callState === 'speaking'
      ? 'voice-speaking'
      : callState === 'listening' || fallbackListening
        ? 'voice-listening'
        : callError
          ? 'error'
          : callState === 'connecting'
            ? 'generating'
            : 'idle';

  return (
    <div className="flex h-full min-h-0 flex-col lg:grid lg:grid-cols-12 bg-slate-50 dark:bg-[#040710] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Primary Call Stage */}
      <div className="lg:col-span-7 flex flex-col border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-cyan-500/20 bg-white dark:bg-[#060b16] min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 px-4 py-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  callState === 'speaking'
                    ? 'bg-emerald-400'
                    : callState === 'listening'
                      ? 'bg-cyan-400'
                      : callState === 'connecting'
                        ? 'bg-amber-400'
                        : 'bg-slate-400'
                }`}
              />
              <span className="font-mono text-[11px] font-bold tracking-wider uppercase text-slate-600 dark:text-slate-300">
                {stateLabel}
              </span>
            </div>
            <div className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
              Workspace: {projectName} {activePath ? `· ${activePath}` : ''}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Duration
              </div>
              <div className="font-mono text-sm font-bold tabular-nums text-cyan-700 dark:text-cyan-300">
                {formatCallDuration(callSeconds)}
              </div>
            </div>
          </div>
        </div>

        {/* Center Voice Stage + 3D Cyber Core */}
        <div className="flex flex-1 min-h-0 flex-col items-center justify-between p-4 sm:p-6 overflow-y-auto">
          <div className="w-full max-w-lg text-center space-y-3 my-auto">
            <CyberScene3D mode={cyberMode} voiceLevel={voiceLevel} compact />

            <div className="flex items-center justify-center gap-4 font-mono text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 tabular-nums">
              <span>MIC: {micMuted ? 'MUTED' : isConnected || fallbackListening ? 'ACTIVE' : 'STANDBY'}</span>
              <span>SPEAKER: {speakerMuted ? 'MUTED' : 'ON'}</span>
              <span>LINK: {callState.toUpperCase()}</span>
            </div>

            <div className="space-y-1">
              <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight">
                AI Lead Developer — Live Voice Call
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Talk directly like a real phone call in Hindi, Hinglish, Bengali, or English. Interrupt anytime to redirect design, edit files, install packages, or debug errors live.
              </p>
            </div>

            {/* Live Frequency Visualizer */}
            <div
              aria-hidden="true"
              className="mx-auto flex h-16 w-full max-w-sm items-end justify-center gap-1 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-[#050811] px-4 py-3"
            >
              {bars.map((pct, idx) => (
                <div
                  key={idx}
                  className={`cyber-wave-bar h-full w-1.5 rounded-sm ${
                    callState === 'speaking'
                      ? 'bg-emerald-400'
                      : callState === 'listening'
                        ? 'bg-cyan-400'
                        : 'bg-slate-400/50 dark:bg-slate-700'
                  }`}
                  style={{ transform: `scaleY(${Math.max(0.08, pct / 100).toFixed(2)})` }}
                />
              ))}
            </div>

            {callError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-left text-xs text-rose-700 dark:text-rose-200">
                <div className="font-semibold mb-1">Call Connection Notice</div>
                <div>{callError}</div>
              </div>
            )}

            {/* Quick Voice Tasks */}
            <div className="pt-2 text-left">
              <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500 dark:text-slate-400 mb-1.5">
                Quick Directives (Say aloud or tap to send)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {CALL_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onSendCallNote(prompt)}
                    className="cyber-3d-btn rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-left text-[11px] text-slate-700 dark:text-slate-300 hover:border-cyan-500/50 cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Send Typed Clarification */}
          <form onSubmit={handleSubmitNote} className="mt-3 flex w-full max-w-lg items-center gap-2 shrink-0">
            <input
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder={
                isConnected
                  ? 'Type code snippets, URLs, or follow-up details while talking...'
                  : 'Send a direct instruction to AI Developer...'
              }
              className="min-w-0 flex-1 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 text-xs outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={!noteInput.trim()}
              aria-label="Send call instruction"
              className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-cyan-500/55 bg-cyan-500/20 px-3.5 text-xs font-mono font-semibold text-cyan-800 dark:text-cyan-200 disabled:opacity-40 cursor-pointer"
            >
              <Send size={14} />
              <span>Send</span>
            </button>
          </form>
        </div>

        {/* Bottom-Anchored Voice Call Hardware Controls Bar (Matches Screenshot Placement) */}
        <div
          aria-label="Live AI Developer Call Bottom Controls"
          className="border-t border-slate-200 dark:border-cyan-500/25 bg-slate-100/90 dark:bg-[#050914] px-3 py-2.5 shrink-0"
        >
          <div className="flex flex-wrap items-center justify-center gap-2">
            {!isConnected ? (
              <>
                <button
                  type="button"
                  onClick={onStartCall}
                  className="cyber-3d-btn cyber-3d-emerald-glow inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-emerald-500/65 bg-emerald-500/22 px-5 py-2 text-xs sm:text-sm font-mono font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/32 cursor-pointer whitespace-nowrap"
                >
                  <PhoneCall size={17} />
                  <span>Start Voice Call</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleTurnVoiceFallback}
                  className={`cyber-3d-btn inline-flex min-h-[46px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-mono font-semibold cursor-pointer whitespace-nowrap ${
                    fallbackListening
                      ? 'border-rose-500/65 bg-rose-500/20 text-rose-700 dark:text-rose-200 cyber-3d-rose-glow'
                      : 'border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] text-slate-700 dark:text-slate-200 hover:border-cyan-500/50'
                  }`}
                >
                  {fallbackListening ? <MicOff size={15} /> : <Mic size={15} />}
                  <span>{fallbackListening ? 'Stop Quick Voice' : 'Push-to-Talk'}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onToggleMicMute}
                  aria-pressed={micMuted}
                  className={`cyber-3d-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-mono font-semibold cursor-pointer whitespace-nowrap ${
                    micMuted
                      ? 'border-amber-500/60 bg-amber-500/20 text-amber-800 dark:text-amber-200 cyber-3d-amber-glow'
                      : 'border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {micMuted ? <MicOff size={15} /> : <Mic size={15} />}
                  <span>{micMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleSpeakerMute}
                  aria-pressed={speakerMuted}
                  className={`cyber-3d-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-mono font-semibold cursor-pointer whitespace-nowrap ${
                    speakerMuted
                      ? 'border-amber-500/60 bg-amber-500/20 text-amber-800 dark:text-amber-200 cyber-3d-amber-glow'
                      : 'border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {speakerMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                  <span>{speakerMuted ? 'Speaker Off' : 'Speaker On'}</span>
                </button>

                <button
                  type="button"
                  onClick={onInterrupt}
                  disabled={callState !== 'speaking'}
                  className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-500/55 bg-cyan-500/18 px-3.5 py-2 text-xs font-mono font-semibold text-cyan-800 dark:text-cyan-200 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Hand size={15} />
                  <span>Interrupt</span>
                </button>

                <button
                  type="button"
                  onClick={onEndCall}
                  className="cyber-3d-btn cyber-3d-rose-glow inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/70 bg-rose-600 px-4 py-2 text-xs font-mono font-bold text-white hover:bg-rose-500 cursor-pointer whitespace-nowrap"
                >
                  <PhoneOff size={15} />
                  <span>End Call</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Live Call Transcript & Real-Time Workspace Actions Feed */}
      <div className="lg:col-span-5 flex flex-col min-h-0 bg-slate-50 dark:bg-[#060913]">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 px-4 py-2.5 shrink-0">
          <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            Live Call Log &amp; Workspace Actions
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onNavigateSection('ide')}
              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-2 py-1 text-[10px] font-mono text-slate-700 dark:text-slate-200 hover:border-cyan-500/45 cursor-pointer"
            >
              <Code2 size={11} />
              <span>Code</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('preview')}
              className="inline-flex items-center gap-1 rounded border border-cyan-500/45 bg-cyan-500/12 px-2 py-1 text-[10px] font-mono text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
            >
              <Globe size={11} />
              <span>Preview</span>
            </button>
          </div>
        </div>

        {/* Live Workspace Edits Applied by AI During Call */}
        {operationsLog.length > 0 && (
          <div className="border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#080d19] px-3.5 py-2.5 max-h-40 overflow-y-auto space-y-1.5 shrink-0">
            <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Autonomous Workspace Edits ({operationsLog.length})
            </div>
            {operationsLog.slice(-10).map((op) => (
              <div
                key={op.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-white/10 px-2.5 py-1.5 text-[11px] font-mono"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Wrench size={12} className="text-cyan-500 shrink-0" />
                  <span className="font-semibold text-cyan-700 dark:text-cyan-300 shrink-0">
                    {op.operation}
                  </span>
                  <span className="truncate text-slate-600 dark:text-slate-300">{op.detail}</span>
                </div>
                <span className={op.status === 'ok' ? 'text-emerald-500' : 'text-rose-500'}>
                  {op.status.toUpperCase()}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Live Transcript Timeline */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5">
          {transcript.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0a101d] p-4 text-xs text-slate-500 dark:text-slate-400">
              Your live call conversation will transcribe here in real time while your AI Developer writes files, fixes bugs, installs packages, and builds your app.
            </div>
          ) : (
            transcript.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                  msg.role === 'user'
                    ? 'ml-6 border-cyan-500/35 bg-cyan-500/10 text-slate-900 dark:text-cyan-50'
                    : msg.role === 'system'
                      ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200 font-mono text-[11px]'
                      : 'mr-4 border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b1220] text-slate-800 dark:text-slate-100'
                }`}
              >
                <div className="mb-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {msg.role === 'user' ? 'You' : msg.role === 'system' ? 'Workspace Tool' : 'AI Lead Developer'}
                </div>
                <div className="whitespace-pre-wrap break-words">{msg.text}</div>
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>
      </div>
    </div>
  );
};
