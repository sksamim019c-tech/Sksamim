import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Eye, ScanFace, VideoOff } from 'lucide-react';
import type { LiveState, MyraaAudioSession } from '../../lib/audio';
import type { SavedUserAvatar } from '../../lib/avatarStore';
import {
  FaceTracker,
  NEUTRAL_FACE_POSE,
  type FaceTrackingPose,
} from '../../lib/faceTracker';
import type { MyraaEmotion } from '../MyraaCoreVisualizer';

export interface LiveTalkingAvatarProps {
  avatar: SavedUserAvatar;
  session: MyraaAudioSession | null;
  state: LiveState;
  characterState: 'idle' | 'thinking' | 'talking';
  localSpeaking?: boolean;
  activeEmotion?: MyraaEmotion;
  isDarkMode?: boolean;
  animateBackground?: boolean;
  externalPose?: FaceTrackingPose | null;
  compactPreview?: boolean;
  onSwitchToOrb?: () => void;
  onRescanAvatar?: () => void;
}

export const LiveTalkingAvatar: React.FC<LiveTalkingAvatarProps> = ({
  avatar,
  session,
  state,
  characterState,
  localSpeaking = false,
  activeEmotion = 'idle',
  isDarkMode = true,
  animateBackground = true,
  externalPose = null,
  compactPreview = false,
  onSwitchToOrb,
  onRescanAvatar,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackerRef = useRef<FaceTracker | null>(null);

  const [imageReady, setImageReady] = useState(false);
  const [liveCamTracking, setLiveCamTracking] = useState(false);
  const [trackedPose, setTrackedPose] = useState<FaceTrackingPose>(NEUTRAL_FACE_POSE);

  const activePose = externalPose ?? (liveCamTracking ? trackedPose : null);

  const liveRef = useRef({
    session,
    state,
    characterState,
    localSpeaking,
    activeEmotion,
    isDarkMode,
    animateBackground,
    style: avatar.style,
    pose: activePose,
    compactPreview,
  });
  liveRef.current = {
    session,
    state,
    characterState,
    localSpeaking,
    activeEmotion,
    isDarkMode,
    animateBackground,
    style: avatar.style,
    pose: activePose,
    compactPreview,
  };

  const stopStageTracking = useCallback(() => {
    trackerRef.current?.stop();
    trackerRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      });
      streamRef.current = null;
    }
    if (hiddenVideoRef.current) {
      hiddenVideoRef.current.srcObject = null;
    }
    setLiveCamTracking(false);
    setTrackedPose(NEUTRAL_FACE_POSE);
  }, []);

  const toggleStageTracking = useCallback(async () => {
    if (liveCamTracking) {
      stopStageTracking();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 } },
        audio: false,
      });
      streamRef.current = stream;
      setLiveCamTracking(true);
      const vid = hiddenVideoRef.current;
      if (vid) {
        vid.srcObject = stream;
        await vid.play().catch(() => undefined);
        const tracker = new FaceTracker((pose) => setTrackedPose(pose));
        trackerRef.current = tracker;
        tracker.start(vid);
      }
    } catch {
      stopStageTracking();
    }
  }, [liveCamTracking, stopStageTracking]);

  useEffect(() => {
    return () => {
      stopStageTracking();
    };
  }, [stopStageTracking]);

  useEffect(() => {
    setImageReady(false);
    const img = new Image();
    img.onload = () => {
      imageRef.current = img;
      setImageReady(true);
    };
    img.onerror = () => {
      imageRef.current = null;
      setImageReady(false);
    };
    img.src = avatar.portraitDataUrl;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [avatar.portraitDataUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const spectrum = new Uint8Array(64);
    let smoothSpeech = 0;
    let pointerX = 0;
    let pointerY = 0;
    let smoothPointerX = 0;
    let smoothPointerY = 0;
    let nextBlinkAt = performance.now() + 2600;
    let blinkProgress = 0;
    let rafId = 0;

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointerX = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
      pointerY = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(180, parent.clientWidth);
      const h = Math.max(180, parent.clientHeight);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);
      if (document.hidden) return;

      const {
        session: sess,
        state: liveState,
        characterState: cState,
        localSpeaking: isLocalTts,
        activeEmotion: emotion,
        isDarkMode: dark,
        animateBackground: anim,
        style,
        pose,
        compactPreview: compact,
      } = liveRef.current;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const t = now * 0.001 * (anim ? 1 : 0.25);

      const isSpeaking = liveState === 'speaking' || cState === 'talking' || isLocalTts;
      const isListening = liveState === 'listening';
      const isThinking = cState === 'thinking';

      // Sample real-time voice amplitude from outputAnalyser (or syllable cadence during local TTS)
      let rawSpeech = 0;
      if (sess?.outputAnalyser && isSpeaking) {
        try {
          sess.outputAnalyser.getByteFrequencyData(spectrum);
          let speechBand = 0;
          for (let i = 2; i < 24; i++) speechBand += spectrum[i];
          rawSpeech = Math.min(1, speechBand / (22 * 155));
        } catch {
          rawSpeech = 0;
        }
      } else if (isSpeaking) {
        rawSpeech =
          Math.max(
            0,
            0.35 +
              Math.sin(t * 13.5) * 0.28 +
              Math.sin(t * 21.3 + 1.2) * 0.18 +
              Math.cos(t * 7.1) * 0.14,
          ) * 0.85;
      } else if (isListening && sess?.inputAnalyser) {
        try {
          sess.inputAnalyser.getByteFrequencyData(spectrum);
          let inSum = 0;
          for (let i = 2; i < 20; i++) inSum += spectrum[i];
          rawSpeech = Math.min(0.22, (inSum / (18 * 255)) * 0.45);
        } catch {
          rawSpeech = 0;
        }
      }

      if (pose?.detected && !isSpeaking) {
        rawSpeech = Math.max(rawSpeech, pose.mouthOpen * 0.8);
      }
      smoothSpeech += (rawSpeech - smoothSpeech) * (isSpeaking ? 0.36 : 0.2);

      // Autonomous blinking combined with live camera blink tracking
      if (now >= nextBlinkAt) {
        blinkProgress += 0.2;
        if (blinkProgress >= Math.PI) {
          blinkProgress = 0;
          nextBlinkAt = now + 2600 + Math.random() * 2400;
        }
      }
      const autoBlink = blinkProgress > 0 ? Math.sin(blinkProgress) : 0;
      const blinkL = pose?.detected ? Math.max(autoBlink, pose.blinkLeft) : autoBlink;
      const blinkR = pose?.detected ? Math.max(autoBlink, pose.blinkRight) : autoBlink;

      smoothPointerX += (pointerX - smoothPointerX) * 0.08;
      smoothPointerY += (pointerY - smoothPointerY) * 0.08;

      const gazeX = pose?.detected ? pose.gazeX : smoothPointerX * 0.65;
      const gazeY = pose?.detected ? pose.gazeY : smoothPointerY * 0.5;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = compact ? h * 0.47 : h * 0.44;
      const portraitRadius = Math.min(w * 0.37, h * (compact ? 0.36 : 0.32), 180);

      // 1. Holographic energy rings behind avatar
      const glowColor = isSpeaking
        ? 'rgba(34, 211, 238, 0.34)'
        : isListening
          ? 'rgba(56, 189, 248, 0.28)'
          : emotion === 'happy'
            ? 'rgba(52, 211, 153, 0.26)'
            : 'rgba(34, 211, 238, 0.2)';

      const radial = ctx.createRadialGradient(cx, cy, portraitRadius * 0.35, cx, cy, portraitRadius * 1.48);
      radial.addColorStop(0, glowColor);
      radial.addColorStop(0.65, dark ? 'rgba(14, 116, 144, 0.08)' : 'rgba(14, 165, 233, 0.1)');
      radial.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = radial;
      ctx.beginPath();
      ctx.arc(cx, cy, portraitRadius * 1.48, 0, Math.PI * 2);
      ctx.fill();

      // Rotating segmented holographic ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * (isThinking ? 0.65 : isSpeaking ? 0.32 : 0.14));
      ctx.strokeStyle = dark ? 'rgba(34, 211, 238, 0.42)' : 'rgba(2, 132, 199, 0.45)';
      ctx.lineWidth = 2;
      ctx.setLineDash([portraitRadius * 0.48, portraitRadius * 0.22, portraitRadius * 0.18, portraitRadius * 0.16]);
      ctx.beginPath();
      ctx.arc(0, 0, portraitRadius * 1.13 + smoothSpeech * 8, 0, Math.PI * 2);
      ctx.stroke();

      ctx.rotate(-t * 0.42);
      ctx.strokeStyle = dark ? 'rgba(56, 189, 248, 0.24)' : 'rgba(14, 165, 233, 0.25)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([portraitRadius * 0.14, portraitRadius * 0.12]);
      ctx.beginPath();
      ctx.arc(0, 0, portraitRadius * 1.24 + smoothSpeech * 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 2. Natural head tilt driven by live face tracking or gentle organic motion
      const headSwayX =
        (pose?.detected ? pose.yaw * portraitRadius * 0.11 : smoothPointerX * 5) +
        Math.sin(t * 1.05) * 2.0 +
        (isSpeaking ? Math.sin(t * 4.2) * 2.0 : 0);
      const headSwayY =
        (pose?.detected ? pose.pitch * portraitRadius * 0.09 : smoothPointerY * 3.5) +
        Math.cos(t * 1.35) * 2.0 +
        (isSpeaking ? -Math.abs(Math.sin(t * 6.5)) * smoothSpeech * 4 : 0);
      const headRot =
        (pose?.detected ? pose.roll * 0.45 + pose.yaw * 0.05 : smoothPointerX * 0.025) +
        Math.sin(t * 0.9) * 0.012 +
        (emotion === 'curious' ? 0.045 : 0) +
        (isSpeaking ? Math.sin(t * 3.6) * 0.018 * smoothSpeech : 0);

      ctx.save();
      ctx.translate(cx + headSwayX, cy + headSwayY);
      ctx.rotate(headRot);

      // Circular futuristic avatar viewport
      ctx.beginPath();
      ctx.arc(0, 0, portraitRadius, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();

      ctx.fillStyle = dark ? '#040b18' : '#0b182e';
      ctx.fillRect(-portraitRadius, -portraitRadius, portraitRadius * 2, portraitRadius * 2);

      // Optional saved procedural backdrop
      const img = imageRef.current;
      if (img && imageReady) {
        const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
        const drawH = portraitRadius * 2.15;
        const drawW = drawH * aspect;
        ctx.globalAlpha = 0.82;
        ctx.drawImage(img, -drawW / 2, -drawH * 0.49, drawW, drawH);
        ctx.globalAlpha = 1;
      }

      // Expressive futuristic holographic facial features layer (eyes, brows, nose bridge, lip-sync mouth)
      const faceOffX = (pose?.detected ? pose.yaw : smoothPointerX * 0.25) * portraitRadius * 0.06;
      const faceOffY = (pose?.detected ? pose.pitch : smoothPointerY * 0.2) * portraitRadius * 0.05;
      const eyeY = -portraitRadius * 0.11 + faceOffY;
      const eyeSpacing = portraitRadius * 0.21;
      const eyeW = portraitRadius * 0.115;
      const eyeH = portraitRadius * 0.068 * Math.max(0.08, 1 - blinkL * 0.92);
      const eyeHR = portraitRadius * 0.068 * Math.max(0.08, 1 - blinkR * 0.92);

      // Eyebrows reactive to emotion / thinking
      const browLift =
        (emotion === 'happy' || emotion === 'surprised' ? -portraitRadius * 0.025 : 0) +
        (isThinking ? portraitRadius * 0.014 : 0);
      ctx.strokeStyle = style === 'studio' ? '#93c5fd' : '#67e8f9';
      ctx.lineWidth = Math.max(1.8, portraitRadius * 0.02);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-eyeSpacing - eyeW * 0.95 + faceOffX, eyeY - portraitRadius * 0.095 + browLift);
      ctx.quadraticCurveTo(
        -eyeSpacing + faceOffX,
        eyeY - portraitRadius * 0.125 + browLift,
        -eyeSpacing + eyeW * 0.8 + faceOffX,
        eyeY - portraitRadius * 0.092 + browLift,
      );
      ctx.moveTo(eyeSpacing - eyeW * 0.8 + faceOffX, eyeY - portraitRadius * 0.092 + browLift);
      ctx.quadraticCurveTo(
        eyeSpacing + faceOffX,
        eyeY - portraitRadius * 0.125 + browLift,
        eyeSpacing + eyeW * 0.95 + faceOffX,
        eyeY - portraitRadius * 0.095 + browLift,
      );
      ctx.stroke();

      // Left & Right Glowing Holographic Eyes + Gaze Iris
      [
        { ex: -eyeSpacing + faceOffX, eh: eyeH },
        { ex: eyeSpacing + faceOffX, eh: eyeHR },
      ].forEach(({ ex, eh }) => {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(ex, eyeY, eyeW, eh, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(7, 22, 42, 0.92)';
        ctx.fill();
        ctx.strokeStyle = isSpeaking ? '#22d3ee' : '#38bdf8';
        ctx.lineWidth = Math.max(1.4, portraitRadius * 0.014);
        ctx.stroke();
        ctx.clip();

        const irisX = ex + gazeX * eyeW * 0.32;
        const irisY = eyeY + gazeY * portraitRadius * 0.03;
        const irisGrad = ctx.createRadialGradient(irisX, irisY, 1, irisX, irisY, eyeW * 0.48);
        irisGrad.addColorStop(0, '#e0f2fe');
        irisGrad.addColorStop(0.45, '#22d3ee');
        irisGrad.addColorStop(1, '#0284c7');
        ctx.fillStyle = irisGrad;
        ctx.beginPath();
        ctx.arc(irisX, irisY, eyeW * 0.45, 0, Math.PI * 2);
        ctx.fill();

        // Catchlight
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(irisX - eyeW * 0.14, irisY - eyeW * 0.14, eyeW * 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      // Subtle holographic nose bridge cue
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.4)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(faceOffX, eyeY + portraitRadius * 0.06);
      ctx.lineTo(faceOffX - portraitRadius * 0.015, portraitRadius * 0.08 + faceOffY);
      ctx.lineTo(faceOffX + portraitRadius * 0.025, portraitRadius * 0.095 + faceOffY);
      ctx.stroke();

      // Lip-synced Animated Mouth + Smile Contour
      const mouthY = portraitRadius * 0.24 + faceOffY;
      const mouthHalfW = portraitRadius * (0.145 + smoothSpeech * 0.025);
      const smileLift = (emotion === 'happy' ? 0.04 : pose?.detected ? pose.smile * 0.035 : 0.015) * portraitRadius;
      const openHalfH = Math.max(1.5, smoothSpeech * portraitRadius * 0.085);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(faceOffX - mouthHalfW, mouthY - smileLift * 0.4);
      ctx.quadraticCurveTo(faceOffX, mouthY + openHalfH * 1.15 + smileLift * 0.4, faceOffX + mouthHalfW, mouthY - smileLift * 0.4);
      ctx.quadraticCurveTo(faceOffX, mouthY - openHalfH * 0.85, faceOffX - mouthHalfW, mouthY - smileLift * 0.4);
      ctx.closePath();

      if (smoothSpeech > 0.06) {
        ctx.fillStyle = `rgba(12, 42, 68, ${0.75 + smoothSpeech * 0.2})`;
        ctx.fill();
      }
      ctx.strokeStyle = isSpeaking ? '#67e8f9' : '#38bdf8';
      ctx.lineWidth = Math.max(1.8, portraitRadius * 0.018);
      ctx.stroke();

      // Inner vocal glow bar inside mouth when talking
      if (smoothSpeech > 0.12) {
        ctx.fillStyle = `rgba(34, 211, 238, ${0.42 * smoothSpeech})`;
        ctx.beginPath();
        ctx.ellipse(faceOffX, mouthY + openHalfH * 0.1, mouthHalfW * 0.55, Math.max(1.2, openHalfH * 0.42), 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Holographic rim highlight + dark cyber vignette along portrait edge
      const edgeGrad = ctx.createRadialGradient(0, 0, portraitRadius * 0.62, 0, 0, portraitRadius);
      edgeGrad.addColorStop(0, 'rgba(0,0,0,0)');
      edgeGrad.addColorStop(0.84, style === 'hologram' ? 'rgba(6, 182, 212, 0.22)' : 'rgba(2, 6, 23, 0.35)');
      edgeGrad.addColorStop(1, 'rgba(34, 211, 238, 0.58)');
      ctx.fillStyle = edgeGrad;
      ctx.beginPath();
      ctx.arc(0, 0, portraitRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Crisp glowing outer rim around portrait
      ctx.save();
      ctx.translate(cx + headSwayX, cy + headSwayY);
      ctx.strokeStyle = isSpeaking
        ? 'rgba(34, 211, 238, 0.9)'
        : dark
          ? 'rgba(56, 189, 248, 0.55)'
          : 'rgba(2, 132, 199, 0.65)';
      ctx.lineWidth = isSpeaking ? 2.5 : 1.75;
      ctx.beginPath();
      ctx.arc(0, 0, portraitRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 3. Synchronized Audio Waveform Ribbon underneath avatar
      const waveY = cy + portraitRadius + (compact ? 18 : 26);
      const barCount = compact ? 21 : 29;
      const barSpacing = compact ? 5.5 : 6.5;
      const startX = cx - ((barCount - 1) * barSpacing) / 2;
      for (let i = 0; i < barCount; i++) {
        const centerDist = Math.abs(i - (barCount - 1) / 2) / ((barCount - 1) / 2);
        const envelope = 1 - centerDist * 0.72;
        const bin = sess?.outputAnalyser && isSpeaking ? spectrum[Math.min(spectrum.length - 1, i + 2)] / 255 : 0;
        const amp =
          isSpeaking
            ? Math.max(0.18, (bin || smoothSpeech) * envelope * (0.75 + 0.4 * Math.sin(t * 14 + i * 0.55)))
            : isListening
              ? Math.max(0.14, (0.22 + smoothSpeech * 1.4) * envelope * (0.65 + 0.35 * Math.sin(t * 7 + i * 0.4)))
              : 0.12 * envelope * (0.75 + 0.25 * Math.sin(t * 2.5 + i * 0.3));

        const barH = Math.max(4, amp * (compact ? 24 : 34));
        ctx.fillStyle = isSpeaking
          ? `rgba(34, 211, 238, ${0.55 + envelope * 0.45})`
          : isListening
            ? `rgba(56, 189, 248, ${0.45 + envelope * 0.4})`
            : dark
              ? 'rgba(56, 189, 248, 0.32)'
              : 'rgba(2, 132, 199, 0.35)';
        const bx = startX + i * barSpacing;
        const by = waveY - barH / 2;
        ctx.beginPath();
        ctx.roundRect(bx - 1.5, by, 3, barH, 1.5);
        ctx.fill();
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [imageReady]);

  const statusText = useMemo(() => {
    if (characterState === 'thinking') return 'thinking...';
    if (characterState === 'talking' || localSpeaking || state === 'speaking') return 'speaking...';
    if (activePose?.detected) return 'face tracked · listening';
    if (state === 'listening') return 'listening...';
    return 'online · neural avatar';
  }, [activePose?.detected, characterState, localSpeaking, state]);

  return (
    <div className="relative w-full h-full flex flex-col items-center justify-center overflow-hidden select-none">
      <video ref={hiddenVideoRef} muted playsInline className="hidden" aria-hidden="true" />
      <canvas ref={canvasRef} className="w-full h-full block" aria-label="Personalized AI Talking Avatar" />

      {/* Subtle top-right quick view controls */}
      {!compactPreview && (onRescanAvatar || onSwitchToOrb) && (
        <div className="absolute top-2 right-2 z-20 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void toggleStageTracking()}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-mono backdrop-blur-md cursor-pointer ${
              liveCamTracking
                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                : 'border-cyan-500/35 bg-slate-950/75 text-cyan-200 hover:bg-cyan-500/20'
            }`}
            title={liveCamTracking ? 'Stop live camera face tracking' : 'Track your face via front camera'}
          >
            {liveCamTracking ? <VideoOff size={12} /> : <Camera size={12} />}
            <span className="hidden sm:inline">{liveCamTracking ? 'TRACKING ON' : 'TRACK FACE'}</span>
          </button>
          {onRescanAvatar && (
            <button
              type="button"
              onClick={onRescanAvatar}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-slate-950/75 px-2.5 py-1 text-[10px] font-mono text-cyan-200 backdrop-blur-md hover:bg-cyan-500/20 cursor-pointer"
              title="Open Real-Time Face Tracking Studio"
            >
              <ScanFace size={12} />
              <span className="hidden sm:inline">STUDIO</span>
            </button>
          )}
          {onSwitchToOrb && (
            <button
              type="button"
              onClick={() => {
                stopStageTracking();
                onSwitchToOrb();
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-slate-950/75 px-2.5 py-1 text-[10px] font-mono text-slate-300 backdrop-blur-md hover:border-cyan-400/40 hover:text-white cursor-pointer"
              title="Switch to Holographic Orb"
            >
              <Eye size={12} />
              <span>ORB</span>
            </button>
          )}
        </div>
      )}

      {!compactPreview && (
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 flex flex-col items-center text-center">
          <span className="font-mono text-[10px] tracking-[0.22em] text-cyan-600 dark:text-cyan-300 uppercase">
            {statusText}
          </span>
        </div>
      )}
    </div>
  );
};
