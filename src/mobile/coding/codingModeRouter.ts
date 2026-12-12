import type {
  DiffHunkLine,
  PendingDiffItem,
  PendingDiffProposal,
  ProposedFilePatch,
  StudioProject,
} from './types';

export interface CodingModeToggleMatch {
  matched: boolean;
  enabled: boolean;
  confirmationText: string;
  followUpPrompt?: string;
}

/**
 * Recognizes instant voice or typed mode switches:
 * - "coding mode on" / "enable coding mode" / "open coding" / "studio kholo" / "coding kholo"
 * - "coding mode off" / "exit coding mode" / "close studio" / "back to chat mode"
 */
export function detectCodingModeToggle(rawText: string): CodingModeToggleMatch | null {
  const clean = String(rawText || '')
    .trim()
    .toLowerCase()
    .replace(/^(?:hey\s+|hi\s+)?(?:dark\s*mask(?:\s*ai)?|myraa)[,\s]+/i, '')
    .replace(/\b(?:please|plz|pls|bhai|yaar|zara)\b/gi, ' ')
    .replace(/[.,!?।]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length > 90) return null;

  const enableRe =
    /^(?:turn\s+on\s+coding\s+mode|coding\s+mode\s+(?:on|enable|enabled|start|active|chalu(?:\s+karo|\s+kar\s+do|\s+kardo)?)|(?:enable|activate|start|switch\s+to|enter|open|launch)\s+(?:the\s+)?coding(?:\s+mode|\s+studio|\s+screen)?|(?:open|launch|go\s+to)\s+(?:the\s+)?(?:coding\s+)?studio|(?:coding|coding\s+mode|studio|coding\s+studio|coding\s+screen)\s+(?:kholo|khol\s+do|khole|chalu\s+karo|chalu\s+kardo|shuru\s+karo|on\s+karo|on\s+kar\s+do|open\s+karo)|coding\s+mode)$/i;
  if (enableRe.test(clean)) {
    return {
      matched: true,
      enabled: true,
      confirmationText: 'Coding mode on — Coding Studio opened.',
    };
  }

  const disableRe =
    /^(?:turn\s+off\s+coding\s+mode|coding\s+mode\s+(?:off|disable|disabled|stop|band(?:\s+karo|\s+kar\s+do|\s+kardo)?)|(?:disable|deactivate|exit|leave|close|stop)\s+(?:the\s+)?(?:coding\s+mode|coding\s+studio|studio)|(?:switch\s+to|back\s+to|enable)\s+chat\s+mode|chat\s+mode\s+on|(?:coding|coding\s+mode|studio|coding\s+studio)\s+(?:band\s+karo|band\s+kardo|close\s+karo|off\s+karo))$/i;
  if (disableRe.test(clean)) {
    return {
      matched: true,
      enabled: false,
      confirmationText: 'Coding mode off — back to chat.',
    };
  }

  return null;
}

/**
 * Extracts either a pure mode toggle or a compound handoff like:
 * "coding mode on and build a portfolio website" or "studio kholo aur calculator banao".
 */
export function extractCodingStudioIntent(rawText: string): CodingModeToggleMatch | null {
  const direct = detectCodingModeToggle(rawText);
  if (direct) return direct;

  const normalized = String(rawText || '')
    .trim()
    .replace(/^(?:hey\s+|hi\s+)?(?:dark\s*mask(?:\s*ai)?|myraa)[,\s]+/i, '')
    .trim();
  if (!normalized) return null;

  const compoundEnable =
    /^(?:turn\s+on\s+coding\s+mode|coding\s+mode\s+(?:on|enable|start|chalu(?:\s+karo)?)|(?:open|launch|start|switch\s+to|enter)\s+(?:the\s+)?coding(?:\s+mode|\s+studio|\s+screen)?|(?:open|launch)\s+(?:the\s+)?studio|(?:coding|studio|coding\s+studio)\s+(?:kholo|khol\s+do|on\s+karo|chalu\s+karo))\s*(?:[,:;-]|\band\b|\baur\b|\bto\b|\bthen\b)\s*(.+)$/i.exec(
      normalized,
    );
  if (compoundEnable && compoundEnable[1].trim().length >= 3) {
    return {
      matched: true,
      enabled: true,
      confirmationText: 'Coding mode on — building in Coding Studio.',
      followUpPrompt: compoundEnable[1].trim(),
    };
  }

  return null;
}

