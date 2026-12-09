import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('NeuralOrbCanvas keeps 1200/420 point sphere, 3 orbit rings, state colors, ECO 30fps, visibility pause, and reduced motion', async () => {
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

test('Modern Home UI uses #0A0F16/#111A24 glass cards, 20px radius, 4 chips, real chat bubbles, Advanced Activity Log, 56px filled-icon bottom nav, and zero terminal clutter', async () => {
  const hudTsx = await fs.readFile('src/mobile/NeuralHudHome.tsx', 'utf8');
  const appTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const css = await fs.readFile('src/index.css', 'utf8');

  // Modern palette & geometry: #0A0F16 canvas, #111A24 cards, rounded-[20px], p-4, #22D3EE cyan accent
  assert.match(appTsx, /bg-\[#0A0F16\]/);
  assert.match(hudTsx, /bg-\[#111A24\]/);
  assert.match(hudTsx, /rounded-\[20px\]/);
  assert.match(hudTsx, /#22D3EE/);

  // Header & ONE 4-chip non-scrolling status row (Battery, Network, Auto-reply, ECO)
  assert.match(hudTsx, /hud-live-clock/);
  assert.match(hudTsx, /grid grid-cols-4 gap-2/);
  assert.match(hudTsx, /hud-autoreply-chip/);
  assert.match(hudTsx, /hud-eco-chip/);
  assert.match(hudTsx, /batteryPercent\s*<\s*20/);

  // Zero terminal visuals or marquee ticker anywhere
  assert.doesNotMatch(hudTsx, /NEURAL CORE \/\/ V1\.0/);
  assert.doesNotMatch(hudTsx, /MATRIX \/\//);
  assert.doesNotMatch(hudTsx, /hud-bottom-ticker/);
  assert.doesNotMatch(hudTsx, /USR>|SYS>|AI>|ERR \/\//);
  assert.doesNotMatch(css, /dm-hud-marquee/);
  assert.match(css, /prefers-reduced-motion/);

  // 48-bar live waveform & >= 56px center round Mic + Stop, Mute, Settings controls
  assert.match(hudTsx, /WAVE_BAR_COUNT\s*=\s*48/);
  assert.match(hudTsx, /hud-waveform-bar/);
  assert.match(hudTsx, /min-h-\[56px\]\s+min-w-\[56px\]/);
  assert.match(hudTsx, /aria-label="Stop"/);
  assert.match(hudTsx, /aria-label="Open Settings"/);
  assert.match(hudTsx, /hud-mute-button/);

  // Advanced Activity Log: stats, filters, day grouping, language & word counts, row actions
  assert.match(hudTsx, /hud-activity-log-card/);
  assert.match(hudTsx, /Replies today/);
  assert.match(hudTsx, /Avg reply time/);
  assert.match(hudTsx, /Languages/);
  assert.match(hudTsx, /Search contact, incoming text, or reply/);
  assert.match(hudTsx, /All contacts/);
  assert.match(hudTsx, /Copy reply/);
  assert.match(hudTsx, /Resend/);
  assert.match(hudTsx, /Mute this contact/);
  assert.match(hudTsx, /Export JSON/);
  assert.match(hudTsx, /Export text/);
  assert.match(hudTsx, /activity-log-skeleton/);

  // Global imperative window controls synced with React state
  assert.match(hudTsx, /window\.setState\s*=/);
  assert.match(hudTsx, /window\.setLevel\s*=/);
  assert.match(hudTsx, /window\.addLog\s*=/);
  assert.match(hudTsx, /window\.addConsole\s*=/);
  assert.match(hudTsx, /window\.darkMaskHud\s*=/);

  // 56px bottom navigation bar with filled active icons & Sentence case labels
  assert.match(appTsx, /Primary app sections/);
  assert.match(appTsx, /h-\[56px\]/);
  assert.match(appTsx, /fill=\{homeActive \? 'currentColor' : 'none'\}/);
  assert.match(appTsx, /fill=\{chatActive \? 'currentColor' : 'none'\}/);
  assert.match(appTsx, /fill=\{studioActive \? 'currentColor' : 'none'\}/);
  assert.match(appTsx, /fill=\{settingsActive \? 'currentColor' : 'none'\}/);
});
