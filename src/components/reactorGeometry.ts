import * as THREE from "three";

export interface ReactorExplodeLayer {
  group: THREE.Group;
  baseY: number;
  explodeDeltaY: number;
  spinFactor: number;
}

export interface GoldenArcReactorRig {
  root: THREE.Group;
  layers: ReactorExplodeLayer[];
  plasmaCoreMesh: THREE.Mesh;
  plasmaCoreMat: THREE.MeshStandardMaterial;
  coreHaloRingMat: THREE.MeshStandardMaterial;
  innerWireMesh: THREE.LineSegments;
  outerFieldRings: THREE.LineLoop[];
  particles: THREE.Points;
  particleBaseDirs: Float32Array;
  particleRadii: Float32Array;
  particlePhases: Float32Array;
  particleCount: number;
  dispose: () => void;
}

export interface ReactorPalette {
  goldPrimary: number;
  copperWarm: number;
  chassisDark: number;
  cyanCore: number;
  cyanSecondary: number;
}

export function resolveReactorPalette(themeColor: string, isDarkMode: boolean): ReactorPalette {
  switch (themeColor) {
    case "crimson":
      return {
        goldPrimary: 0xd99b26,
        copperWarm: 0xc2410c,
        chassisDark: isDarkMode ? 0x10141e : 0x1e293b,
        cyanCore: isDarkMode ? 0xfb7185 : 0xe11d48,
        cyanSecondary: isDarkMode ? 0x22d3ee : 0x0284c7,
      };
    case "emerald":
      return {
        goldPrimary: 0xd9a028,
        copperWarm: 0xb87620,
        chassisDark: isDarkMode ? 0x0e171e : 0x1e293b,
        cyanCore: isDarkMode ? 0x34d399 : 0x059669,
        cyanSecondary: isDarkMode ? 0x22d3ee : 0x0e7490,
      };
    case "violet":
      return {
        goldPrimary: 0xdba12a,
        copperWarm: 0xb97524,
        chassisDark: isDarkMode ? 0x121322 : 0x1e293b,
        cyanCore: isDarkMode ? 0x38bdf8 : 0x0284c7,
        cyanSecondary: isDarkMode ? 0xa855f7 : 0x7e22ce,
      };
    case "rose":
      return {
        goldPrimary: 0xe0a534,
        copperWarm: 0xc07b28,
        chassisDark: isDarkMode ? 0x151320 : 0x1e293b,
        cyanCore: isDarkMode ? 0xf472b6 : 0xdb2777,
        cyanSecondary: isDarkMode ? 0x22d3ee : 0x0284c7,
      };
    case "gold":
    case "obsidian":
    case "celestial":
    default:
      return {
        goldPrimary: 0xdca028,
        copperWarm: 0xb76e1f,
        chassisDark: isDarkMode ? 0x0f1622 : 0x1e293b,
        cyanCore: isDarkMode ? 0x22d3ee : 0x0284c7,
        cyanSecondary: isDarkMode ? 0x38bdf8 : 0x0ea5e9,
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
      grad.addColorStop(0.25, "rgba(165,243,252,0.92)");
      grad.addColorStop(0.58, "rgba(251,191,36,0.34)");
      grad.addColorStop(1, "rgba(0,0,0,0)");
    } else {
      grad.addColorStop(0, "rgba(2,132,199,1)");
      grad.addColorStop(0.32, "rgba(217,119,6,0.8)");
      grad.addColorStop(0.68, "rgba(56,189,248,0.22)");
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

function createRadialArmGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.065, 0.34);
  shape.lineTo(0.065, 0.34);
  shape.lineTo(0.115, 0.92);
  shape.lineTo(0.055, 1.02);
  shape.lineTo(-0.055, 1.02);
  shape.lineTo(-0.115, 0.92);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.09,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.rotateX(Math.PI / 2);
  geo.center();
  return geo;
}

/**
 * Builds an 8-tier precision-machined Golden & Obsidian Arc Reactor 3D assembly
 * with smooth exploded-view kinematics, PBR metallic materials, instanced coils/fins,
 * and low draw calls optimized for mobile Android GPUs.
 */
export function buildGoldenArcReactor(
  palette: ReactorPalette,
  isDarkMode: boolean,
  isSoftwareGl: boolean,
): GoldenArcReactorRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const brushedGoldMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: palette.goldPrimary,
      metalness: 0.94,
      roughness: 0.22,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
      anisotropy: 0.72,
      envMapIntensity: 1.5,
    }),
  );

  const copperCoilMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: palette.copperWarm,
      metalness: 0.92,
      roughness: 0.28,
      clearcoat: 0.42,
      clearcoatRoughness: 0.24,
      envMapIntensity: 1.35,
    }),
  );

  const obsidianChassisMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: palette.chassisDark,
      metalness: 0.85,
      roughness: 0.36,
      envMapIntensity: 1.1,
    }),
  );

  const cyanPlasmaMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: palette.cyanCore,
      emissive: palette.cyanCore,
      emissiveIntensity: isDarkMode ? 1.85 : 1.15,
      roughness: 0.18,
      metalness: 0.25,
    }),
  );

  const coreHaloRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: palette.cyanSecondary,
      emissive: palette.cyanSecondary,
      emissiveIntensity: isDarkMode ? 1.4 : 0.9,
      roughness: 0.14,
      metalness: 0.3,
    }),
  );

  const crystalGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: palette.cyanCore,
      metalness: 0.08,
      roughness: 0.08,
      clearcoat: 1.0,
      transmission: isSoftwareGl ? 0 : 0.82,
      ior: 1.52,
      thickness: 0.45,
      transparent: true,
      opacity: isSoftwareGl ? 0.36 : 0.88,
      depthWrite: false,
    }),
  );

  const root = new THREE.Group();
  const layers: ReactorExplodeLayer[] = [];
  const tempObj = new THREE.Object3D();

  const registerLayer = (baseY: number, explodeDeltaY: number, spinFactor: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.y = baseY;
    root.add(g);
    layers.push({ group: g, baseY, explodeDeltaY, spinFactor });
    return g;
  };

  // ── LAYER 1 (Top): Beveled Gold Aperture Crown + 10 Locking Lugs ──
  const crownLayer = registerLayer(0.46, 1.05, 0.35);
  const crownRingGeo = trackGeo(new THREE.TorusGeometry(0.84, 0.075, 18, 48));
  crownRingGeo.rotateX(Math.PI / 2);
  const crownRing = new THREE.Mesh(crownRingGeo, brushedGoldMat);
  crownRing.castShadow = !isSoftwareGl;
  crownRing.receiveShadow = true;
  crownLayer.add(crownRing);

  const crownInnerCollarGeo = trackGeo(new THREE.CylinderGeometry(0.72, 0.78, 0.08, 36, 1, true));
  const crownInnerCollar = new THREE.Mesh(crownInnerCollarGeo, obsidianChassisMat);
  crownLayer.add(crownInnerCollar);

  const lugGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.11, 0.18));
  const crownLugs = new THREE.InstancedMesh(lugGeo, brushedGoldMat, 10);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    tempObj.position.set(Math.cos(a) * 0.86, 0.03, Math.sin(a) * 0.86);
    tempObj.rotation.set(0, -a, 0);
    tempObj.scale.set(1, 1, 1);
    tempObj.updateMatrix();
    crownLugs.setMatrixAt(i, tempObj.matrix);
  }
  crownLugs.instanceMatrix.needsUpdate = true;
  crownLugs.computeBoundingSphere();
  crownLayer.add(crownLugs);

  const crownCyanAccentGeo = trackGeo(new THREE.TorusGeometry(0.68, 0.015, 10, 48));
  crownCyanAccentGeo.rotateX(Math.PI / 2);
  const crownCyanAccent = new THREE.Mesh(crownCyanAccentGeo, coreHaloRingMat);
  crownCyanAccent.position.y = 0.04;
  crownLayer.add(crownCyanAccent);

  // ── LAYER 2 (Upper Mid): Toroidal Magnetic Busbar + 12 Copper Winding Coils ──
  const upperCoilLayer = registerLayer(0.24, 0.64, -0.45);
  const busbarGeo = trackGeo(new THREE.TorusGeometry(0.96, 0.065, 16, 56));
  busbarGeo.rotateX(Math.PI / 2);
  const busbar = new THREE.Mesh(busbarGeo, obsidianChassisMat);
  busbar.castShadow = !isSoftwareGl;
  upperCoilLayer.add(busbar);

  const coilBlockGeo = trackGeo(new THREE.TorusGeometry(0.105, 0.036, 10, 20));
  const upperCoils = new THREE.InstancedMesh(coilBlockGeo, copperCoilMat, 12);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    tempObj.position.set(Math.cos(a) * 0.96, 0, Math.sin(a) * 0.96);
    tempObj.rotation.set(0, -a, 0);
    tempObj.scale.set(1, 1, 1);
    tempObj.updateMatrix();
    upperCoils.setMatrixAt(i, tempObj.matrix);
  }
  upperCoils.instanceMatrix.needsUpdate = true;
  upperCoils.computeBoundingSphere();
  upperCoils.castShadow = !isSoftwareGl;
  upperCoilLayer.add(upperCoils);

  // ── LAYER 3: Articulated Radial Gold Containment Cage (6 Beveled Extrude Arms) ──
  const cageLayer = registerLayer(0.11, 0.28, 0.25);
  const armGeo = trackGeo(createRadialArmGeometry());
  const armRing = new THREE.InstancedMesh(armGeo, brushedGoldMat, 6);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    tempObj.position.set(Math.cos(a) * 0.68, 0, Math.sin(a) * 0.68);
    tempObj.rotation.set(0, -a + Math.PI / 2, 0);
    tempObj.scale.set(1, 1, 1);
    tempObj.updateMatrix();
    armRing.setMatrixAt(i, tempObj.matrix);
  }
  armRing.instanceMatrix.needsUpdate = true;
  armRing.computeBoundingSphere();
  armRing.castShadow = !isSoftwareGl;
  cageLayer.add(armRing);

  const retainingRimGeo = trackGeo(new THREE.TorusGeometry(1.06, 0.038, 12, 48));
  retainingRimGeo.rotateX(Math.PI / 2);
  const retainingRim = new THREE.Mesh(retainingRimGeo, brushedGoldMat);
  cageLayer.add(retainingRim);

  // ── LAYER 4 (Center Anchor): Equatorial Cyan Plasma Core, Crystal Lens & Neural Lattice ──
  const coreLayer = registerLayer(0.0, 0.0, 0.0);
  const plasmaGeo = trackGeo(new THREE.SphereGeometry(0.32, 28, 28));
  const plasmaCoreMesh = new THREE.Mesh(plasmaGeo, cyanPlasmaMat);
  coreLayer.add(plasmaCoreMesh);

  const innerIcoGeo = trackGeo(new THREE.IcosahedronGeometry(0.46, 2));
  const innerWireGeo = trackGeo(new THREE.WireframeGeometry(innerIcoGeo));
  const innerWireMat = trackMat(
    new THREE.LineBasicMaterial({
      color: palette.cyanCore,
      transparent: true,
      opacity: isDarkMode ? 0.68 : 0.55,
      blending: isDarkMode ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
    }),
  );
  const innerWireMesh = new THREE.LineSegments(innerWireGeo, innerWireMat);
  coreLayer.add(innerWireMesh);

  const lensRingGeo = trackGeo(new THREE.TorusGeometry(0.58, 0.055, 16, 48));
  lensRingGeo.rotateX(Math.PI / 2);
  const lensRing = new THREE.Mesh(lensRingGeo, crystalGlassMat);
  lensRing.renderOrder = 4;
  coreLayer.add(lensRing);

  const equatorialPlasmaRingGeo = trackGeo(new THREE.TorusGeometry(0.66, 0.022, 12, 56));
  equatorialPlasmaRingGeo.rotateX(Math.PI / 2);
  const equatorialPlasmaRing = new THREE.Mesh(equatorialPlasmaRingGeo, cyanPlasmaMat);
  coreLayer.add(equatorialPlasmaRing);

  // ── LAYER 5 (Lower Mid): Precision Lathe Stator Housing + 16 Gold Cooling Fins ──
  const statorLayer = registerLayer(-0.18, -0.34, -0.22);
  const statorProfile = [
    new THREE.Vector2(0.42, 0.06),
    new THREE.Vector2(0.82, 0.06),
    new THREE.Vector2(0.88, 0.01),
    new THREE.Vector2(0.86, -0.09),
    new THREE.Vector2(0.56, -0.14),
    new THREE.Vector2(0.42, -0.10),
  ];
  const statorGeo = trackGeo(new THREE.LatheGeometry(statorProfile, 40));
  const statorMesh = new THREE.Mesh(statorGeo, obsidianChassisMat);
  statorMesh.castShadow = !isSoftwareGl;
  statorMesh.receiveShadow = true;
  statorLayer.add(statorMesh);

  const finGeo = trackGeo(new THREE.BoxGeometry(0.045, 0.13, 0.24));
  const coolingFins = new THREE.InstancedMesh(finGeo, brushedGoldMat, 16);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    tempObj.position.set(Math.cos(a) * 0.82, -0.02, Math.sin(a) * 0.82);
    tempObj.rotation.set(0, -a + Math.PI / 2, 0);
    tempObj.scale.set(1, 1, 1);
    tempObj.updateMatrix();
    coolingFins.setMatrixAt(i, tempObj.matrix);
  }
  coolingFins.instanceMatrix.needsUpdate = true;
  coolingFins.computeBoundingSphere();
  coolingFins.castShadow = !isSoftwareGl;
  statorLayer.add(coolingFins);

  // ── LAYER 6 (Lower): Harmonic Copper-Gold Manifold + 12 Terminal Pins ──
  const lowerManifoldLayer = registerLayer(-0.38, -0.72, 0.42);
  const lowerBusGeo = trackGeo(new THREE.TorusGeometry(0.74, 0.055, 14, 48));
  lowerBusGeo.rotateX(Math.PI / 2);
  const lowerBus = new THREE.Mesh(lowerBusGeo, brushedGoldMat);
  lowerBus.castShadow = !isSoftwareGl;
  lowerManifoldLayer.add(lowerBus);

  const pinGeo = trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 0.16, 10));
  const terminalPins = new THREE.InstancedMesh(pinGeo, copperCoilMat, 12);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    tempObj.position.set(Math.cos(a) * 0.74, -0.03, Math.sin(a) * 0.74);
    tempObj.rotation.set(0, 0, 0);
    tempObj.scale.set(1, 1, 1);
    tempObj.updateMatrix();
    terminalPins.setMatrixAt(i, tempObj.matrix);
  }
  terminalPins.instanceMatrix.needsUpdate = true;
  terminalPins.computeBoundingSphere();
  lowerManifoldLayer.add(terminalPins);

  // ── LAYER 7 (Bottom Base): Lathe Power-Core Emitter Bell + Gold Collar ──
  const baseLayer = registerLayer(-0.56, -1.12, -0.15);
  const bellProfile = [
    new THREE.Vector2(0.0, -0.24),
    new THREE.Vector2(0.32, -0.22),
    new THREE.Vector2(0.48, -0.14),
    new THREE.Vector2(0.58, -0.02),
    new THREE.Vector2(0.52, 0.05),
    new THREE.Vector2(0.28, 0.05),
  ];
  const bellGeo = trackGeo(new THREE.LatheGeometry(bellProfile, 36));
  const bellMesh = new THREE.Mesh(bellGeo, obsidianChassisMat);
  bellMesh.castShadow = !isSoftwareGl;
  bellMesh.receiveShadow = true;
  baseLayer.add(bellMesh);

  const baseGoldTrimGeo = trackGeo(new THREE.TorusGeometry(0.56, 0.034, 12, 42));
  baseGoldTrimGeo.rotateX(Math.PI / 2);
  const baseGoldTrim = new THREE.Mesh(baseGoldTrimGeo, brushedGoldMat);
  baseGoldTrim.position.y = 0.02;
  baseLayer.add(baseGoldTrim);

  // ── ORBITAL HOLOGRAPHIC CONTAINMENT RINGS ──
  const ringPts: THREE.Vector3[] = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(a) * 1.48, Math.sin(a) * 1.48, 0));
  }
  const orbitRingGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(ringPts));
  const orbitMatA = trackMat(
    new THREE.LineBasicMaterial({
      color: palette.cyanCore,
      transparent: true,
      opacity: isDarkMode ? 0.28 : 0.24,
      depthWrite: false,
    }),
  );
  const orbitMatB = trackMat(
    new THREE.LineBasicMaterial({
      color: palette.goldPrimary,
      transparent: true,
      opacity: isDarkMode ? 0.24 : 0.22,
      depthWrite: false,
    }),
  );
  const ringA = new THREE.LineLoop(orbitRingGeo, orbitMatA);
  ringA.rotation.set(1.22, 0.28, 0);
  const ringB = new THREE.LineLoop(orbitRingGeo, orbitMatB);
  ringB.scale.setScalar(1.08);
  ringB.rotation.set(-1.05, 0.42, 0.35);
  root.add(ringA, ringB);

  // ── LUMINOUS PARTICLE FIELD (Gold + Cyan Dust) ──
  const particleCount = 240;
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
    const radius = i < 150 ? 1.05 + Math.random() * 0.42 : 1.45 + Math.random() * 0.55;
    pBaseDirs[i * 3] = dx;
    pBaseDirs[i * 3 + 1] = dy;
    pBaseDirs[i * 3 + 2] = dz;
    pRadii[i] = radius;
    pPhases[i] = Math.random() * Math.PI * 2;
    pPositions[i * 3] = dx * radius;
    pPositions[i * 3 + 1] = dy * radius;
    pPositions[i * 3 + 2] = dz * radius;
  }

  const particleGeo = trackGeo(new THREE.BufferGeometry());
  particleGeo.setAttribute("position", new THREE.BufferAttribute(pPositions, 3));
  const glowTexture = createGlowSpriteTexture(isDarkMode);
  textures.push(glowTexture);
  const particleMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.088,
      map: glowTexture,
      color: palette.goldPrimary,
      transparent: true,
      opacity: isDarkMode ? 0.78 : 0.7,
      blending: isDarkMode ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
    }),
  );
  const particles = new THREE.Points(particleGeo, particleMat);
  root.add(particles);

  return {
    root,
    layers,
    plasmaCoreMesh,
    plasmaCoreMat: cyanPlasmaMat,
    coreHaloRingMat,
    innerWireMesh,
    outerFieldRings: [ringA, ringB],
    particles,
    particleBaseDirs: pBaseDirs,
    particleRadii: pRadii,
    particlePhases: pPhases,
    particleCount,
    dispose: () => {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