export interface CodingIntentClassification {
  isCodingTask: boolean;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

/**
 * Backup intent classifier when Coding mode is OFF.
 * Routes clear software engineering requests ("build a portfolio website",
 * "fix the login validation bug", "add a dark mode toggle", "write a python API")
 * directly to the Coding Studio agent.
 */
export function classifyCodingIntent(rawText: string): CodingIntentClassification {
  const text = String(rawText || '').trim();
  if (!text) {
    return { isCodingTask: false, confidence: 'low', reason: 'empty' };
  }
  const lower = text.toLowerCase();

  // Exclude clear non-coding conversational or assistant hardware requests
  if (
    /^(?:hi|hello|hey|namaste|salam|assalamualaikum|kaise ho|kya haal|who made you|who created you|tumhe kisne banaya|good morning|good night|thank you|thanks|ok|okay|haan|acha|hmm)\b/i.test(
      lower,
    ) &&
    text.split(/\s+/).length <= 5
  ) {
    return { isCodingTask: false, confidence: 'low', reason: 'greeting' };
  }

  if (
    /\b(?:youtube|whatsapp|namaz|prayer|azan|alarm|battery|volume|weather|news|time|date|joke|story|shayari)\b/i.test(
      lower,
    ) &&
    !/\b(?:code|website|site|app|dashboard|api|clone|html|css|script|function|bug|game|program|software)\b/i.test(lower)
  ) {
    return { isCodingTask: false, confidence: 'low', reason: 'assistant-non-coding' };
  }

  const strongArtifacts =
    /\b(?:website|site|web\s*app|webapp|app|landing\s*page|portfolio|dashboard|pwa|game|api(?:\s*app)?|rest\s*api|frontend|backend|component|function|class|module|database|schema|sql|html|css|javascript|typescript|react|python|kotlin|java|c\+\+|termux|npm|script|program|algo(?:rithm)?|regex|unit\s*test|form\s*validation|navbar|sidebar|modal|login\s*page|signup|todo\s*app|calculator|code|store|shop|ecommerce|e-commerce|catalog|menu|cart|checkout|gallery|invoice|booking|tracker)\b/i;
  const strongVerbs =
    /\b(?:build|create|make|generate|code|write|develop|fix|debug|refactor|add|implement|design|scaffold|optimize|compile|deploy|clone|upgrade|style|animate|test|banao|bana\s*do|bana|likho|likh\s*do|theek\s*karo|thik\s*karo|sudharo|baniye)\b/i;

  const hasArtifact = strongArtifacts.test(lower);
  const hasVerb = strongVerbs.test(lower);

  if (hasArtifact && hasVerb) {
    return {
      isCodingTask: true,
      confidence: 'high',
      reason: 'Matched engineering action + software artifact',
    };
  }

  if (
    /\b(?:fix\s+(?:this|the|my)?\s*(?:bug|error|crash|syntax|issue|code)|write\s+code|make\s+(?:me\s+)?a\s+(?:site|website|page|app|tool|game|store|shop)|build\s+(?:a|an|my)\s+[a-z0-9\s-]{2,36}|(?:ek\s+)?(?:website|app|game|calculator|store|shop)\s+(?:banao|bana\s*do))\b/i.test(
      lower,
    )
  ) {
    return {
      isCodingTask: true,
      confidence: 'medium',
      reason: 'Matched software build/fix phrase',
    };
  }

  return { isCodingTask: false, confidence: 'low', reason: 'general-chat' };
}

/**
 * Detects underspecified requests sitting on the fence between casual chat and coding,
 * returning one crisp clarifying question in plain English.
 */
export function detectAmbiguousCodingIntent(rawText: string): string | null {
  const clean = String(rawText || '').trim().toLowerCase();
  if (!clean || clean.split(/\s+/).length > 8) return null;
  if (classifyCodingIntent(clean).isCodingTask) return null;

  if (/^(?:help\s+(?:me\s+)?with\s+(?:a\s+|my\s+)?(?:store|shop|site|app|project|page)|make\s+something\s+cool|build\s+something|i\s+need\s+a\s+website\s+maybe)$/i.test(clean)) {
    return 'Should I open Coding Studio and build this as a web project for you?';
  }
  return null;
}

/** Concise one-line spoken confirmation when voice/Live Call hands off to AI Agent. */
export function buildConciseVoiceStartReply(rawPrompt: string): string {
  const clean = String(rawPrompt || '').trim();
  const lower = clean.toLowerCase();
  if (/\bgrocery\b/i.test(lower)) return 'Starting your grocery store site in AI Agent.';
  if (/\bfix|debug|bug|error\b/i.test(lower)) return 'Opening AI Agent to fix that code.';
  if (/\bphoto|image|picture\b/i.test(lower)) return 'Opening AI Agent to add the photos.';
  if (/\bcart|checkout\b/i.test(lower)) return 'Adding that feature in AI Agent.';
  return 'Opening AI Agent and building that now.';
}

/** Detect voice cancellation phrases such as "stop", "cancel", "ruk jao", "bas". */
export function sanitizeVoiceControlCommand(rawTranscript: string): 'stop' | 'undo' | null {
  const clean = String(rawTranscript || '').trim().toLowerCase().replace(/[.,!?]+$/g, '');
  if (!clean) return null;
  if (/^(?:stop|stop\s+(?:mic|listening|this|it)(?:\s+now)?|stop\s+now|cancel|abort|ruk\s+jao|roko|band\s+karo)$/i.test(clean)) {
    return 'stop';
  }
  if (/^(?:undo|undo\s+last(?:\s+(?:edit|change))?|revert)$/i.test(clean)) {
    return 'undo';
  }
  return null;
}

/**
 * Compute a concise bounded line-by-line diff hunk summary for UI pre-apply review.
 */
export function computeLineDiff(
  beforeText: string,
  afterText: string,
  maxLines = 48,
): { lines: DiffHunkLine[]; added: number; removed: number } {
  const oldLines = (beforeText || '').split('\n');
  const newLines = (afterText || '').split('\n');
  const lines: DiffHunkLine[] = [];
  let added = 0;
  let removed = 0;

  if (!beforeText && afterText) {
    for (let i = 0; i < newLines.length; i += 1) {
      added += 1;
      if (lines.length < maxLines) {
        lines.push({ type: 'add', text: newLines[i], newLine: i + 1 });
      }
    }
    return { lines, added, removed };
  }

  // Build frequency / match index map to highlight concrete additions & removals cleanly
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);

