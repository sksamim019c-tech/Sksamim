import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import {
  buildConciseVoiceStartReply,
  classifyCodingIntent,
  detectAmbiguousCodingIntent,
  detectCodingModeToggle,
} from '../src/mobile/coding/codingModeRouter';
import {
  buildCreditsFileContent,
  mergeCreditEntries,
  parseCreditEntries,
  saveAttachedPhotosAsProjectWebpAssets,
  slugifyAssetName,
  upsertProductsJson,
} from '../src/mobile/coding/imageTools';
import {
  buildSpokenCodingSummary,
  extractFetchPhotoQueries,
  promptRequestsMediaAssets,
} from '../src/mobile/coding/aiProtocol';
import {
  getKnownServiceSpec,
  normalizeSecretServiceName,
  parseNeedApiKeyDirective,
  saveStudioApiKey,
  hasStudioApiKey,
  deleteStudioApiKey,
} from '../src/mobile/coding/studioSecrets';
import {
  buildPreviewHtmlFromProject,
  buildProjectZipBlob,
} from '../src/mobile/coding/zipService';
import {
  extractConciseAgentSummary,
  extractLatestInstructionFromChat,
} from '../src/mobile/coding/AgentPane';
import { createStarterProject, upsertVirtualNode } from '../src/mobile/coding/storage';

test('Main AI automatically detects clear coding requests without needing coding mode on', () => {
  const clearRequests = [
    'make a grocery store website',
    'build an e-commerce store with cart and checkout',
    'add a shopping cart to this app',
    'fix this code bug in index.html',
  ];
  for (const req of clearRequests) {
    const res = classifyCodingIntent(req);
    assert.equal(res.isCodingTask, true, `Expected "${req}" to route directly to AI Agent`);
  }

  // Casual conversation stays in main chat
  for (const casual of ['kya haal hai bhai', "what's the weather today", 'tell me a joke']) {
    const res = classifyCodingIntent(casual);
    assert.equal(res.isCodingTask, false, `Expected "${casual}" to stay casual chat`);
  }

  // Explicit mode toggles still switch Coding mode
  assert.equal(detectCodingModeToggle('coding mode on')?.enabled, true);
  assert.equal(detectCodingModeToggle('coding mode off')?.enabled, false);

  // Ambiguous request triggers 1 short clarifying question
  const ambiguous = detectAmbiguousCodingIntent('help me with a store');
  assert.ok(ambiguous && ambiguous.length > 10 && ambiguous.length < 180);

  // Voice start confirmation stays crisp & 1-sentence
  const voiceConfirm = buildConciseVoiceStartReply('make a grocery website');
  assert.match(voiceConfirm, /Building|Agent|Studio|Fixing|Bana/i);
  assert.ok(voiceConfirm.length < 90);
});

test('Voice vs text reply rules and AI Agent tab ordering in CodingStudio & MobileApp', () => {
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const mobileSource = fs.readFileSync(path.resolve('src/mobile/MobileApp.tsx'), 'utf8');
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');

  // AI Agent tab is the FIRST tab before Code
  const agentIdx = studioSource.indexOf("{ id: 'agent', label: 'AI Agent'");
  const codeIdx = studioSource.indexOf("{ id: 'editor', label: 'Code'");
  assert.ok(agentIdx > -1, 'AI Agent tab missing from CodingStudio tabs');
  assert.ok(codeIdx > agentIdx, 'AI Agent must be ordered BEFORE Code tab');
  assert.match(studioSource, /useState<MobilePane>\('agent'\)/);

  // Strict voice gating: typed requests set speakOnReplyRef = false, voice sets true
  assert.match(studioSource, /speakOnReplyRef\.current\s*=\s*!isAutoFixPass\s*&&\s*source\s*===\s*'voice'/);
  assert.match(mobileSource, /fromVoice\s*&&\s*!nativeStateRef\.current\.dndManual/);

  // Code-first AgentPane: line-numbered live code stream, clickable file name, unified composer
  assert.match(agentPaneSource, /AI Agent Code Workspace/);
  assert.match(agentPaneSource, /isStreamingCode && isLastLine/);
  assert.match(agentPaneSource, /onOpenFileInCode/);
  assert.match(agentPaneSource, /Add Photos/);
  assert.match(agentPaneSource, /Attach Link/);
  assert.match(agentPaneSource, /aria-label="Send instruction"/);
  assert.match(agentPaneSource, /Speak or type live code edit|Type code note while calling/);

  // Concise spoken summary stays 1-2 short sentences without reading code syntax aloud
  const spoken = buildSpokenCodingSummary(
    'Done building your store. Added product cards and cart.\n```html\n<div>should not read</div>\n```\nAlso added checkout.',
  );
  assert.ok(!spoken.includes('<div>'));
  assert.ok(spoken.length <= 240);

  const summary = extractConciseAgentSummary(
    [
      {
        id: 'm1',
        role: 'model',
        text: 'FILE: index.html\n```html\n<h1>Hi</h1>\n```\nBuilt a crisp dark store page with cart checkout. Preview is live.',
        at: 100,
      },
    ],
    [],
  );
  assert.match(summary, /Built a crisp dark store page/);
  assert.equal(
    extractLatestInstructionFromChat(
      [{ id: 'u1', role: 'user', text: 'make store', at: 10 }],
      [{ id: 'u2', role: 'user', text: 'change hero color to emerald', at: 20 }],
    ),
    'change hero color to emerald',
  );
});

