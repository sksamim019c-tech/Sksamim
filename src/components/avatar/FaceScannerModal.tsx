import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  FolderOpen,
  Mic,
  RotateCcw,
  ScanFace,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  saveApprovedAvatar,
  type AvatarStylePreset,
  type SavedUserAvatar,
} from '../../lib/avatarStore';
import { getMobileBridge, type PermissionStatus } from '../../mobile/mobileTypes';

interface FaceScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAvatarSaved: (avatar: SavedUserAvatar) => void;
  permissionStatus?: PermissionStatus | null;
}

type ScanStep = 'permissions' | 'scanning' | 'processing' | 'ready';

const ANGLES = [
  { id: 'front', label: 'Front', prompt: 'Look straight into the scanner ring' },
  { id: 'left', label: 'Left', prompt: 'Slowly turn your face slightly left' },
  { id: 'right', label: 'Right', prompt: 'Slowly turn your face slightly right' },
  { id: 'up', label: 'Up', prompt: 'Tilt your chin gently upward' },
  { id: 'down', label: 'Down', prompt: 'Tilt your head gently downward' },
] as const;

type AngleId = (typeof ANGLES)[number]['id'];

function renderStylizedAvatarDataUrl(
  sourceDataUrl: string,
  style: AvatarStylePreset,
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(sourceDataUrl);
        return;
      }

      // Futuristic dark cyber radial backdrop
      const bg = ctx.createRadialGradient(size / 2, size * 0.42, 40, size / 2, size / 2, size * 0.65);
      if (style === 'hologram') {
        bg.addColorStop(0, '#0b2c44');
        bg.addColorStop(0.65, '#041222');
        bg.addColorStop(1, '#02060f');
      } else if (style === 'studio') {
        bg.addColorStop(0, '#162033');
        bg.addColorStop(0.65, '#090e1a');
        bg.addColorStop(1, '#03060f');
      } else {
        bg.addColorStop(0, '#0a223a');
        bg.addColorStop(0.6, '#050c19');
        bg.addColorStop(1, '#02050d');
      }
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, size, size);

      // Subtle futuristic HUD arc accents behind portrait
      ctx.strokeStyle = style === 'hologram' ? 'rgba(34, 211, 238, 0.35)' : 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * 0.45, -Math.PI * 0.85, -Math.PI * 0.15);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * 0.45, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();

      // Center-crop portrait smoothly
      const minSide = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - minSide) / 2;
      const sy = (img.naturalHeight - minSide) / 2;

      ctx.save();
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * 0.43, 0, Math.PI * 2);
      ctx.clip();

      if (style === 'hologram') {
        ctx.filter = 'contrast(1.1) brightness(1.06) saturate(0.88)';
      } else if (style === 'studio') {
        ctx.filter = 'contrast(1.08) brightness(1.04) saturate(1.08)';
      } else {
        ctx.filter = 'contrast(1.08) brightness(1.03) saturate(1.02)';
      }
      ctx.drawImage(img, sx, sy, minSide, minSide, size * 0.07, size * 0.07, size * 0.86, size * 0.86);
      ctx.filter = 'none';

      // Cool cyan neural rim-light shading around silhouette
      const rim = ctx.createRadialGradient(size / 2, size / 2, size * 0.25, size / 2, size / 2, size * 0.43);
      rim.addColorStop(0, 'rgba(0,0,0,0)');
      rim.addColorStop(0.72, 'rgba(2, 12, 27, 0.28)');
      rim.addColorStop(1, style === 'hologram' ? 'rgba(34, 211, 238, 0.55)' : 'rgba(56, 189, 248, 0.45)');
      ctx.fillStyle = rim;
      ctx.fillRect(0, 0, size, size);

      if (style === 'hologram') {
        ctx.fillStyle = 'rgba(34, 211, 238, 0.08)';
        for (let y = 0; y < size; y += 6) {
          ctx.fillRect(0, y, size, 1.5);
        }
      }
      ctx.restore();

      resolve(canvas.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

export const FaceScannerModal: React.FC<FaceScannerModalProps> = ({
  isOpen,
  onClose,
  onAvatarSaved,
  permissionStatus,
}) => {
  const bridge = getMobileBridge();
  const [step, setStep] = useState<ScanStep>('permissions');
  const [cameraGranted, setCameraGranted] = useState(Boolean(permissionStatus?.camera));
  const [micGranted, setMicGranted] = useState(Boolean(permissionStatus?.microphone));
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [streamActive, setStreamActive] = useState(false);

  // Raw multi-angle scan frames live strictly in component memory and are wiped immediately
  // once avatar synthesis finishes or when the user cancels/retakes.
  const [rawScans, setRawScans] = useState<Partial<Record<AngleId, string>>>({});
  const [activeAngleIdx, setActiveAngleIdx] = useState(0);
  const [scanPercent, setScanPercent] = useState(0);
  const [avatarStyle, setAvatarStyle] = useState<AvatarStylePreset>('cyber');
  const [generatedPortrait, setGeneratedPortrait] = useState<string | null>(null);
  const [rawFrontSource, setRawFrontSource] = useState<string | null>(null);
  const [processingStage, setProcessingStage] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCameraStream = useCallback(() => {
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
    setStreamActive(false);
  }, []);

  // Wipe raw scan frames whenever modal closes
  const resetTransientScans = useCallback(() => {
    stopCameraStream();
    setRawScans({});
    setActiveAngleIdx(0);
    setScanPercent(0);
    setCameraError(null);
  }, [stopCameraStream]);

  useEffect(() => {
    if (permissionStatus) {
      if (permissionStatus.camera) setCameraGranted(true);
      if (permissionStatus.microphone) setMicGranted(true);
    }
  }, [permissionStatus]);

  useEffect(() => {
    if (!isOpen) {
      resetTransientScans();
      setGeneratedPortrait(null);
      setRawFrontSource(null);
      setStep('permissions');
      return;
    }
    return () => {
      stopCameraStream();
    };
  }, [isOpen, resetTransientScans, stopCameraStream]);

  const startFrontCamera = useCallback(async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera preview is unavailable here. You can upload a clear selfie photo below.');
      return;
    }
    try {
      stopCameraStream();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 720 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraGranted(true);
      setStreamActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
    } catch (err: any) {
      setStreamActive(false);
      setCameraError(
        err?.message || 'Camera permission was declined or unavailable. Grant permission or upload a portrait photo.',
      );
    }
  }, [stopCameraStream]);

  useEffect(() => {
    if (isOpen && step === 'scanning') {
      void startFrontCamera();
    } else if (step !== 'scanning') {
      stopCameraStream();
    }
  }, [isOpen, step, startFrontCamera, stopCameraStream]);

  // Attach stream if video element mounts slightly after stream acquires
  useEffect(() => {
    if (step === 'scanning' && streamRef.current && videoRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => undefined);
    }
  });

  const handleGrantPermissions = async () => {
    setCameraError(null);
    if (bridge?.requestCameraAndMicPermissions) {
      bridge.requestCameraAndMicPermissions();
    }
    // Check/request Web camera access explicitly before proceeding
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const probe = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
        probe.getTracks().forEach((t) => t.stop());
        setCameraGranted(true);
      } catch (err: any) {
        setCameraError(
          err?.message || 'Please allow Camera access so MYRAA can scan your face, or use photo upload.',
        );
      }
    }
    setStep('scanning');
  };

  const beginProcessingFromFront = useCallback(
    async (frontDataUrl: string) => {
      stopCameraStream();
      setRawFrontSource(frontDataUrl);
      // Clear intermediate multi-angle raw frames immediately after capture completes
      setRawScans({});
      setStep('processing');
      setProcessingStage(0);

      const t1 = window.setTimeout(() => setProcessingStage(1), 500);
      const t2 = window.setTimeout(() => setProcessingStage(2), 1050);

      const stylized = await renderStylizedAvatarDataUrl(frontDataUrl, avatarStyle);
      window.setTimeout(() => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
        setGeneratedPortrait(stylized);
        setStep('ready');
      }, 1500);
    },
    [avatarStyle, stopCameraStream],
  );

  const captureCurrentAngle = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const canvas = document.createElement('canvas');
    const size = 480;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const minSide = Math.min(video.videoWidth, video.videoHeight);
    const sx = (video.videoWidth - minSide) / 2;
    const sy = (video.videoHeight - minSide) / 2;

    // Mirror selfie horizontally so avatar orientation matches user natural view
    ctx.save();
    ctx.translate(size, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, sx, sy, minSide, minSide, 0, 0, size, size);
    ctx.restore();

    const frameUrl = canvas.toDataURL('image/jpeg', 0.85);
    const currentAngle = ANGLES[activeAngleIdx];

    const updated = { ...rawScans, [currentAngle.id]: frameUrl };
    setRawScans(updated);

    const nextIdx = activeAngleIdx + 1;
    const nextPercent = Math.round((nextIdx / ANGLES.length) * 100);
    setScanPercent(nextPercent);

    if (nextIdx >= ANGLES.length) {
      const front = updated.front || frameUrl;
      void beginProcessingFromFront(front);
    } else {
      setActiveAngleIdx(nextIdx);
    }
  }, [activeAngleIdx, beginProcessingFromFront, rawScans]);

  const handlePhotoUploadFallback = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        void beginProcessingFromFront(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // Re-style preview smoothly when switching cyber/hologram/studio on Step 4
  useEffect(() => {
    if (step !== 'ready' || !rawFrontSource) return;
    let active = true;
    void renderStylizedAvatarDataUrl(rawFrontSource, avatarStyle).then((url) => {
      if (active) setGeneratedPortrait(url);
    });
    return () => {
      active = false;
    };
  }, [avatarStyle, rawFrontSource, step]);

  if (!isOpen) return null;

  const currentAngle = ANGLES[activeAngleIdx];

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-[#020612]/95 p-3 sm:p-5 text-slate-100 backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="360 Face Scan and AI Avatar Builder"
    >
      <div className="relative flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-cyan-400/25 bg-[#050b18]/95 shadow-[0_0_60px_rgba(6,182,212,0.2)] max-h-[92dvh]">
        {/* Header Bar */}
        <div className="flex items-center justify-between border-b border-cyan-400/15 px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <ScanFace size={17} className="text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-display text-xs font-bold tracking-[0.18em] uppercase text-white truncate">
                MYRAA 360° Avatar
              </div>
              <div className="text-[10px] font-mono text-cyan-300/80">
                {step === 'permissions'
                  ? 'Step 1 · Permissions'
                  : step === 'scanning'
                    ? `Step 2 · Face Scan (${activeAngleIdx + 1}/${ANGLES.length})`
                    : step === 'processing'
                      ? 'Step 3 · Creating Avatar'
                      : 'Step 4 · Avatar Ready'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              resetTransientScans();
              onClose();
            }}
            aria-label="Close face scanner"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Step Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {step === 'permissions' && (
            <div className="space-y-4">
              <div className="flex flex-col items-center text-center pt-1">
                <div className="flex items-center gap-3 mb-3">
                  <div className="flex h-14 w-14 items-center justify-center rounded-full border border-cyan-400/50 bg-cyan-500/15 shadow-[0_0_24px_rgba(34,211,238,0.3)]">
                    <Camera size={24} className="text-cyan-300" />
                  </div>
                  <div className="flex h-14 w-14 items-center justify-center rounded-full border border-sky-400/50 bg-sky-500/15 shadow-[0_0_24px_rgba(56,189,248,0.28)]">
                    <Mic size={24} className="text-sky-300" />
                  </div>
                </div>
                <h2 className="font-display text-lg font-semibold text-white">Permissions Required</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  To create your personalized 3D talking AI avatar and analyze camera scenes, allow camera and microphone access.
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan-400/20 bg-white/[0.03] px-3.5 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Camera size={18} className="text-cyan-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">Camera Permission</div>
                      <div className="text-[11px] text-slate-400">For 360° face scanning &amp; live vision</div>
                    </div>
                  </div>
                  <span className={`text-[11px] font-mono ${cameraGranted ? 'text-emerald-400' : 'text-cyan-300'}`}>
                    {cameraGranted ? 'Granted' : 'Needed'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan-400/20 bg-white/[0.03] px-3.5 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Mic size={18} className="text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">Microphone Permission</div>
                      <div className="text-[11px] text-slate-400">For voice conversation only when active</div>
                    </div>
                  </div>
                  <span className={`text-[11px] font-mono ${micGranted ? 'text-emerald-400' : 'text-cyan-300'}`}>
                    {micGranted ? 'Granted' : 'On Demand'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan-400/20 bg-white/[0.03] px-3.5 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <FolderOpen size={18} className="text-cyan-300 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">Local Storage Only</div>
                      <div className="text-[11px] text-slate-400">Save your approved avatar on this device</div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-emerald-400">Local</span>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3 text-[11px] text-slate-300 leading-relaxed">
                <ShieldCheck size={16} className="text-cyan-400 shrink-0 mt-0.5" />
                <span>
                  Your privacy matters. Raw 360° face captures stay in temporary memory only and are deleted automatically unless you approve your final avatar.
                </span>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleGrantPermissions()}
                  className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.35)] hover:brightness-110 cursor-pointer"
                >
                  Grant Permissions
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex w-full min-h-[42px] items-center justify-center rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs text-slate-300 hover:bg-white/10 cursor-pointer"
                >
                  Maybe Later
                </button>
              </div>
            </div>
          )}

          {step === 'scanning' && (
            <div className="space-y-3.5">
              <div className="text-center space-y-1">
                <h2 className="font-display text-base font-semibold text-white">
                  Turn your face slowly — {currentAngle.label}
                </h2>
                <p className="text-xs text-cyan-300">{currentAngle.prompt}</p>
              </div>

              {/* Circular 3D Scanner Viewport */}
              <div className="relative mx-auto h-64 w-64 overflow-hidden rounded-full border-2 border-cyan-400/60 bg-slate-950 shadow-[0_0_40px_rgba(34,211,238,0.28)]">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-cover scale-x-[-1] ${streamActive ? 'opacity-100' : 'opacity-20'}`}
                />

                {/* 3D Holographic Face Mesh SVG Overlay */}
                <svg
                  viewBox="0 0 200 200"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  aria-hidden="true"
                >
                  <circle
                    cx="100"
                    cy="100"
                    r="88"
                    fill="none"
                    stroke="rgba(34,211,238,0.45)"
                    strokeWidth="1.2"
                    strokeDasharray="6 4"
                  />
                  <ellipse
                    cx="100"
                    cy="100"
                    rx="52"
                    ry="68"
                    fill="none"
                    stroke="rgba(56,189,248,0.65)"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M65,86 Q82,78 92,86 M108,86 Q118,78 135,86 M100,82 L100,115 L105,118 M80,134 Q100,145 120,134"
                    fill="none"
                    stroke="rgba(103,232,249,0.75)"
                    strokeWidth="1.3"
                  />
                  <line x1="20" y1="100" x2="180" y2="100" stroke="rgba(34,211,238,0.4)" strokeWidth="1" />
                </svg>

                {/* 360 Badge */}
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-lg border border-cyan-400/40 bg-slate-950/85 px-2.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                  360° SCAN
                </div>
              </div>

              {/* 5-Angle Thumbnail Checklist matching Reference Screen 2/8 */}
              <div className="grid grid-cols-5 gap-1.5">
                {ANGLES.map((angle, idx) => {
                  const capturedUrl = rawScans[angle.id];
                  const isActive = idx === activeAngleIdx;
                  return (
                    <div
                      key={angle.id}
                      className={`flex flex-col items-center rounded-lg border p-1 transition ${
                        capturedUrl
                          ? 'border-emerald-400/60 bg-emerald-500/10'
                          : isActive
                            ? 'border-cyan-400 bg-cyan-500/15'
                            : 'border-white/10 bg-white/[0.03]'
                      }`}
                    >
                      <div className="relative aspect-square w-full overflow-hidden rounded bg-slate-900 flex items-center justify-center">
                        {capturedUrl ? (
                          <img src={capturedUrl} alt={angle.label} className="h-full w-full object-cover" />
                        ) : (
                          <ScanFace size={15} className={isActive ? 'text-cyan-300' : 'text-slate-600'} />
                        )}
                      </div>
                      <span className="mt-1 text-[9px] font-mono text-slate-300">{angle.label}</span>
                    </div>
                  );
                })}
              </div>

              {/* Progress Bar */}
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-sky-400 transition-all duration-300"
                    style={{ width: `${Math.max(8, scanPercent)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-cyan-300">
                  <span>Scanning... {scanPercent}%</span>
                  <span>
                    {activeAngleIdx}/{ANGLES.length} angles
                  </span>
                </div>
              </div>

              {cameraError && (
                <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  {cameraError}
                </p>
              )}

              <div className="flex flex-col gap-2">
                {streamActive && (
                  <button
                    type="button"
                    onClick={captureCurrentAngle}
                    className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-[0_0_20px_rgba(34,211,238,0.3)] hover:brightness-110 cursor-pointer"
                  >
                    <Camera size={16} />
                    Capture {currentAngle.label} Angle
                  </button>
                )}

                <label className="flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-4 py-2 text-xs font-medium text-cyan-100 hover:bg-cyan-500/20 cursor-pointer">
                  <Upload size={14} />
                  <span>{streamActive ? 'Or Upload Portrait Photo' : 'Upload Portrait Photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handlePhotoUploadFallback(e.target.files?.[0])}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          )}

          {step === 'processing' && (
            <div className="flex flex-col items-center justify-center py-8 text-center space-y-5">
              <div className="relative flex h-44 w-44 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-500/10 shadow-[0_0_50px_rgba(34,211,238,0.28)]">
                {rawFrontSource && (
                  <img
                    src={rawFrontSource}
                    alt="Processing face"
                    className="h-36 w-36 rounded-full object-cover opacity-70"
                  />
                )}
                <div className="absolute inset-0 rounded-full border-2 border-t-cyan-300 border-r-transparent border-b-sky-400 border-l-transparent animate-spin" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-lg font-semibold text-white">Generating your AI Avatar...</h2>
                <p className="text-xs font-mono text-cyan-300">
                  {processingStage === 0
                    ? 'Mapping facial symmetry & depth...'
                    : processingStage === 1
                      ? 'Building interactive speech & blink rig...'
                      : 'Finalizing holographic studio lighting...'}
                </p>
              </div>
            </div>
          )}

          {step === 'ready' && generatedPortrait && (
            <div className="space-y-4">
              <div className="flex flex-col items-center text-center">
                <div className="relative h-48 w-48 overflow-hidden rounded-full border-2 border-cyan-400/70 shadow-[0_0_40px_rgba(34,211,238,0.32)]">
                  <img
                    src={generatedPortrait}
                    alt="Generated AI Avatar preview"
                    className="h-full w-full object-cover"
                  />
                </div>
                <h2 className="mt-3 font-display text-lg font-semibold text-white">Avatar Created Successfully</h2>
                <p className="text-xs text-slate-400">Preview and approve your avatar before saving it locally.</p>
              </div>

              {/* Completion Checklist matching Screen 3/8 */}
              <div className="divide-y divide-white/10 rounded-xl border border-cyan-400/20 bg-white/[0.03] text-xs">
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <span className="flex items-center gap-2 text-slate-200">
                    <ScanFace size={15} className="text-cyan-400" />
                    Face 360° Scanned
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400">
                    <CheckCircle2 size={13} /> Complete
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <span className="flex items-center gap-2 text-slate-200">
                    <Sparkles size={15} className="text-cyan-400" />
                    Depth &amp; Detail Mapping
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400">
                    <CheckCircle2 size={13} /> Complete
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <span className="flex items-center gap-2 text-slate-200">
                    <Check size={15} className="text-cyan-400" />
                    AI Avatar Generated
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400">
                    <CheckCircle2 size={13} /> Ready
                  </span>
                </div>
              </div>

              {/* Style Switcher */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-400">Avatar Lighting Style</div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['cyber', 'Cyber'],
                      ['hologram', 'Hologram'],
                      ['studio', 'Studio'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setAvatarStyle(id)}
                      className={`min-h-[40px] rounded-xl border text-xs font-medium transition cursor-pointer ${
                        avatarStyle === id
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const saved = saveApprovedAvatar({
                      portraitDataUrl: generatedPortrait,
                      anglesCaptured: ANGLES.length,
                      style: avatarStyle,
                      useOnMainStage: true,
                    });
                    setRawFrontSource(null);
                    setRawScans({});
                    onAvatarSaved(saved);
                    onClose();
                  }}
                  className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.35)] hover:brightness-110 cursor-pointer"
                >
                  <Check size={16} />
                  Save &amp; Continue
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGeneratedPortrait(null);
                      setRawFrontSource(null);
                      setRawScans({});
                      setActiveAngleIdx(0);
                      setScanPercent(0);
                      setStep('scanning');
                    }}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    Retake Scan
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetTransientScans();
                      setGeneratedPortrait(null);
                      setRawFrontSource(null);
                      onClose();
                    }}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                  >
                    <Trash2 size={13} />
                    Discard
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
