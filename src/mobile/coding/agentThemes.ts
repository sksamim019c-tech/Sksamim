import type { AgentThemeId } from './types';

export interface AgentThemeSpec {
  id: AgentThemeId;
  label: string;
  shortLabel: string;
  isDark: boolean;
  swatchHex: string;
  accentHex: string;
  secondaryHex: string;
  bgSurface: string;
  bgHeader: string;
  bgCode: string;
  borderClass: string;
  textPrimary: string;
  textMuted: string;
  accentText: string;
  chipActiveClass: string;
  cursorColor: string;
  scanLineRgba: string;
  newLineBg: string;
  diffAddBg: string;
  diffRemoveBg: string;
  glowShadow: string;
  orbGradient: string;
  bgHex: string;
  headerHex: string;
  codeBgHex: string;
  borderHex: string;
  textHex: string;
  mutedHex: string;
}

export const AGENT_THEMES: AgentThemeSpec[] = [
  {
    id: 'neon-cyan',
    label: 'Neon Cyan',
    shortLabel: 'Cyan',
    isDark: true,
    swatchHex: '#22d3ee',
    accentHex: '#22d3ee',
    secondaryHex: '#38bdf8',
    bgSurface: 'bg-[#050811]',
    bgHeader: 'bg-[#070d1a]/95',
    bgCode: 'bg-[#04070f]',
    borderClass: 'border-cyan-500/25',
    textPrimary: 'text-slate-100',
    textMuted: 'text-slate-400',
    accentText: 'text-cyan-300',
    chipActiveClass: 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200',
    cursorColor: 'bg-cyan-400',
    scanLineRgba: 'rgba(34, 211, 238, 0.14)',
    newLineBg: 'bg-emerald-500/22',
    diffAddBg: 'bg-emerald-500/18 border-l-2 border-emerald-400',
    diffRemoveBg: 'bg-rose-500/18 border-l-2 border-rose-400',
    glowShadow: '0 0 22px rgba(34, 211, 238, 0.34)',
    orbGradient: 'from-cyan-400 via-sky-500 to-blue-600',
    bgHex: '#050811',
    headerHex: 'rgba(7, 13, 26, 0.95)',
    codeBgHex: '#04070f',
    borderHex: 'rgba(34, 211, 238, 0.25)',
    textHex: '#f1f5f9',
    mutedHex: '#94a3b8',
  },
  {
    id: 'matrix-green',
    label: 'Matrix Green',
    shortLabel: 'Matrix',
    isDark: true,
    swatchHex: '#22c55e',
    accentHex: '#22c55e',
    secondaryHex: '#4ade80',
    bgSurface: 'bg-[#020804]',
    bgHeader: 'bg-[#041108]/95',
    bgCode: 'bg-[#020703]',
    borderClass: 'border-emerald-500/28',
    textPrimary: 'text-emerald-50',
    textMuted: 'text-emerald-300/65',
    accentText: 'text-emerald-300',
    chipActiveClass: 'border-emerald-400/65 bg-emerald-500/20 text-emerald-200',
    cursorColor: 'bg-emerald-400',
    scanLineRgba: 'rgba(34, 197, 94, 0.16)',
    newLineBg: 'bg-emerald-400/25',
    diffAddBg: 'bg-emerald-500/20 border-l-2 border-emerald-400',
    diffRemoveBg: 'bg-rose-500/18 border-l-2 border-rose-400',
    glowShadow: '0 0 22px rgba(34, 197, 94, 0.34)',
    orbGradient: 'from-emerald-400 via-green-500 to-teal-600',
    bgHex: '#020804',
    headerHex: 'rgba(4, 17, 8, 0.95)',
    codeBgHex: '#020703',
    borderHex: 'rgba(34, 197, 94, 0.28)',
    textHex: '#ecfdf5',
    mutedHex: 'rgba(110, 231, 183, 0.7)',
  },
  {
    id: 'crimson-red',
    label: 'Crimson Red',
    shortLabel: 'Crimson',
    isDark: true,
    swatchHex: '#f43f5e',
    accentHex: '#f43f5e',
    secondaryHex: '#fb7185',
    bgSurface: 'bg-[#0b0406]',
    bgHeader: 'bg-[#14070b]/95',
    bgCode: 'bg-[#080204]',
    borderClass: 'border-rose-500/28',
    textPrimary: 'text-rose-50',
    textMuted: 'text-rose-200/60',
    accentText: 'text-rose-300',
    chipActiveClass: 'border-rose-400/65 bg-rose-500/20 text-rose-200',
    cursorColor: 'bg-rose-400',
    scanLineRgba: 'rgba(244, 63, 94, 0.15)',
    newLineBg: 'bg-emerald-500/22',
    diffAddBg: 'bg-emerald-500/18 border-l-2 border-emerald-400',
    diffRemoveBg: 'bg-rose-500/22 border-l-2 border-rose-400',
    glowShadow: '0 0 22px rgba(244, 63, 94, 0.35)',
    orbGradient: 'from-rose-400 via-red-500 to-orange-600',
    bgHex: '#0b0406',
    headerHex: 'rgba(20, 7, 11, 0.95)',
    codeBgHex: '#080204',
    borderHex: 'rgba(244, 63, 94, 0.28)',
    textHex: '#fff1f2',
    mutedHex: 'rgba(254, 205, 211, 0.65)',
  },
  {
    id: 'violet-pulse',
    label: 'Violet Pulse',
    shortLabel: 'Violet',
    isDark: true,
    swatchHex: '#a855f7',
    accentHex: '#a855f7',
    secondaryHex: '#c084fc',
    bgSurface: 'bg-[#07040f]',
    bgHeader: 'bg-[#0f0820]/95',
    bgCode: 'bg-[#05030b]',
    borderClass: 'border-purple-500/28',
    textPrimary: 'text-purple-50',
    textMuted: 'text-purple-200/65',
    accentText: 'text-purple-300',
    chipActiveClass: 'border-purple-400/65 bg-purple-500/20 text-purple-200',
    cursorColor: 'bg-purple-400',
    scanLineRgba: 'rgba(168, 85, 247, 0.15)',
    newLineBg: 'bg-emerald-500/22',
    diffAddBg: 'bg-emerald-500/18 border-l-2 border-emerald-400',
    diffRemoveBg: 'bg-rose-500/18 border-l-2 border-rose-400',
    glowShadow: '0 0 22px rgba(168, 85, 247, 0.35)',
    orbGradient: 'from-fuchsia-400 via-purple-500 to-indigo-600',
    bgHex: '#07040f',
    headerHex: 'rgba(15, 8, 32, 0.95)',
    codeBgHex: '#05030b',
    borderHex: 'rgba(168, 85, 247, 0.28)',
    textHex: '#faf5ff',
    mutedHex: 'rgba(233, 213, 255, 0.68)',
  },
  {
    id: 'gold-black',
    label: 'Gold and Black',
    shortLabel: 'Gold',
    isDark: true,
    swatchHex: '#f59e0b',
    accentHex: '#f59e0b',
    secondaryHex: '#fbbf24',
    bgSurface: 'bg-[#070602]',
    bgHeader: 'bg-[#120e04]/95',
    bgCode: 'bg-[#050401]',
    borderClass: 'border-amber-500/30',
    textPrimary: 'text-amber-50',
    textMuted: 'text-amber-200/65',
    accentText: 'text-amber-300',
    chipActiveClass: 'border-amber-400/65 bg-amber-500/20 text-amber-200',
    cursorColor: 'bg-amber-400',
    scanLineRgba: 'rgba(245, 158, 11, 0.15)',
    newLineBg: 'bg-emerald-500/22',
    diffAddBg: 'bg-emerald-500/18 border-l-2 border-emerald-400',
    diffRemoveBg: 'bg-rose-500/18 border-l-2 border-rose-400',
    glowShadow: '0 0 22px rgba(245, 158, 11, 0.34)',
    orbGradient: 'from-amber-300 via-yellow-500 to-orange-600',
    bgHex: '#070602',
    headerHex: 'rgba(18, 14, 4, 0.95)',
    codeBgHex: '#050401',
    borderHex: 'rgba(245, 158, 11, 0.3)',
    textHex: '#fffbeb',
    mutedHex: 'rgba(253, 230, 138, 0.68)',
  },
  {
    id: 'ice-blue',
    label: 'Ice Blue',
    shortLabel: 'Ice',
    isDark: true,
    swatchHex: '#60a5fa',
    accentHex: '#60a5fa',
    secondaryHex: '#93c5fd',
    bgSurface: 'bg-[#040a14]',
    bgHeader: 'bg-[#081326]/95',
    bgCode: 'bg-[#030710]',
    borderClass: 'border-blue-400/28',
    textPrimary: 'text-sky-50',
    textMuted: 'text-sky-200/65',
    accentText: 'text-blue-300',
    chipActiveClass: 'border-blue-400/65 bg-blue-500/20 text-blue-200',
    cursorColor: 'bg-blue-400',
    scanLineRgba: 'rgba(96, 165, 250, 0.16)',
    newLineBg: 'bg-emerald-500/22',
    diffAddBg: 'bg-emerald-500/18 border-l-2 border-emerald-400',
    diffRemoveBg: 'bg-rose-500/18 border-l-2 border-rose-400',
    glowShadow: '0 0 22px rgba(96, 165, 250, 0.34)',
    orbGradient: 'from-sky-300 via-blue-500 to-indigo-600',
    bgHex: '#040a14',
    headerHex: 'rgba(8, 19, 38, 0.95)',
    codeBgHex: '#030710',
    borderHex: 'rgba(96, 165, 250, 0.28)',
    textHex: '#f0f9ff',
    mutedHex: 'rgba(186, 230, 253, 0.68)',
  },
  {
    id: 'light',
    label: 'Light',
    shortLabel: 'Light',
    isDark: false,
    swatchHex: '#0284c7',
    accentHex: '#0284c7',
    secondaryHex: '#0ea5e9',
    bgSurface: 'bg-slate-50',
    bgHeader: 'bg-white/95',
    bgCode: 'bg-white',
    borderClass: 'border-slate-200',
    textPrimary: 'text-slate-900',
    textMuted: 'text-slate-500',
    accentText: 'text-sky-700',
    chipActiveClass: 'border-sky-500/55 bg-sky-500/12 text-sky-800',
    cursorColor: 'bg-sky-600',
    scanLineRgba: 'rgba(2, 132, 199, 0.10)',
    newLineBg: 'bg-emerald-500/16',
    diffAddBg: 'bg-emerald-500/12 border-l-2 border-emerald-600',
    diffRemoveBg: 'bg-rose-500/12 border-l-2 border-rose-600',
    glowShadow: '0 0 18px rgba(2, 132, 199, 0.20)',
    orbGradient: 'from-sky-400 via-blue-500 to-cyan-500',
    bgHex: '#f8fafc',
    headerHex: 'rgba(255, 255, 255, 0.95)',
    codeBgHex: '#ffffff',
    borderHex: '#e2e8f0',
    textHex: '#0f172a',
    mutedHex: '#64748b',
  },
];