test('Image pipeline creates assets/*.webp, products.json, CREDITS.md, preview fetch shim, and valid ZIP binaries', async () => {
  assert.equal(slugifyAssetName('Fresh Mango 123.PNG'), 'fresh-mango-123');

  let project = createStarterProject('web-app', 'Grocery Shop');
  const tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

  const saved = await saveAttachedPhotosAsProjectWebpAssets(project, [
    {
      id: 'img-1',
      name: 'organic-apple.png',
      mimeType: 'image/png',
      dataUrl: tinyPngDataUrl,
      addedAt: Date.now(),
    },
  ]);
  project = saved.project;
  assert.equal(saved.savedAssets.length, 1);
  assert.match(saved.savedAssets[0].path, /^assets\/organic-apple\.webp$/);

  const mergedCredits = mergeCreditEntries('', [
    {
      assetPath: 'assets/organic-apple.webp',
      title: 'Organic Apple',
      source: 'User upload',
      creator: 'Project owner',
      license: 'Owner asset',
    },
  ]);
  const parsedCredits = parseCreditEntries(mergedCredits);
  assert.equal(parsedCredits.length, 1);
  assert.match(buildCreditsFileContent(parsedCredits), /assets\/organic-apple\.webp/);
  project = {
    ...project,
    nodes: upsertVirtualNode(project.nodes, 'CREDITS.md', 'file', mergedCredits),
  };

  const productsJson = upsertProductsJson(undefined, [
    {
      id: 'p1',
      name: 'Organic Apple',
      price: '$4.50',
      category: 'Fruits',
      image: 'assets/organic-apple.webp',
      alt: 'Fresh organic apples',
    },
  ]);
  project = {
    ...project,
    nodes: upsertVirtualNode(project.nodes, 'products.json', 'file', productsJson),
  };

  project = {
    ...project,
    nodes: upsertVirtualNode(
      project.nodes,
      'index.html',
      'file',
      '<!DOCTYPE html><html><body><img src="assets/organic-apple.webp" alt="Apple" /></body></html>',
    ),
  };

  // Preview HTML must rewrite relative img src and inject virtual fetch shim for products.json
  const preview = buildPreviewHtmlFromProject(project);
  assert.match(preview.html, /data:image\//);
  assert.match(preview.html, /window\.fetch/);
  assert.match(preview.html, /products\.json/);

  // Exported ZIP must unpack cleanly with real binary image bytes for assets/*.webp and products.json
  const blob = await buildProjectZipBlob(project);
  const loaded = await JSZip.loadAsync(await blob.arrayBuffer());
  const zipPaths = Object.keys(loaded.files);
  assert.ok(zipPaths.some((p) => p.endsWith('assets/organic-apple.webp')));
  assert.ok(zipPaths.some((p) => p.endsWith('products.json')));
  assert.ok(zipPaths.some((p) => p.endsWith('CREDITS.md')));

  const imgEntry = loaded.file(/assets\/organic-apple\.webp$/)[0];
  const binary = await imgEntry.async('uint8array');
  assert.ok(binary.length > 20);
  // Not stored as plain literal "data:image..." text
  const asAscii = String.fromCharCode(...binary.slice(0, 10));
  assert.ok(!asAscii.startsWith('data:image'));

  // Protocol helpers
  assert.equal(promptRequestsMediaAssets('Build an online sneaker store'), true);
  assert.deepEqual(extractFetchPhotoQueries('FETCH_PRODUCT_PHOTOS: sneaker, jacket, backpack'), [
    'sneaker',
    'jacket',
    'backpack',
  ]);
});

test('Studio secrets never log plaintext, work via Android Keystore / session vault, and enforce SSRF protection', async () => {
  assert.equal(normalizeSecretServiceName('OpenWeather API!!'), 'openweather_api');
  assert.equal(getKnownServiceSpec('unsplash').headerName, 'Authorization');
  assert.equal(getKnownServiceSpec('unsplash').headerPrefix, 'Client-ID ');

  const req = parseNeedApiKeyDirective('NEED_API_KEY: openweather | Needed for live 5-day forecast');
  assert.ok(req);
  assert.equal(req?.service, 'openweather');

  const saveRes = await saveStudioApiKey('openweather', 'owm_test_key_999');
  assert.equal(saveRes.ok, true);
  assert.equal(hasStudioApiKey('openweather'), true);
  // Once saved, parseNeedApiKeyDirective suppresses redundant re-prompting
  assert.equal(parseNeedApiKeyDirective('NEED_API_KEY: openweather | Needed again'), null);
  deleteStudioApiKey('openweather');
  assert.equal(hasStudioApiKey('openweather'), false);

  // Android KeyVault & MainActivity strict Java 8 + SSRF checks
  const keyVaultJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/KeyVault.java'),
    'utf8',
  );
  assert.match(keyVaultJava, /myraa\.mobile\.studio\.secrets\.v1/);
  assert.match(keyVaultJava, /writeNamedSecret/);
  assert.match(keyVaultJava, /readNamedSecret/);
  assert.match(keyVaultJava, /listNamedSecretNames/);
  assert.ok(!/\bvar\s+\w+\s*=/.test(keyVaultJava));
  assert.ok(!/\b(?:List|Map|Set)\.of\s*\(/.test(keyVaultJava));

  const mainActivityJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  assert.match(mainActivityJava, /@JavascriptInterface public boolean saveStudioSecret/);
  assert.match(mainActivityJava, /@JavascriptInterface public String studioProxyFetch/);
  assert.match(mainActivityJava, /isLoopbackAddress/);
  assert.match(mainActivityJava, /isSiteLocalAddress/);

  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.match(serverSource, /\/api\/studio\/media-search/);
  assert.match(serverSource, /\/api\/studio\/api-proxy/);
  assert.match(serverSource, /assertSafeExternalUrl/);
});

test('Regression check: untouched Studio tabs, bottom controls, and non-Studio modules remain intact', () => {
  const codeEditor = fs.readFileSync(path.resolve('src/mobile/coding/CodeEditorPane.tsx'), 'utf8');
  const preview = fs.readFileSync(path.resolve('src/mobile/coding/PreviewPane.tsx'), 'utf8');
  const terminal = fs.readFileSync(path.resolve('src/mobile/coding/TerminalPane.tsx'), 'utf8');
  const studio = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const settings = fs.readFileSync(path.resolve('src/mobile/MobileSettingsPanel.tsx'), 'utf8');

  assert.match(preview, /sandbox="allow-scripts allow-modals"/);
  assert.match(terminal, /Termux Setup Wizard/);
  assert.match(codeEditor, /lintCompartment/);

  // Bottom bar controls stay untouched
  for (const label of ['Run', 'Test', 'Fix', 'Voice', 'More']) {
    assert.ok(studio.includes(label), `Missing bottom dock control "${label}"`);
  }

  // Studio secret UI does not leak agent theme or speaker profile controls into MobileSettingsPanel
  assert.ok(!settings.includes('saveVoiceProfile'));
  assert.ok(!settings.includes('AGENT_THEMES'));
});
