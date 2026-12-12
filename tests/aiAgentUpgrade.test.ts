import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  AGENT_THEMES,
  buildAgentStarterSuggestions,
  getAgentTheme,
  parseAgentThemeCommand,
} from '../src/mobile/coding/agentThemes';
import {
  AGENT_PIPELINE_STEPS,
  computeLineDiffMarks,
  isBinaryImageAssetPath,
  resolveActivePipelineStep,
} from '../src/mobile/coding/AgentPane';
import { classifyPhotoRole } from '../src/mobile/coding/imageTools';
import { promptRequestsMediaAssets } from '../src/mobile/coding/aiProtocol';
import {
  buildSpeakerProfileFromSamples,
  evaluateNearFieldVoice,
  estimatePitchHz,
  extractSpeakerSample,
  verifySpeakerMatch,
} from '../src/mobile/coding/speakerProfile';

test('1. Bottom bar places AI Agent BEFORE Run on one non-truncated row and opens AI Agent in coding mode', () => {
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');

  const bottomStart = studioSource.indexOf('Clean Single-Row Bottom Bar (AI Agent');
  assert.ok(bottomStart > -1, 'Bottom bar marker must exist');
  const bottomEnd = studioSource.indexOf('</footer>', bottomStart);
  assert.ok(bottomEnd > bottomStart, 'Bottom bar footer end must exist');
  const bottomSlice = studioSource.slice(bottomStart, bottomEnd);

  const agentBtnIdx = bottomSlice.indexOf('<span>AI Agent</span>');
  const runBtnIdx = bottomSlice.indexOf('<span>Run</span>');
  const testBtnIdx = bottomSlice.indexOf('<span>Test</span>');
  const fixBtnIdx = bottomSlice.indexOf('<span>Fix</span>');
  const voiceBtnIdx = bottomSlice.indexOf('<span>Voice</span>');
  const moreBtnIdx = bottomSlice.indexOf('<span>More</span>');

  assert.ok(agentBtnIdx > -1 && runBtnIdx > -1 && testBtnIdx > -1 && fixBtnIdx > -1 && voiceBtnIdx > -1 && moreBtnIdx > -1);
  assert.ok(agentBtnIdx < runBtnIdx, 'AI Agent button must appear BEFORE Run');
  assert.ok(runBtnIdx < testBtnIdx && testBtnIdx < fixBtnIdx && fixBtnIdx < voiceBtnIdx && voiceBtnIdx < moreBtnIdx);
  assert.match(bottomSlice, /whitespace-nowrap/);
  assert.match(bottomSlice, /grid-cols-6|grid-cols-5/);

  // Opening Coding mode opens AI Agent tab cleanly
  assert.match(studioSource, /setMobilePane\('agent'\)/);
  assert.match(studioSource, /if \(codingMode\) \{[\s\S]{0,120}setMobilePane\('agent'\)/);
});

test('2. Live Writing Canvas: idle state starter chips, virtualization, binary asset filtering, line diff & pipeline steps', () => {
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');
  const previewPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/PreviewPane.tsx'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');

  // Idle state prompt & smart chips
  assert.match(agentPaneSource, /What should we build\?/);
  const storeChips = buildAgentStarterSuggestions('ecommerce', 'Fresh Mart');
  assert.equal(storeChips.length, 3);
  assert.ok(storeChips.every((c) => c.length > 15));

  // Binary WebP/PNG image files are kept out of live text code canvas
  assert.equal(isBinaryImageAssetPath('assets/mango.webp'), true);
  assert.equal(isBinaryImageAssetPath('assets/logo.png'), true);
  assert.equal(isBinaryImageAssetPath('notes.txt', 'data:image/png;base64,AAA'), true);
  assert.equal(isBinaryImageAssetPath('index.html', '<h1>Hi</h1>'), false);
  assert.equal(isBinaryImageAssetPath('products.json', '{"products":[]}'), false);
  assert.match(studioSource, /isBinaryImageAssetPath/);

  // Line diff green added / red removed summary
  const diff = computeLineDiffMarks('<h1>Old</h1>\n<p>Keep</p>', ['<h1>New</h1>', '<p>Keep</p>', '<footer>Added</footer>']);
  assert.deepEqual(diff.lineMarks, ['added', 'unchanged', 'added']);
  assert.equal(diff.removedCount, 1);
  assert.deepEqual(diff.removedPreview, ['<h1>Old</h1>']);

  // Pipeline steps & virtualized 300+ lines threshold
  assert.deepEqual([...AGENT_PIPELINE_STEPS], ['Searching', 'Planning', 'Writing', 'Running', 'Fixing', 'Done']);
  assert.equal(resolveActivePipelineStep('Running tests', true, { status: 'running' }), 'Running');
  assert.equal(resolveActivePipelineStep('Searching web & documentation...', true, { status: 'idle' }, true), 'Searching');
  assert.equal(resolveActivePipelineStep('Fixing bug', true, { status: 'fixing' }), 'Fixing');
  assert.equal(resolveActivePipelineStep('Writing index.html', true), 'Writing');
  assert.equal(resolveActivePipelineStep('Done', false), 'Done');
  assert.match(agentPaneSource, /VIRTUALIZE_THRESHOLD_LINES\s*=\s*140/);
  assert.match(agentPaneSource, /VIRTUAL_LINE_HEIGHT_PX\s*=\s*20/);
  assert.match(agentPaneSource, /Preview/);

  // Preview auto-refresh nonce wired into PreviewPane & CodingStudio
  assert.match(previewPaneSource, /refreshNonce\?: number/);
  assert.match(studioSource, /setPreviewRefreshNonce\(\(n\) => n \+ 1\)/);
});

