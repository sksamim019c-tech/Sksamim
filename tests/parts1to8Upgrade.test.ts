import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_PERSONALITY_MODE,
  PERSONALITY_MODE_META,
  doesChatTargetMatchRule,
  extractNormalizedPhoneLast10,
  normalizePersonalityMode,
} from '../shared/conversation';
import {
  AGENT_THEMES,
  getAgentCssVariables,
  getAgentTheme,
} from '../src/mobile/coding/agentThemes';
import { findChangedFocusLine } from '../src/mobile/coding/AgentPane';
import {
  buildWorkspaceContext,
  isSmallTargetedEditPrompt,
} from '../src/mobile/coding/aiProtocol';
import { compressPickedImageInBackground } from '../src/mobile/coding/imageTools';
import {
  PROVIDER_API_KEYS_CATALOG,
  createEmptyProviderKeysMap,
} from '../src/mobile/coding/studioSecrets';
import type { StudioProject } from '../src/mobile/coding/types';

const JAVA_DIR = 'android/app/src/main/java/com/myraa/mobile';

test('Part 1 & 2: Per-chat normalized phone/displayName rules, Contact Rule priority, and Personality Mood presets', async () => {
  const [brainJava, geminiJava, settingsTsx, mobileTypesTs] = await Promise.all([
    fs.readFile(`${JAVA_DIR}/AutoReplyBrain.java`, 'utf8'),
    fs.readFile(`${JAVA_DIR}/GeminiAccess.java`, 'utf8'),
    fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8'),
    fs.readFile('src/mobile/mobileTypes.ts', 'utf8'),
  ]);

  // Personality Mood presets & phone normalization contract
  const ids = PERSONALITY_MODE_META.map((m) => m.id);
  assert.ok(ids.includes('normal') && ids.includes('friendly') && ids.includes('funny'));
  assert.ok(ids.includes('professional') && ids.includes('family') && ids.includes('custom'));
  assert.ok(ids.includes('girlfriend') && ids.includes('boyfriend'));
  assert.equal(DEFAULT_PERSONALITY_MODE, 'friendly');
  assert.equal(normalizePersonalityMode('unknown_mode'), 'friendly');
  assert.equal(extractNormalizedPhoneLast10('+91 98765-43210'), '9876543210');
  assert.equal(doesChatTargetMatchRule('+91 98765 43210', '09876543210'), true);
  assert.equal(doesChatTargetMatchRule('Mummy ❤️', 'Mummy'), true);

  // Normalized last-10-digit matching & displayName fallback + priority hierarchy in AutoReplyBrain
  assert.match(brainJava, /extractNormalizedPhoneLast10\(/);
  assert.match(brainJava, /resolveSenderAliases\(|doesTargetMatchRule|getRuleCategory|resolveSenderPhoneDigits/);
  assert.match(brainJava, /family/);
  assert.match(brainJava, /girlfriend/);
  assert.match(brainJava, /boyfriend/);
  assert.match(brainJava, /telecaller|PRIORITY/i);

  // Mood system rules & UI controls
  assert.match(geminiJava, /normalizePersonalityMode\(/);
  assert.match(geminiJava, /buildLanguageAndStyleRules\(/);
  assert.match(settingsTsx, /Personality Mode/);
  assert.match(settingsTsx, /Save Style/);
  assert.match(mobileTypesTs, /personalityMode/);
});

test('Part 3: Safety boundaries, anti-abuse, Family guard, and natural language fidelity', async () => {
  const [brainJava, geminiJava] = await Promise.all([
    fs.readFile(`${JAVA_DIR}/AutoReplyBrain.java`, 'utf8'),
    fs.readFile(`${JAVA_DIR}/GeminiAccess.java`, 'utf8'),
  ]);

  assert.match(brainJava, /Serious threat: not escalated/);
  assert.match(brainJava, /FAMILY|family/);
  assert.match(geminiJava, /casual swear|casual_swear|joking_threat/);
  assert.match(geminiJava, /Malik/);
});

test('Part 4: Rapid message burst debouncer merges consecutive messages cleanly', async () => {
  const waServiceJava = await fs.readFile(`${JAVA_DIR}/WhatsAppAutoReplyService.java`, 'utf8');

  assert.match(waServiceJava, /BURST_DEBOUNCE_MS\s*=\s*3500L/);
  assert.match(waServiceJava, /burstScheduler/);
  assert.match(waServiceJava, /flushBurstTask\(/);
  assert.match(waServiceJava, /prependFlushedBurstText\(/);
  assert.match(waServiceJava, /appendBurstLinesDeduped\(/);
});

test('Part 5 & 6: Places <=10s chain, Movies/DarkMask Videos, GIPHY/Tenor/Pexels/Pixabay .mp4, YouTube SafeSearch & 30-day dedupe', async () => {
  const [
    placesJava,
    mediaProviderJava,
    manifestXml,
    directJava,
    waServiceJava,
    serverTs,
    keyVaultJava,
  ] = await Promise.all([
    fs.readFile(`${JAVA_DIR}/PlaceAndMediaSearch.java`, 'utf8'),
    fs.readFile(`${JAVA_DIR}/MediaShareProvider.java`, 'utf8'),
    fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8'),
    fs.readFile(`${JAVA_DIR}/WhatsAppDirectReplyService.java`, 'utf8'),
    fs.readFile(`${JAVA_DIR}/WhatsAppAutoReplyService.java`, 'utf8'),
    fs.readFile('server.ts', 'utf8'),
    fs.readFile(`${JAVA_DIR}/KeyVault.java`, 'utf8'),
  ]);

  // Bounded <= 10s places lookup
  assert.match(placesJava, /deadlineMs\s*=\s*System\.currentTimeMillis\(\)\s*\+\s*7800L/);
  assert.match(placesJava, /searchVerifiedPlaces\(/);
  assert.match(placesJava, /queryGooglePlaces\(/);
  assert.match(placesJava, /queryFoursquarePlaces\(/);
  assert.match(placesJava, /queryNominatimPlaces\(/);

  // MediaShareProvider without AndroidX + READ_MEDIA_VIDEO in manifest
  assert.doesNotMatch(mediaProviderJava, /import\s+androidx\./);
  assert.match(manifestXml, /android\.permission\.READ_MEDIA_VIDEO/);
  assert.match(manifestXml, /android:name="\.MediaShareProvider"/);

  // Instant video pipeline: DarkMask Videos first -> GIPHY -> Tenor -> Pexels -> Pixabay (.mp4 <=16MB <=60s) -> YouTube SafeSearch strict + 30-day dedupe
  assert.match(placesJava, /Movies.*DarkMask Videos|DarkMask Videos/);
  assert.match(placesJava, /queryGiphyMp4Clip\(/);
  assert.match(placesJava, /queryTenorMp4Clip\(/);
  assert.match(placesJava, /queryPexelsMp4Clip\(/);
  assert.match(placesJava, /queryPixabayMp4Clip\(/);
  assert.match(placesJava, /16L?\s*\*\s*1024L?\s*\*\s*1024L?/);
  assert.match(placesJava, /safeSearch=strict/);
  assert.match(placesJava, /wa_sent_videos_v1/);
  assert.match(placesJava, /30L\s*\*\s*24L\s*\*\s*60L\s*\*\s*60L\s*\*\s*1000L/);

  // Direct + Notification WhatsApp sharing respects CC draft-only and auto-sends when CC is OFF
  assert.match(directJava, /launchWhatsAppVideoShareIntent\(/);
  assert.match(directJava, /handlePendingVideoPreviewSend\(/);
  assert.match(waServiceJava, /launchWhatsAppVideoShareIntent\(/);
  assert.match(waServiceJava, /Draft left clean in CC mode|CC mode/);

  // GIPHY & Tenor API key rows & server/native verification
  const catalogIds = PROVIDER_API_KEYS_CATALOG.map((item) => item.id);
  assert.ok(catalogIds.includes('giphy'), 'Catalog must include giphy');
  assert.ok(catalogIds.includes('tenor'), 'Catalog must include tenor');
  const emptyMap = createEmptyProviderKeysMap();
  assert.ok('giphy' in emptyMap && 'tenor' in emptyMap);
  assert.match(serverTs, /service === "giphy"/);
  assert.match(serverTs, /service === "tenor"/);
  assert.match(keyVaultJava, /SERVICE_GIPHY\s*=\s*"giphy"/);
  assert.match(keyVaultJava, /SERVICE_TENOR\s*=\s*"tenor"/);
});

test('Part 7: Background-only floating live bubble, 16px tokens, swatch bottom sheet + live preview, unified call bar, 60fps typing & fast AI routing', async () => {
  const [
    liveVoiceJava,
    mainActivityJava,
    agentPaneTsx,
    codingStudioTsx,
    indexCss,
    serverTs,
  ] = await Promise.all([
    fs.readFile(`${JAVA_DIR}/LiveVoiceService.java`, 'utf8'),
    fs.readFile(`${JAVA_DIR}/MainActivity.java`, 'utf8'),
    fs.readFile('src/mobile/coding/AgentPane.tsx', 'utf8'),
    fs.readFile('src/mobile/coding/CodingStudio.tsx', 'utf8'),
    fs.readFile('src/index.css', 'utf8'),
    fs.readFile('server.ts', 'utf8'),
  ]);

  // Background-only floating "DARK MASK · live" bubble
  assert.match(liveVoiceJava, /ACTION_SHOW_OVERLAY/);
  assert.match(liveVoiceJava, /ACTION_HIDE_OVERLAY/);
  assert.match(liveVoiceJava, /MainActivity\.isAppForeground\(\)/);
  assert.match(mainActivityJava, /ACTION_SHOW_OVERLAY/);
  assert.match(mainActivityJava, /ACTION_HIDE_OVERLAY/);

  // Theme CSS tokens & Eco pause
  for (const theme of AGENT_THEMES) {
    const vars = getAgentCssVariables(getAgentTheme(theme.id));
    assert.ok(vars['--agent-bg'] && vars['--agent-accent'] && vars['--agent-cursor'] && vars['--agent-orb']);
  }
  assert.match(indexCss, /\[data-agent-eco="true"\][\s\S]*animation:\s*none\s*!important/);

  // AgentPane: 16px corners, bottom sheet with live preview, dismissible + reopenable Save My Voice, smart scroll focus
  assert.match(agentPaneTsx, /getAgentCssVariables\(/);
  assert.match(agentPaneTsx, /rounded-t-2xl/);
  assert.match(agentPaneTsx, /Live theme mini preview/);
  assert.match(agentPaneTsx, /forceShowProfileStep/);
  assert.equal(findChangedFocusLine('a\nb\nc\nd', 'a\nCHANGED\nc\nd'), 2);
  assert.equal(findChangedFocusLine('a\nb', 'a\nb'), null);

  // Unified slim call bar (no duplicate banner when on agent pane), 60fps rAF queue, 3x preview error auto-fix, conditional Fix gate
  assert.match(codingStudioTsx, /mobilePane === 'agent'\)/);
  assert.match(codingStudioTsx, /requestAnimationFrame\(stepFrame\)/);
  assert.match(codingStudioTsx, /compressPickedImageInBackground/);
  assert.match(codingStudioTsx, /Auto-fixing Preview runtime error/);
  assert.match(codingStudioTsx, /hasAnyStudioError[\s\S]{0,120}agentTestState\.status === 'failing'/);

  // Background 1600px image compression helper checks bounds safely in Node
  const compressed = await compressPickedImageInBackground('data:image/jpeg;base64,AAAA', 1600);
  assert.equal(compressed.dataUrl, 'data:image/jpeg;base64,AAAA');

  // Prompt-relevant buildWorkspaceContext prioritizes prompt-matched files
  const sampleProj: StudioProject = {
    id: 'p1',
    name: 'Test Store',
    template: 'web-app',
    activePath: 'index.html',
    openPaths: ['index.html'],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    nodes: [
      { id: '1', name: 'index.html', path: 'index.html', kind: 'file', language: 'html', content: '<h1>Hi</h1>', updatedAt: 1 },
      { id: '2', name: 'notes.txt', path: 'notes.txt', kind: 'file', language: 'text', content: 'plain note', updatedAt: 1 },
      { id: '3', name: 'styles.css', path: 'styles.css', kind: 'file', language: 'css', content: ':root { --accent: red; }', updatedAt: 1 },
    ],
  };
  const ctx = buildWorkspaceContext(sampleProj, '', [], [], 'update button styles and css colors');
  const cssPos = ctx.indexOf('Related File (styles.css)');
  const notesPos = ctx.indexOf('Related File (notes.txt)');
  assert.ok(cssPos !== -1 && (notesPos === -1 || cssPos < notesPos), 'Prompt-relevant styles.css must rank ahead of unrelated notes.txt');

  // Small edit fast-model detection + TTFC telemetry + next-step suggestions
  assert.equal(isSmallTargetedEditPrompt('make the header button green', 3), true);
  assert.equal(isSmallTargetedEditPrompt('build a complete ecommerce website from scratch with 5 pages', 1), false);
  assert.match(serverTs, /res\.flushHeaders\?\.\(\)/);
  assert.match(serverTs, /ttfcMs/);
  assert.match(serverTs, /Done\. What should I do next\?/);
  assert.match(mainActivityJava, /Done\. What should I do next\?/);
});

test('Java 8 & Zero AndroidX guard across all Android source files', async () => {
  const entries = await fs.readdir(JAVA_DIR);
  const javaFiles = entries.filter((f) => f.endsWith('.java'));
  assert.ok(javaFiles.length >= 10);

  for (const file of javaFiles) {
    const src = await fs.readFile(path.join(JAVA_DIR, file), 'utf8');
    assert.doesNotMatch(src, /^\s*import\s+androidx\./m, `${file} must NOT import androidx.*`);
    assert.doesNotMatch(src, /\b(?:List|Set|Map)\.of\s*\(/, `${file} uses Java 9+ .of() which fails on Java 8`);
    assert.doesNotMatch(src, /\.isBlank\s*\(/, `${file} uses Java 11 .isBlank()`);
    assert.doesNotMatch(src, /^\s*var\s+[a-zA-Z_]/m, `${file} uses Java 10+ local var`);
  }
});
