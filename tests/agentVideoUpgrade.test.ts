import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  AGENT_MODEL_OPTIONS,
  AGENT_PIPELINE_STEPS,
  EDITED_LINE_HIGHLIGHT_MS,
  resolveActivePipelineStep,
} from '../src/mobile/coding/AgentPane';
import {
  computeAdaptiveTypingChars,
  detectCodingModeToggle,
  isRiskyTerminalCommand,
  needsWebOrDocSearch,
} from '../src/mobile/coding/codingModeRouter';

test('1. Same-screen voice call & Coding Mode toggle: keeps orb & call bar live and mic listening', () => {
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const mobileAppSource = fs.readFileSync(path.resolve('src/mobile/MobileApp.tsx'), 'utf8');

  // Detects English and Hinglish toggles cleanly
  assert.equal(detectCodingModeToggle('coding mode on')?.enabled, true);
  assert.equal(detectCodingModeToggle('coding mode chalu karo')?.enabled, true);
  assert.equal(detectCodingModeToggle('coding mode off')?.enabled, false);

  // Same-screen live call switches codingMode without dropping the call
  assert.match(studioSource, /onTranscription:\s*\(role,\s*text\)\s*=>[\s\S]{0,1200}detectCodingModeToggle/);
  assert.match(studioSource, /onToggleCodingMode\?\.\(toggleHit\.enabled\)/);
  assert.match(mobileAppSource, /autoStartCallNonce=\{autoStartCodingCallNonce\}/);
  assert.match(studioSource, /autoStartCallNonce/);

  // Top chip, chat stream & glowing orb live in the same AgentPane
  assert.match(agentPaneSource, /CODING MODE/);
  assert.match(agentPaneSource, /agent-orb-swirl/);
  assert.match(agentPaneSource, /orbStateLabel/);
  assert.match(agentPaneSource, /LISTENING/);
  assert.match(agentPaneSource, /PROCESSING/);
});

test('2. Live adaptive 60-200 chars/sec typing, 2s edit highlights, and surgical small-edit prompts', () => {
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const indexCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const transportSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingOfficeTransport.ts'), 'utf8');

  // Check adaptive speed stays within 60-200 chars/sec when not in Eco mode
  const smallStepPerSec = computeAdaptiveTypingChars(90, 1 / 60, false) * 60;
  const midStepPerSec = computeAdaptiveTypingChars(470, 1 / 60, false) * 60;
  const largeStepPerSec = computeAdaptiveTypingChars(1200, 1 / 60, false) * 60;
  assert.ok(smallStepPerSec >= 60 && smallStepPerSec <= 200, `small cps=${smallStepPerSec}`);
  assert.ok(midStepPerSec >= 60 && midStepPerSec <= 200, `mid cps=${midStepPerSec}`);
  assert.ok(largeStepPerSec >= 60 && largeStepPerSec <= 200, `large cps=${largeStepPerSec}`);

  // 2-second highlight for changed lines and surgical small-edit preservation
  assert.equal(EDITED_LINE_HIGHLIGHT_MS, 2000);
  assert.match(indexCss, /@keyframes agent-edit-highlight-2s/);
  assert.match(agentPaneSource, /agent-edit-highlight-2s/);
  assert.match(studioSource, /computeAdaptiveTypingChars/);
  assert.match(serverSource, /make the button bigger/i);
  assert.match(transportSource, /targeted surgical edit/i);
});

test('3. 6-step task pipeline triggers Searching web & documentation only when needed', () => {
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');

  assert.deepEqual([...AGENT_PIPELINE_STEPS], ['Searching', 'Planning', 'Writing', 'Running', 'Fixing', 'Done']);
  assert.equal(resolveActivePipelineStep('Searching web & documentation...', true, undefined, true), 'Searching');
  assert.equal(resolveActivePipelineStep('Planning', true), 'Planning');
  assert.equal(resolveActivePipelineStep('Writing index.html', true), 'Writing');
  assert.equal(resolveActivePipelineStep('Running tests', true, { status: 'running' }), 'Running');
  assert.equal(resolveActivePipelineStep('Fixing bug', true, { status: 'fixing' }), 'Fixing');
  assert.equal(resolveActivePipelineStep('Done', false), 'Done');

  // Conditional search triggers only for web/API/docs tasks, NOT tiny local UI tweaks
  assert.equal(needsWebOrDocSearch('check latest Stripe webhook API documentation'), true);
  assert.equal(needsWebOrDocSearch('fetch data from https://example.com/api'), true);
  assert.equal(needsWebOrDocSearch('make the button bigger'), false);
  assert.equal(needsWebOrDocSearch('change header text to Welcome'), false);

  assert.match(agentPaneSource, /Searching web (?:&|&amp;) documentation\.\.\./);
  assert.match(studioSource, /needsWebOrDocSearch/);
});