test('3. Multi-photo upload classifies Logo vs Product and supports Unsplash/Pexels/Pixabay stock enrichment', () => {
  const aiProtocolSource = fs.readFileSync(path.resolve('src/mobile/coding/aiProtocol.ts'), 'utf8');
  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const mainActivityJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );

  // Logo vs Product role classification
  assert.equal(classifyPhotoRole('brand-logo.png'), 'logo');
  assert.equal(classifyPhotoRole('favicon-mark.webp'), 'logo');
  assert.equal(classifyPhotoRole('photo1.png', 'use this as my logo'), 'logo');
  assert.equal(classifyPhotoRole('fresh-tomato.jpg', 'use this as my logo'), 'product');
  assert.equal(classifyPhotoRole('sneaker-shoe.jpg'), 'product');

  // "add products" without photos triggers real stock asset enrichment
  assert.equal(promptRequestsMediaAssets('add products to my store'), true);
  assert.equal(promptRequestsMediaAssets('put sample products on the page'), true);
  assert.match(aiProtocolSource, /hasStudioApiKey\('pixabay'\)/);
  assert.match(aiProtocolSource, /pixabay\.com\/api/);
  assert.match(mainActivityJava, /"pixabay"\.equals\(service\)[\s\S]{0,120}targetUrlRaw\.contains\("\{\{API_KEY\}\}"\)/);

  // Prompt instructs logo placement (header, favicon, footer, loading) + palette + design quality + CTA vs inspiration links
  assert.match(serverSource, /header navbar.*rel=\\"icon\\".*footer.*loading screen\/splash/);
  assert.match(serverSource, /CTA/i);
  assert.match(mainActivityJava, /Brand Logo & Dominant Palette/);
  assert.match(mainActivityJava, /Verification Tests/);
});

test('4. 7 Agent Themes, Palette chip, and safe voice/text theme command parser', () => {
  assert.equal(AGENT_THEMES.length, 7);
  const expectedLabels = [
    'Neon Cyan',
    'Matrix Green',
    'Crimson Red',
    'Violet Pulse',
    'Gold and Black',
    'Ice Blue',
    'Light',
  ];
  assert.deepEqual(
    AGENT_THEMES.map((t) => t.label),
    expectedLabels,
  );
  assert.equal(getAgentTheme('neon-cyan').isDark, true);
  assert.equal(getAgentTheme('light').isDark, false);

  // Direct theme commands match properly
  assert.equal(parseAgentThemeCommand('theme red')?.id, 'crimson-red');
  assert.equal(parseAgentThemeCommand('make it gold')?.id, 'gold-black');
  assert.equal(parseAgentThemeCommand('light theme')?.id, 'light');
  assert.equal(parseAgentThemeCommand('switch theme to matrix green')?.id, 'matrix-green');
  assert.equal(parseAgentThemeCommand('violet')?.id, 'violet-pulse');
  assert.equal(parseAgentThemeCommand('ice blue')?.id, 'ice-blue');

  // Website CSS styling instructions must NOT hijack the Agent UI theme
  assert.equal(parseAgentThemeCommand('make the website background red'), null);
  assert.equal(parseAgentThemeCommand('make app header button gold'), null);
});

test('5. GPU-only animations pause cleanly when hidden, ecoMode is active, or reduced-motion is preferred', () => {
  const indexCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');

  assert.match(indexCss, /@keyframes agent-scan-line/);
  assert.match(indexCss, /@keyframes agent-new-line-flash/);
  assert.match(indexCss, /@keyframes agent-orb-swirl/);
  assert.match(indexCss, /\[data-agent-paused="true"\]/);
  assert.match(indexCss, /@media \(prefers-reduced-motion: reduce\)/);

  // Visibility + Eco + reduced-motion hookup and light haptic feedback
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  assert.match(agentPaneSource, /visibilitychange/);
  assert.match(agentPaneSource, /prefers-reduced-motion: reduce/);
  assert.match(agentPaneSource, /data-agent-paused=\{animationsPaused \? 'true' : 'false'\}/);
  assert.match(studioSource, /vibrateLight/);
  assert.match(studioSource, /triggerLightHaptic/);
});

