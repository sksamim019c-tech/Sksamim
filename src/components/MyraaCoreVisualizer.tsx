/**
 * MYRAA's Futuristic 3D Golden Arc Reactor & Holographic Neural Core Stage.
 * Renders an 8-tier PBR gold, copper, obsidian, and cyan crystal 3D assembly
 * with studio RoomEnvironment reflections, OrbitControls touch drag,
 * smooth Explode / Assemble kinematics, and audio FFT reactivity.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Layers, Minimize2, RotateCcw } from "lucide-react";
import { MyraaAudioSession, LiveState } from "../lib/audio";
import type { CharacterActivity } from "../character/behaviour/behaviours";
import { buildGoldenArcReactor, resolveReactorPalette } from "./reactorGeometry";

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
  exploded?: boolean;
  onExplodedChange?: (exploded: boolean) => void;
  modelName?: string;
}

const DEFAULT_CAM_POS = new THREE.Vector3(0, 1.35, 4.35);
const EXPLODED_CAM_POS = new THREE.Vector3(0, 1.15, 5.35);
const DEFAULT_TARGET = new THREE.Vector3(0, 0, 0);

function detectSoftwareWebGL(): boolean {
  if (typeof document === "undefined") return true;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createContactShadowTexture(isDarkMode: boolean): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 4, c, c, c);
    if (isDarkMode) {
      grad.addColorStop(0, "rgba(34, 211, 238, 0.28)");
      grad.addColorStop(0.42, "rgba(217, 155, 38, 0.14)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    } else {
      grad.addColorStop(0, "rgba(15, 23, 42, 0.22)");
      grad.addColorStop(0.55, "rgba(2, 132, 199, 0.1)");
      grad.addColorStop(1, "rgba(255, 255, 255, 0)");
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
  reflectionStrength = 1,
  characterId,
  animateBackground = true,
  isDarkMode = true,
  statusLabel,
  exploded: controlledExploded,
  onExplodedChange,
  modelName,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [internalExploded, setInternalExploded] = useState(false);
  const [resetNonce, setResetNonce] = useState(0);
  const [hudScene, setHudScene] = useState<"grid" | "hex" | "stars">("grid");

  const isExploded = controlledExploded ?? internalExploded;
  const setExploded = useCallback(
    (next: boolean) => {
      if (controlledExploded === undefined) {
        setInternalExploded(next);
      }
      onExplodedChange?.(next);
    },
    [controlledExploded, onExplodedChange],
  );

  const liveStateRef = useRef({
    state,
    characterState,
    animateBackground,
    isDarkMode,
    session,
    isExploded,
    reflectionStrength,
  });
  liveStateRef.current = {
    state,
    characterState,
    animateBackground,
    isDarkMode,
    session,
    isExploded,
    reflectionStrength,
  };

  const resetRequestedRef = useRef(false);
  const prevExplodedRef = useRef(isExploded);
  const cameraLerpActiveRef = useRef(false);

  useEffect(() => {
    if (prevExplodedRef.current !== isExploded) {
      prevExplodedRef.current = isExploded;
      cameraLerpActiveRef.current = true;
    }
  }, [isExploded]);

  useEffect(() => {
    if (resetNonce > 0) {
      resetRequestedRef.current = true;
      cameraLerpActiveRef.current = true;
    }
  }, [resetNonce]);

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
    () => resolveReactorPalette(themeColor, isDarkMode),
    [themeColor, isDarkMode],
  );

  const textAccent = useMemo(() => {
    if (themeColor === "crimson") return isDarkMode ? "#fda4af" : "#be123c";
    if (themeColor === "emerald") return isDarkMode ? "#6ee7b7" : "#047857";
    if (themeColor === "gold") return isDarkMode ? "#fcd34d" : "#b45309";
    return isDarkMode ? "#67e8f9" : "#0369a1";
  }, [themeColor, isDarkMode]);

  // Primary Three.js PBR WebGL Golden Reactor Stage
  useEffect(() => {
    const container = stageRef.current;
    if (!container || webglFailed) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 240);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isDarkMode ? 1.18 : 1.05;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";
    renderer.domElement.setAttribute("aria-hidden", "true");
    container.appendChild(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglFailed(true);
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 45);
    camera.position.copy(liveStateRef.current.isExploded ? EXPLODED_CAM_POS : DEFAULT_CAM_POS);
    camera.lookAt(DEFAULT_TARGET);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.065;
    controls.enablePan = false;
    controls.enableZoom = true;
    controls.minDistance = 2.85;
    controls.maxDistance = 8.4;
    controls.minPolarAngle = 0.28;
    controls.maxPolarAngle = Math.PI - 0.35;
    controls.autoRotate = false;

    let userInteracting = false;
    const onControlStart = () => {
      userInteracting = true;
      cameraLerpActiveRef.current = false;
      resetRequestedRef.current = false;
    };
    const onControlEnd = () => {
      userInteracting = false;
    };
    controls.addEventListener("start", onControlStart);
    controls.addEventListener("end", onControlEnd);

    // 3-Point Studio Lighting + Cyan Core Light for Gold PBR Contrast
    const hemiLight = new THREE.HemisphereLight(
      isDarkMode ? 0x67e8f9 : 0xe0f2fe,
      isDarkMode ? 0x111827 : 0x64748b,
      isDarkMode ? 0.65 : 0.9,
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffe6b3, isDarkMode ? 2.4 : 2.1);
    keyLight.position.set(3.4, 5.2, 4.0);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 16;
    keyLight.shadow.camera.left = -2.4;
    keyLight.shadow.camera.right = 2.4;
    keyLight.shadow.camera.top = 2.4;
    keyLight.shadow.camera.bottom = -2.4;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(palette.cyanCore, isDarkMode ? 1.8 : 1.1);
    rimLight.position.set(-4.2, 2.2, -3.6);
    scene.add(rimLight);

    const coreLight = new THREE.PointLight(palette.cyanCore, isDarkMode ? 3.2 : 1.6, 5.5, 2);
    coreLight.position.set(0, 0, 0);
    scene.add(coreLight);

    // Soft contact shadow plane directly beneath the reactor
    const contactShadowTex = createContactShadowTexture(isDarkMode);
    const contactShadowGeo = new THREE.PlaneGeometry(3.2, 3.2);
    contactShadowGeo.rotateX(-Math.PI / 2);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: isDarkMode ? 0.62 : 0.42,
      depthWrite: false,
    });
    const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadowMesh.position.y = -1.25;
    scene.add(contactShadowMesh);

    // Precision Golden 8-tier Arc Reactor assembly
    const reactor = buildGoldenArcReactor(palette, isDarkMode, isSoftwareGl);
    scene.add(reactor.root);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const spectrum = new Uint8Array(64);
    let smoothVolume = 0;
    let explodeProgress = liveStateRef.current.isExploded ? 1 : 0;
    let rafId = 0;
    let timeoutId = 0;
    let disposed = false;
    let prevNow = performance.now();
    let elapsed = 0;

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

    const afterDraw = (cb: () => void) => {
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            timeoutId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timeoutId = window.setTimeout(cb, 80);
          }
        };
        timeoutId = window.setTimeout(poll, 5);
      } catch {
        timeoutId = window.setTimeout(cb, 80);
      }
    };

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min((now - prevNow) * 0.001, 0.08);
      prevNow = now;

      const {
        state: s,
        characterState: cState,
        animateBackground: anim,
        session: sess,
        isExploded: targetExp,
      } = liveStateRef.current;

      const speedScale = anim ? 1 : 0.15;
      elapsed += dt * speedScale;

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
        audioEnergy = 0.28 + Math.sin(elapsed * 8.5) * 0.14;
      } else if (cState === "thinking") {
        audioEnergy = 0.18 + Math.sin(elapsed * 4.5) * 0.09;
      } else if (s === "listening") {
        audioEnergy = 0.14 + Math.sin(elapsed * 5.0) * 0.06;
      }

      smoothVolume += (audioEnergy - smoothVolume) * Math.min(1, dt * 10);

      // Smooth exponential damping for Explode / Assemble layer separation
      const targetExplodeVal = targetExp ? 1 : 0;
      explodeProgress = THREE.MathUtils.damp(explodeProgress, targetExplodeVal, 5.2, dt);

      const spinRate =
        cState === "thinking" ? 0.62 : cState === "talking" ? 0.38 : anim ? 0.18 : 0.0;

      if (!userInteracting && anim) {
        reactor.root.rotation.y += dt * spinRate;
      }
      reactor.root.position.y = anim ? Math.sin(elapsed * 1.4) * 0.045 : 0;

      for (let i = 0; i < reactor.layers.length; i++) {
        const layer = reactor.layers[i];
        const targetY = layer.baseY + layer.explodeDeltaY * explodeProgress;
        layer.group.position.y = targetY;
        if (anim && layer.spinFactor !== 0) {
          layer.group.rotation.y += dt * layer.spinFactor * (0.35 + smoothVolume * 0.9);
        }
      }

      // Pulse inner core plasma & wireframe lattice cleanly without allocations
      const coreScale = 0.94 + Math.sin(elapsed * 2.6) * 0.05 + smoothVolume * 0.34;
      reactor.plasmaCoreMesh.scale.setScalar(coreScale);
      reactor.plasmaCoreMat.emissiveIntensity =
        (isDarkMode ? 1.75 : 1.05) + smoothVolume * 1.8 + explodeProgress * 0.35;
      reactor.coreHaloRingMat.emissiveIntensity =
        (isDarkMode ? 1.3 : 0.85) + smoothVolume * 1.25;
      coreLight.intensity = (isDarkMode ? 2.8 : 1.4) + smoothVolume * 3.0;

      if (anim) {
        reactor.innerWireMesh.rotation.y -= dt * (0.45 + smoothVolume * 0.8);
        reactor.innerWireMesh.rotation.x = Math.sin(elapsed * 0.8) * 0.25;
        reactor.outerFieldRings[0].rotation.z += dt * 0.24;
        reactor.outerFieldRings[1].rotation.z -= dt * 0.19;
      }

      // Update particle cloud radii
      const pAttr = reactor.particles.geometry.attributes.position as THREE.BufferAttribute;
      const pArr = pAttr.array as Float32Array;
      for (let i = 0; i < reactor.particleCount; i++) {
        const ph = reactor.particlePhases[i];
        const baseR = reactor.particleRadii[i];
        const breath =
          (anim ? Math.sin(elapsed * 1.7 + ph) * 0.04 : 0) +
          smoothVolume * (i < 150 ? 0.16 : 0.34) +
          explodeProgress * 0.18;
        const r = baseR + breath;
        pArr[i * 3] = reactor.particleBaseDirs[i * 3] * r;
        pArr[i * 3 + 1] = reactor.particleBaseDirs[i * 3 + 1] * r;
        pArr[i * 3 + 2] = reactor.particleBaseDirs[i * 3 + 2] * r;
      }
      pAttr.needsUpdate = true;

      // Smooth camera transition for Explode/Assemble or Reset View (cancels if user drags)
      if (cameraLerpActiveRef.current && !userInteracting) {
        const destCam = targetExp ? EXPLODED_CAM_POS : DEFAULT_CAM_POS;
        const alpha = 1 - Math.exp(-4.5 * dt);
        camera.position.lerp(destCam, alpha);
        controls.target.lerp(DEFAULT_TARGET, alpha);
        if (camera.position.distanceTo(destCam) < 0.015) {
          camera.position.copy(destCam);
          controls.target.copy(DEFAULT_TARGET);
          cameraLerpActiveRef.current = false;
          resetRequestedRef.current = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(() => {
          if (!disposed) tick(performance.now());
        });
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      tick(performance.now());
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timeoutId);
      resizeObserver.disconnect();
      controls.removeEventListener("start", onControlStart);
      controls.removeEventListener("end", onControlEnd);
      controls.dispose();
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      reactor.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      contactShadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [palette, isDarkMode, webglFailed]);

  // 2D fallback canvas if WebGL is unavailable on device (honors reduced motion)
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
      if (!liveStateRef.current.animateBackground) {
        return;
      }
      const cx = w / 2;
      const cy = h / 2;
      const r = Math.min(w, h) * 0.28;
      const t = now * 0.0012;

      for (let i = 0; i < 6; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * (i % 2 === 0 ? 0.4 : -0.35) + i * 0.52);
        ctx.strokeStyle =
          i % 2 === 0
            ? isDarkMode
              ? "rgba(245, 158, 11, 0.45)"
              : "rgba(217, 119, 6, 0.45)"
            : isDarkMode
              ? "rgba(34, 211, 238, 0.36)"
              : "rgba(2, 132, 199, 0.36)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(0, 0, r * (0.95 + (i % 3) * 0.08), r * 0.45, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [webglFailed, isDarkMode, animateBackground]);

  const computedStatus = useMemo(() => {
    if (statusLabel) return statusLabel;
    if (characterState === "thinking") return "thinking...";
    if (characterState === "talking") return "speaking...";
    if (state === "listening") return "listening...";
    return "ready";
  }, [statusLabel, characterState, state]);

  const hudArcColor =
    state === "listening"
      ? "#10b981"
      : characterState === "talking" || characterState === "thinking"
        ? "#f59e0b"
        : isDarkMode
          ? "#22d3ee"
          : "#0284c7";

  const hudArcDash =
    characterState === "talking"
      ? "280 565"
      : state === "listening"
        ? "220 565"
        : isExploded
          ? "360 565"
          : "155 565";

  return (
    <div className="relative w-full h-full flex flex-col items-center justify-center overflow-hidden select-none">
      {/* Subtle radial gold & cyan depth glow + Mark-LVIII HUD Arc Core bearing ring */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-0">
        <div
          className={`w-[280px] h-[280px] sm:w-[400px] sm:h-[400px] rounded-full blur-[95px] transition-opacity duration-700 ${
            isDarkMode
              ? "bg-[radial-gradient(circle,rgba(34,211,238,0.18)_0%,rgba(217,155,38,0.14)_45%,transparent_75%)] opacity-90"
              : "bg-[radial-gradient(circle,rgba(2,132,199,0.15)_0%,rgba(217,119,6,0.1)_48%,transparent_75%)] opacity-80"
          }`}
        />
        <svg
          viewBox="0 0 400 400"
          aria-hidden="true"
          className="absolute inset-0 h-full w-full opacity-65"
        >
          <defs>
            <pattern id="arcHudGrid" width="26" height="26" patternUnits="userSpaceOnUse">
              <path
                d="M 26 0 L 0 0 0 26"
                fill="none"
                stroke={isDarkMode ? "rgba(34,211,238,0.06)" : "rgba(15,23,42,0.05)"}
                strokeWidth="0.7"
              />
            </pattern>
            <pattern id="arcHudHex" width="28" height="24" patternUnits="userSpaceOnUse">
              <polygon
                points="14,1 27,7 27,17 14,23 1,17 1,7"
                fill="none"
                stroke={isDarkMode ? "rgba(217,155,38,0.08)" : "rgba(15,23,42,0.06)"}
                strokeWidth="0.7"
              />
            </pattern>
          </defs>
          {hudScene === "grid" && <rect width="400" height="400" fill="url(#arcHudGrid)" />}
          {hudScene === "hex" && <rect width="400" height="400" fill="url(#arcHudHex)" />}
          {hudScene === "stars" &&
            [
              [40, 48], [94, 34], [312, 42], [358, 72], [58, 326], [118, 362],
              [298, 344], [352, 294], [24, 184], [374, 212], [188, 22], [220, 376],
            ].map(([sx, sy], idx) => (
              <circle
                key={idx}
                cx={sx}
                cy={sy}
                r={idx % 2 === 0 ? 1.4 : 0.9}
                fill={isDarkMode ? "rgba(165,243,252,0.42)" : "rgba(2,132,199,0.35)"}
              />
            ))}
          <circle
            cx="200"
            cy="194"
            r="142"
            fill="none"
            stroke={isDarkMode ? "rgba(34,211,238,0.16)" : "rgba(2,132,199,0.16)"}
            strokeWidth="0.9"
            strokeDasharray="2 7"
          />
          <circle
            cx="200"
            cy="194"
            r="152"
            fill="none"
            stroke={hudArcColor}
            strokeOpacity="0.48"
            strokeWidth="2"
            strokeDasharray={hudArcDash}
            transform="rotate(-90 200 194)"
          />
        </svg>
      </div>

      {/* Top-left crisp core specification panel (Video 2 inspired, solid/alpha no blur over WebGL) */}
      <div className="pointer-events-none absolute top-2 left-2 sm:top-3 sm:left-4 z-20 rounded-lg border border-amber-500/25 bg-white/85 dark:bg-[#050911]/82 px-2.5 py-2 text-[10px] font-mono shadow-sm">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-amber-500/20 pb-1 mb-1">
          <span className="font-semibold tracking-[0.14em] text-amber-700 dark:text-amber-300">
            ARC CORE
          </span>
          <span className="text-[9px] tracking-wider text-cyan-700 dark:text-cyan-300 tabular-nums">
            {isExploded ? "EXPLODED" : "ASSEMBLED"}
          </span>
        </div>
        <div className="space-y-0.5 text-[9px] text-slate-600 dark:text-slate-400 tabular-nums">
          <div className="flex items-center justify-between gap-4">
            <span>TIERS</span>
            <span className="text-slate-900 dark:text-slate-200">08 · PBR GOLD</span>
          </div>
          {modelName && (
            <div className="flex items-center justify-between gap-4">
              <span>ENGINE</span>
              <span className="max-w-[90px] truncate text-slate-900 dark:text-cyan-200 uppercase">
                {modelName}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Desktop / Tablet right-side technical neural architecture panel (hidden on narrow phones so center 3D stays 100% clear) */}
      <div className="hidden md:block pointer-events-none absolute top-3 right-4 z-20 w-52 rounded-lg border border-cyan-500/20 bg-white/85 dark:bg-[#050911]/82 px-3 py-2.5 text-[10px] font-mono shadow-sm">
        <div className="border-b border-slate-200 dark:border-cyan-500/20 pb-1 mb-1.5 text-[9px] font-semibold tracking-[0.16em] text-cyan-700 dark:text-cyan-300">
          CORE ARCHITECTURE
        </div>
        <div className="space-y-1 text-[9px] leading-relaxed text-slate-600 dark:text-slate-400 tabular-nums">
          <div className="flex justify-between">
            <span>CROWN APERTURE</span>
            <span className="text-amber-700 dark:text-amber-300">TIER 01</span>
          </div>
          <div className="flex justify-between">
            <span>TOROIDAL COILS</span>
            <span className="text-amber-700 dark:text-amber-300">12X CU-AU</span>
          </div>
          <div className="flex justify-between">
            <span>RADIAL ARMS</span>
            <span className="text-amber-700 dark:text-amber-300">06X BEVEL</span>
          </div>
          <div className="flex justify-between">
            <span>PLASMA MATRIX</span>
            <span className="text-cyan-700 dark:text-cyan-300">{computedStatus.toUpperCase()}</span>
          </div>
          <div className="flex justify-between">
            <span>COOLING STATOR</span>
            <span className="text-amber-700 dark:text-amber-300">16X FINS</span>
          </div>
        </div>
      </div>

      {/* Interactive 3D Three.js Golden Arc Reactor Canvas */}
      {!webglFailed ? (
        <div
          ref={stageRef}
          data-allow-3d-touch="true"
          className="relative z-10 w-full flex-1 min-h-[160px] max-w-[540px] cursor-grab active:cursor-grabbing touch-none"
        />
      ) : (
        <canvas
          id="myraa-hologram-living-canvas"
          ref={fallbackCanvasRef}
          className="relative z-10 w-full flex-1 min-h-[160px] max-w-[440px] pointer-events-none"
        />
      )}

      {/* Video 2-inspired compact control strip + readout cleanly below the 3D reactor */}
      <div className="relative z-20 flex flex-col items-center gap-1.5 pb-1 shrink-0">
        <div className="flex items-center gap-1.5" role="group" aria-label="3D core view controls">
          <button
            type="button"
            onClick={() => setExploded(false)}
            aria-pressed={!isExploded}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10px] font-mono font-semibold tracking-wider whitespace-nowrap transition cursor-pointer ${
              !isExploded
                ? "border-amber-500/60 bg-amber-500/18 text-amber-800 dark:text-amber-200"
                : "border-slate-300 dark:border-white/15 bg-white/85 dark:bg-[#060b14]/85 text-slate-700 dark:text-slate-300 hover:border-amber-400/50"
            }`}
          >
            <Minimize2 size={11} />
            <span>ASSEMBLE</span>
          </button>

          <button
            type="button"
            onClick={() => setExploded(true)}
            aria-pressed={isExploded}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10px] font-mono font-semibold tracking-wider whitespace-nowrap transition cursor-pointer ${
              isExploded
                ? "border-cyan-500/65 bg-cyan-500/20 text-cyan-800 dark:text-cyan-200"
                : "border-slate-300 dark:border-white/15 bg-white/85 dark:bg-[#060b14]/85 text-slate-700 dark:text-slate-300 hover:border-cyan-400/50"
            }`}
          >
            <Layers size={11} />
            <span>EXPLODE</span>
          </button>

          <button
            type="button"
            onClick={() => setResetNonce((n) => n + 1)}
            aria-label="Reset 3D camera view"
            title="Reset 3D camera view"
            className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 dark:border-white/15 bg-white/85 dark:bg-[#060b14]/85 px-2 py-1 text-[10px] font-mono tracking-wider text-slate-700 dark:text-slate-300 hover:border-cyan-400/50 whitespace-nowrap transition cursor-pointer"
          >
            <RotateCcw size={11} />
            <span className="hidden sm:inline">RESET</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setHudScene((cur) => (cur === "grid" ? "hex" : cur === "hex" ? "stars" : "grid"))
            }
            aria-label="Switch HUD background pattern"
            title="Switch HUD Backdrop (Grid / Hex / Stars)"
            className="inline-flex min-h-[34px] items-center rounded-md border border-slate-300 dark:border-white/15 bg-white/85 dark:bg-[#060b14]/85 px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-cyan-700 dark:text-cyan-300 hover:border-cyan-400/50 whitespace-nowrap transition cursor-pointer"
          >
            {hudScene}
          </button>
        </div>

        <div className="pointer-events-none flex flex-col items-center gap-0.5 text-center">
          <span
            className="font-mono text-[10px] tracking-[0.24em] font-medium lowercase"
            style={{ color: textAccent }}
          >
            {computedStatus}
          </span>
          <span className="font-display text-[9px] tracking-[0.34em] uppercase text-slate-500 dark:text-amber-200/70">
            DARK MASK AI
          </span>
        </div>
      </div>
    </div>
  );
};
