/**
 * MYRAA's 3D Holographic Neural Orb Stage.
 * Renders a Three.js luminous geodesic wireframe + particle neural sphere
 * inspired by JARVIS holographic interfaces, reacting to voice/FFT energy
 * and gracefully adapting to both Dark and Light themes (with 2D fallback).
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { MyraaAudioSession, LiveState } from "../lib/audio";
import type { CharacterActivity } from "../character/behaviour/behaviours";

export type MyraaEmotion =
  | "idle"
  | "happy"
  | "excited"
  | "curious"
  | "thinking"
  | "proud"
  | "sad"
  | "confused"
  | "surprised"
  | "embarrassed"
  | "playful";

export interface MyraaCoreVisualizerProps {
  session: MyraaAudioSession | null;
  state: LiveState;
  themeColor: string;
  activeEmotion?: MyraaEmotion;
  characterState: "idle" | "thinking" | "talking";
  reflectionStrength?: number;
  characterId?: string;
  animateBackground?: boolean;
  isDarkMode?: boolean;
  statusLabel?: string;
}

function getThemePalette(themeColor: string, isDarkMode: boolean) {
  switch (themeColor) {
    case "violet":
      return {
        primary: isDarkMode ? 0x38bdf8 : 0x0284c7,
        secondary: isDarkMode ? 0xa855f7 : 0x7e22ce,
        glowCss: "from-violet-600/25 via-cyan-500/10 to-transparent",
        textAccent: isDarkMode ? "#67e8f9" : "#0369a1",
      };
    case "crimson":
      return {
        primary: isDarkMode ? 0xfb7185 : 0xe11d48,
        secondary: isDarkMode ? 0xf97316 : 0xc2410c,
        glowCss: "from-rose-600/25 via-orange-500/10 to-transparent",
        textAccent: isDarkMode ? "#fda4af" : "#be123c",
      };
    case "emerald":
      return {
        primary: isDarkMode ? 0x34d399 : 0x059669,
        secondary: isDarkMode ? 0x22d3ee : 0x0e7490,
        glowCss: "from-emerald-500/25 via-teal-500/10 to-transparent",
        textAccent: isDarkMode ? "#6ee7b7" : "#047857",
      };
    case "gold":
      return {
        primary: isDarkMode ? 0xfbbf24 : 0xd97706,
        secondary: isDarkMode ? 0x38bdf8 : 0x0284c7,
        glowCss: "from-amber-500/25 via-yellow-500/10 to-transparent",
        textAccent: isDarkMode ? "#fcd34d" : "#b45309",
      };
    case "rose":
      return {
        primary: isDarkMode ? 0xf472b6 : 0xdb2777,
        secondary: isDarkMode ? 0x22d3ee : 0x0284c7,
        glowCss: "from-pink-500/25 via-cyan-500/10 to-transparent",
        textAccent: isDarkMode ? "#f9a8d4" : "#be185d",
      };
    case "obsidian":
      return {
        primary: isDarkMode ? 0x38bdf8 : 0x0284c7,
        secondary: isDarkMode ? 0x818cf8 : 0x4f46e5,
        glowCss: "from-sky-500/25 via-indigo-500/15 to-transparent",
        textAccent: isDarkMode ? "#7dd3fc" : "#0369a1",
      };
    case "celestial":
      return {
        primary: isDarkMode ? 0x38bdf8 : 0x0284c7,
        secondary: isDarkMode ? 0x22d3ee : 0x0ea5e9,
        glowCss: "from-sky-500/25 via-cyan-500/15 to-transparent",
        textAccent: isDarkMode ? "#67e8f9" : "#0369a1",
      };
    default:
      return {
        primary: isDarkMode ? 0x22d3ee : 0x0284c7,
        secondary: isDarkMode ? 0x38bdf8 : 0x0ea5e9,
        glowCss: "from-cyan-500/25 via-sky-500/10 to-transparent",
        textAccent: isDarkMode ? "#67e8f9" : "#0369a1",
      };
  }
}

function createGlowSpriteTexture(isDarkMode: boolean): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    if (isDarkMode) {
      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(0.28, "rgba(165,243,252,0.92)");
      grad.addColorStop(0.62, "rgba(34,211,238,0.28)");
      grad.addColorStop(1, "rgba(0,0,0,0)");
    } else {
      grad.addColorStop(0, "rgba(2,132,199,1)");
      grad.addColorStop(0.35, "rgba(14,165,233,0.8)");
      grad.addColorStop(0.7, "rgba(56,189,248,0.2)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const MyraaCoreVisualizer: React.FC<MyraaCoreVisualizerProps> = ({
  session,
  state,
  themeColor,
  activeEmotion = "idle",
  characterState,
  characterId,
  animateBackground = true,
  isDarkMode = true,
  statusLabel,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const liveStateRef = useRef({
    state,
    characterState,
    animateBackground,
    isDarkMode,
    session,
  });
  liveStateRef.current = {
    state,
    characterState,
    animateBackground,
    isDarkMode,
    session,
  };

  const activity: CharacterActivity = useMemo(() => {
    if (characterState === "talking") return "talking";
    if (characterState === "thinking") return "thinking";
    return state === "listening" ? "listening" : "idle";
  }, [characterState, state]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("myraa-character-state");
    channel.postMessage({ activity, emotion: activeEmotion, characterId });
    return () => channel.close();
  }, [activity, activeEmotion, characterId]);

  const palette = useMemo(
    () => getThemePalette(themeColor, isDarkMode),
    [themeColor, isDarkMode],
  );

  // Primary Three.js WebGL holographic orb
  useEffect(() => {
    const container = stageRef.current;
    if (!container || webglFailed) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 240);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.setAttribute("aria-hidden", "true");
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 40);
    camera.position.set(0, 0, 4.35);

    const orbGroup = new THREE.Group();
    scene.add(orbGroup);

    // 1. Outer neural geodesic wireframe shell (organic deformable copy)
    const outerIco = new THREE.IcosahedronGeometry(1.12, 3);
    const outerPosAttr = outerIco.attributes.position as THREE.BufferAttribute;
    const outerBase = new Float32Array(outerPosAttr.array.length);
    outerBase.set(outerPosAttr.array);

    const outerWireGeo = new THREE.WireframeGeometry(outerIco);
    const outerWireBase = new Float32Array(
      (outerWireGeo.attributes.position as THREE.BufferAttribute).array.length,
    );
    outerWireBase.set((outerWireGeo.attributes.position as THREE.BufferAttribute).array);

    const blendMode = isDarkMode ? THREE.AdditiveBlending : THREE.NormalBlending;
    const outerWireMat = new THREE.LineBasicMaterial({
      color: palette.primary,
      transparent: true,
      opacity: isDarkMode ? 0.54 : 0.48,
      blending: blendMode,
      depthWrite: false,
    });
    const outerMesh = new THREE.LineSegments(outerWireGeo, outerWireMat);
    orbGroup.add(outerMesh);

    // 2. Inner high-density neural lattice core
    const innerIco = new THREE.IcosahedronGeometry(0.76, 2);
    const innerWireGeo = new THREE.WireframeGeometry(innerIco);
    const innerWireBase = new Float32Array(
      (innerWireGeo.attributes.position as THREE.BufferAttribute).array.length,
    );
    innerWireBase.set((innerWireGeo.attributes.position as THREE.BufferAttribute).array);

    const innerWireMat = new THREE.LineBasicMaterial({
      color: palette.secondary,
      transparent: true,
      opacity: isDarkMode ? 0.68 : 0.6,
      blending: blendMode,
      depthWrite: false,
    });
    const innerMesh = new THREE.LineSegments(innerWireGeo, innerWireMat);
    orbGroup.add(innerMesh);

    // 3. Soft glowing inner plasma sphere
    const coreSphereGeo = new THREE.SphereGeometry(0.42, 24, 24);
    const coreSphereMat = new THREE.MeshBasicMaterial({
      color: palette.primary,
      transparent: true,
      opacity: isDarkMode ? 0.16 : 0.12,
      blending: blendMode,
      depthWrite: false,
    });
    const coreSphere = new THREE.Mesh(coreSphereGeo, coreSphereMat);
    orbGroup.add(coreSphere);

    // 4. Orbital holographic containment rings
    const ringPoints: THREE.Vector3[] = [];
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      ringPoints.push(new THREE.Vector3(Math.cos(a) * 1.48, Math.sin(a) * 1.48, 0));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPoints);
    const ringMatA = new THREE.LineBasicMaterial({
      color: palette.primary,
      transparent: true,
      opacity: isDarkMode ? 0.24 : 0.22,
      depthWrite: false,
    });
    const ringMatB = new THREE.LineBasicMaterial({
      color: palette.secondary,
      transparent: true,
      opacity: isDarkMode ? 0.18 : 0.18,
      depthWrite: false,
    });
    const ringA = new THREE.LineLoop(ringGeo, ringMatA);
    ringA.rotation.set(1.15, 0.35, 0);
    const ringB = new THREE.LineLoop(ringGeo, ringMatB);
    ringB.scale.setScalar(1.08);
    ringB.rotation.set(-0.92, 0.68, 0.4);
    orbGroup.add(ringA, ringB);

    // 5. Floating luminous neural nodes & stardust cloud
    const particleCount = 340;
    const pPositions = new Float32Array(particleCount * 3);
    const pBaseDirs = new Float32Array(particleCount * 3);
    const pRadii = new Float32Array(particleCount);
    const pPhases = new Float32Array(particleCount);

    for (let i = 0; i < particleCount; i++) {
      const u = Math.random();
      const v = Math.random();
      const theta = u * 2 * Math.PI;
      const phi = Math.acos(2 * v - 1);
      const dx = Math.sin(phi) * Math.cos(theta);
      const dy = Math.sin(phi) * Math.sin(theta);
      const dz = Math.cos(phi);
      const radius = i < 230 ? 0.88 + Math.random() * 0.42 : 1.32 + Math.random() * 0.55;
      pBaseDirs[i * 3] = dx;
      pBaseDirs[i * 3 + 1] = dy;
      pBaseDirs[i * 3 + 2] = dz;
      pRadii[i] = radius;
      pPhases[i] = Math.random() * Math.PI * 2;
      pPositions[i * 3] = dx * radius;
      pPositions[i * 3 + 1] = dy * radius;
      pPositions[i * 3 + 2] = dz * radius;
    }

    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute("position", new THREE.BufferAttribute(pPositions, 3));
    const glowTexture = createGlowSpriteTexture(isDarkMode);
    const particleMat = new THREE.PointsMaterial({
      size: 0.105,
      map: glowTexture,
      color: palette.primary,
      transparent: true,
      opacity: isDarkMode ? 0.92 : 0.85,
      blending: blendMode,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    orbGroup.add(particles);

    const spectrum = new Uint8Array(64);
    let smoothVolume = 0;
    let pointerX = 0;
    let pointerY = 0;
    let rafId = 0;
    let startTime = performance.now();

    const onPointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointerX = ((ev.clientX - rect.left) / rect.width - 0.5) * 2;
      pointerY = ((ev.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    container.addEventListener("pointermove", onPointerMove, { passive: true });

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 180);
        const h = Math.max(entry.contentRect.height, 180);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      }
    });
    resizeObserver.observe(container);

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const { state: s, characterState: cState, animateBackground: anim, session: sess } =
        liveStateRef.current;

      const t = ((now - startTime) * 0.001) * (anim ? 1 : 0.25);

      const analyser =
        s === "speaking" || cState === "talking"
          ? sess?.outputAnalyser ?? null
          : s === "listening"
            ? sess?.inputAnalyser ?? null
            : null;

      let audioEnergy = 0;
      if (analyser) {
        try {
          analyser.getByteFrequencyData(spectrum);
          let sum = 0;
          for (let i = 0; i < spectrum.length; i++) sum += spectrum[i];
          audioEnergy = sum / (spectrum.length * 255);
        } catch {
          audioEnergy = 0;
        }
      } else if (cState === "talking") {
        audioEnergy = 0.28 + Math.sin(t * 9) * 0.14;
      } else if (cState === "thinking") {
        audioEnergy = 0.16 + Math.sin(t * 4.2) * 0.08;
      } else if (s === "listening") {
        audioEnergy = 0.14 + Math.sin(t * 5) * 0.06;
      }

      smoothVolume += (audioEnergy - smoothVolume) * 0.16;

      // Deform outer holographic wireframe smoothly for an organic neural sphere silhouette
      const outerAttr = outerWireGeo.attributes.position as THREE.BufferAttribute;
      const outerArr = outerAttr.array as Float32Array;
      const waveAmp = 0.045 + smoothVolume * 0.16;
      const waveSpeed = cState === "thinking" ? 3.2 : 1.7;

      for (let i = 0; i < outerArr.length; i += 3) {
        const bx = outerWireBase[i];
        const by = outerWireBase[i + 1];
        const bz = outerWireBase[i + 2];
        const ripple =
          Math.sin(bx * 3.1 + t * waveSpeed) *
          Math.cos(by * 3.3 - t * (waveSpeed * 0.8)) *
          Math.sin(bz * 2.9 + t * 1.1);
        const factor = 1 + ripple * waveAmp + smoothVolume * 0.09;
        outerArr[i] = bx * factor;
        outerArr[i + 1] = by * factor;
        outerArr[i + 2] = bz * factor;
      }
      outerAttr.needsUpdate = true;

      // Pulse inner core lattice in opposite harmonic phase
      const innerAttr = innerWireGeo.attributes.position as THREE.BufferAttribute;
      const innerArr = innerAttr.array as Float32Array;
      const innerAmp = 0.03 + smoothVolume * 0.12;
      for (let i = 0; i < innerArr.length; i += 3) {
        const bx = innerWireBase[i];
        const by = innerWireBase[i + 1];
        const bz = innerWireBase[i + 2];
        const ripple = Math.cos(bx * 4.0 - t * 2.1) * Math.sin(by * 3.7 + t * 1.8);
        const factor = 1 + ripple * innerAmp + smoothVolume * 0.12;
        innerArr[i] = bx * factor;
        innerArr[i + 1] = by * factor;
        innerArr[i + 2] = bz * factor;
      }
      innerAttr.needsUpdate = true;

      // Particle burst & orbit dynamics
      const pAttr = particleGeo.attributes.position as THREE.BufferAttribute;
      const pArr = pAttr.array as Float32Array;
      for (let i = 0; i < particleCount; i++) {
        const ph = pPhases[i];
        const baseR = pRadii[i];
        const breath =
          Math.sin(t * 1.8 + ph) * 0.045 +
          smoothVolume * (i < 230 ? 0.22 : 0.42);
        const r = baseR + breath;
        pArr[i * 3] = pBaseDirs[i * 3] * r;
        pArr[i * 3 + 1] = pBaseDirs[i * 3 + 1] * r;
        pArr[i * 3 + 2] = pBaseDirs[i * 3 + 2] * r;
      }
      pAttr.needsUpdate = true;

      const spinRate = cState === "thinking" ? 0.55 : cState === "talking" ? 0.34 : 0.16;
      orbGroup.rotation.y = t * spinRate + pointerX * 0.25;
      orbGroup.rotation.x = Math.sin(t * 0.45) * 0.14 - pointerY * 0.2;
      innerMesh.rotation.y = -t * spinRate * 1.3;
      ringA.rotation.z = t * 0.25;
      ringB.rotation.z = -t * 0.18;

      const coreScale = 0.85 + Math.sin(t * 2.5) * 0.06 + smoothVolume * 0.42;
      coreSphere.scale.setScalar(coreScale);
      coreSphereMat.opacity = (isDarkMode ? 0.14 : 0.11) + smoothVolume * 0.22;
      outerWireMat.opacity = (isDarkMode ? 0.46 : 0.42) + smoothVolume * 0.36;
      particleMat.size = 0.095 + smoothVolume * 0.045;

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      container.removeEventListener("pointermove", onPointerMove);
      outerIco.dispose();
      outerWireGeo.dispose();
      outerWireMat.dispose();
      innerIco.dispose();
      innerWireGeo.dispose();
      innerWireMat.dispose();
      coreSphereGeo.dispose();
      coreSphereMat.dispose();
      ringGeo.dispose();
      ringMatA.dispose();
      ringMatB.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      glowTexture.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [palette, isDarkMode, webglFailed]);

  // 2D fallback holographic sphere if WebGL is unavailable on device
  useEffect(() => {
    if (!webglFailed) return;
    const canvas = fallbackCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    const draw = (now: number) => {
      const w = (canvas.width = canvas.offsetWidth || 300);
      const h = (canvas.height = canvas.offsetHeight || 300);
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      const r = Math.min(w, h) * 0.28;
      const t = now * 0.0012;

      for (let i = 0; i < 6; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * (i % 2 === 0 ? 0.4 : -0.35) + i * 0.52);
        ctx.strokeStyle = isDarkMode
          ? "rgba(34, 211, 238, 0.34)"
          : "rgba(2, 132, 199, 0.34)";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.ellipse(0, 0, r * (0.95 + (i % 3) * 0.08), r * 0.45, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [webglFailed, isDarkMode]);

  const computedStatus = useMemo(() => {
    if (statusLabel) return statusLabel;
    if (characterState === "thinking") return "thinking...";
    if (characterState === "talking") return "speaking...";
    if (state === "listening") return "listening...";
    return "ready";
  }, [statusLabel, characterState, state]);

  return (
    <div className="relative w-full h-full flex flex-col items-center justify-center overflow-hidden select-none">
      {/* Ambient radial backlight matching active theme & mode */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-0">
        <div
          className={`w-[340px] h-[340px] sm:w-[440px] sm:h-[440px] rounded-full blur-[110px] opacity-60 bg-radial ${palette.glowCss} transition-all duration-700`}
        />
      </div>

      {/* Interactive 3D Three.js Holographic Sphere Canvas */}
      {!webglFailed ? (
        <div
          ref={stageRef}
          className="relative z-10 w-full h-full max-w-[460px] max-h-[460px] cursor-grab active:cursor-grabbing"
        />
      ) : (
        <canvas
          id="myraa-hologram-living-canvas"
          ref={fallbackCanvasRef}
          className="relative z-10 w-full h-full max-w-[440px] max-h-[440px] pointer-events-none"
        />
      )}

      {/* Subtle holographic readout halo below orb (matches JARVIS reference cue) */}
      <div className="pointer-events-none relative z-20 -mt-6 flex flex-col items-center gap-0.5 text-center">
        <span
          className="font-mono text-[11px] tracking-[0.22em] font-medium lowercase"
          style={{ color: palette.textAccent }}
        >
          {computedStatus}
        </span>
        <span className="font-display text-[10px] tracking-[0.34em] uppercase text-slate-500 dark:text-slate-400/80">
          DARK MASK AI
        </span>
      </div>
    </div>
  );
};