test('4. Termux terminal execution card with Copy button & 1-tap approval guard for risky commands', () => {
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const aiProtocolSource = fs.readFileSync(path.resolve('src/mobile/coding/aiProtocol.ts'), 'utf8');

  // Safe commands run without prompt
  assert.equal(isRiskyTerminalCommand('npm test').risky, false);
  assert.equal(isRiskyTerminalCommand('ls -la').risky, false);
  assert.equal(isRiskyTerminalCommand('node -v').risky, false);

  // Risky commands require one-tap user approval
  assert.equal(isRiskyTerminalCommand('rm -rf dist').risky, true);
  assert.equal(isRiskyTerminalCommand('chmod 777 /data/local').risky, true);
  assert.equal(isRiskyTerminalCommand('pkg uninstall nodejs').risky, true);
  assert.equal(isRiskyTerminalCommand('npm uninstall react').risky, true);
  assert.equal(isRiskyTerminalCommand('mv file.txt /system/bin/').risky, true);

  assert.match(agentPaneSource, /Approve (?:&|&amp;) Run/);
  assert.match(agentPaneSource, /terminalCards/);
  assert.match(agentPaneSource, /Copy/);
  assert.match(studioSource, /runAgentTerminalWithGuard/);
  assert.match(aiProtocolSource, /runCommandWithGuard/);
});

test('5. Split preview, multi-file tabs, 1-tap Undo, drag-and-drop image upload, ECO pause, & auto-fix spoken summary', () => {
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const indexCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');

  assert.match(agentPaneSource, /PreviewPane/);
  assert.match(agentPaneSource, /splitPreview/);
  assert.match(agentPaneSource, /openFilePaths/);
  assert.match(agentPaneSource, /onUndoWorkspace/);
  assert.match(agentPaneSource, /onDrop=/);
  assert.ok(AGENT_MODEL_OPTIONS.length >= 4);

  // Eco mode pauses GPU animations cleanly
  assert.match(indexCss, /\[data-agent-eco="true"\]/);
  assert.match(agentPaneSource, /data-agent-eco=\{ecoMode \? 'true' : 'false'\}/);

  // Auto bug fix speaks 1 short sentence explaining the fix and asks "What should I do next?"
  assert.match(studioSource, /announceAutoFixComplete/);
  assert.match(studioSource, /What should I do next\?/);
});

test('6. Scope & Brand check: DARK MASK AI kept, no third-party branding, untouched screens preserved', () => {
  const agentPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentPane.tsx'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const homeSource = fs.readFileSync(path.resolve('src/mobile/NeuralHudHome.tsx'), 'utf8');
  const settingsSource = fs.readFileSync(path.resolve('src/mobile/MobileSettingsPanel.tsx'), 'utf8');

  // Keep DARK MASK AI branding and avoid video third-party name
  assert.ok(!/byrax/i.test(agentPaneSource), 'Must not copy third-party branding from video');
  assert.ok(!/byrax/i.test(studioSource), 'Must not copy third-party branding from video');
  assert.match(studioSource, /DARK MASK AI/);

  // Untouched areas intact
  assert.ok(!homeSource.includes('AGENT_PIPELINE_STEPS'));
  assert.ok(!settingsSource.includes('terminalCards'));
  for (const label of ["'AI Agent'", "'Code'", "'Preview'", "'Terminal'", "'Files'"]) {
    assert.ok(studioSource.includes(label), `Studio tab ${label} must remain intact`);
  }
});
