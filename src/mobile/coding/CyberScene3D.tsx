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

interface CyberScene3DProps {
  mode: CyberSceneMode;
  voiceLevel?: number;
  compact?: boolean;
  className?: string;
}

function isSoftwareWebGL(): boolean {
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

export const CyberScene3D: React.FC<CyberScene3DProps> = ({
  mode,
  voiceLevel = 0,
  compact = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const modeRef = useRef<CyberSceneMode>(mode);
  const levelRef = useRef<number>(voiceLevel);
  const [fallbackActive, setFallbackActive] = useState(false);

  modeRef.current = mode;
  levelRef.current = voiceLevel;

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;
    if (typeof window === 'undefined' || isSoftwareWebGL()) {
      setFallbackActive(true);
      return;
    }

    let renderer: THREE.WebGLRenderer | null = null;
    let pmrem: THREE.PMREMGenerator | null = null;
    let envTarget: THREE.WebGLRenderTarget | null = null;
    let rafId = 0;
    let disposed = false;

    try {
      const width = Math.max(220, host.clientWidth || 320);
      const height = Math.max(140, host.clientHeight || 200);

      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 40);
      camera.position.set(0, 0.25, 4.65);

      pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envTarget.texture;
      scene.environmentIntensity = 0.72;
      roomEnv.dispose();

      // Key & accent lighting tuned to cyber slate/cyan palette
      const keyLight = new THREE.DirectionalLight('#67e8f9', 1.9);
      keyLight.position.set(2.8, 3.2, 3.6);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight('#38bdf8', 1.1);
      rimLight.position.set(-3.2, -1.6, 2.2);
      scene.add(rimLight);

      const coreLight = new THREE.PointLight('#06b6d4', 2.4, 8);
      coreLight.position.set(0, 0, 0);
      scene.add(coreLight);

      const rig = new THREE.Group();
      scene.add(rig);

      // Inner crystal icosahedron core
      const coreGeo = new THREE.IcosahedronGeometry(0.74, 1);
      const coreMat = new THREE.MeshStandardMaterial({
        color: '#0e7490',
        emissive: '#06b6d4',
        emissiveIntensity: 0.95,
        metalness: 0.78,
        roughness: 0.22,
        flatShading: true,
      });
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      rig.add(coreMesh);

      // Outer wireframe geodesic shell
      const cageGeo = new THREE.IcosahedronGeometry(1.06, 1);
      const cageMat = new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        wireframe: true,
        transparent: true,
        opacity: 0.42,
      });
      const cageMesh = new THREE.Mesh(cageGeo, cageMat);
      rig.add(cageMesh);

      // Two articulated orbital rings with cyber brackets
      const ringGeo1 = new THREE.TorusGeometry(1.36, 0.022, 12, 72);
      const ringMat1 = new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#0891b2',
        emissiveIntensity: 0.75,
        metalness: 0.85,
        roughness: 0.25,
      });
      const ringMesh1 = new THREE.Mesh(ringGeo1, ringMat1);
      ringMesh1.rotation.x = Math.PI * 0.36;
      ringMesh1.rotation.y = Math.PI * 0.14;
      rig.add(ringMesh1);

      const ringGeo2 = new THREE.TorusGeometry(1.64, 0.014, 10, 84);
      const ringMat2 = new THREE.MeshStandardMaterial({
        color: '#818cf8',
        emissive: '#4f46e5',
        emissiveIntensity: 0.65,
        metalness: 0.8,
        roughness: 0.3,
      });
      const ringMesh2 = new THREE.Mesh(ringGeo2, ringMat2);
      ringMesh2.rotation.x = -Math.PI * 0.28;
      ringMesh2.rotation.z = Math.PI * 0.2;
      rig.add(ringMesh2);

      // Instanced spatial data nodes orbiting outside the rings
      const nodeCount = 36;
      const nodeGeo = new THREE.BoxGeometry(0.065, 0.065, 0.065);
      const nodeMat = new THREE.MeshStandardMaterial({
        color: '#67e8f9',
        emissive: '#22d3ee',
        emissiveIntensity: 0.8,
        metalness: 0.5,
        roughness: 0.3,
      });
      const instancedNodes = new THREE.InstancedMesh(nodeGeo, nodeMat, nodeCount);
      const dummy = new THREE.Object3D();
      const radii: number[] = [];
      const angles: number[] = [];
      const tilts: number[] = [];
      for (let i = 0; i < nodeCount; i++) {
        radii.push(1.78 + (i % 4) * 0.14);
        angles.push((i / nodeCount) * Math.PI * 2);
        tilts.push(((i % 7) - 3) * 0.24);
      }
      rig.add(instancedNodes);

      const targetColor = new THREE.Color('#06b6d4');
      const smoothScaleRef = { value: 1 };
      const smoothSpeedRef = { value: 0.55 };
      const smoothEmissiveRef = { value: 0.9 };
      const clock = new THREE.Clock();

      const onResize = () => {
        if (!host || !renderer) return;
        const w = Math.max(220, host.clientWidth || 320);
        const h = Math.max(140, host.clientHeight || 200);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      const resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(host);

      const animate = () => {
        if (disposed || !renderer) return;
        const dt = Math.min(clock.getDelta(), 0.05);
        const elapsed = clock.elapsedTime;
        const activeMode = modeRef.current;
        const rawLevel = Math.max(0, Math.min(1, levelRef.current || 0));

        let desiredScale = 1.0;
        let desiredSpeed = 0.45;
        let desiredEmissive = 0.85;
        if (activeMode === 'generating') {
          targetColor.set('#22d3ee');
          desiredSpeed = 1.85;
          desiredScale = 1.08;
          desiredEmissive = 1.55;
        } else if (activeMode === 'voice-listening') {
          targetColor.set('#38bdf8');
          desiredSpeed = 0.9 + rawLevel * 1.4;
          desiredScale = 1.0 + rawLevel * 0.22;
          desiredEmissive = 1.15 + rawLevel * 1.4;
        } else if (activeMode === 'voice-speaking') {
          targetColor.set('#34d399');
          desiredSpeed = 1.35 + rawLevel * 1.5;
          desiredScale = 1.04 + rawLevel * 0.24;
          desiredEmissive = 1.45 + rawLevel * 1.3;
        } else if (activeMode === 'error') {
          targetColor.set('#fb7185');
          desiredSpeed = 0.35;
          desiredScale = 0.96;
          desiredEmissive = 1.65;
        } else if (activeMode === 'success') {
          targetColor.set('#10b981');
          desiredSpeed = 0.75;
          desiredScale = 1.05;
          desiredEmissive = 1.3;
        } else {
          targetColor.set('#06b6d4');
        }

        smoothScaleRef.value = THREE.MathUtils.damp(smoothScaleRef.value, desiredScale, 6, dt);
        smoothSpeedRef.value = THREE.MathUtils.damp(smoothSpeedRef.value, desiredSpeed, 5, dt);
        smoothEmissiveRef.value = THREE.MathUtils.damp(smoothEmissiveRef.value, desiredEmissive, 6, dt);

        coreMat.emissive.lerp(targetColor, Math.min(1, dt * 6));
        cageMat.color.lerp(targetColor, Math.min(1, dt * 6));
        ringMat1.color.lerp(targetColor, Math.min(1, dt * 6));
        coreLight.color.lerp(targetColor, Math.min(1, dt * 6));

        coreMat.emissiveIntensity = smoothEmissiveRef.value;
        coreMesh.scale.setScalar(smoothScaleRef.value);
        cageMesh.scale.setScalar(1.0 + (smoothScaleRef.value - 1.0) * 0.75);

        coreMesh.rotation.y += dt * smoothSpeedRef.value;
        coreMesh.rotation.x += dt * smoothSpeedRef.value * 0.45;
        cageMesh.rotation.y -= dt * smoothSpeedRef.value * 0.65;
        ringMesh1.rotation.z += dt * smoothSpeedRef.value * 0.8;
        ringMesh2.rotation.y -= dt * smoothSpeedRef.value * 0.55;
        rig.position.y = Math.sin(elapsed * 1.4) * 0.06;

        for (let i = 0; i < nodeCount; i++) {
          const theta = angles[i] + elapsed * smoothSpeedRef.value * (0.28 + (i % 3) * 0.07);
          const r = radii[i] + (smoothScaleRef.value - 1.0) * 0.2;
          dummy.position.set(
            Math.cos(theta) * r,
            Math.sin(theta * 1.4 + tilts[i]) * 0.48 + tilts[i] * 0.4,
            Math.sin(theta) * r * 0.78,
          );
          dummy.rotation.set(theta, elapsed * 0.8, 0);
          dummy.updateMatrix();
          instancedNodes.setMatrixAt(i, dummy.matrix);
        }
        instancedNodes.instanceMatrix.needsUpdate = true;

        renderer.render(scene, camera);
        rafId = window.requestAnimationFrame(animate);
      };

      animate();

      return () => {
        disposed = true;
        window.cancelAnimationFrame(rafId);
        resizeObserver.disconnect();
        coreGeo.dispose();
        coreMat.dispose();
        cageGeo.dispose();
        cageMat.dispose();
        ringGeo1.dispose();
        ringMat1.dispose();
        ringGeo2.dispose();
        ringMat2.dispose();
        nodeGeo.dispose();
        nodeMat.dispose();
        envTarget?.dispose();
        pmrem?.dispose();
        if (renderer) {
          renderer.dispose();
          renderer.domElement.remove();
        }
      };
    } catch {
      setFallbackActive(true);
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
          compact ? 'h-32' : 'h-44 sm:h-52'
        } ${className}`}
      >
        <svg viewBox="0 0 240 160" className="h-full w-full max-w-[260px]" aria-hidden="true">
          <defs>
            <radialGradient id="cyberCoreGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.45" />
              <stop offset="65%" stopColor="#0891b2" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#020617" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="120" cy="80" r="68" fill="url(#cyberCoreGlow)" />
          <ellipse
            cx="120"
            cy="80"
            rx="62"
            ry="22"
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.45"
            strokeWidth="1.2"
            transform="rotate(-18 120 80)"
          />
          <ellipse
            cx="120"
            cy="80"
            rx="54"
            ry="20"
            fill="none"
            stroke="#818cf8"
            strokeOpacity="0.45"
            strokeWidth="1"
            transform="rotate(24 120 80)"
          />
          <polygon
            points="120,44 150,62 150,98 120,116 90,98 90,62"
            fill="#0e7490"
            fillOpacity="0.4"
            stroke="#67e8f9"
            strokeWidth="1.5"
          />
        </svg>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-allow-3d-touch="true"
      aria-label="3D Cyber Neural Core"
      className={`relative w-full overflow-hidden rounded-xl border border-cyan-500/25 bg-[#030712] ${
        compact ? 'h-32' : 'h-44 sm:h-52'
      } ${className}`}
    />
  );
};
