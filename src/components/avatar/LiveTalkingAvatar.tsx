import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, ScanFace } from 'lucide-react';
import type { LiveState, MyraaAudioSession } from '../../lib/audio';
import type { SavedUserAvatar } from '../../lib/avatarStore';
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
  onSwitchToOrb,
  onRescanAvatar,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [imageReady, setImageReady] = useState(false);

  const liveRef = useRef({
    session,
    state,
    characterState,
    localSpeaking,
    activeEmotion,
    isDarkMode,
    animateBackground,
    style: avatar.style,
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
  };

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
      const w = Math.max(260, parent.clientWidth);
      const h = Math.max(280, parent.clientHeight);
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
      } = liveRef.current;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const t = now * 0.001 * (anim ? 1 : 0.25);

      const isSpeaking = liveState === 'speaking' || cState === 'talking' || isLocalTts;
      const isListening = liveState === 'listening';
      const isThinking = cState === 'thinking';

      // Sample real-time voice amplitude from outputAnalyser (or natural syllable cadence during local TTS)
      let rawSpeech = 0;
      if (sess?.outputAnalyser && isSpeaking) {
        try {
          sess.outputAnalyser.getByteFrequencyData(spectrum);
          let speechBand = 0;
          for (let i = 2; i < 24; i++) speechBand += spectrum[i];
          rawSpeech = Math.min(1, speechBand / (22 * 160));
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
      smoothSpeech += (rawSpeech - smoothSpeech) * (isSpeaking ? 0.34 : 0.14);

      // Autonomous blinking cycle
      if (now >= nextBlinkAt) {
        blinkProgress += 0.18;
        if (blinkProgress >= Math.PI) {
          blinkProgress = 0;
          nextBlinkAt = now + 2600 + Math.random() * 2400;
        }
      }
      const blinkAmount = blinkProgress > 0 ? Math.sin(blinkProgress) : 0;

      smoothPointerX += (pointerX - smoothPointerX) * 0.08;
      smoothPointerY += (pointerY - smoothPointerY) * 0.08;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h * 0.46;
      const portraitRadius = Math.min(w * 0.36, h * 0.33, 185);

      // 1. Holographic energy rings behind avatar (matching Screen 4/8 & 5)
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

      // 2. Natural head tilt, breathing, and talking nod motion
      const headSwayX = Math.sin(t * 1.05) * 2.5 + smoothPointerX * 5 + (isSpeaking ? Math.sin(t * 4.2) * 2.2 : 0);
      const headSwayY =
        Math.cos(t * 1.35) * 2.2 +
        smoothPointerY * 3.5 +
        (isSpeaking ? -Math.abs(Math.sin(t * 6.5)) * smoothSpeech * 4 : 0);
      const headRot =
        Math.sin(t * 0.9) * 0.014 +
        smoothPointerX * 0.025 +
        (emotion === 'curious' ? 0.045 : 0) +
        (isSpeaking ? Math.sin(t * 3.6) * 0.018 * smoothSpeech : 0);

      const img = imageRef.current;
      if (img && imageReady) {
        ctx.save();
        ctx.translate(cx + headSwayX, cy + headSwayY);
        ctx.rotate(headRot);

        // Soft glowing holographic frame mask
        ctx.beginPath();
        ctx.arc(0, 0, portraitRadius, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();

        // Dark depth backdrop inside portrait frame
        ctx.fillStyle = dark ? '#050c1a' : '#0b182e';
        ctx.fillRect(-portraitRadius, -portraitRadius, portraitRadius * 2, portraitRadius * 2);

        const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
        const drawH = portraitRadius * 2.15;
        const drawW = drawH * aspect;
        const imgX = -drawW / 2;
        const imgY = -drawH * 0.49;

        if (style === 'hologram') {
          ctx.filter = 'contrast(1.08) saturate(0.95) brightness(1.04)';
        } else if (style === 'studio') {
          ctx.filter = 'contrast(1.05) saturate(1.06)';
        } else {
          ctx.filter = 'contrast(1.06) brightness(1.02)';
        }
        ctx.drawImage(img, imgX, imgY, drawW, drawH);
        ctx.filter = 'none';

        // Real-time animated jaw/mouth band deflection when speaking (lightweight pixel-region stretch!)
        const mouthOffsetY = portraitRadius * 0.24;
        const mouthWidth = portraitRadius * 0.46;
        const mouthHeight = portraitRadius * 0.34;
        if (smoothSpeech > 0.03) {
          const jawDrop = smoothSpeech * (portraitRadius * 0.065);
          // Subtle mouth opening & chin motion over lower face region
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(0, mouthOffsetY + jawDrop * 0.45, mouthWidth * 0.46, mouthHeight * 0.45, 0, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(img, imgX, imgY + jawDrop, drawW, drawH);
          ctx.restore();

          // Soft expressive mouth interior cavity shadow proportional to RMS voice energy
          const openH = Math.max(1.2, smoothSpeech * portraitRadius * 0.055);
          const openW = portraitRadius * (0.11 + smoothSpeech * 0.035);
          const mouthGrad = ctx.createRadialGradient(0, mouthOffsetY - 1, 1, 0, mouthOffsetY, openW);
          mouthGrad.addColorStop(0, `rgba(28, 12, 18, ${0.42 * smoothSpeech})`);
          mouthGrad.addColorStop(0.65, `rgba(45, 18, 24, ${0.24 * smoothSpeech})`);
          mouthGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = mouthGrad;
          ctx.beginPath();
          ctx.ellipse(0, mouthOffsetY + jawDrop * 0.25, openW, openH, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Autonomous subtle eyelid blink shading over upper eye zone
        if (blinkAmount > 0.08) {
          const eyeY = -portraitRadius * 0.14;
          const eyeSpacing = portraitRadius * 0.25;
          const lidH = portraitRadius * 0.075 * blinkAmount;
          ctx.fillStyle = `rgba(18, 28, 44, ${0.38 * blinkAmount})`;
          ctx.beginPath();
          ctx.ellipse(-eyeSpacing, eyeY, portraitRadius * 0.11, lidH, 0, 0, Math.PI * 2);
          ctx.ellipse(eyeSpacing, eyeY, portraitRadius * 0.11, lidH, 0, 0, Math.PI * 2);
          ctx.fill();
        }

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
      }

      // 3. Synchronized Audio Waveform Ribbon underneath avatar (matching Screens 5 & 4/8)
      const waveY = cy + portraitRadius + 28;
      const barCount = 29;
      const barSpacing = 6.5;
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

        const barH = Math.max(4, amp * 34);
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
    if (state === 'listening') return 'listening...';
    return 'online · neural avatar';
  }, [characterState, localSpeaking, state]);

  return (
    <div className="relative w-full h-full flex flex-col items-center justify-center overflow-hidden select-none">
      <canvas ref={canvasRef} className="w-full h-full block" aria-label="Personalized AI Talking Avatar" />

      {/* Subtle top-right quick view controls */}
      {(onRescanAvatar || onSwitchToOrb) && (
        <div className="absolute top-2 right-2 z-20 flex items-center gap-1.5">
          {onRescanAvatar && (
            <button
              type="button"
              onClick={onRescanAvatar}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-slate-950/75 px-2.5 py-1 text-[10px] font-mono text-cyan-200 backdrop-blur-md hover:bg-cyan-500/20 cursor-pointer"
              title="Rescan 360° AI Avatar"
            >
              <ScanFace size={12} />
              <span className="hidden sm:inline">RESCAN</span>
            </button>
          )}
          {onSwitchToOrb && (
            <button
              type="button"
              onClick={onSwitchToOrb}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-slate-950/75 px-2.5 py-1 text-[10px] font-mono text-slate-300 backdrop-blur-md hover:border-cyan-400/40 hover:text-white cursor-pointer"
              title="Switch to Holographic Orb"
            >
              <Eye size={12} />
              <span>ORB</span>
            </button>
          )}
        </div>
      )}

      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center text-center">
        <span className="font-mono text-[10px] tracking-[0.22em] text-cyan-600 dark:text-cyan-300 uppercase">
          {statusText}
        </span>
      </div>
    </div>
  );
};
