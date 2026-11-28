import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Box,
  Calculator,
  Camera,
  ChevronRight,
  Compass,
  Eye,
  FileText,
  Languages,
  Loader2,
  MessageSquare,
  Mic,
  RefreshCw,
  Send,
  ShoppingBag,
  Sparkles,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  analyzeCameraFrame,
  type VisionAnalysisResult,
  type VisionMode,
} from '../../lib/visionApi';
import { getMobileBridge } from '../../mobile/mobileTypes';

interface MyraaVisionPortalProps {
  isOpen: boolean;
  onClose: () => void;
  onSpeakText?: (text: string) => void;
}

const VISION_TOOLS: Array<{
  mode: VisionMode;
  title: string;
  subtitle: string;
  icon: typeof Box;
}> = [
  { mode: 'object', title: 'Object Recognition', subtitle: 'Identify objects around you in real time', icon: Box },
  { mode: 'scene', title: 'Scene Analysis', subtitle: 'Understand your surroundings & context', icon: Eye },
  { mode: 'text', title: 'Text Recognition', subtitle: 'Read & extract printed text from images', icon: FileText },
  { mode: 'translate', title: 'Translation', subtitle: 'Translate signs, labels & documents', icon: Languages },
  { mode: 'count', title: 'Count & Measure', subtitle: 'Count visible items & estimate size', icon: Calculator },
  { mode: 'qa', title: 'Q&A with Camera', subtitle: 'Ask anything about what you see', icon: MessageSquare },
  { mode: 'navigation', title: 'Navigation Help', subtitle: 'Read landmarks & street direction cues', icon: Compass },
  { mode: 'shopping', title: 'Shopping Assistant', subtitle: 'Inspect products, specs & condition', icon: ShoppingBag },
];

