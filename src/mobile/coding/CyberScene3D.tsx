import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type CyberSceneMode =
  | 'idle'
  | 'generating'
  | 'voice-listening'
  | 'voice-speaking'
  | 'error'
  | 'success';

export type CyberHudBackdrop = 'grid' | 'hex' | 'stars';

interface CyberScene3DProps {
  mode: CyberSceneMode;
  voiceLevel?: number;
  compact?: boolean;
  hudBackdrop?: CyberHudBackdrop;
  fileCount?: number;
  errorCount?: number;
  className?: string;
}

// Pre-allocated scratch helpers — zero allocations inside animation loop
const _dummy = new THREE.Object3D();
const _targetColor = new THREE.Color('#06b6d4');
const _secondaryColor = new THREE.Color('#818cf8');

export function isSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const rendererName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      if (/SwiftShader|llvmpipe|Microsoft Basic Render Driver/i.test(rendererName)) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

function hasAnyWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

export const CyberScene3D: React.FC<CyberScene3DProps> = ({
  mode,
  voiceLevel = 0,
  compact = false,
  hudBackdrop = 'grid',
  fileCount,
  errorCount,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const modeRef = useRef<CyberSceneMode>(mode);
  const levelRef = useRef<number>(voiceLevel);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const [fallbackActive, setFallbackActive] = useState(false);

  modeRef.current = mode;
  levelRef.current = voiceLevel;

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;
    if (typeof window === 'undefined' || !hasAnyWebGL()) {
      setFallbackActive(true);
      return;
    }

    const softwareGl = isSoftwareWebGL();
    let renderer: THREE.WebGLRenderer | null = null;
    let pmrem: THREE.PMREMGenerator | null = null;
    let envTarget: THREE.WebGLRenderTarget | null = null;
    let rafId = 0;
    let disposed = false;
    let contextLost = false;

    const disposableGeometries: THREE.BufferGeometry[] = [];
    const disposableMaterials: THREE.Material[] = [];

    try {
      const width = Math.max(240, host.clientWidth || 360);
      const height = Math.max(160, host.clientHeight || 240);

      renderer = new THREE.WebGLRenderer({
        antialias: !softwareGl,
        alpha: true,
        powerPreference: softwareGl ? 'default' : 'high-performance',
      });
      renderer.setPixelRatio(softwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      host.appendChild(renderer.domElement);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        contextLost = true;
      };
      const handleContextRestored = () => {
        contextLost = false;
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored, false);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 45);
      camera.position.set(0, 0.42, 4.95);
      camera.lookAt(0, 0, 0);

      pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envTarget.texture;
      scene.environmentIntensity = 0.78;
      roomEnv.dispose();

      // 3-point cyber illumination
      const hemiLight = new THREE.HemisphereLight('#67e8f9', '#090d1a', 0.65);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight('#67e8f9', 2.0);
      keyLight.position.set(3.2, 3.6, 4.0);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight('#6366f1', 1.35);
      rimLight.position.set(-3.4, -1.8, 2.4);
      scene.add(rimLight);

      const coreLight = new THREE.PointLight('#06b6d4', 2.8, 9);
      coreLight.position.set(0, 0, 0);
      scene.add(coreLight);

      // Composite Multi-Part Cyber Neural Rig
      const rig = new THREE.Group();
      scene.add(rig);

      // 1. Inner faceted neural prism
      const coreGeo = new THREE.IcosahedronGeometry(0.68, 1);
      disposableGeometries.push(coreGeo);
      const coreMat = new THREE.MeshStandardMaterial({
        color: '#0e7490',
        emissive: '#06b6d4',
        emissiveIntensity: 1.0,
        metalness: 0.82,
        roughness: 0.2,
        flatShading: true,
      });
      disposableMaterials.push(coreMat);
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      rig.add(coreMesh);

      // 2. Geodesic telemetry shield shell
      const cageGeo = new THREE.IcosahedronGeometry(1.02, 1);
      disposableGeometries.push(cageGeo);
      const cageMat = new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        wireframe: true,
        transparent: true,
        opacity: 0.44,
      });
      disposableMaterials.push(cageMat);
      const cageMesh = new THREE.Mesh(cageGeo, cageMat);
      rig.add(cageMesh);

      // 3. Primary Gimbal Ring + 4 Cardinal Titanium Lock Brackets
      const gimbalGroup1 = new THREE.Group();
      gimbalGroup1.rotation.set(Math.PI * 0.34, Math.PI * 0.14, 0);
      rig.add(gimbalGroup1);

      const ringGeo1 = new THREE.TorusGeometry(1.36, 0.028, 12, 72);
      disposableGeometries.push(ringGeo1);
      const ringMat1 = new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#0891b2',
        emissiveIntensity: 0.8,
        metalness: 0.88,
        roughness: 0.22,
      });
      disposableMaterials.push(ringMat1);
      gimbalGroup1.add(new THREE.Mesh(ringGeo1, ringMat1));

      const clampGeo = new THREE.BoxGeometry(0.14, 0.09, 0.08);
      disposableGeometries.push(clampGeo);
      const clampMat = new THREE.MeshStandardMaterial({
        color: '#1e293b',
        emissive: '#0ea5e9',
        emissiveIntensity: 0.3,
        metalness: 0.9,
        roughness: 0.25,
      });
      disposableMaterials.push(clampMat);
      for (let i = 0; i < 4; i++) {
        const angle = (i * Math.PI) / 2;
        const clamp = new THREE.Mesh(clampGeo, clampMat);
        clamp.position.set(Math.cos(angle) * 1.36, Math.sin(angle) * 1.36, 0);
        clamp.rotation.z = angle;
        gimbalGroup1.add(clamp);
      }

      // 4. Counter-rotating secondary orbital ring + radar emitter pods
      const gimbalGroup2 = new THREE.Group();
      gimbalGroup2.rotation.set(-Math.PI * 0.28, 0, Math.PI * 0.18);
      rig.add(gimbalGroup2);

      const ringGeo2 = new THREE.TorusGeometry(1.66, 0.016, 10, 84);
      disposableGeometries.push(ringGeo2);
      const ringMat2 = new THREE.MeshStandardMaterial({
        color: '#818cf8',
        emissive: '#4f46e5',
        emissiveIntensity: 0.72,
        metalness: 0.82,
        roughness: 0.28,
      });
      disposableMaterials.push(ringMat2);
      gimbalGroup2.add(new THREE.Mesh(ringGeo2, ringMat2));

      // 5. Holographic Floor Radar Ring + Perspective Grid (clean polygonOffset)
      const baseGroup = new THREE.Group();
      baseGroup.position.set(0, -1.58, 0);
      scene.add(baseGroup);

      const radarRingGeo = new THREE.RingGeometry(1.45, 1.5, 64);
      radarRingGeo.rotateX(-Math.PI / 2);
      disposableGeometries.push(radarRingGeo);
      const radarRingMat = new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      disposableMaterials.push(radarRingMat);
      const radarRingMesh = new THREE.Mesh(radarRingGeo, radarRingMat);
      baseGroup.add(radarRingMesh);

      const gridHelper = new THREE.GridHelper(6.8, 16, '#0891b2', '#0f172a');
      gridHelper.position.y = -0.02;
      if (Array.isArray(gridHelper.material)) {
        gridHelper.material.forEach((m) => disposableMaterials.push(m));
      } else {
        disposableMaterials.push(gridHelper.material);
      }
      disposableGeometries.push(gridHelper.geometry);
      baseGroup.add(gridHelper);

      // 6. Instanced orbiting compute nodes (reduced cleanly on software GL)
      const nodeCount = softwareGl ? 18 : 36;
      const nodeGeo = new THREE.OctahedronGeometry(0.068, 0);
      disposableGeometries.push(nodeGeo);
      const nodeMat = new THREE.MeshStandardMaterial({
        color: '#67e8f9',
        emissive: '#22d3ee',
        emissiveIntensity: 0.88,
        metalness: 0.55,
        roughness: 0.28,
      });
      disposableMaterials.push(nodeMat);
      const instancedNodes = new THREE.InstancedMesh(nodeGeo, nodeMat, nodeCount);
      instancedNodes.frustumCulled = false;

      const radii: number[] = [];
      const angles: number[] = [];
      const tilts: number[] = [];
      const scales: number[] = [];
      for (let i = 0; i < nodeCount; i++) {
        radii.push(1.82 + (i % 4) * 0.14);
        angles.push((i / nodeCount) * Math.PI * 2);
        tilts.push(((i % 7) - 3) * 0.24);
        scales.push(0.75 + (i % 3) * 0.22);
      }
      rig.add(instancedNodes);

      // Pre-compile shaders on hardware WebGL to avoid first-frame hitch
      if (!softwareGl) {
        renderer.compile(scene, camera);
      }

      const smoothState = {
        scale: 1,
        speed: 0.55,
        emissive: 0.95,
        rotX: 0,
        rotY: 0,
      };
      const clock = new THREE.Clock();
      let lastDrawAt = 0;

      const onPointerMove = (ev: PointerEvent) => {
        const rect = host.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        pointerRef.current.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointerRef.current.y = -(((ev.clientY - rect.top) / rect.height) * 2 - 1);
        pointerRef.current.active = true;
      };
      const onPointerLeave = () => {
        pointerRef.current.active = false;
      };
      host.addEventListener('pointermove', onPointerMove);
      host.addEventListener('pointerleave', onPointerLeave);

      const onResize = () => {
        if (!host || !renderer) return;
        const w = Math.max(240, host.clientWidth || 360);
        const h = Math.max(160, host.clientHeight || 240);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      const resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(host);

      const animate = (now = 0) => {
        if (disposed || !renderer) return;
        rafId = window.requestAnimationFrame(animate);
        if (contextLost) return;

        // Pace software WebGL cleanly (~24fps) without blocking main thread
        if (softwareGl && now - lastDrawAt < 40) {
          return;
        }
        lastDrawAt = now;

        const dt = Math.min(clock.getDelta(), 0.05);
        const elapsed = clock.elapsedTime;
        const activeMode = modeRef.current;
        const rawLevel = Math.max(0, Math.min(1, levelRef.current || 0));

        let desiredScale = 1.0;
        let desiredSpeed = 0.48;
        let desiredEmissive = 0.95;

        if (activeMode === 'generating') {
          _targetColor.set('#22d3ee');
          _secondaryColor.set('#38bdf8');
          desiredSpeed = 1.95;
          desiredScale = 1.09;
          desiredEmissive = 1.65;
        } else if (activeMode === 'voice-listening') {
          _targetColor.set('#38bdf8');
          _secondaryColor.set('#22d3ee');
          desiredSpeed = 0.95 + rawLevel * 1.45;
          desiredScale = 1.0 + rawLevel * 0.24;
          desiredEmissive = 1.2 + rawLevel * 1.45;
        } else if (activeMode === 'voice-speaking') {
          _targetColor.set('#34d399');
          _secondaryColor.set('#10b981');
          desiredSpeed = 1.4 + rawLevel * 1.55;
          desiredScale = 1.05 + rawLevel * 0.26;
          desiredEmissive = 1.5 + rawLevel * 1.35;
        } else if (activeMode === 'error') {
          _targetColor.set('#fb7185');
          _secondaryColor.set('#f43f5e');
          desiredSpeed = 0.38;
          desiredScale = 0.96;
          desiredEmissive = 1.7;
        } else if (activeMode === 'success') {
          _targetColor.set('#10b981');
          _secondaryColor.set('#34d399');
          desiredSpeed = 0.8;
          desiredScale = 1.05;
          desiredEmissive = 1.35;
        } else {
          _targetColor.set('#06b6d4');
          _secondaryColor.set('#818cf8');
        }

        smoothState.scale = THREE.MathUtils.damp(smoothState.scale, desiredScale, 6, dt);
        smoothState.speed = THREE.MathUtils.damp(smoothState.speed, desiredSpeed, 5, dt);
        smoothState.emissive = THREE.MathUtils.damp(smoothState.emissive, desiredEmissive, 6, dt);

        const targetTiltX = pointerRef.current.active ? pointerRef.current.y * 0.24 : 0;
        const targetTiltY = pointerRef.current.active ? pointerRef.current.x * 0.36 : 0;
        smoothState.rotX = THREE.MathUtils.damp(smoothState.rotX, targetTiltX, 5, dt);
        smoothState.rotY = THREE.MathUtils.damp(smoothState.rotY, targetTiltY, 5, dt);

        const lerpAlpha = Math.min(1, dt * 6);
        coreMat.emissive.lerp(_targetColor, lerpAlpha);
        cageMat.color.lerp(_targetColor, lerpAlpha);
        ringMat1.color.lerp(_targetColor, lerpAlpha);
        ringMat2.color.lerp(_secondaryColor, lerpAlpha);
        radarRingMat.color.lerp(_targetColor, lerpAlpha);
        coreLight.color.lerp(_targetColor, lerpAlpha);

        coreMat.emissiveIntensity = smoothState.emissive;
        coreMesh.scale.setScalar(smoothState.scale);
        cageMesh.scale.setScalar(1.0 + (smoothState.scale - 1.0) * 0.72);

        rig.rotation.x = smoothState.rotX;
        rig.rotation.y = smoothState.rotY;
        rig.position.y = Math.sin(elapsed * 1.4) * 0.06;

        coreMesh.rotation.y += dt * smoothState.speed;
        coreMesh.rotation.x += dt * smoothState.speed * 0.42;
        cageMesh.rotation.y -= dt * smoothState.speed * 0.62;
        gimbalGroup1.rotation.z += dt * smoothState.speed * 0.75;
        gimbalGroup2.rotation.y -= dt * smoothState.speed * 0.52;
        radarRingMesh.scale.setScalar(1.0 + Math.sin(elapsed * 2.2) * 0.03 + rawLevel * 0.08);

        for (let i = 0; i < nodeCount; i++) {
          const theta = angles[i] + elapsed * smoothState.speed * (0.3 + (i % 3) * 0.07);
          const r = radii[i] + (smoothState.scale - 1.0) * 0.22;
          _dummy.position.set(
            Math.cos(theta) * r,
            Math.sin(theta * 1.4 + tilts[i]) * 0.48 + tilts[i] * 0.4,
            Math.sin(theta) * r * 0.78,
          );
          _dummy.rotation.set(theta, elapsed * 0.85, 0);
          _dummy.scale.setScalar(scales[i] * (1.0 + rawLevel * 0.3));
          _dummy.updateMatrix();
          instancedNodes.setMatrixAt(i, _dummy.matrix);
        }
        instancedNodes.instanceMatrix.needsUpdate = true;

        renderer.render(scene, camera);
      };

      animate(0);

      return () => {
        disposed = true;
        window.cancelAnimationFrame(rafId);
        resizeObserver.disconnect();
        host.removeEventListener('pointermove', onPointerMove);
        host.removeEventListener('pointerleave', onPointerLeave);
        if (renderer) {
          renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
          renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        }
        scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          if (mesh.material) {
            if (Array.isArray(mesh.material)) {
              mesh.material.forEach((m) => m.dispose());
            } else {
              mesh.material.dispose();
            }
          }
        });
        disposableGeometries.forEach((g) => g.dispose());
        disposableMaterials.forEach((m) => m.dispose());
        envTarget?.dispose();
        pmrem?.dispose();
        if (renderer) {
          renderer.dispose();
          renderer.domElement.remove();
        }
      };
    } catch {
      setFallbackActive(true);
      disposableGeometries.forEach((g) => g.dispose());
      disposableMaterials.forEach((m) => m.dispose());
      envTarget?.dispose();
      pmrem?.dispose();
      if (renderer) {
        renderer.dispose();
        renderer.domElement.remove();
      }
      return undefined;
    }
  }, []);

  if (fallbackActive) {
    return (
      <div
        className={`relative flex items-center justify-center overflow-hidden rounded-xl border border-cyan-500/30 bg-[#040914] ${
          compact ? 'h-40 sm:h-48' : 'h-60 sm:h-72'
        } ${className}`}
      >
        <svg viewBox="0 0 240 160" className="h-full w-full max-w-[280px]" aria-hidden="true">
          <defs>
            <radialGradient id="cyberCoreGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.48" />
              <stop offset="65%" stopColor="#0891b2" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#020617" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="120" cy="80" r="70" fill="url(#cyberCoreGlow)" />
          <ellipse
            cx="120"
            cy="80"
            rx="66"
            ry="22"
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.5"
            strokeWidth="1.2"
            transform="rotate(-18 120 80)"
          />
          <ellipse
            cx="120"
            cy="80"
            rx="56"
            ry="20"
            fill="none"
            stroke="#818cf8"
            strokeOpacity="0.48"
            strokeWidth="1"
            transform="rotate(24 120 80)"
          />
          <polygon
            points="120,42 152,61 152,99 120,118 88,99 88,61"
            fill="#0e7490"
            fillOpacity="0.42"
            stroke="#67e8f9"
            strokeWidth="1.6"
          />
        </svg>
      </div>
    );
  }

  const ringStroke =
    mode === 'voice-listening'
      ? '#10b981'
      : mode === 'voice-speaking' || mode === 'generating'
        ? '#f59e0b'
        : mode === 'error'
          ? '#fb7185'
          : '#22d3ee';

  const ringSweepDeg = Math.round(
    mode === 'generating'
      ? 280
      : mode === 'voice-listening' || mode === 'voice-speaking'
        ? 110 + Math.min(1, voiceLevel || 0) * 210
        : mode === 'error'
          ? 320
          : 155,
  );

  return (
    <div
      className={`relative w-full overflow-hidden rounded-xl border border-cyan-500/30 bg-[#030712] ${
        compact ? 'h-40 sm:h-48' : 'h-60 sm:h-72'
      } ${className}`}
    >
      {/* Mark-LVIII HUD Backdrop Pattern (grid | hex | stars) & Bearing Reticle Overlay */}
      <svg
        viewBox="0 0 320 200"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full z-10 opacity-75"
      >
        <defs>
          <pattern id="cyberHudGrid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(34,211,238,0.08)" strokeWidth="0.6" />
          </pattern>
          <pattern id="cyberHudHex" width="24" height="21" patternUnits="userSpaceOnUse">
            <polygon
              points="12,1 23,6 23,15 12,20 1,15 1,6"
              fill="none"
              stroke="rgba(56,189,248,0.1)"
              strokeWidth="0.6"
            />
          </pattern>
        </defs>
        {hudBackdrop === 'grid' && <rect width="320" height="200" fill="url(#cyberHudGrid)" />}
        {hudBackdrop === 'hex' && <rect width="320" height="200" fill="url(#cyberHudHex)" />}
        {hudBackdrop === 'stars' &&
          [
            [26, 22], [68, 44], [112, 18], [218, 28], [272, 48], [294, 24],
            [42, 146], [88, 174], [244, 168], [286, 134], [18, 92], [302, 86],
          ].map(([sx, sy], idx) => (
            <circle key={idx} cx={sx} cy={sy} r={idx % 3 === 0 ? 1.2 : 0.7} fill="rgba(165,243,252,0.45)" />
          ))}

        {/* Corner Brackets */}
        <path d="M8,20 L8,8 L20,8" fill="none" stroke={ringStroke} strokeOpacity="0.65" strokeWidth="1.2" />
        <path d="M300,8 L312,8 L312,20" fill="none" stroke={ringStroke} strokeOpacity="0.65" strokeWidth="1.2" />
        <path d="M8,180 L8,192 L20,192" fill="none" stroke={ringStroke} strokeOpacity="0.65" strokeWidth="1.2" />
        <path d="M300,192 L312,192 L312,180" fill="none" stroke={ringStroke} strokeOpacity="0.65" strokeWidth="1.2" />

        {/* Outer Bearing Ring + Dynamic Telemetry Arc */}
        <circle
          cx="160"
          cy="100"
          r="76"
          fill="none"
          stroke="rgba(34,211,238,0.18)"
          strokeWidth="0.8"
          strokeDasharray="3 5"
        />
        <circle
          cx="160"
          cy="100"
          r="82"
          fill="none"
          stroke={ringStroke}
          strokeOpacity="0.6"
          strokeWidth="1.8"
          strokeDasharray={`${Math.round((ringSweepDeg / 360) * 515)} 515`}
          transform="rotate(-90 160 100)"
        />
      </svg>

      {(typeof fileCount === 'number' || typeof errorCount === 'number') && (
        <div className="pointer-events-none absolute top-2 left-2.5 z-20 flex items-center gap-2 font-mono text-[9px] uppercase tracking-wider text-cyan-200/85 tabular-nums">
          {typeof fileCount === 'number' && <span>{fileCount} Files</span>}
          {typeof errorCount === 'number' && (
            <span className={errorCount > 0 ? 'text-rose-300' : 'text-emerald-300'}>
              {errorCount} Err
            </span>
          )}
        </div>
      )}

      <div
        ref={containerRef}
        data-allow-3d-touch="true"
        aria-label="3D Cyber Neural Engine"
        className="relative z-0 h-full w-full"
      />
    </div>
  );
};
