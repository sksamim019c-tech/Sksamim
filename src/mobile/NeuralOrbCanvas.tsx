import React, { useEffect, useRef } from 'react';

export type HudOrbState = 'idle' | 'listening' | 'thinking' | 'done';

export const HUD_ORB_FULL_POINTS = 1200;
export const HUD_ORB_ECO_POINTS = 420;

const STATE_RGB: Record<HudOrbState, [number, number, number]> = {
  idle: [34, 211, 238], // cyan
  listening: [250, 204, 21], // yellow
  thinking: [232, 121, 249], // pink/purple
  done: [52, 211, 153], // green
};

interface SpherePoint {
  x: number;
  y: number;
  z: number;
  lat: number;
  lon: number;
  seed: number;
}

function buildFibonacciSphere(count: number): SpherePoint[] {
  const pts: SpherePoint[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / Math.max(1, count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const x = Math.cos(theta) * radius;
    const z = Math.sin(theta) * radius;
    pts.push({
      x,
      y,
      z,
      lat: Math.acos(Math.max(-1, Math.min(1, y))),
      lon: theta,
      seed: ((i * 73) % 100) / 100,
    });
  }
  return pts;
}

const FULL_SPHERE_POINTS = buildFibonacciSphere(HUD_ORB_FULL_POINTS);
const ECO_SPHERE_POINTS = buildFibonacciSphere(HUD_ORB_ECO_POINTS);

interface OrbitRingSpec {
  radiusScale: number;
  tiltX: number;
  tiltZ: number;
  rotSpeed: number;
  dotSpeed: number;
  dotCount: number;
  alpha: number;
}

const ORBIT_RINGS: OrbitRingSpec[] = [
  { radiusScale: 1.24, tiltX: 1.12, tiltZ: -0.34, rotSpeed: 0.24, dotSpeed: 1.15, dotCount: 2, alpha: 0.34 },
  { radiusScale: 1.36, tiltX: 0.88, tiltZ: 0.56, rotSpeed: -0.18, dotSpeed: -0.88, dotCount: 2, alpha: 0.26 },
  { radiusScale: 1.48, tiltX: 1.28, tiltZ: 0.14, rotSpeed: 0.13, dotSpeed: 0.68, dotCount: 2, alpha: 0.2 },
];

export interface NeuralOrbCanvasProps {
  state: HudOrbState;
  /** Real-time normalized voice/audio energy in [0, 1] */
  levelRef: React.MutableRefObject<number>;
  ecoMode: boolean;
  reducedMotion: boolean;
  onTap?: () => void;
  className?: string;
}

function rotatePoint3D(
  x: number,
  y: number,
  z: number,
  rotY: number,
  tiltX: number,
  tiltZ: number,
): [number, number, number] {
  // Rotate around Y
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const x1 = x * cosY - z * sinY;
  const z1 = x * sinY + z * cosY;
  const y1 = y;

  // Tilt around X
  const cosX = Math.cos(tiltX);
  const sinX = Math.sin(tiltX);
  const y2 = y1 * cosX - z1 * sinX;
  const z2 = y1 * sinX + z1 * cosX;

  // Tilt around Z
  const cosZ = Math.cos(tiltZ);
  const sinZ = Math.sin(tiltZ);
  const x3 = x1 * cosZ - y2 * sinZ;
  const y3 = x1 * sinZ + y2 * cosZ;

  return [x3, y3, z2];
}

export const NeuralOrbCanvas: React.FC<NeuralOrbCanvasProps> = ({
  state,
  levelRef,
  ecoMode,
  reducedMotion,
  onTap,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<HudOrbState>(state);
  const ecoRef = useRef<boolean>(ecoMode);
  const reducedRef = useRef<boolean>(reducedMotion);

  stateRef.current = state;
  ecoRef.current = ecoMode;
  reducedRef.current = reducedMotion;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let running = !document.hidden;
    let lastDrawTime = 0;
    let prevTs = performance.now();

    // Smooth animated quantities
    const initialRgb = STATE_RGB[stateRef.current];
    const currentRgb: [number, number, number] = [initialRgb[0], initialRgb[1], initialRgb[2]];
    let smoothLevel = Math.max(0, Math.min(1, levelRef.current || 0));
    let spinY = 0;
    let ripplePhase = 0;
    let ringPhase = 0;

    let cssW = 240;
    let cssH = 240;
    let dpr = 1;

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      cssW = Math.max(160, rect.width || 240);
      cssH = Math.max(160, rect.height || 240);
      const rawDpr = window.devicePixelRatio || 1;
      dpr = ecoRef.current ? 1 : Math.min(rawDpr, 2);
      const nextW = Math.round(cssW * dpr);
      const nextH = Math.round(cssH * dpr);
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
    };

    resizeCanvas();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resizeCanvas) : null;
    ro?.observe(canvas);

    const drawFrame = (now: number, dtSec: number) => {
      const targetDpr = ecoRef.current ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      if (targetDpr !== dpr) {
        dpr = targetDpr;
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      const targetState = stateRef.current;
      const targetRgb = STATE_RGB[targetState];
      const colorRate = reducedRef.current ? 1 : Math.min(1, dtSec * 4.5);
      currentRgb[0] += (targetRgb[0] - currentRgb[0]) * colorRate;
      currentRgb[1] += (targetRgb[1] - currentRgb[1]) * colorRate;
      currentRgb[2] += (targetRgb[2] - currentRgb[2]) * colorRate;

      const rawLvl = Math.max(0, Math.min(1, levelRef.current || 0));
      const lvlRate = rawLvl > smoothLevel ? Math.min(1, dtSec * 18) : Math.min(1, dtSec * 8);
      smoothLevel += (rawLvl - smoothLevel) * (reducedRef.current ? 1 : lvlRate);

      if (!reducedRef.current) {
        const spinMult = targetState === 'thinking' ? 1.85 : targetState === 'listening' ? 1.3 : targetState === 'done' ? 1.45 : 1.0;
        spinY += dtSec * (0.28 * spinMult + smoothLevel * 0.42);
        ripplePhase += dtSec * (3.2 + smoothLevel * 7.5);
        ringPhase += dtSec;
      }

      const rCol = Math.round(currentRgb[0]);
      const gCol = Math.round(currentRgb[1]);
      const bCol = Math.round(currentRgb[2]);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const cx = cssW / 2;
      const cy = cssH / 2;
      const minDim = Math.min(cssW, cssH);
      const baseRadius = minDim * 0.275;
      const pulseFactor = 1 + smoothLevel * 0.12 + (reducedRef.current ? 0 : Math.sin(ringPhase * 2.1) * 0.015);
      const orbRadius = baseRadius * pulseFactor;
      const perspective = orbRadius * 4.2;

      // 1. Soft glowing core aura
      const outerGlow = ctx.createRadialGradient(cx, cy, orbRadius * 0.08, cx, cy, orbRadius * 1.65);
      outerGlow.addColorStop(0, `rgba(${rCol}, ${gCol}, ${bCol}, ${0.38 + smoothLevel * 0.24})`);
      outerGlow.addColorStop(0.32, `rgba(${rCol}, ${gCol}, ${bCol}, ${0.14 + smoothLevel * 0.1})`);
      outerGlow.addColorStop(0.72, `rgba(${rCol}, ${gCol}, ${bCol}, 0.03)`);
      outerGlow.addColorStop(1, 'rgba(5, 8, 13, 0)');
      ctx.fillStyle = outerGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, orbRadius * 1.65, 0, Math.PI * 2);
      ctx.fill();

      // Bright inner core nucleus
      const coreRadius = orbRadius * (0.34 + smoothLevel * 0.1);
      const innerCore = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreRadius);
      innerCore.addColorStop(0, `rgba(255, 255, 255, ${0.42 + smoothLevel * 0.28})`);
      innerCore.addColorStop(0.35, `rgba(${rCol}, ${gCol}, ${bCol}, ${0.42 + smoothLevel * 0.22})`);
      innerCore.addColorStop(1, `rgba(${rCol}, ${gCol}, ${bCol}, 0)`);
      ctx.fillStyle = innerCore;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.fill();

      // Helper to project 3D point onto 2D canvas
      const project = (px: number, py: number, pz: number): [number, number, number] => {
        const scale = perspective / Math.max(40, perspective - pz);
        return [cx + px * scale, cy + py * scale, scale];
      };

      // 2. Back half of orbit rings (behind front particles) & prepare front dots
      const renderOrbitRing = (ring: OrbitRingSpec, frontPass: boolean) => {
        const steps = ecoRef.current ? 64 : 96;
        const r = orbRadius * ring.radiusScale;
        const tiltAngle = ring.rotSpeed * ringPhase;

        ctx.lineWidth = 1;
        ctx.strokeStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${ring.alpha * (frontPass ? 1 : 0.42)})`;
        ctx.beginPath();
        let started = false;

        for (let s = 0; s <= steps; s++) {
          const a = (s / steps) * Math.PI * 2;
          const lx = Math.cos(a) * r;
          const lz = Math.sin(a) * r;
          const [rx, ry, rz] = rotatePoint3D(lx, 0, lz, tiltAngle, ring.tiltX, ring.tiltZ);
          const isFront = rz >= 0;
          if (isFront !== frontPass) {
            if (started) {
              ctx.stroke();
              ctx.beginPath();
              started = false;
            }
            continue;
          }
          const [sx, sy] = project(rx, ry, rz);
          if (!started) {
            ctx.moveTo(sx, sy);
            started = true;
          } else {
            ctx.lineTo(sx, sy);
          }
        }
        if (started) ctx.stroke();

        // Moving bright orbital dots
        for (let d = 0; d < ring.dotCount; d++) {
          const dotAngle = ringPhase * ring.dotSpeed + (d * Math.PI * 2) / ring.dotCount;
          const lx = Math.cos(dotAngle) * r;
          const lz = Math.sin(dotAngle) * r;
          const [rx, ry, rz] = rotatePoint3D(lx, 0, lz, tiltAngle, ring.tiltX, ring.tiltZ);
          if ((rz >= 0) !== frontPass) continue;
          const [sx, sy, scale] = project(rx, ry, rz);
          const dotSize = (frontPass ? 2.5 : 1.7) * scale;

          // Glow halo
          ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${frontPass ? 0.35 : 0.16})`;
          ctx.beginPath();
          ctx.arc(sx, sy, dotSize * 2.6, 0, Math.PI * 2);
          ctx.fill();

          // Bright node core
          ctx.fillStyle = frontPass ? 'rgba(240, 253, 255, 0.96)' : `rgba(${rCol}, ${gCol}, ${bCol}, 0.6)`;
          ctx.beginPath();
          ctx.arc(sx, sy, dotSize, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      for (const ring of ORBIT_RINGS) {
        renderOrbitRing(ring, false);
      }

      // 3. Particle sphere (~1200 full / ~420 eco)
      const points = ecoRef.current ? ECO_SPHERE_POINTS : FULL_SPHERE_POINTS;
      const rippleAmp = smoothLevel * 0.14 + (targetState === 'thinking' ? 0.035 : 0);
      const tiltSphereX = 0.24;
      const tiltSphereZ = Math.sin(ringPhase * 0.45) * 0.08;

      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        const wave =
          rippleAmp > 0.002 && !reducedRef.current
            ? Math.sin(pt.lat * 5 - ripplePhase) * Math.cos(pt.lon * 3 + ripplePhase * 0.7) * rippleAmp
            : 0;
        const r = orbRadius * (1 + wave);
        const [rx, ry, rz] = rotatePoint3D(pt.x * r, pt.y * r, pt.z * r, spinY, tiltSphereX, tiltSphereZ);
        const [sx, sy, scale] = project(rx, ry, rz);

        // Depth from -1 (back) to +1 (front)
        const depth = Math.max(-1, Math.min(1, rz / Math.max(1, orbRadius)));
        const depthAlpha = 0.18 + ((depth + 1) * 0.5) * 0.76;
        const twinkle = reducedRef.current ? 1 : 0.85 + 0.15 * Math.sin(ringPhase * 3 + pt.seed * 12);
        const alpha = Math.min(1, depthAlpha * twinkle * (0.85 + smoothLevel * 0.3));
        const size = (0.82 + ((depth + 1) * 0.5) * 1.15 + smoothLevel * 0.35) * scale;

        if (depth > 0.58 && pt.seed > 0.82) {
          ctx.fillStyle = `rgba(236, 254, 255, ${Math.min(1, alpha * 0.95)})`;
        } else {
          ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${alpha})`;
        }
        ctx.fillRect(sx - size * 0.5, sy - size * 0.5, size, size);
      }

      // 4. Front half of orbit rings & bright dots
      for (const ring of ORBIT_RINGS) {
        renderOrbitRing(ring, true);
      }

      lastDrawTime = now;
    };

    const tick = (now: number) => {
      if (!running) return;
      const minInterval = ecoRef.current ? 1000 / 30 : 1000 / 60;
      const elapsedSinceDraw = now - lastDrawTime;
      if (elapsedSinceDraw >= minInterval * 0.92) {
        const dtSec = Math.min(0.08, Math.max(0.001, (now - prevTs) / 1000));
        prevTs = now;
        drawFrame(now, dtSec);
      }
      if (!reducedRef.current) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const startLoop = () => {
      resizeCanvas();
      prevTs = performance.now();
      drawFrame(prevTs, 0.016);
      if (!reducedRef.current && running) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const handleVisibility = () => {
      running = !document.hidden;
      if (running) {
        startLoop();
      } else {
        stopLoop();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    if (running) {
      startLoop();
    }

    return () => {
      running = false;
      stopLoop();
      ro?.disconnect();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [levelRef, reducedMotion]);

  // Trigger a crisp single-frame redraw when state or ecoMode changes under reduced-motion
  useEffect(() => {
    if (!reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(160, rect.width || 240);
    const cssH = Math.max(160, rect.height || 240);
    const dpr = ecoMode ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const [rCol, gCol, bCol] = STATE_RGB[state];
    const cx = cssW / 2;
    const cy = cssH / 2;
    const orbRadius = Math.min(cssW, cssH) * 0.275;
    const glow = ctx.createRadialGradient(cx, cy, orbRadius * 0.08, cx, cy, orbRadius * 1.5);
    glow.addColorStop(0, `rgba(${rCol}, ${gCol}, ${bCol}, 0.35)`);
    glow.addColorStop(1, 'rgba(5, 8, 13, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, orbRadius * 1.5, 0, Math.PI * 2);
    ctx.fill();
    const pts = ecoMode ? ECO_SPHERE_POINTS : FULL_SPHERE_POINTS;
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const [rx, ry, rz] = rotatePoint3D(pt.x * orbRadius, pt.y * orbRadius, pt.z * orbRadius, 0.4, 0.24, 0);
      const scale = (orbRadius * 4.2) / Math.max(40, orbRadius * 4.2 - rz);
      const depth = Math.max(-1, Math.min(1, rz / Math.max(1, orbRadius)));
      ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${0.22 + ((depth + 1) * 0.5) * 0.72})`;
      ctx.fillRect(cx + rx * scale - 0.8, cy + ry * scale - 0.8, 1.6 * scale, 1.6 * scale);
    }
  }, [state, ecoMode, reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      onClick={onTap}
      aria-label={`Neural Core particle orb (${state})`}
      data-testid="neural-orb-canvas"
      data-orb-state={state}
      data-eco-mode={ecoMode ? 'true' : 'false'}
      className={`block w-full h-full touch-manipulation select-none ${onTap ? 'cursor-pointer' : ''} ${className}`}
    />
  );
};