export const MyraaVisionPortal: React.FC<MyraaVisionPortalProps> = ({
  isOpen,
  onClose,
  onSpeakText,
}) => {
  const bridge = getMobileBridge();
  const [view, setView] = useState<'tools' | 'camera'>('tools');
  const [selectedMode, setSelectedMode] = useState<VisionMode>('object');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [streamReady, setStreamReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [question, setQuestion] = useState('');
  const [lastAsked, setLastAsked] = useState<string | null>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<VisionAnalysisResult | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const speechRecRef = useRef<{ abort: () => void; stop: () => void } | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStreamReady(false);
  }, []);

  const stopMicQuestion = useCallback(() => {
    try {
      speechRecRef.current?.abort();
    } catch {
      /* ignore */
    }
    speechRecRef.current = null;
    setVoiceListening(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      stopMicQuestion();
      setView('tools');
      setAnalysis(null);
      setSnapshotUrl(null);
      setDetailsOpen(false);
    }
  }, [isOpen, stopCamera, stopMicQuestion]);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user') => {
      setCameraError(null);
      if (bridge?.requestCameraAndMicPermissions) {
        bridge.requestCameraAndMicPermissions();
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera feed unavailable here. You can upload an image below for analysis.');
        return;
      }
      try {
        stopCamera();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: facing,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setStreamReady(true);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch (err: any) {
        setStreamReady(false);
        setCameraError(err?.message || 'Camera access needed for live vision, or upload a photo below.');
      }
    },
    [bridge, stopCamera],
  );

  useEffect(() => {
    if (isOpen && view === 'camera') {
      void startCamera(facingMode);
    } else {
      stopCamera();
    }
  }, [isOpen, view, facingMode, startCamera, stopCamera]);

  useEffect(() => {
    if (view === 'camera' && streamRef.current && videoRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => undefined);
    }
  });

  const captureCurrentVideoDataUrl = (): string | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return snapshotUrl;
    const canvas = document.createElement('canvas');
    const maxDim = 960;
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > maxDim || h > maxDim) {
      if (w >= h) {
        h = Math.round((h * maxDim) / w);
        w = maxDim;
      } else {
        w = Math.round((w * maxDim) / h);
        h = maxDim;
      }
    }
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.82);
  };

  const runVisionAnalysis = useCallback(
    async (customQuestion?: string, forcedDataUrl?: string) => {
      const frameUrl = forcedDataUrl || captureCurrentVideoDataUrl();
      if (!frameUrl) {
        setCameraError('Start the camera or upload an image first.');
        return;
      }
      const commaIdx = frameUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? frameUrl.slice(commaIdx + 1) : frameUrl;
      const asked = (customQuestion ?? question).trim();

      setSnapshotUrl(frameUrl);
      setLastAsked(asked || null);
      setQuestion('');
      setCameraError(null);
      setAnalyzing(true);
      try {
        const res = await analyzeCameraFrame({
          imageBase64: base64,
          mimeType: 'image/jpeg',
          mode: asked ? 'qa' : selectedMode,
          question: asked,
        });
        setAnalysis(res);
      } catch (err: any) {
        setCameraError(err?.message || 'Vision analysis failed.');
      } finally {
        setAnalyzing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [question, selectedMode, snapshotUrl],
  );

  const handleUploadImage = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        setSnapshotUrl(reader.result);
        setView('camera');
        void runVisionAnalysis('', reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleVoiceQuestion = () => {
    if (voiceListening) {
      stopMicQuestion();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => any;
      webkitSpeechRecognition?: new () => any;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setCameraError('Voice question input uses browser SpeechRecognition or type below.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.continuous = false;
      rec.interimResults = false;
      rec.onstart = () => setVoiceListening(true);
      rec.onresult = (e: any) => {
        const text = e.results?.[0]?.[0]?.transcript?.trim() || '';
        stopMicQuestion();
        if (text) {
          void runVisionAnalysis(text);
        }
      };
      rec.onerror = () => stopMicQuestion();
      rec.onend = () => stopMicQuestion();
      speechRecRef.current = rec;
      rec.start();
    } catch {
      stopMicQuestion();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[94] flex flex-col bg-[#030816] text-slate-100"
      role="dialog"
      aria-modal="true"
      aria-label="MYRAA VISION Live Analysis"
    >
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-2 border-b border-cyan-400/20 bg-[#050d20]/95 px-3.5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 backdrop-blur-xl">
        <div className="flex items-center gap-2.5 min-w-0">
          {view === 'camera' ? (
            <button
              type="button"
              onClick={() => setView('tools')}
              aria-label="Back to Vision Tools"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10 cursor-pointer shrink-0"
            >
              <ArrowLeft size={16} />
            </button>
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-500/15 text-cyan-300 shrink-0">
              <Camera size={18} />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-display text-sm font-bold tracking-[0.14em] uppercase text-cyan-200 truncate">
              MYRAA VISION
            </h1>
            <p className="text-[11px] text-slate-400 truncate">
              {view === 'tools' ? 'See · Analyze · Explain' : `Mode: ${VISION_TOOLS.find((t) => t.mode === selectedMode)?.title}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {view === 'camera' && (
            <button
              type="button"
              onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
              className="flex h-10 items-center gap-1.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 text-[11px] font-mono text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
              title="Flip Camera"
            >
              <RefreshCw size={13} />
              <span className="hidden sm:inline">{facingMode === 'environment' ? 'Rear' : 'Front'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              stopCamera();
              stopMicQuestion();
              onClose();
            }}
            aria-label="Close MYRAA VISION"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X size={17} />
          </button>
        </div>
      </header>

      {/* Body */}
      {view === 'tools' ? (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto w-full max-w-lg space-y-3">
            <p className="text-xs text-slate-400">
              Choose a camera vision mode or tap Start Live Vision to analyze objects, scenes, signs, and text in real time.
            </p>

            <div className="space-y-2">
              {VISION_TOOLS.map(({ mode, title, subtitle, icon: Icon }) => {
                const active = selectedMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setSelectedMode(mode);
                      setView('camera');
                    }}
                    className={`flex w-full min-h-[56px] items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                      active
                        ? 'border-cyan-400/60 bg-cyan-500/12'
                        : 'border-white/10 bg-white/[0.03] hover:border-cyan-400/35 hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-400/30 bg-cyan-500/15 text-cyan-300">
                        <Icon size={17} />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-white truncate">{title}</span>
                        <span className="block text-[11px] text-slate-400 truncate">{subtitle}</span>
                      </span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-slate-400" />
                  </button>
                );
              })}
            </div>

            <div className="pt-2 space-y-2">
              <button
                type="button"
                onClick={() => setView('camera')}
                className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.3)] hover:brightness-110 cursor-pointer"
              >
                <Camera size={17} />
                Start Live Vision
              </button>

              <label className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs text-slate-200 hover:bg-white/10 cursor-pointer">
                <Upload size={14} />
                <span>Analyze Image from Device</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleUploadImage(e.target.files?.[0])}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col min-h-0 max-w-2xl mx-auto w-full p-3 gap-3 overflow-y-auto">
          {/* Camera Preview & Bounding Overlays */}
          <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden rounded-2xl border border-cyan-400/30 bg-slate-950 shadow-xl">
            {streamReady ? (
              <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
            ) : snapshotUrl ? (
              <img src={snapshotUrl} alt="Captured view" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-slate-400 p-4 text-center">
                <Camera size={30} className="text-cyan-400/70" />
                <span className="text-xs">Starting camera preview or upload a photo below…</span>
              </div>
            )}

            {/* Futuristic Corner Brackets */}
            <div className="pointer-events-none absolute inset-4 border border-cyan-400/20 rounded-xl">
              <span className="absolute -top-0.5 -left-0.5 h-4 w-4 border-t-2 border-l-2 border-cyan-400" />
              <span className="absolute -top-0.5 -right-0.5 h-4 w-4 border-t-2 border-r-2 border-cyan-400" />
              <span className="absolute -bottom-0.5 -left-0.5 h-4 w-4 border-b-2 border-l-2 border-cyan-400" />
              <span className="absolute -bottom-0.5 -right-0.5 h-4 w-4 border-b-2 border-r-2 border-cyan-400" />
            </div>

            {/* Bounding Callouts when boxes are returned */}
            {analysis?.detectedItems.map((item, idx) => {
              if (!item.box) return null;
              const [ymin, xmin, ymax, xmax] = item.box;
              const top = `${(ymin / 10).toFixed(1)}%`;
              const left = `${(xmin / 10).toFixed(1)}%`;
              const height = `${Math.max(8, (ymax - ymin) / 10).toFixed(1)}%`;
              const width = `${Math.max(8, (xmax - xmin) / 10).toFixed(1)}%`;
              return (
                <div
                  key={`${item.label}-${idx}`}
                  style={{ top, left, width, height }}
                  className="pointer-events-none absolute rounded-md border-2 border-cyan-400/90 bg-cyan-400/5"
                >
                  <span className="inline-block -translate-y-full rounded bg-cyan-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950 whitespace-nowrap">
                    {item.label}
                  </span>
                </div>
              );
            })}

            {/* LIVE & Scan Controls */}
            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
              <span className="rounded-md bg-slate-950/80 border border-cyan-400/35 px-2 py-1 font-mono text-[10px] text-cyan-300">
                {streamReady ? 'LIVE CAMERA' : snapshotUrl ? 'SNAPSHOT' : 'STANDBY'}
              </span>
              <div className="flex items-center gap-2">
                <label className="flex min-h-[38px] items-center gap-1 rounded-xl border border-white/20 bg-slate-950/80 px-2.5 text-[11px] text-slate-200 backdrop-blur cursor-pointer">
                  <Upload size={13} />
                  <span>Photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleUploadImage(e.target.files?.[0])}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => void runVisionAnalysis()}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 text-xs font-semibold text-slate-950 shadow-lg hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  {analyzing ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  <span>{analyzing ? 'Analyzing…' : 'Scan View'}</span>
                </button>
              </div>
            </div>
          </div>

          {cameraError && (
            <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {cameraError}
            </div>
          )}

          {/* AI Analysis Card */}
          <div className="flex-1 min-h-0 rounded-2xl border border-cyan-400/20 bg-[#061024]/90 p-3.5 space-y-2.5 overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-cyan-300 uppercase tracking-wider font-mono">
                AI Analysis
              </span>
              {analysis && onSpeakText && (
                <button
                  type="button"
                  onClick={() => onSpeakText(analysis.answer || analysis.summary)}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 text-[11px] text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                >
                  <Volume2 size={12} /> Speak
                </button>
              )}
            </div>

            {!analysis && !analyzing && (
              <p className="text-xs text-slate-400 leading-relaxed">
                Tap <strong className="text-cyan-200">Scan View</strong> or ask a question below to analyze what MYRAA sees.
              </p>
            )}

            {analyzing && (
              <div className="flex items-center gap-2 text-xs text-cyan-200 py-3">
                <Loader2 size={15} className="animate-spin" />
                <span>Inspecting camera frame with Gemini Vision…</span>
              </div>
            )}

            {analysis && !analyzing && (
              <div className="space-y-3">
                {lastAsked && (
                  <div className="ml-auto max-w-[85%] rounded-xl bg-cyan-500/20 border border-cyan-400/30 px-3 py-1.5 text-xs text-cyan-100">
                    {lastAsked}
                  </div>
                )}

                <p className="text-xs sm:text-sm text-white leading-relaxed">{analysis.answer}</p>

                {analysis.extractedText && (
                  <div className="rounded-xl border border-cyan-400/25 bg-black/35 p-2.5 text-xs">
                    <div className="mb-1 text-[10px] font-mono uppercase text-cyan-300">Detected Text</div>
                    <p className="whitespace-pre-wrap text-slate-200">{analysis.extractedText}</p>
                  </div>
                )}

                {analysis.detectedItems.length > 0 && (
                  <div className="space-y-1.5">
                    {(detailsOpen ? analysis.detectedItems : analysis.detectedItems.slice(0, 4)).map((item, idx) => (
                      <div
                        key={`${item.label}-${idx}`}
                        className="flex items-start justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-white">{item.label}</div>
                          {item.detail && <div className="text-[11px] text-slate-400">{item.detail}</div>}
                        </div>
                        {item.category && (
                          <span className="shrink-0 font-mono text-[10px] uppercase text-cyan-300/80">
                            {item.category}
                          </span>
                        )}
                      </div>
                    ))}
                    {analysis.detectedItems.length > 4 && (
                      <button
                        type="button"
                        onClick={() => setDetailsOpen((v) => !v)}
                        className="text-[11px] font-mono text-cyan-300 hover:underline cursor-pointer"
                      >
                        {detailsOpen ? 'Show fewer items' : `View more details (${analysis.detectedItems.length})`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Ask Anything Q&A Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!question.trim() || analyzing) return;
              void runVisionAnalysis(question);
            }}
            className="flex items-center gap-2 rounded-xl border border-cyan-400/25 bg-[#061024] p-1.5 shrink-0"
          >
            <button
              type="button"
              onClick={handleVoiceQuestion}
              aria-label={voiceListening ? 'Stop listening' : 'Ask with voice'}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition cursor-pointer ${
                voiceListening
                  ? 'border-cyan-400 bg-cyan-500/25 text-cyan-200'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:text-white'
              }`}
            >
              <Mic size={16} />
            </button>
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask anything about what you see…"
              className="min-w-0 flex-1 bg-transparent px-2 py-2 text-xs sm:text-sm text-white outline-none placeholder:text-slate-400"
            />
            <button
              type="submit"
              disabled={!question.trim() || analyzing}
              aria-label="Ask Vision"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-cyan-500 text-slate-950 disabled:opacity-40 cursor-pointer"
            >
              <Send size={15} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