export function getAgentTheme(id?: AgentThemeId | null): AgentThemeSpec {
  return AGENT_THEMES.find((t) => t.id === id) || AGENT_THEMES[0];
}

export function getAgentCssVariables(theme: AgentThemeSpec): Record<string, string> {
  return {
    '--agent-bg': theme.bgHex,
    '--agent-header': theme.headerHex,
    '--agent-code-bg': theme.codeBgHex,
    '--agent-border': theme.borderHex,
    '--agent-text': theme.textHex,
    '--agent-muted': theme.mutedHex,
    '--agent-accent': theme.accentHex,
    '--agent-cursor': theme.accentHex,
    '--agent-orb': theme.swatchHex,
  };
}

const AGENT_THEME_STORAGE_KEY = 'darkmask.agent.theme.v1';

export function loadSavedAgentThemeId(): AgentThemeId {
  if (typeof window === 'undefined') return 'neon-cyan';
  try {
    const raw = window.localStorage.getItem(AGENT_THEME_STORAGE_KEY);
    if (raw && AGENT_THEMES.some((t) => t.id === raw)) {
      return raw as AgentThemeId;
    }
  } catch {
    /* ignore storage failures */
  }
  return 'neon-cyan';
}

export function saveAgentThemeId(id: AgentThemeId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AGENT_THEME_STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
}