  let oi = 0;
  let ni = 0;
  while (oi < oldLines.length || ni < newLines.length) {
    const oLine = oi < oldLines.length ? oldLines[oi] : undefined;
    const nLine = ni < newLines.length ? newLines[ni] : undefined;

    if (oLine !== undefined && nLine !== undefined && oLine === nLine) {
      if (lines.length < maxLines && (oi === 0 || (lines[lines.length - 1]?.type ?? 'context') !== 'context')) {
        lines.push({ type: 'context', text: oLine, oldLine: oi + 1, newLine: ni + 1 });
      }
      oi += 1;
      ni += 1;
      continue;
    }

    if (oLine !== undefined && !newSet.has(oLine)) {
      removed += 1;
      if (lines.length < maxLines) {
        lines.push({ type: 'remove', text: oLine, oldLine: oi + 1 });
      }
      oi += 1;
      continue;
    }

    if (nLine !== undefined && !oldSet.has(nLine)) {
      added += 1;
      if (lines.length < maxLines) {
        lines.push({ type: 'add', text: nLine, newLine: ni + 1 });
      }
      ni += 1;
      continue;
    }

    if (oLine !== undefined) {
      removed += 1;
      if (lines.length < maxLines) {
        lines.push({ type: 'remove', text: oLine, oldLine: oi + 1 });
      }
      oi += 1;
    }
    if (nLine !== undefined) {
      added += 1;
      if (lines.length < maxLines) {
        lines.push({ type: 'add', text: nLine, newLine: ni + 1 });
      }
      ni += 1;
    }
  }

  return { lines, added, removed };
}