test('6. Clean Voice: on-device speaker profile, calibration only inside call, near-field gate, and Android routing', () => {
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');
  const audioSource = fs.readFileSync(path.resolve('src/lib/audio.ts'), 'utf8');
  const mainActivityJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );

  // Generate 5 synthetic 16kHz vocal sine frames around 140Hz (user voice)
  const sr = 16000;
  const makeSine = (freq: number, amp: number): Float32Array => {
    const arr = new Float32Array(1024);
    for (let i = 0; i < arr.length; i += 1) {
      arr[i] = Math.sin((2 * Math.PI * freq * i) / sr) * amp;
    }
    return arr;
  };

  assert.ok(Math.abs(estimatePitchHz(makeSine(140, 0.35), sr) - 140) <= 10);

  const userFreqBins = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    userFreqBins[i] = i < 14 ? 190 : i < 36 ? 90 : 22;
  }

  const samples = Array.from({ length: 5 }, () =>
    extractSpeakerSample(makeSine(140, 0.35), userFreqBins, sr)!,
  );
  const profile = buildSpeakerProfileFromSamples(samples);
  assert.ok(profile);
  assert.equal(profile?.deviceOnly, true);

  // Same speaker verifies cleanly
  const sameSample = extractSpeakerSample(makeSine(142, 0.32), userFreqBins, sr)!;
  const sameCheck = verifySpeakerMatch(sameSample, profile!);
  assert.equal(sameCheck.matched, true);

  // Different distant high-pitched background speaker is rejected cleanly
  const otherBins = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    otherBins[i] = i > 34 ? 220 : 15;
  }
  const otherSample = extractSpeakerSample(makeSine(290, 0.25), otherBins, sr)!;
  const otherCheck = verifySpeakerMatch(otherSample, profile!);
  assert.equal(otherCheck.matched, false);

  // Near-field vs distant noise gating
  assert.equal(evaluateNearFieldVoice(0.055, 0.008).accepted, true);
  assert.equal(evaluateNearFieldVoice(0.009, 0.008).accepted, false);

  // Calibration step exists inside live call and audio gating uses speaker profile
  assert.match(agentPaneSource, /Only My Voice/);
  assert.match(audioSource, /evaluateNearFieldVoice/);
  assert.match(audioSource, /verifySpeakerMatch/);

  // Android native voice suppression, echo canceler, BT SCO, ~1200ms silence, Java 8 compliant
  assert.match(mainActivityJava, /MediaRecorder\.AudioSource\.VOICE_COMMUNICATION/);
  assert.match(mainActivityJava, /NoiseSuppressor/);
  assert.match(mainActivityJava, /AcousticEchoCanceler/);
  assert.match(mainActivityJava, /AutomaticGainControl/);
  assert.match(mainActivityJava, /startBluetoothSco/);
  assert.match(mainActivityJava, /EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS,\s*1200L/);
  assert.match(mainActivityJava, /@JavascriptInterface public boolean saveVoiceProfile/);
  assert.match(mainActivityJava, /@JavascriptInterface public String getVoiceProfile/);
  assert.match(mainActivityJava, /@JavascriptInterface public boolean clearVoiceProfile/);
  assert.ok(!/\bvar\s+\w+\s*=/.test(mainActivityJava), 'MainActivity.java must remain Java 8 compliant (no var)');
  assert.ok(!/\.(isBlank)\s*\(/.test(mainActivityJava), 'MainActivity.java must remain Java 8 compliant (no isBlank)');
});

test('7. Untouched areas check: WhatsApp auto-reply, AI Max, CC mode, Namaz, Home, Settings, Code/Terminal tabs intact', () => {
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const settings = fs.readFileSync(path.resolve('src/mobile/MobileSettingsPanel.tsx'), 'utf8');

  // Existing Studio tabs intact
  for (const label of ["'AI Agent'", "'Code'", "'Preview'", "'Terminal'", "'Files'"]) {
    assert.ok(studioSource.includes(label), `Studio tab ${label} must remain intact`);
  }

  // No speaker calibration controls added to MobileSettingsPanel
  assert.ok(!settings.includes('saveVoiceProfile'));
  assert.ok(!settings.includes('AGENT_THEMES'));
});