/**
 * Matches direct voice or typed theme commands such as:
 * "theme red", "make it gold", "switch theme to matrix green", "light theme", "ice blue".
 * Avoids hijacking prompts that ask to style the *built website* rather than the Agent UI unless phrased as a direct theme command.
 */
export function parseAgentThemeCommand(rawText: string): AgentThemeSpec | null {
  const clean = String(rawText || '')
    .trim()
    .toLowerCase()
    .replace(/[.,!?]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!clean || clean.length > 64) return null;

  // Reject website/page CSS requests like "make the website background red"
  if (/\b(?:website|site|page|app|button|header|footer|background|card|font|heading|div|html|css)\b/.test(clean)) {
    return null;
  }

  const directTrigger =
    /^(?:(?:agent\s+)?theme|switch\s+(?:agent\s+)?theme(?:\s+to)?|set\s+(?:agent\s+)?theme(?:\s+to)?|change\s+(?:agent\s+)?theme(?:\s+to)?|make\s+(?:it|this|agent)|use(?:\s+the)?)\s+([a-z\s-]+)$|^([a-z\s-]+)\s+theme$/i.exec(
      clean,
    );
  const candidate = (directTrigger?.[1] || directTrigger?.[2] || clean).trim();

  if (/\b(?:red|crimson|ruby)\b/.test(candidate) && (directTrigger || candidate.length <= 16)) {
    return getAgentTheme('crimson-red');
  }
  if (/\b(?:gold|golden|amber|black\s+and\s+gold|gold\s+and\s+black)\b/.test(candidate) && (directTrigger || candidate.length <= 20)) {
    return getAgentTheme('gold-black');
  }
  if (/\b(?:green|matrix|emerald)\b/.test(candidate) && (directTrigger || candidate.length <= 18)) {
    return getAgentTheme('matrix-green');
  }
  if (/\b(?:violet|purple|pulse)\b/.test(candidate) && (directTrigger || candidate.length <= 18)) {
    return getAgentTheme('violet-pulse');
  }
  if (/\b(?:ice|ice\s+blue|blue|frost)\b/.test(candidate) && (directTrigger || candidate.length <= 16)) {
    return getAgentTheme('ice-blue');
  }
  if (/\b(?:cyan|neon|neon\s+cyan|default)\b/.test(candidate) && (directTrigger || candidate.length <= 18)) {
    return getAgentTheme('neon-cyan');
  }
  if (/\b(?:light|day|white)\b/.test(candidate) && (directTrigger || candidate === 'light' || candidate === 'light theme')) {
    return getAgentTheme('light');
  }

  return null;
}