export function buildPendingDiffProposal(
  project: StudioProject,
  patches: ProposedFilePatch[],
  deletes: string[],
  renames: Array<{ from: string; to: string }>,
  installs: Array<{ manager: 'npm' | 'pip'; pkg: string }>,
  sourceSummary: string,
  replyText: string,
): PendingDiffProposal {
  const existingMap = new Map(
    project.nodes.filter((n) => n.kind === 'file').map((n) => [n.path, n.content || '']),
  );
  const items: PendingDiffItem[] = patches.map((patch) => {
    const before = existingMap.get(patch.path);
    const isNew = before === undefined;
    const diff = computeLineDiff(before || '', patch.content || '');
    return {
      path: patch.path,
      language: patch.language,
      action: isNew ? 'create' : 'modify',
      beforeContent: before || '',
      afterContent: patch.content || '',
      addedLines: diff.added,
      removedLines: diff.removed,
      diffLines: diff.lines,
    };
  });

  return {
    id: `diff_${Date.now().toString(36)}`,
    projectId: project.id,
    summary: sourceSummary || `Review changes across ${items.length} file(s)`,
    items,
    deletes,
    renames,
    installs,
    rawReplyText: replyText,
  };
}

/**
 * Determines whether a prompt genuinely requires searching the web or external documentation
 * rather than simple local UI/code tweaks like "make the button bigger".
 */
export function needsWebOrDocSearch(rawPrompt: string): boolean {
  const clean = String(rawPrompt || '').trim();
  if (!clean || clean.length < 6) return false;
  const lower = clean.toLowerCase();

  // Explicit web/doc/library/API/URL signals
  if (/https?:\/\//i.test(clean)) return true;
  if (
    /\b(?:docs?|documentation|reference|sdk|api|endpoint|webhook|oauth|stripe|firebase|supabase|weather|maps|youtube|github|npm\s+package|pip\s+package|library|framework|latest\s+version|search\s+web|look\s+up|fetch\s+from)\b/i.test(
      lower,
    )
  ) {
    return true;
  }
  return false;
}

export interface RiskyCommandAssessment {
  risky: boolean;
  reason: string;
}

/**
 * Evaluates whether a terminal command deletes files, alters system state/permissions,
 * uninstalls packages, or touches paths outside the active workspace.
 */
export function isRiskyTerminalCommand(rawCommand: string): RiskyCommandAssessment {
  const cmd = String(rawCommand || '').trim();
  if (!cmd) return { risky: false, reason: '' };
  const lower = cmd.toLowerCase();

  if (/(?:^|\s|;|&|\|)(?:rm|rmdir|unlink|shred|del|erase)\b/i.test(lower)) {
    return { risky: true, reason: 'Deletes files or directories from storage' };
  }
  if (/(?:^|\s|;|&|\|)(?:chmod|chown|chgrp|mkfs|dd|fdisk|parted|format|mount|umount|reboot|shutdown|poweroff|halt|su|sudo)\b/i.test(lower)) {
    return { risky: true, reason: 'Modifies system permissions, mounts, or privileged device state' };
  }
  if (/(?:^|\s|;|&|\|)(?:pkg\s+(?:remove|uninstall|purge)|apt(?:-get)?\s+(?:remove|purge)|pip3?\s+uninstall|npm\s+(?:uninstall|rm)|kill(?:all)?|pkill)\b/i.test(lower)) {
    return { risky: true, reason: 'Uninstalls packages or terminates running processes' };
  }
  if (/(?:^|\s|;|&|\|)(?:am\s+force-stop|pm\s+(?:uninstall|disable|clear))\b/i.test(lower)) {
    return { risky: true, reason: 'Modifies or stops installed Android packages' };
  }
  if (/(?:^|\s|;|&|\|)mv\s+[^\n]*(?:\s+\/|\.\.\/\.\.)/i.test(lower) || />\s*\/(?:etc|system|data|usr|bin)\b/i.test(lower)) {
    return { risky: true, reason: 'Writes or moves files outside the project workspace' };
  }
  return { risky: false, reason: '' };
}

/**
 * Computes how many characters to advance for the current animation frame while keeping
 * live typing speed cleanly between 60 and 200 chars/sec (fast-jumps in Eco mode).
 */
export function computeAdaptiveTypingChars(
  remainingChars: number,
  dtSec: number,
  ecoMode: boolean,
): number {
  if (remainingChars <= 0) return 0;
  if (ecoMode) {
    return Math.min(remainingChars, Math.max(48, Math.ceil(remainingChars / 2)));
  }
  const clampedDt = Math.min(0.08, Math.max(0.008, dtSec));
  const targetCps =
    remainingChars > 800
      ? 200
      : remainingChars > 140
        ? Math.round(75 + ((remainingChars - 140) / 660) * 125)
        : 72;
  return Math.min(remainingChars, Math.max(1, targetCps * clampedDt));
}

