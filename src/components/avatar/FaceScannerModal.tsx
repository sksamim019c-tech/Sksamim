import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Eye,
  Mic,
  ScanFace,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  saveApprovedAvatar,
  type AvatarStylePreset,
  type SavedUserAvatar,
} from '../../lib/avatarStore';
import {
  FaceTracker,
  NEUTRAL_FACE_POSE,
  type FaceTrackingPose,
} from '../../lib/faceTracker';
import { getMobileBridge, type PermissionStatus } from '../../mobile/mobileTypes';
import { LiveTalkingAvatar } from './LiveTalkingAvatar';

interface FaceScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAvatarSaved: (avatar: SavedUserAvatar) => void;
  permissionStatus?: PermissionStatus | null;
}

type TrackingStep = 'permissions' | 'tracking' | 'ready';

/**
 * Renders a futuristic procedural holographic AI portrait emblem in memory
 * so no camera photograph is ever saved or uploaded.
 */
function buildProceduralAvatarEmblem(style: AvatarStylePreset): string {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  }

  const palette =
    style === 'hologram'
      ? { bg0: '#0a2d47', bg1: '#041221', accent: '#22d3ee', rim: '#67e8f9', visor: '#0891b2' }
      : style === 'studio'
        ? { bg0: '#172542', bg1: '#070d1b', accent: '#60a5fa', rim: '#a5f3fc', visor: '#2563eb' }
        : { bg0: '#0b223d', bg1: '#030814', accent: '#38bdf8', rim: '#22d3ee', visor: '#0284c7' };

  const bg = ctx.createRadialGradient(size / 2, size * 0.42, 36, size / 2, size / 2, size * 0.62);
  bg.addColorStop(0, palette.bg0);
  bg.addColorStop(0.68, palette.bg1);
  bg.addColorStop(1, '#02050c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Concentric tech halos
  ctx.strokeStyle = `${palette.accent}55`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.43, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = `${palette.rim}88`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.37, -Math.PI * 0.85, -Math.PI * 0.15);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.37, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();

  // Hooded cybernetic shoulders silhouette
  const shoulderGrad = ctx.createLinearGradient(size / 2, size * 0.52, size / 2, size * 0.94);
  shoulderGrad.addColorStop(0, '#0f2744');
  shoulderGrad.addColorStop(1, '#040a16');
  ctx.fillStyle = shoulderGrad;
  ctx.beginPath();
  ctx.moveTo(size * 0.16, size * 0.94);
  ctx.quadraticCurveTo(size * 0.22, size * 0.64, size * 0.5, size * 0.62);
  ctx.quadraticCurveTo(size * 0.78, size * 0.64, size * 0.84, size * 0.94);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = `${palette.accent}99`;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Sculpted holographic head silhouette
  const headGrad = ctx.createLinearGradient(size / 2, size * 0.22, size / 2, size * 0.66);
  headGrad.addColorStop(0, '#163c63');
  headGrad.addColorStop(1, '#0a1c34');
  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.21);
  ctx.bezierCurveTo(size * 0.67, size * 0.21, size * 0.68, size * 0.44, size * 0.64, size * 0.56);
  ctx.quadraticCurveTo(size * 0.58, size * 0.66, size * 0.5, size * 0.67);
  ctx.quadraticCurveTo(size * 0.42, size * 0.66, size * 0.36, size * 0.56);
  ctx.bezierCurveTo(size * 0.32, size * 0.44, size * 0.33, size * 0.21, size * 0.5, size * 0.21);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = palette.rim;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Subtle holographic contour grid on brow & cheeks
  ctx.strokeStyle = `${palette.accent}44`;
  ctx.lineWidth = 1.2;
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(size * (0.5 + i * 0.055), size * 0.25);
    ctx.quadraticCurveTo(size * (0.5 + i * 0.07), size * 0.45, size * (0.5 + i * 0.045), size * 0.63);
    ctx.stroke();
  }

  // Subtle scanlines for hologram feel
  if (style === 'hologram') {
    ctx.fillStyle = 'rgba(34, 211, 238, 0.08)';
    for (let y = 0; y < size; y += 7) {
      ctx.fillRect(0, y, size, 1.5);
    }
  }

  return canvas.toDataURL('image/png');
}