/**
 * Generates 3 smart idle prompt suggestions tailored to the current project template.
 */
export function buildAgentStarterSuggestions(template: string, projectName: string): string[] {
  const lower = `${template} ${projectName}`.toLowerCase();
  if (lower.includes('store') || lower.includes('shop') || lower.includes('ecommerce') || lower.includes('grocery')) {
    return [
      'Build a responsive product store with search, cart drawer & light/dark toggle',
      'Add product photos and a featured seasonal deals banner',
      'Create an interactive checkout form with validation & order receipt',
    ];
  }
  if (lower.includes('portfolio')) {
    return [
      'Build a sleek developer portfolio with project cards & smooth transitions',
      'Add a working contact form with validation and dark/light theme toggle',
      'Create an animated skills & experience timeline section',
    ];
  }
  if (lower.includes('python')) {
    return [
      'Build a clean CLI task manager with JSON save and unit tests',
      'Write a fast data parser script with error handling & tests',
      'Add input validation and run automated unit tests',
    ];
  }
  if (lower.includes('kotlin') || lower.includes('android')) {
    return [
      'Build a clean responsive mobile UI screen with interactive state',
      'Add form validation and loading, empty & error states',
      'Inspect files and fix any layout or syntax issues',
    ];
  }
  return [
    'Build a modern responsive landing page with hero, features & light/dark toggle',
    'Create an interactive dashboard with live charts, filters & tests',
    'Design a store showcase with products catalog, search & responsive cards',
  ];
}
