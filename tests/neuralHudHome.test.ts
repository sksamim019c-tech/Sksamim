import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('Sci-Fi HUD NeuralOrbCanvas implements 1200/420 point sphere, 3 orbit rings, state colors, ECO 30fps, visibility pause, and reduced motion', async () => {
  const orbTsx = await fs.readFile('src/mobile/NeuralOrbCanvas.tsx', 'utf8');

  assert.match(orbTsx, /HUD_ORB_FULL_POINTS\s*=\s*1200/);
  assert.match(orbTsx, /HUD_ORB_ECO_POINTS\s*=\s*420/);
  assert.match(orbTsx, /buildFibonacciSphere/);

  // 4 required interpolated state colors (cyan, yellow, pink/purple, green)
  assert.match(orbTsx, /idle:\s*\[34,\s*211,\s*238\]/);
  assert.match(orbTsx, /listening:\s*\[250,\s*204,\s*21\]/);
  assert.match(orbTsx, /thinking:\s*\[232,\s*121,\s*249\]/);
  assert.match(orbTsx, /done:\s*\[52,\s*211,\s*153\]/);

  // 3 tilted orbit rings with moving dots + glowing core
  assert.match(orbTsx, /ORBIT_RINGS:\s*OrbitRingSpec\[\]\s*=\s*\[/);
  assert.equal((orbTsx.match(/radiusScale:\s*[\d.]+/g) || []).length, 3);
  assert.match(orbTsx, /dotSpeed:/);
  assert.match(orbTsx, /createRadialGradient/);

  // Performance & accessibility lifecycle
  assert.match(orbTsx, /1000\s*\/\s*30\s*:\s*1000\s*\/\s*60/);
  assert.match(orbTsx, /visibilitychange/);
  assert.match(orbTsx, /document\.hidden/);
  assert.match(orbTsx, /reducedMotion/);
});

test('NeuralHudHome implements portrait #05080d sci-fi command HUD, 48-bar waveform, >=56px mic, collapsible panels, ticker, and global imperative API', async () => {
  const hudTsx = await fs.readFile('src/mobile/NeuralHudHome.tsx', 'utf8');
  const appTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const css = await fs.readFile('src/index.css', 'utf8');

  // Top Bar, Brand, NEURAL CORE // V1.0, ONLINE pill, live clock & telemetry chips
  assert.match(hudTsx, /NEURAL CORE \/\/ V1\.0/);
  assert.match(hudTsx, /'ONLINE'/);
  assert.match(hudTsx, /hud-live-clock/);
  assert.match(hudTsx, /hud-autoreply-chip/);
  assert.match(hudTsx, /hud-eco-chip/);
  assert.match(hudTsx, /batteryPercent\s*<\s*20/);
  assert.match(hudTsx, /rounded-\[14px\]/);

  // 48-bar live waveform & >= 56px center round Mic + Stop, Mute, Settings controls
  assert.match(hudTsx, /WAVE_BAR_COUNT\s*=\s*48/);
  assert.match(hudTsx, /hud-waveform-bar/);
  assert.match(hudTsx, /min-h-\[56px\]\s+min-w-\[56px\]/);
  assert.match(hudTsx, /aria-label="Stop"/);
  assert.match(hudTsx, /aria-label="Open Settings"/);
  assert.match(hudTsx, /hud-mute-button/);

  // Collapsible animated panels: CORE STATE, EVENT LOG, CONSOLE + bottom ticker
  assert.match(hudTsx, /CORE STATE/);
  assert.match(hudTsx, /EVENT LOG/);
  assert.match(hudTsx, /CONSOLE/);
  assert.match(hudTsx, /hud-bottom-ticker/);
  assert.match(css, /dm-hud-marquee/);
  assert.match(css, /prefers-reduced-motion/);

  // Global imperative window controls synced with React state
  assert.match(hudTsx, /window\.setState\s*=/);
  assert.match(hudTsx, /window\.setLevel\s*=/);
  assert.match(hudTsx, /window\.addLog\s*=/);
  assert.match(hudTsx, /window\.addConsole\s*=/);
  assert.match(hudTsx, /window\.darkMaskHud\s*=/);

  // Wired cleanly into MobileApp Home screen while preserving dark #05080d HUD canvas & bottom navigation
  assert.match(appTsx, /NeuralHudHome/);
  assert.match(appTsx, /bg-\[#05080d\]/);
  assert.match(appTsx, /Primary app sections/);
});