export const FaceScannerModal: React.FC<FaceScannerModalProps> = ({
  isOpen,
  onClose,
  onAvatarSaved,
  permissionStatus,
}) => {
  const bridge = getMobileBridge();
  const [step, setStep] = useState<TrackingStep>('permissions');
  const [cameraGranted, setCameraGranted] = useState(Boolean(permissionStatus?.camera));
  const [micGranted, setMicGranted] = useState(Boolean(permissionStatus?.microphone));
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [streamActive, setStreamActive] = useState(false);

  const [avatarStyle, setAvatarStyle] = useState<AvatarStylePreset>('cyber');
  const [previewUrl, setPreviewUrl] = useState<string>(() => buildProceduralAvatarEmblem('cyber'));
  const [pose, setPose] = useState<FaceTrackingPose>(NEUTRAL_FACE_POSE);
  const [trackingQuality, setTrackingQuality] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackerRef = useRef<FaceTracker | null>(null);

  const stopTrackingAndCamera = useCallback(() => {
    trackerRef.current?.stop();
    trackerRef.current = null;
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

  useEffect(() => {
    setPreviewUrl(buildProceduralAvatarEmblem(avatarStyle));
  }, [avatarStyle]);

  useEffect(() => {
    if (permissionStatus) {
      if (permissionStatus.camera) setCameraGranted(true);
      if (permissionStatus.microphone) setMicGranted(true);
    }
  }, [permissionStatus]);

  useEffect(() => {
    if (!isOpen) {
      stopTrackingAndCamera();
      setPose(NEUTRAL_FACE_POSE);
      setTrackingQuality(0);
      setCameraError(null);
      setStep('permissions');
      return;
    }
    return () => {
      stopTrackingAndCamera();
    };
  }, [isOpen, stopTrackingAndCamera]);

  const startLiveTracking = useCallback(async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Front camera streaming is unavailable in this environment.');
      return;
    }
    try {
      stopTrackingAndCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraGranted(true);
      setStreamActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
        const tracker = new FaceTracker((nextPose) => {
          setPose(nextPose);
          setTrackingQuality(Math.round((nextPose.detected ? nextPose.confidence : 0) * 100));
        });
        trackerRef.current = tracker;
        tracker.start(videoRef.current);
      }
    } catch (err: any) {
      setStreamActive(false);
      setCameraError(err?.message || 'Camera permission was declined or unavailable.');
    }
  }, [stopTrackingAndCamera]);

  useEffect(() => {
    if (isOpen && step === 'tracking') {
      void startLiveTracking();
    } else if (step !== 'tracking') {
      stopTrackingAndCamera();
    }
  }, [isOpen, step, startLiveTracking, stopTrackingAndCamera]);

  useEffect(() => {
    if (
      step === 'tracking' &&
      streamRef.current &&
      videoRef.current &&
      videoRef.current.srcObject !== streamRef.current
    ) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => undefined);
      if (!trackerRef.current) {
        const tracker = new FaceTracker((nextPose) => {
          setPose(nextPose);
          setTrackingQuality(Math.round((nextPose.detected ? nextPose.confidence : 0) * 100));
        });
        trackerRef.current = tracker;
        tracker.start(videoRef.current);
      }
    }
  });

  const handleGrantPermissions = async () => {
    setCameraError(null);
    try {
      bridge?.requestCameraAndMicPermissions?.();
    } catch {
      /* continue with standard WebRTC camera request */
    }
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const probe = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: true,
        });
        probe.getTracks().forEach((t) => t.stop());
        setCameraGranted(true);
        setMicGranted(true);
      } catch {
        // Fallback to camera-only permission probe
        try {
          const camOnly = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
          camOnly.getTracks().forEach((t) => t.stop());
          setCameraGranted(true);
        } catch (err: any) {
          setCameraError(err?.message || 'Please allow camera access to start live face tracking.');
        }
      }
    }
    setStep('tracking');
  };

  const handleActivateAvatar = () => {
    const saved = saveApprovedAvatar({
      portraitDataUrl: previewUrl,
      anglesCaptured: 1,
      style: avatarStyle,
      useOnMainStage: true,
    });
    stopTrackingAndCamera();
    onAvatarSaved(saved);
    setStep('ready');
  };

  if (!isOpen) return null;

  const previewAvatarObject: SavedUserAvatar = {
    id: 'live-tracking-preview',
    createdAt: Date.now(),
    approved: true,
    portraitDataUrl: previewUrl,
    anglesCaptured: 1,
    style: avatarStyle,
    useOnMainStage: true,
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-[#02050e]/92 p-3 sm:p-6 backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="Real-Time AI Face Tracking & Avatar"
    >
      <div className="relative flex w-full max-w-2xl max-h-[92dvh] flex-col overflow-hidden rounded-2xl border border-cyan-400/25 bg-[#040a17] text-slate-100 shadow-[0_0_60px_rgba(6,182,212,0.18)]">
        {/* Top Navigation Bar */}
        <header className="flex items-center justify-between border-b border-cyan-400/15 bg-[#061024]/90 px-4 py-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/35 bg-cyan-500/15 text-cyan-300">
              <ScanFace size={17} />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold tracking-wider text-white truncate">
                {step === 'permissions'
                  ? 'FACE TRACKING PERMISSIONS'
                  : step === 'ready'
                    ? 'AI AVATAR ACTIVATED'
                    : 'REAL-TIME FACE TRACKING'}
              </h2>
              <p className="text-[10px] font-mono text-cyan-300/80 truncate">
                {step === 'tracking'
                  ? pose.detected
                    ? `Live tracking locked · Confidence ${trackingQuality}%`
                    : 'Looking for your face in front camera...'
                  : 'Zero photos saved · Pure in-memory tracking'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Face Tracking"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X size={16} />
          </button>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {step === 'permissions' && (
            <div className="mx-auto max-w-md space-y-5 py-2 text-center">
              <div className="flex items-center justify-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-full border border-cyan-400/45 bg-cyan-500/15 text-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.28)]">
                  <Camera size={26} />
                </div>
                <div className="flex h-16 w-16 items-center justify-center rounded-full border border-sky-400/45 bg-sky-500/15 text-sky-300 shadow-[0_0_24px_rgba(56,189,248,0.28)]">
                  <Mic size={26} />
                </div>
              </div>

              <div>
                <h3 className="text-lg font-display font-semibold text-white">Real-Time Face Tracking</h3>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
                  MYRAA tracks your head movement, blinking, eye gaze, and lip motion directly from the front camera so the futuristic AI Avatar reacts live—with zero photos taken or uploaded.
                </p>
              </div>

              <div className="space-y-2 text-left">
                <div className="flex items-center justify-between rounded-xl border border-cyan-400/20 bg-white/[0.03] px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <Camera size={16} className="text-cyan-400 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-white">Front Camera Access</div>
                      <div className="text-[11px] text-slate-400">Real-time facial tracking &amp; expressions</div>
                    </div>
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-mono ${
                      cameraGranted ? 'bg-emerald-500/20 text-emerald-300' : 'bg-cyan-500/15 text-cyan-300'
                    }`}
                  >
                    {cameraGranted ? 'Granted' : 'Required'}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-cyan-400/20 bg-white/[0.03] px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <Mic size={16} className="text-sky-400 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-white">Microphone Access</div>
                      <div className="text-[11px] text-slate-400">Natural voice &amp; speech lip-sync</div>
                    </div>
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-mono ${
                      micGranted ? 'bg-emerald-500/20 text-emerald-300' : 'bg-cyan-500/15 text-cyan-300'
                    }`}
                  >
                    {micGranted ? 'Granted' : 'Recommended'}
                  </span>
                </div>
              </div>

              {cameraError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {cameraError}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleGrantPermissions()}
                  className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-[0_0_24px_rgba(34,211,238,0.3)] hover:brightness-110 transition cursor-pointer"
                >
                  Start Live Face Tracking
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-xs font-medium text-slate-300 hover:bg-white/[0.07] cursor-pointer"
                >
                  Maybe Later
                </button>
              </div>

              <p className="inline-flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
                <ShieldCheck size={13} className="text-cyan-400" />
                Live camera frames stay strictly in transient RAM and are never saved.
              </p>
            </div>
          )}

          {step === 'tracking' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-stretch">
                {/* Live Camera Tracking Reticle */}
                <div className="relative aspect-[4/3] sm:aspect-square overflow-hidden rounded-2xl border border-cyan-400/35 bg-[#020814]">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`h-full w-full object-cover -scale-x-100 transition-opacity ${
                      streamActive ? 'opacity-90' : 'opacity-15'
                    }`}
                  />

                  {/* Futuristic HUD Face Bounding Overlay */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div
                      className={`h-40 w-40 rounded-full border-2 transition-colors ${
                        pose.detected
                          ? 'border-cyan-400/85 shadow-[0_0_24px_rgba(34,211,238,0.4)]'
                          : 'border-dashed border-cyan-400/40'
                      }`}
                      style={{
                        transform: `translate(${pose.yaw * 18}px, ${pose.pitch * 14}px) rotate(${(pose.roll * 180) / Math.PI}deg)`,
                      }}
                    />
                  </div>

                  <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-slate-950/80 px-2 py-1 text-[10px] font-mono text-cyan-200 backdrop-blur">
                    <span className={`h-2 w-2 rounded-full ${pose.detected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
                    <span>{pose.detected ? 'FACE TRACKING ACTIVE' : 'ALIGN FACE'}</span>
                  </div>

                  {!streamActive && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center bg-slate-950/75">
                      <Camera size={24} className="text-cyan-400" />
                      <p className="text-xs text-slate-300">
                        {cameraError || 'Waiting for live front camera stream...'}
                      </p>
                      <button
                        type="button"
                        onClick={() => void startLiveTracking()}
                        className="rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-3 py-1.5 text-[11px] font-medium text-cyan-100 cursor-pointer"
                      >
                        Retry Camera
                      </button>
                    </div>
                  )}
                </div>

                {/* Live Mirror Holographic AI Avatar Preview */}
                <div className="relative aspect-[4/3] sm:aspect-square overflow-hidden rounded-2xl border border-cyan-400/35 bg-[#030916]">
                  <LiveTalkingAvatar
                    avatar={previewAvatarObject}
                    session={null}
                    state="listening"
                    characterState={pose.mouthOpen > 0.25 ? 'talking' : 'idle'}
                    activeEmotion={pose.smile > 0.36 ? 'happy' : 'idle'}
                    isDarkMode={true}
                    animateBackground={true}
                    externalPose={pose}
                    compactPreview={true}
                  />
                  <div className="pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-slate-950/80 px-2 py-1 text-[10px] font-mono text-cyan-200">
                    <Eye size={11} className="text-cyan-400" />
                    <span>LIVE AVATAR MIRROR</span>
                  </div>
                </div>
              </div>

              {/* Real-Time Tracking Telemetry Strip */}
              <div className="grid grid-cols-4 gap-2 text-center">
                {[
                  { label: 'Yaw', val: `${Math.round(pose.yaw * 30)}°` },
                  { label: 'Pitch', val: `${Math.round(pose.pitch * 25)}°` },
                  { label: 'Blink', val: pose.blinkLeft > 0.5 ? 'Closed' : 'Open' },
                  { label: 'Mouth', val: `${Math.round(pose.mouthOpen * 100)}%` },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="rounded-xl border border-white/10 bg-white/[0.03] px-2 py-2"
                  >
                    <div className="text-[10px] font-mono uppercase text-slate-400">{m.label}</div>
                    <div className="mt-0.5 text-xs font-semibold text-cyan-200">{m.val}</div>
                  </div>
                ))}
              </div>

              {/* Avatar Render Style Selector */}
              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-400">
                  Holographic Avatar Style
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'cyber', label: 'Cyber Neural' },
                      { id: 'hologram', label: '3D Hologram' },
                      { id: 'studio', label: 'Studio Dark' },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setAvatarStyle(preset.id)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-medium cursor-pointer transition ${
                        avatarStyle === preset.id
                          ? 'border-cyan-400 bg-cyan-500/20 text-white'
                          : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      {avatarStyle === preset.id && <Check size={12} className="text-cyan-300" />}
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleActivateAvatar}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-[0_0_24px_rgba(34,211,238,0.3)] hover:brightness-110 transition cursor-pointer"
              >
                <Sparkles size={16} />
                <span>Activate Tracked AI Avatar</span>
              </button>
            </div>
          )}

          {step === 'ready' && (
            <div className="mx-auto max-w-md space-y-4 py-2 text-center">
              <div className="relative mx-auto h-48 w-48 overflow-hidden rounded-full border-2 border-cyan-400/70 shadow-[0_0_40px_rgba(34,211,238,0.35)]">
                <img
                  src={previewUrl}
                  alt="Activated AI Avatar"
                  className="h-full w-full object-cover"
                />
              </div>

              <div>
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
                  <CheckCircle2 size={14} /> Real-Time Tracked Avatar Ready
                </div>
                <p className="mt-2.5 text-xs text-slate-300 leading-relaxed">
                  Your futuristic AI Avatar is now live on the main stage. It tracks blinks, eye gaze, facial expressions, and lip movement naturally while MYRAA speaks.
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-[0_0_24px_rgba(34,211,238,0.3)] hover:brightness-110 cursor-pointer"
              >
                Continue to MYRAA
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
