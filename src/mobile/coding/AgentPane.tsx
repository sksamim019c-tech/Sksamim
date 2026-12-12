import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Columns2,
  Copy,
  Cpu,
  Eye,
  FileCode2,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Palette,
  PhoneCall,
  PhoneOff,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { LiveState } from '../../lib/audio';
import {
  AGENT_THEMES,
  buildAgentStarterSuggestions,
  getAgentCssVariables,
  getAgentTheme,
  type AgentThemeSpec,
} from './agentThemes';
import type { StreamingEditorFile } from './CodeEditorPane';
import { PreviewPane } from './PreviewPane';
import {
  buildSpeakerProfileFromSamples,
  extractSpeakerSample,
  loadOnDeviceSpeakerProfile,
  saveOnDeviceSpeakerProfile,
  setOnlyMyVoiceEnabled,
  setVoiceProfileOnboardingDismissed,
  wasVoiceProfileOnboardingDismissed,
  type OnDeviceSpeakerProfile,
  type SpeakerFeatureSample,
} from './speakerProfile';
import type { StudioApiKeyRequirement } from './studioSecrets';
import type {
  AgentTerminalCardItem,
  AgentThemeId,
  CodingMessage,
  PreviewConsoleLine,
  ReferenceImageItem,
  StudioNode,
  StudioProject,
} from './types';

export interface StudioLinkAttachment {
  id: string;
  url: string;
  mode: 'button' | 'reference';
}

export interface AgentTestRunState {
  status: 'idle' | 'running' | 'failing' | 'fixing' | 'passed';
  detail?: string;
}

export type AgentOrbMode = 'idle' | 'listening' | 'thinking' | 'writing' | 'speaking' | 'done';

export const AGENT_PIPELINE_STEPS = [
  'Searching',
  'Planning',
  'Writing',
  'Running',
  'Fixing',
  'Done',
] as const;

export const AGENT_MODEL_OPTIONS = [
  { id: 'auto', label: 'Auto Flash' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5' },
] as const;

const VIRTUAL_LINE_HEIGHT_PX = 20;
const VIRTUALIZE_THRESHOLD_LINES = 140;
const VIRTUAL_OVERSCAN_LINES = 18;
export const EDITED_LINE_HIGHLIGHT_MS = 2000;

export function isBinaryImageAssetPath(path: string, content?: string): boolean {
  const clean = String(path || '').trim().toLowerCase();
  if (
    /^assets\/.+\.(?:webp|png|jpe?g|gif|ico|bmp|avif)$/i.test(clean) ||
    /\.(?:webp|png|jpe?g|gif|ico|bmp)$/i.test(clean)
  ) {
    return true;
  }
  if (typeof content === 'string' && content.startsWith('data:image/')) {
    return true;
  }
  return false;
}

export function computeLineDiffMarks(
  previousContent: string | undefined,
  currentLines: string[],
): {
  lineMarks: Array<'unchanged' | 'added'>;
  removedCount: number;
  removedPreview: string[];
} {
  if (previousContent === undefined || previousContent === null) {
    return {
      lineMarks: currentLines.map(() => 'unchanged'),
      removedCount: 0,
      removedPreview: [],
    };
  }
  const prevLines = previousContent.split('\n');
  const prevCountMap = new Map<string, number>();
  for (const line of prevLines) {
    const key = line.trim();
    if (!key) continue;
    prevCountMap.set(key, (prevCountMap.get(key) || 0) + 1);
  }
  const remaining = new Map(prevCountMap);
  const lineMarks: Array<'unchanged' | 'added'> = currentLines.map((line) => {
    const key = line.trim();
    if (!key) return 'unchanged';
    const rem = remaining.get(key) || 0;
    if (rem > 0) {
      remaining.set(key, rem - 1);
      return 'unchanged';
    }
    return 'added';
  });

  const currSet = new Set(currentLines.map((l) => l.trim()).filter(Boolean));
  const removedPreview = prevLines
    .filter((l) => l.trim() && !currSet.has(l.trim()))
    .slice(0, 3);
  return {
    lineMarks,
    removedCount: prevLines.filter((l) => l.trim() && !currSet.has(l.trim())).length,
    removedPreview,
  };
}

/**
 * Returns the 1-based line number of the first changed/added line when editing an existing file,
 * so the viewport can jump directly to the edited region instead of blindly scrolling to the bottom.
 */
export function findChangedFocusLine(
  previousContent: string | undefined,
  currentContent: string,
): number | null {
  if (previousContent === undefined || previousContent === null) return null;
  const prevLines = previousContent.split('\n');
  const currLines = String(currentContent || '').split('\n');
  const maxLen = Math.max(prevLines.length, currLines.length);
  for (let i = 0; i < maxLen; i += 1) {
    if ((prevLines[i] ?? '') !== (currLines[i] ?? '')) {
      return Math.min(currLines.length, i + 1);
    }
  }
  return null;
}

export function resolveActivePipelineStep(
  statusLine: string,
  busy: boolean,
  testState?: AgentTestRunState,
  searchingWeb?: boolean,
): (typeof AGENT_PIPELINE_STEPS)[number] {
  const low = `${statusLine} ${testState?.status || ''}`.toLowerCase();
  if (searchingWeb || low.includes('search')) return 'Searching';
  if (low.includes('fixing') || testState?.status === 'fixing') return 'Fixing';
  if (
    low.includes('running') ||
    low.includes('testing') ||
    low.includes('tests') ||
    testState?.status === 'running' ||
    testState?.status === 'failing'
  ) {
    return 'Running';
  }
  if (
    low.includes('writing') ||
    low.includes('image') ||
    low.includes('photo') ||
    low.includes('logo')
  ) {
    return 'Writing';
  }
  if (low.includes('planning') || busy) return 'Planning';
  return 'Done';
}

interface AgentPaneProps {
  project?: StudioProject;
  projectName: string;
  projectTemplate?: string;
  hasActivity: boolean;
  codingMode?: boolean;
  onToggleCodingMode?: (enabled: boolean) => void;
  selectedModel?: string;
  onSelectModel?: (modelId: string) => void;
  searchingWeb?: boolean;
  chatMessages?: CodingMessage[];
  callTranscript?: CodingMessage[];
  terminalCards?: AgentTerminalCardItem[];
  onApproveTerminalCard?: (cardId: string) => void;
  onCancelTerminalCard?: (cardId: string) => void;
  streamingFile: StreamingEditorFile | null;
  activeFile: StudioNode | null;
  openFilePaths?: string[];
  onSelectFileTab?: (path: string) => void;
  previousFileContent?: string;
  streamingCompletedPaths: string[];
  busy: boolean;
  statusLine: string;
  testState?: AgentTestRunState;
  latestUserInstruction: string;
  latestAgentSummary: string;
  canUndo?: boolean;
  undoLabel?: string | null;
  onUndoWorkspace?: () => void;
  previewRefreshNonce?: number;
  onPreviewConsoleEvent?: (entry: PreviewConsoleLine) => void;
  agentThemeId: AgentThemeId;
  ecoMode: boolean;
  voiceListening: boolean;
  voicePartial: string;
  voiceLevel: number;
  voiceSpeaking: boolean;
  callState: LiveState;
  callSeconds: number;
  callMicMuted?: boolean;
  inputAnalyser?: AnalyserNode | null;
  outputAnalyser?: AnalyserNode | null;
  clarificationPrompt: string | null;
  pendingApiKeyRequest: StudioApiKeyRequirement | null;
  referenceImages: ReferenceImageItem[];
  attachedLinks: StudioLinkAttachment[];
  draftText: string | null;
  onConsumeDraftText: () => void;
  onSelectAgentTheme: (themeId: AgentThemeId) => void;
  onToggleEcoMode?: (eco: boolean) => void;
  onOpenFileInCode: (path: string) => void;
  onOpenPreview: () => void;
  onSendInstruction: (prompt: string, source?: 'text' | 'voice') => void;
  onStopGeneration: () => void;
  onAttachPhotos: (files: FileList) => void;
  onRemovePhoto: (id: string) => void;
  onAddLink: (url: string, mode: 'button' | 'reference') => void;
  onRemoveLink: (id: string) => void;
  onToggleMic: () => void;
  onHoldMicStart?: () => void;
  onHoldMicEnd?: () => void;
  onToggleCall: () => void;
  onToggleCallMute?: () => void;
  onStopSpeaking: () => void;
  onDismissClarification: () => void;
  onSubmitApiKey: (service: string, keyValue: string) => Promise<void>;
  onDismissApiKeyRequest: () => void;
  onSpeakerProfileUpdated?: (profile: OnDeviceSpeakerProfile | null) => void;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function extractLatestInstructionFromChat(
  messages: CodingMessage[],
  callTranscript: CodingMessage[],
): string {
  const lastChatUser = [...messages].reverse().find((m) => m.role === 'user');
  const lastCallUser = [...callTranscript].reverse().find((m) => m.role === 'user');
  if (lastCallUser && (!lastChatUser || lastCallUser.at >= lastChatUser.at)) {
    return lastCallUser.text;
  }
  return lastChatUser?.text || '';
}

export function extractConciseAgentSummary(
  messages: CodingMessage[],
  callTranscript: CodingMessage[],
): string {
  const lastModel = [...messages].reverse().find((m) => m.role === 'model');
  const lastCallModel = [...callTranscript].reverse().find((m) => m.role === 'model');
  const candidate =
    lastCallModel && (!lastModel || lastCallModel.at >= lastModel.at)
      ? lastCallModel
      : lastModel;
  if (!candidate?.text) return '';

  const cleaned = candidate.text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(
      /(?:^|\n)\s*(?:FILE|File|Path|DELETE_FILE|RENAME_FILE|INSTALL_PACKAGE|NEED_API_KEY|FETCH_PRODUCT_PHOTOS|RUN_COMMAND)\s*:[^\n]*/g,
      ' ',
    )
    .replace(/[*_`#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return candidate.proposedFiles?.length
      ? `Updated ${candidate.proposedFiles.filter((p) => !isBinaryImageAssetPath(p.path)).map((p) => p.path).slice(0, 3).join(', ') || 'assets'}. Preview is ready.`
      : '';
  }
  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.slice(0, 2).join(' ').slice(0, 220);
}

function sanitizeBubbleDisplayText(raw: string): string {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/(?:^|\n)\s*(?:FILE|File|Path|DELETE_FILE|RENAME_FILE|INSTALL_PACKAGE|NEED_API_KEY|FETCH_PRODUCT_PHOTOS|RUN_COMMAND)\s*:[^\n]*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderSyntaxTokens(line: string, isDark: boolean): React.ReactNode {
  if (!line || line.length > 260) return line;
  const trimmed = line.trim();
  if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('<!--') || trimmed.startsWith('/*')) {
    return <span className={isDark ? 'text-slate-500 italic' : 'text-slate-400 italic'}>{line}</span>;
  }
  const parts = line.split(/(\"(?:[^\"\\]|\\.)*\"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b(?:const|let|var|function|return|import|export|from|async|await|if|else|for|while|class|interface|type|def|try|catch|true|false|null)\b|<\/?[A-Za-z][A-Za-z0-9-]*|>)/g);
  return parts.map((tok, i) => {
    if (!tok) return null;
    if (/^["'`]/.test(tok)) {
      return (
        <span key={i} className={isDark ? 'text-emerald-300' : 'text-emerald-700'}>
          {tok}
        </span>
      );
    }
    if (/^(?:const|let|var|function|return|import|export|from|async|await|if|else|for|while|class|interface|type|def|try|catch|true|false|null)$/.test(tok)) {
      return (
        <span key={i} className={isDark ? 'text-purple-300 font-medium' : 'text-purple-700 font-medium'}>
          {tok}
        </span>
      );
    }
    if (/^<\/?[A-Za-z]|^>$/.test(tok)) {
      return (
        <span key={i} className={isDark ? 'text-sky-300' : 'text-sky-700'}>
          {tok}
        </span>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

/**
 * Dual GPU waveform bars rendered via requestAnimationFrame, automatically paused
 * when document is hidden, ecoMode is active, or reduced motion is preferred.
 */
const DualCallWaveform: React.FC<{
  inputAnalyser?: AnalyserNode | null;
  outputAnalyser?: AnalyserNode | null;
  theme: AgentThemeSpec;
  paused: boolean;
}> = ({ inputAnalyser, outputAnalyser, theme, paused }) => {
  const [levels, setLevels] = useState<{ user: number[]; agent: number[] }>({
    user: [0.2, 0.35, 0.25, 0.3, 0.2],
    agent: [0.2, 0.3, 0.2, 0.3, 0.2],
  });

  useEffect(() => {
    if (paused) return;
    let rafId = 0;
    const inBuf = inputAnalyser ? new Uint8Array(inputAnalyser.frequencyBinCount) : null;
    const outBuf = outputAnalyser ? new Uint8Array(outputAnalyser.frequencyBinCount) : null;
    let tickCount = 0;

    const sampleBars = (analyser: AnalyserNode | null | undefined, buf: Uint8Array | null) => {
      if (!analyser || !buf) return [0.16, 0.22, 0.18, 0.22, 0.16];
      analyser.getByteFrequencyData(buf);
      const bars: number[] = [];
      const stride = Math.max(1, Math.floor(buf.length / 8));
      for (let i = 0; i < 5; i += 1) {
        const val = buf[Math.min(buf.length - 1, i * stride + 1)] || 0;
        bars.push(Math.max(0.16, Math.min(1, val / 170)));
      }
      return bars;
    };

    const loop = () => {
      tickCount += 1;
      if (tickCount % 3 === 0) {
        setLevels({
          user: sampleBars(inputAnalyser, inBuf),
          agent: sampleBars(outputAnalyser, outBuf),
        });
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [inputAnalyser, outputAnalyser, paused]);

  return (
    <div className="flex items-center gap-3 shrink-0" aria-label="Live call audio waveforms">
      <div className="flex items-center gap-1" title="Your voice waveform">
        <span className="text-[9px] font-mono uppercase text-slate-400">You</span>
        <div className="flex h-4 items-center gap-0.5">
          {levels.user.map((v, i) => (
            <span
              key={i}
              style={{ transform: `scaleY(${paused ? 0.25 : v})` }}
              className="cyber-wave-bar h-3.5 w-0.5 rounded-full bg-emerald-400"
            />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1" title="AI Agent voice waveform">
        <span className="text-[9px] font-mono uppercase text-slate-400">AI</span>
        <div className="flex h-4 items-center gap-0.5">
          {levels.agent.map((v, i) => (
            <span
              key={i}
              style={{ transform: `scaleY(${paused ? 0.25 : v})`, backgroundColor: theme.accentHex }}
              className="cyber-wave-bar h-3.5 w-0.5 rounded-full"
            />
          ))}
        </div>
      </div>
    </div>
  );
};

export const AgentPane: React.FC<AgentPaneProps> = ({
  project,
  projectName,
  projectTemplate = 'web-app',
  hasActivity,
  codingMode = true,
  onToggleCodingMode,
  selectedModel = 'auto',
  onSelectModel,
  searchingWeb = false,
  chatMessages = [],
  callTranscript = [],
  terminalCards = [],
  onApproveTerminalCard,
  onCancelTerminalCard,
  streamingFile,
  activeFile,
  openFilePaths = [],
  onSelectFileTab,
  previousFileContent,
  streamingCompletedPaths,
  busy,
  statusLine,
  testState,
  latestUserInstruction,
  latestAgentSummary,
  canUndo = false,
  undoLabel = null,
  onUndoWorkspace,
  previewRefreshNonce = 0,
  onPreviewConsoleEvent,
  agentThemeId,
  ecoMode,
  voiceListening,
  voicePartial,
  voiceLevel,
  voiceSpeaking,
  callState,
  callSeconds,
  callMicMuted = false,
  inputAnalyser,
  outputAnalyser,
  clarificationPrompt,
  pendingApiKeyRequest,
  referenceImages,
  attachedLinks,
  draftText,
  onConsumeDraftText,
  onSelectAgentTheme,
  onToggleEcoMode,
  onOpenFileInCode,
  onOpenPreview,
  onSendInstruction,
  onStopGeneration,
  onAttachPhotos,
  onRemovePhoto,
  onAddLink,
  onRemoveLink,
  onToggleMic,
  onHoldMicStart,
  onHoldMicEnd,
  onToggleCall,
  onToggleCallMute,
  onStopSpeaking,
  onDismissClarification,
  onSubmitApiKey,
  onDismissApiKeyRequest,
  onSpeakerProfileUpdated,
}) => {
  const theme = useMemo(() => getAgentTheme(agentThemeId), [agentThemeId]);

  const [input, setInput] = useState('');
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [linkComposerOpen, setLinkComposerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [splitPreview, setSplitPreview] = useState(false);
  const [editorExpanded, setEditorExpanded] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedCardId, setCopiedCardId] = useState<string | null>(null);
  const [dragOverZone, setDragOverZone] = useState(false);
  const [previewThemeId, setPreviewThemeId] = useState<AgentThemeId | null>(null);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkMode, setLinkMode] = useState<'button' | 'reference'>('button');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [savingApiKey, setSavingApiKey] = useState(false);
  const [autoFollowScroll, setAutoFollowScroll] = useState(true);
  const [scrollTopPx, setScrollTopPx] = useState(0);
  const [viewportHeightPx, setViewportHeightPx] = useState(420);
  const [fileSwitchBanner, setFileSwitchBanner] = useState<string | null>(null);
  const [flashLineStartIdx, setFlashLineStartIdx] = useState<number>(0);
  const [diffHighlightActive, setDiffHighlightActive] = useState(false);
  const [forceShowProfileStep, setForceShowProfileStep] = useState(false);

  // Page Visibility + prefers-reduced-motion pause gates for GPU animations
  const [docHidden, setDocHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  // One-time "Only My Voice" on-device profile calibration inside live call
  const [speakerProfile, setSpeakerProfile] = useState<OnDeviceSpeakerProfile | null>(() =>
    loadOnDeviceSpeakerProfile(),
  );
  const [profileDismissed, setProfileDismissed] = useState<boolean>(() =>
    wasVoiceProfileOnboardingDismissed(),
  );
  const [calibratingVoice, setCalibratingVoice] = useState(false);
  const [calibrationSecondsLeft, setCalibrationSecondsLeft] = useState(10);
  const calibrationSamplesRef = useRef<SpeakerFeatureSample[]>([]);

  const codeViewportRef = useRef<HTMLDivElement | null>(null);
  const chatViewportRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const prevDisplayedPathRef = useRef<string>('');
  const prevTotalLinesRef = useRef<number>(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const diffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHoldingMicRef = useRef(false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (draftText) {
      setInput(draftText);
      onConsumeDraftText();
    }
  }, [draftText, onConsumeDraftText]);

  // Measure viewport height for virtualized 60fps scrolling on long files
  useEffect(() => {
    const el = codeViewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    setViewportHeightPx(el.clientHeight || 420);
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect?.height;
      if (h && h > 0) setViewportHeightPx(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Only show live-written or active code after user has started a build/edit or turned coding mode on;
  // NEVER show stale files when idle, and NEVER display binary image assets in the code canvas.
  const showActiveCode =
    Boolean(streamingFile) ||
    ((codingMode || hasActivity || busy) &&
      Boolean(activeFile) &&
      !isBinaryImageAssetPath(activeFile?.path || '', activeFile?.content));

  const visibleCompletedPaths = useMemo(
    () => streamingCompletedPaths.filter((p) => !isBinaryImageAssetPath(p)),
    [streamingCompletedPaths],
  );

  const multiFileTabs = useMemo(() => {
    const set = new Set<string>();
    if (streamingFile && !isBinaryImageAssetPath(streamingFile.path)) {
      set.add(streamingFile.path);
    }
    for (const p of visibleCompletedPaths) set.add(p);
    for (const p of openFilePaths) {
      if (!isBinaryImageAssetPath(p)) set.add(p);
    }
    if (activeFile && !isBinaryImageAssetPath(activeFile.path, activeFile.content)) {
      set.add(activeFile.path);
    }
    return Array.from(set).slice(0, 8);
  }, [activeFile, openFilePaths, streamingFile, visibleCompletedPaths]);

  const displayedPath = showActiveCode
    ? streamingFile && !isBinaryImageAssetPath(streamingFile.path)
      ? streamingFile.path
      : activeFile && !isBinaryImageAssetPath(activeFile.path, activeFile.content)
        ? activeFile.path
        : ''
    : '';

  const displayedCode = useMemo(() => {
    if (!showActiveCode || !displayedPath) return '';
    if (streamingFile && streamingFile.path === displayedPath) {
      return streamingFile.content;
    }
    if (activeFile?.kind === 'file' && activeFile.path === displayedPath) {
      return activeFile.content || '';
    }
    return '';
  }, [activeFile, displayedPath, showActiveCode, streamingFile]);

  const codeLines = useMemo(() => {
    if (!displayedCode) return [];
    return displayedCode.split('\n');
  }, [displayedCode]);

  const totalLines = codeLines.length;
  const isStreamingCode = Boolean(streamingFile && !isBinaryImageAssetPath(streamingFile.path));

  // Detect file switch transition cleanly
  useEffect(() => {
    if (!displayedPath) {
      prevDisplayedPathRef.current = '';
      return;
    }
    if (prevDisplayedPathRef.current && prevDisplayedPathRef.current !== displayedPath) {
      setFileSwitchBanner(displayedPath);
      const t = setTimeout(() => setFileSwitchBanner(null), 1600);
      prevDisplayedPathRef.current = displayedPath;
      prevTotalLinesRef.current = 0;
      setFlashLineStartIdx(0);
      return () => clearTimeout(t);
    }
    prevDisplayedPathRef.current = displayedPath;
  }, [displayedPath]);

  // Flash newly appended lines green when streaming
  useEffect(() => {
    if (totalLines > prevTotalLinesRef.current && isStreamingCode) {
      setFlashLineStartIdx(Math.max(0, prevTotalLinesRef.current));
    }
    prevTotalLinesRef.current = totalLines;
  }, [isStreamingCode, totalLines]);

  // Diff marks against pre-edit snapshot when available
  const diffInfo = useMemo(
    () => computeLineDiffMarks(previousFileContent, codeLines),
    [codeLines, previousFileContent],
  );
  const focusLineNumber = useMemo(
    () => findChangedFocusLine(previousFileContent, displayedCode),
    [displayedCode, previousFileContent],
  );
  const addedLineCount = useMemo(
    () => diffInfo.lineMarks.filter((m) => m === 'added').length,
    [diffInfo.lineMarks],
  );
  const isSmallTargetedEdit = Boolean(
    previousFileContent &&
      focusLineNumber !== null &&
      codeLines.length > 24 &&
      addedLineCount > 0 &&
      addedLineCount <= Math.max(12, Math.floor(codeLines.length * 0.35)),
  );

  // Trigger a clean 2-second highlight pulse on modified/added lines after edits finish
  useEffect(() => {
    if (diffTimerRef.current) {
      clearTimeout(diffTimerRef.current);
      diffTimerRef.current = null;
    }
    if (!isStreamingCode && addedLineCount > 0 && previousFileContent) {
      setDiffHighlightActive(true);
      diffTimerRef.current = setTimeout(() => {
        setDiffHighlightActive(false);
        diffTimerRef.current = null;
      }, EDITED_LINE_HIGHLIGHT_MS);
    } else if (!previousFileContent) {
      setDiffHighlightActive(false);
    }
    return () => {
      if (diffTimerRef.current) {
        clearTimeout(diffTimerRef.current);
        diffTimerRef.current = null;
      }
    };
  }, [addedLineCount, displayedCode, isStreamingCode, previousFileContent]);

  // Smart auto-follow scroll: track active writing tail or jump straight to targeted edit line
  useEffect(() => {
    const el = codeViewportRef.current;
    if (!el || !autoFollowScroll || !showActiveCode) return;
    if (isSmallTargetedEdit && focusLineNumber && !isStreamingCode) {
      const targetTop = Math.max(0, (focusLineNumber - 4) * VIRTUAL_LINE_HEIGHT_PX);
      el.scrollTop = targetTop;
      setScrollTopPx(el.scrollTop);
    } else {
      el.scrollTop = el.scrollHeight;
      setScrollTopPx(el.scrollTop);
    }
  }, [
    totalLines,
    displayedPath,
    autoFollowScroll,
    showActiveCode,
    isSmallTargetedEdit,
    focusLineNumber,
    isStreamingCode,
  ]);

  // Keep chat stream scrolled to latest message / terminal card
  useEffect(() => {
    const el = chatViewportRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [chatMessages.length, callTranscript.length, terminalCards.length, searchingWeb]);

  const handleCodeScroll = () => {
    const el = codeViewportRef.current;
    if (!el) return;
    setScrollTopPx(el.scrollTop);
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoFollowScroll(distanceFromBottom < 48);
  };

  // Virtual window computation when totalLines exceeds threshold
  const useVirtual = totalLines > VIRTUALIZE_THRESHOLD_LINES;
  const startIdx = useVirtual
    ? Math.max(0, Math.floor(scrollTopPx / VIRTUAL_LINE_HEIGHT_PX) - VIRTUAL_OVERSCAN_LINES)
    : 0;
  const endIdx = useVirtual
    ? Math.min(
        totalLines,
        Math.ceil((scrollTopPx + viewportHeightPx) / VIRTUAL_LINE_HEIGHT_PX) + VIRTUAL_OVERSCAN_LINES,
      )
    : totalLines;
  const topSpacerPx = useVirtual ? startIdx * VIRTUAL_LINE_HEIGHT_PX : 0;
  const bottomSpacerPx = useVirtual
    ? Math.max(0, (totalLines - endIdx) * VIRTUAL_LINE_HEIGHT_PX)
    : 0;
  const visibleSlice = useVirtual ? codeLines.slice(startIdx, endIdx) : codeLines;

  // One-time ~10s Voice Profile calibration inside live call
  useEffect(() => {
    if (!calibratingVoice) return;
    if (callState === 'disconnected') {
      setCalibratingVoice(false);
      return;
    }
    calibrationSamplesRef.current = [];
    setCalibrationSecondsLeft(10);
    const startAt = Date.now();
    const totalMs = 10_000;

    const samplerId = setInterval(() => {
      const elapsed = Date.now() - startAt;
      const left = Math.max(0, Math.ceil((totalMs - elapsed) / 1000));
      setCalibrationSecondsLeft(left);

      if (inputAnalyser) {
        const floatTime = new Float32Array(inputAnalyser.fftSize);
        if (typeof inputAnalyser.getFloatTimeDomainData === 'function') {
          inputAnalyser.getFloatTimeDomainData(floatTime);
        } else {
          const byteTime = new Uint8Array(inputAnalyser.fftSize);
          inputAnalyser.getByteTimeDomainData(byteTime);
          for (let i = 0; i < byteTime.length; i += 1) {
            floatTime[i] = (byteTime[i] - 128) / 128;
          }
        }
        const freq = new Uint8Array(inputAnalyser.frequencyBinCount);
        inputAnalyser.getByteFrequencyData(freq);
        const sample = extractSpeakerSample(floatTime, freq, 16000);
        if (sample) calibrationSamplesRef.current.push(sample);
      }

      if (elapsed >= totalMs) {
        clearInterval(samplerId);
        const built = buildSpeakerProfileFromSamples(calibrationSamplesRef.current);
        if (built) {
          saveOnDeviceSpeakerProfile(built);
          setOnlyMyVoiceEnabled(true);
          setSpeakerProfile(built);
          onSpeakerProfileUpdated?.(built);
        }
        setCalibratingVoice(false);
      }
    }, 180);

    return () => clearInterval(samplerId);
  }, [calibratingVoice, callState, inputAnalyser, onSpeakerProfileUpdated]);

  const orbMode: AgentOrbMode =
    voiceListening || callState === 'listening'
      ? isStreamingCode
        ? 'writing'
        : 'listening'
      : isStreamingCode
        ? 'writing'
        : voiceSpeaking || callState === 'speaking'
          ? 'speaking'
          : busy || searchingWeb
            ? 'thinking'
            : statusLine === 'Done' && hasActivity
              ? 'done'
              : 'idle';

  const orbStateLabel =
    orbMode === 'listening'
      ? 'LISTENING'
      : orbMode === 'writing'
        ? 'WRITING'
        : orbMode === 'speaking'
          ? 'SPEAKING'
          : orbMode === 'thinking'
            ? 'PROCESSING'
            : 'READY';

  const animationsPaused = docHidden || ecoMode || prefersReducedMotion;
  const activeStep = resolveActivePipelineStep(statusLine, busy, testState, searchingWeb);
  const effectiveStatus = searchingWeb
    ? 'Searching'
    : voiceListening
      ? 'Listening'
      : testState?.status === 'failing'
        ? 'Tests failed'
        : testState?.status === 'fixing'
          ? 'Fixing'
          : testState?.status === 'passed' && !busy
            ? 'Tests passed'
            : busy
              ? statusLine || 'Planning'
              : hasActivity
                ? statusLine || 'Done'
                : 'Ready';

  const activeModelLabel = useMemo(() => {
    const found = AGENT_MODEL_OPTIONS.find((m) => m.id === selectedModel);
    if (found) return found.label;
    return selectedModel ? selectedModel.slice(0, 14) : 'Auto Flash';
  }, [selectedModel]);

  const starterSuggestions = useMemo(
    () => buildAgentStarterSuggestions(projectTemplate, projectName),
    [projectName, projectTemplate],
  );

  // Merge conversation stream for normal chat mode (deduping voice chunks synced to activeChat)
  const displayChatStream = useMemo(() => {
    const base = chatMessages.filter((m) => m.role !== 'system');
    if (base.length > 0) return base.slice(-24);
    return callTranscript.filter((m) => m.role !== 'system').slice(-24);
  }, [callTranscript, chatMessages]);

  const liveTranscriptText = useMemo(() => {
    if (voicePartial.trim()) return voicePartial.trim();
    const lastVoice = [...callTranscript].reverse().find((m) => m.role === 'user');
    if (callState !== 'disconnected' && lastVoice?.text) return lastVoice.text;
    return latestUserInstruction || '';
  }, [callState, callTranscript, latestUserInstruction, voicePartial]);

  const handleCopyText = async (text: string, cardId?: string) => {
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      /* clipboard fallback ignored */
    }
    if (cardId) {
      setCopiedCardId(cardId);
      setTimeout(() => setCopiedCardId((cur) => (cur === cardId ? null : cur)), 1500);
    } else {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    }
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = input.trim();
    if (!clean && referenceImages.length === 0 && attachedLinks.length === 0) return;
    const linkDirectives = attachedLinks
      .map((l) =>
        l.mode === 'button'
          ? `Wire link as real interactive button/CTA: ${l.url}`
          : `Use link as design inspiration only (original copy & assets): ${l.url}`,
      )
      .join('\n');
    const finalPrompt = [clean || 'Build with the attached references.', linkDirectives]
      .filter(Boolean)
      .join('\n');
    setInput('');
    setAttachMenuOpen(false);
    setLinkComposerOpen(false);
    setAutoFollowScroll(true);
    onSendInstruction(finalPrompt, 'text');
  };

  const handleSaveInlineKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingApiKeyRequest || !apiKeyDraft.trim() || savingApiKey) return;
    setSavingApiKey(true);
    try {
      await onSubmitApiKey(pendingApiKeyRequest.service, apiKeyDraft.trim());
      setApiKeyDraft('');
    } finally {
      setSavingApiKey(false);
    }
  };

  const handleMicPointerDown = () => {
    isHoldingMicRef.current = false;
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(() => {
      isHoldingMicRef.current = true;
      if (!voiceListening) {
        if (onHoldMicStart) onHoldMicStart();
        else onToggleMic();
      }
    }, 320);
  };

  const handleMicPointerUpOrCancel = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (isHoldingMicRef.current) {
      isHoldingMicRef.current = false;
      if (voiceListening) {
        if (onHoldMicEnd) onHoldMicEnd();
        else onToggleMic();
      }
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!dragOverZone) setDragOverZone(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragOverZone(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverZone(false);
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      onAttachPhotos(files);
    }
  };

  const orbScale =
    orbMode === 'listening'
      ? 1 + Math.min(0.28, Math.max(0.05, voiceLevel * 0.3))
      : orbMode === 'speaking'
        ? 1.08
        : 1;

  const rootCssVars = useMemo(
    () => getAgentCssVariables(theme) as React.CSSProperties,
    [theme],
  );

  // Show live editor card when Coding Mode is ON, streaming, or explicitly previewing active file;
  // when Coding Mode is toggled OFF on the same screen, display clean chat bubbles stream.
  const shouldRenderEditorSurface =
    Boolean(streamingFile) || (Boolean(codingMode) && showActiveCode && totalLines > 0);
  const pendingApprovalCards = terminalCards.filter((c) => c.status === 'awaiting_approval');
  const latestTerminalCard = terminalCards[terminalCards.length - 1] || null;

  return (
    <div
      aria-label="AI Agent Code Workspace"
      data-agent-theme={theme.id}
      data-agent-paused={animationsPaused ? 'true' : 'false'}
      data-agent-eco={ecoMode ? 'true' : 'false'}
      style={rootCssVars}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex h-full min-h-0 flex-col font-sans ${theme.bgSurface} ${theme.textPrimary}`}
    >
      {/* Drag & Drop Logo / Product Photo Overlay */}
      {dragOverZone && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm">
          <div
            style={{ boxShadow: theme.glowShadow }}
            className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-cyan-400 bg-[#071121]/95 px-6 py-5 text-center"
          >
            <Upload size={26} className="text-cyan-300" />
            <div className="text-sm font-semibold text-white">Drop Logo or Product Photos</div>
            <div className="text-xs text-slate-300">Automatically optimized &amp; wired into your page</div>
          </div>
        </div>
      )}

      {/* Top Video-Inspired Status Bar: Status Chip · CODING MODE · Builder Mode · Model · Undo · Split · Palette */}
      <div
        className={`relative flex flex-wrap items-center justify-between gap-1.5 border-b ${theme.borderClass} ${theme.bgHeader} px-2.5 py-1.5 backdrop-blur-md shrink-0`}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          {/* Status Chip */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
              searchingWeb || busy || isStreamingCode
                ? theme.chipActiveClass
                : 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                busy || searchingWeb ? 'bg-cyan-400 animate-pulse' : 'bg-emerald-400'
              }`}
            />
            <span>{effectiveStatus}</span>
          </span>

          {/* Explicit Same-Screen CODING MODE Chip */}
          <button
            type="button"
            onClick={() => onToggleCodingMode?.(!codingMode)}
            aria-pressed={codingMode}
            title={codingMode ? 'Coding mode active (tap to return to Chat mode)' : 'Switch to Coding mode'}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider cursor-pointer transition ${
              codingMode
                ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.28)]'
                : `${theme.borderClass} bg-white/5 ${theme.textMuted}`
            }`}
          >
            <Code2 size={11} />
            <span>CODING MODE</span>
          </button>

          {/* Builder Mode Chip */}
          <button
            type="button"
            onClick={() => onToggleCodingMode?.(!codingMode)}
            className={`hidden sm:inline-flex items-center gap-1 rounded-lg border ${theme.borderClass} bg-white/5 px-2 py-0.5 text-[10px] font-medium cursor-pointer`}
          >
            <Sparkles size={10} className={theme.accentText} />
            <span>{codingMode ? 'Builder' : 'Chat'}</span>
          </button>

          {/* Model Chip with Quick Switcher */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setModelMenuOpen((v) => !v)}
              aria-expanded={modelMenuOpen}
              aria-label="Select AI Agent model"
              className={`inline-flex items-center gap-1 rounded-lg border ${theme.borderClass} bg-white/5 px-2 py-0.5 text-[10px] font-mono cursor-pointer hover:border-cyan-400/50`}
            >
              <Cpu size={10} className={theme.accentText} />
              <span className="truncate max-w-[82px]">{activeModelLabel}</span>
              <ChevronDown size={10} className="opacity-70" />
            </button>
            {modelMenuOpen && (
              <div
                className={`absolute left-0 top-full z-40 mt-1 w-44 rounded-xl border ${theme.borderClass} ${
                  theme.isDark ? 'bg-[#081020]' : 'bg-white'
                } p-1 shadow-2xl`}
              >
                {AGENT_MODEL_OPTIONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onSelectModel?.(m.id);
                      setModelMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11px] font-mono cursor-pointer ${
                      selectedModel === m.id
                        ? theme.chipActiveClass
                        : 'hover:bg-white/5'
                    }`}
                  >
                    <span>{m.label}</span>
                    {selectedModel === m.id && <Check size={11} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onUndoWorkspace && (
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndoWorkspace}
              title={undoLabel ? `Undo: ${undoLabel}` : 'Undo last snapshot'}
              aria-label="Undo last change"
              className={`inline-flex h-7 items-center gap-1 rounded-xl border px-2 text-[10px] font-medium cursor-pointer disabled:opacity-35 ${theme.borderClass} bg-white/5 hover:border-amber-400/50`}
            >
              <RotateCcw size={11} />
              <span className="hidden sm:inline">Undo</span>
            </button>
          )}

          {project && (
            <button
              type="button"
              onClick={() => {
                setSplitPreview((v) => !v);
                if (!codingMode && onToggleCodingMode) onToggleCodingMode(true);
              }}
              aria-pressed={splitPreview}
              title="Toggle Split Code + Live Preview"
              className={`inline-flex h-7 items-center gap-1 rounded-xl border px-2 text-[10px] font-medium cursor-pointer ${
                splitPreview ? theme.chipActiveClass : `${theme.borderClass} bg-white/5`
              }`}
            >
              <Columns2 size={11} />
              <span className="hidden sm:inline">Split</span>
            </button>
          )}

          {voiceSpeaking && (
            <button
              type="button"
              onClick={onStopSpeaking}
              className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 cursor-pointer"
            >
              Mute AI
            </button>
          )}

          <button
            type="button"
            onClick={onOpenPreview}
            title="Open live website Preview"
            className={`inline-flex h-7 items-center gap-1 rounded-xl border px-2 text-[10px] font-medium cursor-pointer ${theme.chipActiveClass}`}
          >
            <Eye size={11} />
            <span>Preview</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setPreviewThemeId(theme.id);
              setPaletteOpen((v) => !v);
            }}
            aria-label="Choose Agent theme"
            aria-expanded={paletteOpen}
            title="Agent theme palette"
            style={{
              background: `radial-gradient(circle at 30% 30%, ${theme.secondaryHex}, ${theme.accentHex})`,
              boxShadow: animationsPaused ? 'none' : theme.glowShadow,
            }}
            className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/35 cursor-pointer transition-transform hover:scale-105"
          >
            <span className="h-2.5 w-2.5 rounded-full bg-black/25 border border-white/60" />
          </button>
        </div>

        {/* Palette Bottom Sheet (7 Themes + Live Mini Preview + Eco Motion) */}
        {paletteOpen && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-xs">
            <button
              type="button"
              aria-label="Dismiss theme selector"
              onClick={() => setPaletteOpen(false)}
              className="absolute inset-0 cursor-default"
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Agent Theme Selector"
              className={`relative z-10 w-full max-w-lg rounded-t-2xl rounded-b-none sm:rounded-2xl sm:mb-4 border ${theme.borderClass} ${
                theme.isDark ? 'bg-[#090f1e] text-slate-100' : 'bg-white text-slate-900'
              } p-4 shadow-2xl space-y-3 max-h-[82vh] overflow-y-auto`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Palette size={15} className={theme.accentText} />
                  <span className="text-sm font-semibold">Agent Appearance</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPaletteOpen(false)}
                  aria-label="Close palette"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-2xl border border-white/15 text-slate-400 hover:text-cyan-400 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Live Mini Preview Card */}
              {(() => {
                const liveTheme = getAgentTheme(previewThemeId || theme.id);
                return (
                  <div
                    aria-label="Live theme mini preview"
                    className={`rounded-2xl border ${liveTheme.borderClass} ${liveTheme.bgCode} ${liveTheme.textPrimary} overflow-hidden shadow-inner`}
                  >
                    <div
                      className={`flex items-center justify-between border-b ${liveTheme.borderClass} ${liveTheme.bgHeader} px-3 py-1.5 text-[10px]`}
                    >
                      <span className="flex items-center gap-1.5 font-mono font-semibold">
                        <span
                          className={`inline-block h-2.5 w-2.5 rounded-full bg-gradient-to-tr ${liveTheme.orbGradient}`}
                          style={{ boxShadow: liveTheme.glowShadow }}
                        />
                        <span className={liveTheme.accentText}>index.html</span>
                      </span>
                      <span className={liveTheme.textMuted}>{liveTheme.label}</span>
                    </div>
                    <div className="px-3 py-2 font-mono text-[10px] leading-4 space-y-0.5">
                      <div className={liveTheme.textMuted}>1 &lt;section class="hero"&gt;</div>
                      <div className={`${liveTheme.diffAddBg} px-1 rounded-xs`}>
                        2 &lt;h1&gt;Live Preview Ready&lt;/h1&gt;
                        <span className={`ml-1 inline-block h-2.5 w-1 align-middle ${liveTheme.cursorColor}`} />
                      </div>
                      <div className={liveTheme.textMuted}>3 &lt;/section&gt;</div>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-2">
                {AGENT_THEMES.map((item) => {
                  const selected = item.id === theme.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setPreviewThemeId(item.id)}
                      onFocus={() => setPreviewThemeId(item.id)}
                      onClick={() => {
                        onSelectAgentTheme(item.id);
                        setPaletteOpen(false);
                      }}
                      className={`flex items-center justify-between rounded-2xl px-3 py-2 text-xs font-medium cursor-pointer border ${
                        selected
                          ? item.chipActiveClass
                          : `${theme.borderClass} bg-white/[0.03] hover:bg-white/[0.07]`
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/30"
                          style={{ backgroundColor: item.swatchHex }}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {selected && <CheckCircle2 size={13} className="shrink-0" />}
                    </button>
                  );
                })}
              </div>

              {onToggleEcoMode && (
                <label
                  className={`flex items-center justify-between rounded-2xl border ${theme.borderClass} bg-white/[0.03] px-3 py-2 text-xs cursor-pointer`}
                >
                  <span>Eco battery (pause FX)</span>
                  <input
                    type="checkbox"
                    checked={ecoMode}
                    onChange={(e) => onToggleEcoMode(e.target.checked)}
                    className="accent-cyan-500 h-4 w-4"
                  />
                </label>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Unified Slim "On Call" Bar Inside Agent: Timer · Dual Waveforms · Mute · Voice Lock Menu · End */}
      {callState !== 'disconnected' && (
        <div
          className={`border-b ${theme.borderClass} ${
            theme.isDark ? 'bg-[#081224]/95' : 'bg-sky-50/95'
          } px-3 py-1.5 space-y-1.5 shrink-0 backdrop-blur-md`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span className="text-xs font-semibold">
                {callState === 'connecting' ? 'Connecting' : 'On call'}
              </span>
              <span className="font-mono text-xs tabular-nums opacity-80">
                {formatTimer(callSeconds)}
              </span>
              {speakerProfile && (
                <span className="hidden sm:inline font-mono text-[10px] text-emerald-400">
                  · Only My Voice
                </span>
              )}
            </div>

            <DualCallWaveform
              inputAnalyser={inputAnalyser}
              outputAnalyser={outputAnalyser}
              theme={theme}
              paused={animationsPaused}
            />

            <div className="flex items-center gap-1.5 shrink-0">
              {onToggleCallMute && (
                <button
                  type="button"
                  onClick={onToggleCallMute}
                  aria-label={callMicMuted ? 'Unmute call mic' : 'Mute call mic'}
                  aria-pressed={callMicMuted}
                  className={`inline-flex h-7 items-center gap-1 rounded-2xl border px-2 text-[11px] font-medium cursor-pointer ${
                    callMicMuted
                      ? 'border-amber-500/60 bg-amber-500/20 text-amber-300'
                      : `${theme.borderClass} bg-white/5`
                  }`}
                >
                  {callMicMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                  <span className="hidden sm:inline">{callMicMuted ? 'Muted' : 'Mute'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setForceShowProfileStep((v) => !v);
                  setProfileDismissed(false);
                }}
                title={speakerProfile ? 'Recalibrate Save My Voice' : 'Save My Voice (Only My Voice)'}
                aria-label="Voice profile options"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-2xl border cursor-pointer ${
                  speakerProfile
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : `${theme.borderClass} bg-white/5`
                }`}
              >
                <ShieldCheck size={12} />
              </button>
              <button
                type="button"
                onClick={onToggleCall}
                aria-label="End live call"
                className="inline-flex h-7 items-center gap-1 rounded-2xl bg-rose-600 px-2.5 text-[11px] font-semibold text-white cursor-pointer"
              >
                <PhoneOff size={12} />
                <span>End</span>
              </button>
            </div>
          </div>

          {/* Compact Dismissible "Save My Voice" Chip (reopenable anytime via call bar icon) */}
          {((!speakerProfile && !profileDismissed) || forceShowProfileStep) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <ShieldCheck size={13} className="text-emerald-400 shrink-0" />
                <span className="truncate">
                  {calibratingVoice
                    ? `Speak normally for ${calibrationSecondsLeft}s — stored on-device`
                    : speakerProfile
                      ? 'Voice locked on-device · tap to recalibrate'
                      : 'Lock edits to your voice only (10s, on-device)'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {calibratingVoice ? (
                  <span className="font-mono text-[10px] font-bold text-emerald-300 tabular-nums">
                    {10 - calibrationSecondsLeft}/10s
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setForceShowProfileStep(true);
                        setCalibratingVoice(true);
                      }}
                      className="rounded-2xl bg-emerald-600 px-2.5 py-0.5 text-[10px] font-semibold text-white cursor-pointer"
                    >
                      {speakerProfile ? 'Recalibrate' : 'Save My Voice'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setVoiceProfileOnboardingDismissed(true);
                        setProfileDismissed(true);
                        setForceShowProfileStep(false);
                      }}
                      aria-label="Skip voice profile"
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6-Step Compact Progress Strip: Searching · Planning · Writing · Running · Fixing · Done */}
      {(busy ||
        searchingWeb ||
        hasActivity ||
        testState?.status === 'running' ||
        testState?.status === 'failing' ||
        testState?.status === 'fixing') && (
        <div className={`border-b ${theme.borderClass} px-3 py-1.5 space-y-1.5 shrink-0`}>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar" aria-label="Task progress steps">
            {AGENT_PIPELINE_STEPS.map((step) => {
              const isCurrent = activeStep === step;
              return (
                <span
                  key={step}
                  className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap transition-opacity ${
                    isCurrent
                      ? `${theme.chipActiveClass} ${!animationsPaused ? 'agent-step-chip-active' : ''}`
                      : 'border-white/10 opacity-45'
                  }`}
                >
                  {step}
                </span>
              );
            })}
          </div>
          {(busy || searchingWeb || isStreamingCode) && (
            <div className="h-0.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="cyber-progress-indeterminate h-full w-1/3 rounded-full"
                style={{ backgroundColor: theme.accentHex }}
              />
            </div>
          )}
        </div>
      )}

      {/* On-Demand Searching Web & Documentation Status Banner */}
      {searchingWeb && (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-cyan-500/35 bg-cyan-500/12 px-3 py-1.5 text-xs text-cyan-200 shrink-0"
        >
          <Search size={13} className={`text-cyan-300 shrink-0 ${!animationsPaused ? 'animate-pulse' : ''}`} />
          <span className="font-medium">Searching web &amp; documentation...</span>
        </div>
      )}

      {/* Pending Risky Terminal Approval Cards (Always visible above main canvas) */}
      {pendingApprovalCards.length > 0 && (
        <div className="border-b border-amber-500/45 bg-amber-950/35 px-3 py-2 space-y-2 shrink-0">
          {pendingApprovalCards.map((card) => (
            <div
              key={card.id}
              className="rounded-xl border border-amber-400/55 bg-[#120d05]/95 p-2.5 text-xs space-y-2 shadow-lg"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-amber-300 font-semibold">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>Approval needed for risky command</span>
                </div>
                <span className="text-[10px] font-mono text-amber-200/80">
                  {card.riskReason || 'Sensitive workspace or system command'}
                </span>
              </div>
              <div className="rounded-lg border border-amber-500/30 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-amber-100 overflow-x-auto">
                $ {card.command}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => onCancelTerminalCard?.(card.id)}
                  className="rounded-lg border border-white/20 px-3 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/10 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => onApproveTerminalCard?.(card.id)}
                  className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  Approve &amp; Run
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Live Inline Test Error / Pass Status Banner */}
      {testState && testState.status !== 'idle' && (
        <div
          className={`flex items-center gap-2 border-b px-3 py-1.5 text-[11px] shrink-0 ${
            testState.status === 'failing'
              ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
              : testState.status === 'fixing'
                ? 'border-amber-500/40 bg-amber-500/12 text-amber-200'
                : testState.status === 'passed'
                  ? 'border-emerald-500/40 bg-emerald-500/14 text-emerald-200'
                  : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
          }`}
        >
          {testState.status === 'failing' ? (
            <AlertCircle size={13} className="text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2
              size={13}
              className={testState.status === 'passed' ? 'text-emerald-400 shrink-0' : 'text-amber-300 shrink-0'}
            />
          )}
          <span className="truncate font-mono">
            {testState.status === 'failing'
              ? `Test error: ${testState.detail || 'Assertion failed — auto-fixing...'}`
              : testState.status === 'fixing'
                ? `Fixing: ${testState.detail || 'Applying repair live...'}`
                : testState.status === 'passed'
                  ? `Tests passed${testState.detail ? ` · ${testState.detail}` : ''}`
                  : `Running${testState.detail ? `: ${testState.detail}` : '...'}`}
          </span>
        </div>
      )}

      {/* Main Content Stage: Same-Screen Neon Live Editor (+ Optional Split Preview) OR Chat Stream */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {shouldRenderEditorSurface ? (
          <div
            className={`flex-1 min-h-0 flex flex-col ${
              splitPreview && project ? 'grid grid-cols-1 md:grid-cols-2' : ''
            } overflow-hidden`}
          >
            {/* Neon-Bordered Live Editor Panel */}
            <div
              style={{ boxShadow: animationsPaused ? 'none' : theme.glowShadow }}
              className={`flex flex-1 min-h-0 flex-col m-1.5 rounded-2xl border ${theme.borderClass} ${theme.bgCode} overflow-hidden`}
            >
              {/* Multi-File Tabs + < EDITOR + COPY Header */}
              <div className={`flex items-center justify-between gap-2 border-b ${theme.borderClass} ${theme.bgHeader} px-2.5 py-1.5 shrink-0`}>
                <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => onOpenFileInCode(displayedPath)}
                    title={`Open ${displayedPath} in Code tab`}
                    className={`inline-flex items-center gap-1 rounded-lg border ${theme.borderClass} bg-white/5 px-2 py-0.5 font-mono text-[10px] font-bold ${theme.accentText} hover:bg-white/10 cursor-pointer shrink-0`}
                  >
                    <span>&lt; EDITOR</span>
                  </button>

                  {multiFileTabs.map((fileTab) => {
                    const activeTab = fileTab === displayedPath;
                    const tabShort = fileTab.split('/').pop() || fileTab;
                    return (
                      <button
                        key={fileTab}
                        type="button"
                        onClick={() => {
                          if (onSelectFileTab) onSelectFileTab(fileTab);
                          else onOpenFileInCode(fileTab);
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-mono text-[10px] cursor-pointer whitespace-nowrap shrink-0 ${
                          activeTab
                            ? `${theme.chipActiveClass} font-semibold`
                            : `${theme.textMuted} hover:bg-white/5`
                        }`}
                      >
                        <FileCode2 size={10} />
                        <span>{tabShort}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {diffHighlightActive && addedLineCount > 0 && (
                    <span className="hidden sm:inline font-mono text-[9px] font-semibold text-emerald-300">
                      +{addedLineCount} edited
                    </span>
                  )}
                  <span className={`font-mono text-[10px] tabular-nums ${theme.textMuted}`}>
                    {totalLines}L
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(displayedCode)}
                    aria-label="Copy code"
                    className={`inline-flex items-center gap-1 rounded-lg border ${theme.borderClass} bg-white/5 px-2 py-0.5 font-mono text-[10px] font-semibold cursor-pointer hover:bg-white/10`}
                  >
                    {copiedCode ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
                    <span>{copiedCode ? 'COPIED' : 'COPY'}</span>
                  </button>
                </div>
              </div>

              {/* File Switch Transition Banner */}
              {fileSwitchBanner && (
                <div
                  role="status"
                  className="flex items-center gap-2 border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-mono text-emerald-300 shrink-0"
                >
                  <span>Switched file -&gt; {fileSwitchBanner}</span>
                </div>
              )}

              {/* Removed Lines Summary */}
              {diffInfo.removedCount > 0 && (
                <div className={`border-b ${theme.borderClass} ${theme.diffRemoveBg} px-3 py-1 font-mono text-[10px] shrink-0`}>
                  - {diffInfo.removedCount} replaced line(s): {diffInfo.removedPreview[0]?.trim().slice(0, 72)}
                </div>
              )}

              {/* Virtualized Live Line-Numbered Code Surface */}
              <div
                ref={codeViewportRef}
                onScroll={handleCodeScroll}
                className="relative flex-1 min-h-0 overflow-auto font-mono text-[12px] leading-[20px] select-text"
              >
                <div className="min-w-max py-2">
                  {topSpacerPx > 0 && <div style={{ height: `${topSpacerPx}px` }} aria-hidden="true" />}
                  {visibleSlice.map((lineText, sliceOffset) => {
                    const idx = startIdx + sliceOffset;
                    const isLastLine = idx === totalLines - 1;
                    const isFlashingNew = isStreamingCode && idx >= flashLineStartIdx;
                    const isDiffAdded = diffInfo.lineMarks[idx] === 'added';
                    return (
                      <div
                        key={idx}
                        style={{ height: `${VIRTUAL_LINE_HEIGHT_PX}px` }}
                        className={`relative flex items-center px-2 overflow-hidden ${
                          isStreamingCode && isLastLine
                            ? ''
                            : isDiffAdded && diffHighlightActive
                              ? theme.diffAddBg
                              : ''
                        }`}
                      >
                        {/* GPU Scan-line Sweep on active writing line */}
                        {isStreamingCode && isLastLine && !animationsPaused && (
                          <span
                            aria-hidden="true"
                            style={{
                              background: `linear-gradient(90deg, transparent 0%, ${theme.scanLineRgba} 50%, transparent 100%)`,
                            }}
                            className="agent-scan-sweep pointer-events-none absolute inset-0"
                          />
                        )}
                        {/* Green fade-out overlay on newly streamed lines */}
                        {isFlashingNew && !animationsPaused && (
                          <span
                            aria-hidden="true"
                            className={`agent-line-flash-overlay pointer-events-none absolute inset-0 ${theme.newLineBg}`}
                          />
                        )}
                        {/* 2-second highlight overlay on newly edited lines */}
                        {isDiffAdded && diffHighlightActive && !isStreamingCode && (
                          <span
                            aria-hidden="true"
                            className="agent-edit-highlight-2s pointer-events-none absolute inset-0 bg-emerald-400/20"
                          />
                        )}
                        <span
                          aria-hidden="true"
                          className={`relative z-10 w-10 shrink-0 select-none pr-3 text-right text-[11px] tabular-nums ${
                            isDiffAdded && diffHighlightActive ? 'text-emerald-300 font-bold' : theme.textMuted
                          }`}
                        >
                          {isDiffAdded && diffHighlightActive ? `+${idx + 1}` : idx + 1}
                        </span>
                        <span className="relative z-10 whitespace-pre">
                          {renderSyntaxTokens(lineText, theme.isDark)}
                          {isStreamingCode && isLastLine && (
                            <span
                              aria-hidden="true"
                              style={{ boxShadow: theme.glowShadow }}
                              className={`ml-0.5 inline-block h-3.5 w-1.5 align-middle ${theme.cursorColor} animate-pulse`}
                            />
                          )}
                        </span>
                      </div>
                    );
                  })}
                  {bottomSpacerPx > 0 && <div style={{ height: `${bottomSpacerPx}px` }} aria-hidden="true" />}
                </div>
              </div>

              {/* Latest Inline Terminal Execution Card inside Coding View when compact */}
              {!editorExpanded && latestTerminalCard && latestTerminalCard.status !== 'awaiting_approval' && (
                <div className={`border-t ${theme.borderClass} bg-black/45 px-2.5 py-2 shrink-0 space-y-1`}>
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                    <div className="flex items-center gap-1.5 min-w-0 text-cyan-300">
                      <Terminal size={11} className="shrink-0" />
                      <span className="truncate font-semibold">$ {latestTerminalCard.command}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={
                          latestTerminalCard.status === 'error'
                            ? 'text-rose-400'
                            : latestTerminalCard.status === 'success'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                        }
                      >
                        {latestTerminalCard.status === 'running'
                          ? 'RUNNING'
                          : typeof latestTerminalCard.exitCode === 'number'
                            ? `EXIT ${latestTerminalCard.exitCode}`
                            : latestTerminalCard.status.toUpperCase()}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(
                            `$ ${latestTerminalCard.command}\n${latestTerminalCard.output}`,
                            latestTerminalCard.id,
                          )
                        }
                        aria-label="Copy terminal output"
                        className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/10 cursor-pointer"
                      >
                        {copiedCardId === latestTerminalCard.id ? <Check size={10} /> : <Copy size={10} />}
                        <span>{copiedCardId === latestTerminalCard.id ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                  {latestTerminalCard.output && (
                    <pre className="max-h-16 overflow-y-auto whitespace-pre-wrap font-mono text-[10px] text-slate-300 leading-4">
                      {latestTerminalCard.output}
                    </pre>
                  )}
                </div>
              )}
            </div>

            {/* Side-by-Side / Stacked Live Preview in Split Mode */}
            {splitPreview && project && (
              <div className="flex-1 min-h-[200px] m-1.5 rounded-2xl border border-cyan-500/35 overflow-hidden">
                <PreviewPane
                  project={project}
                  refreshNonce={previewRefreshNonce}
                  onConsoleEvent={onPreviewConsoleEvent}
                />
              </div>
            )}
          </div>
        ) : (
          /* Normal Chat Mode Stream Inside AI Agent (Video Chat Bubbles + Inline Terminal Cards OR Idle Suggestions) */
          <div
            ref={chatViewportRef}
            className={`flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5 ${theme.bgCode}`}
          >
            {displayChatStream.length === 0 && terminalCards.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-4 py-6 text-center">
                <div className="max-w-md space-y-4">
                  <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-white/15 bg-white/5">
                    <Sparkles size={20} className={theme.accentText} />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-lg font-semibold tracking-tight">What should we build?</h2>
                    <p className={`text-xs ${theme.textMuted}`}>
                      Speak, tap call, or pick an idea below to watch live code write line by line.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 text-left">
                    {starterSuggestions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => onSendInstruction(suggestion, 'text')}
                        className={`rounded-2xl border ${theme.borderClass} ${
                          theme.isDark ? 'bg-white/[0.04] hover:bg-white/[0.08]' : 'bg-white hover:bg-slate-100'
                        } px-3.5 py-2.5 text-xs font-medium transition-colors cursor-pointer`}
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <>
                {displayChatStream.map((msg) => {
                  const text = sanitizeBubbleDisplayText(msg.text) || (msg.proposedFiles?.length ? `Updated ${msg.proposedFiles.map((f) => f.path).slice(0, 3).join(', ')}` : '');
                  if (!text) return null;
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[86%] rounded-2xl border px-3 py-2 text-xs leading-relaxed ${
                          isUser
                            ? `${theme.chipActiveClass} rounded-br-sm`
                            : `${theme.borderClass} ${theme.isDark ? 'bg-[#0a1324]' : 'bg-white'} rounded-bl-sm`
                        }`}
                      >
                        {text}
                      </div>
                    </div>
                  );
                })}

                {/* Inline Terminal Execution Cards in Chat Stream */}
                {terminalCards
                  .filter((c) => c.status !== 'awaiting_approval')
                  .map((card) => (
                    <div
                      key={card.id}
                      aria-label={`Terminal command ${card.command}`}
                      className={`rounded-2xl border ${theme.borderClass} bg-[#060b14] p-2.5 space-y-1.5 shadow-md`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <div className="flex items-center gap-1.5 min-w-0 text-cyan-300">
                          <Terminal size={12} className="shrink-0" />
                          <span className="truncate font-semibold">$ {card.command}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`text-[10px] font-bold ${
                              card.status === 'error'
                                ? 'text-rose-400'
                                : card.status === 'success'
                                  ? 'text-emerald-400'
                                  : card.status === 'cancelled'
                                    ? 'text-slate-400'
                                    : 'text-amber-300'
                            }`}
                          >
                            {card.status === 'running'
                              ? 'RUNNING'
                              : typeof card.exitCode === 'number'
                                ? `EXIT ${card.exitCode}`
                                : card.status.toUpperCase()}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyText(`$ ${card.command}\n${card.output}`, card.id)
                            }
                            aria-label="Copy terminal output"
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-white/10 cursor-pointer"
                          >
                            {copiedCardId === card.id ? <Check size={10} /> : <Copy size={10} />}
                            <span>{copiedCardId === card.id ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      </div>
                      {card.output && (
                        <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/50 p-2 font-mono text-[10px] text-slate-300 leading-4">
                          {card.output}
                        </pre>
                      )}
                    </div>
                  ))}
              </>
            )}
          </div>
        )}
      </div>

      {/* Slim Inline Alerts / Inline API Key / Summary Strip */}
      {(clarificationPrompt || pendingApiKeyRequest || (latestAgentSummary && !busy && shouldRenderEditorSurface)) && (
        <div className={`border-t ${theme.borderClass} ${theme.bgHeader} px-3 py-1.5 space-y-1 shrink-0`}>
          {clarificationPrompt && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-amber-300">
              <span className="line-clamp-2">{clarificationPrompt}</span>
              <button
                type="button"
                onClick={onDismissClarification}
                className="shrink-0 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Dismiss question"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {pendingApiKeyRequest && (
            <form
              onSubmit={(e) => void handleSaveInlineKey(e)}
              className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]"
            >
              <KeyRound size={13} className="text-amber-300 shrink-0" />
              <span className="text-amber-200">
                {pendingApiKeyRequest.label}: {pendingApiKeyRequest.reason}
              </span>
              <div className="flex w-full items-center gap-1.5 mt-1">
                <input
                  type="password"
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={pendingApiKeyRequest.placeholder}
                  aria-label={pendingApiKeyRequest.label}
                  autoComplete="off"
                  className="flex-1 min-w-0 h-9 rounded-2xl border border-amber-500/40 bg-[#0b1222] px-2.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                />
                <button
                  type="submit"
                  disabled={!apiKeyDraft.trim() || savingApiKey}
                  className="inline-flex h-9 items-center gap-1 rounded-2xl bg-cyan-600 px-3 text-xs font-semibold text-white disabled:opacity-45 cursor-pointer shrink-0"
                >
                  <ShieldCheck size={13} />
                  <span>{savingApiKey ? 'Saving' : 'Save key'}</span>
                </button>
                <button
                  type="button"
                  onClick={onDismissApiKeyRequest}
                  aria-label="Skip API key"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-2xl border border-white/15 text-slate-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X size={13} />
                </button>
              </div>
            </form>
          )}

          {!pendingApiKeyRequest && !clarificationPrompt && latestAgentSummary && !busy && shouldRenderEditorSurface && (
            <div className={`line-clamp-2 text-[11px] leading-snug ${theme.textMuted}`}>
              {latestAgentSummary}
            </div>
          )}
        </div>
      )}

      {/* Attachment Thumbnail Chips (Photos never appear in the code file list) */}
      {(referenceImages.length > 0 || attachedLinks.length > 0) && (
        <div className={`flex items-center gap-2 overflow-x-auto border-t ${theme.borderClass} px-3 py-1.5 shrink-0`}>
          {referenceImages.map((img) => (
            <div
              key={img.id}
              className="flex items-center gap-1.5 rounded-2xl border border-cyan-500/35 bg-white/5 pr-1.5 overflow-hidden shrink-0"
            >
              <img src={img.dataUrl} alt={img.name} className="h-7 w-7 object-cover" />
              <span className="max-w-[96px] truncate text-[10px] font-mono">{img.name}</span>
              <button
                type="button"
                onClick={() => onRemovePhoto(img.id)}
                aria-label={`Remove ${img.name}`}
                className="text-slate-400 hover:text-rose-400 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          {attachedLinks.map((lnk) => (
            <div
              key={lnk.id}
              className="flex items-center gap-1.5 rounded-2xl border border-cyan-500/35 bg-white/5 px-2.5 py-1 shrink-0"
            >
              <Link2 size={11} className={theme.accentText} />
              <span className="max-w-[140px] truncate text-[10px] font-mono">{lnk.url}</span>
              <span className={`text-[9px] ${theme.accentText}`}>
                {lnk.mode === 'button' ? 'button' : 'reference'}
              </span>
              <button
                type="button"
                onClick={() => onRemoveLink(lnk.id)}
                aria-label={`Remove ${lnk.url}`}
                className="text-slate-400 hover:text-rose-400 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Attach Drawer (Multi-Photo Upload & Link Mode) */}
      {attachMenuOpen && (
        <div className={`border-t ${theme.borderClass} ${theme.bgHeader} px-3 py-2 space-y-2 shrink-0`}>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAttachMenuOpen(false);
                photoInputRef.current?.click();
              }}
              className={`inline-flex h-10 items-center gap-1.5 rounded-2xl border ${theme.borderClass} bg-white/5 px-3 text-xs font-medium cursor-pointer`}
            >
              <ImageIcon size={14} className={theme.accentText} />
              <span>Add Photos / Logo</span>
            </button>
            <button
              type="button"
              onClick={() => setLinkComposerOpen((v) => !v)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-2xl border ${theme.borderClass} bg-white/5 px-3 text-xs font-medium cursor-pointer`}
            >
              <Link2 size={14} className={theme.accentText} />
              <span>Attach Link</span>
            </button>
          </div>

          {linkComposerOpen && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="url"
                value={linkUrlInput}
                onChange={(e) => setLinkUrlInput(e.target.value)}
                placeholder="https://youtube.com/... or reference URL"
                className={`flex-1 min-w-[180px] h-10 rounded-2xl border ${theme.borderClass} bg-black/25 px-2.5 text-xs outline-none`}
              />
              <select
                aria-label="Link usage mode"
                value={linkMode}
                onChange={(e) => setLinkMode(e.target.value === 'reference' ? 'reference' : 'button')}
                className={`h-10 rounded-2xl border ${theme.borderClass} bg-black/30 px-2 text-xs outline-none`}
              >
                <option value="button">Use as button</option>
                <option value="reference">Design inspiration</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const cleanUrl = linkUrlInput.trim();
                  if (!/^https?:\/\//i.test(cleanUrl)) return;
                  onAddLink(cleanUrl, linkMode);
                  setLinkUrlInput('');
                  setLinkComposerOpen(false);
                  setAttachMenuOpen(false);
                }}
                style={{ backgroundColor: theme.accentHex }}
                className="h-10 rounded-2xl px-3 text-xs font-semibold text-slate-950 cursor-pointer"
              >
                Add
              </button>
            </div>
          )}
        </div>
      )}

      {/* Glowing Orb + Live Voice State Label + Live Transcript Strip (Anchored Above Unified Composer) */}
      <div
        className={`flex items-center gap-3 border-t ${theme.borderClass} ${theme.bgHeader} px-3 py-1.5 shrink-0`}
      >
        <div
          aria-label={`Agent status orb: ${orbMode}`}
          className="relative flex h-8 w-8 items-center justify-center shrink-0"
        >
          {orbMode === 'done' && !animationsPaused && (
            <span
              className={`agent-orb-done-burst pointer-events-none absolute inset-0 rounded-full bg-gradient-to-tr ${theme.orbGradient}`}
            />
          )}
          {!animationsPaused && (orbMode === 'listening' || orbMode === 'thinking' || orbMode === 'writing') && (
            <span
              style={{ borderColor: theme.accentHex }}
              className="pointer-events-none absolute -inset-0.5 rounded-full border opacity-55 animate-ping"
            />
          )}
          <span
            style={{
              transform: `scale(${animationsPaused ? 1 : orbScale})`,
              boxShadow: animationsPaused ? 'none' : theme.glowShadow,
            }}
            className={`relative flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-tr ${theme.orbGradient} transition-transform duration-100 ${
              orbMode === 'thinking' || orbMode === 'writing' ? 'agent-orb-swirl' : ''
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-white/95" />
          </span>
        </div>

        <div className="min-w-0 flex-1 flex items-center gap-2">
          <span
            className={`font-mono text-[10px] font-bold uppercase tracking-wider shrink-0 ${theme.accentText}`}
          >
            {orbStateLabel}
          </span>
          <span className={`truncate text-xs ${liveTranscriptText ? theme.textPrimary : theme.textMuted}`}>
            {liveTranscriptText || 'Tap mic or type to build live...'}
          </span>
        </div>
      </div>

      {/* Unified Video-Inspired Bottom Input Bar: + · Text Input · Model/Builder · Mic · Expand/Split · Red End-Call/Call · Send/Stop */}
      <form
        onSubmit={handleSubmit}
        className={`flex items-center gap-1.5 border-t ${theme.borderClass} ${theme.bgHeader} px-2.5 py-2 shrink-0`}
      >
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) onAttachPhotos(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => setAttachMenuOpen((v) => !v)}
          aria-label="Attach photos or link"
          aria-expanded={attachMenuOpen}
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${theme.borderClass} bg-white/5 cursor-pointer`}
        >
          <Plus size={17} />
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            callState !== 'disconnected'
              ? 'Speak or type live code edit...'
              : 'Build apps, create websites, or write code...'
          }
          aria-label="AI Agent instruction"
          className={`h-10 flex-1 min-w-0 rounded-2xl border ${theme.borderClass} bg-black/25 px-3 text-xs placeholder:text-slate-500 outline-none focus:border-cyan-400/60`}
        />

        {/* Quick Model & Mode Chips inside Composer (visible cleanly on wider screens) */}
        <button
          type="button"
          onClick={() => setModelMenuOpen((v) => !v)}
          className={`hidden md:inline-flex h-9 items-center gap-1 rounded-xl border ${theme.borderClass} bg-white/5 px-2 text-[10px] font-mono shrink-0 cursor-pointer`}
        >
          <span>{activeModelLabel}</span>
        </button>
        <button
          type="button"
          onClick={() => onToggleCodingMode?.(!codingMode)}
          className={`hidden md:inline-flex h-9 items-center gap-1 rounded-xl border ${theme.borderClass} bg-white/5 px-2 text-[10px] font-medium shrink-0 cursor-pointer`}
        >
          <span>{codingMode ? 'Builder' : 'Chat'}</span>
        </button>

        {/* Mic Button (Tap or Hold) */}
        <button
          type="button"
          onClick={onToggleMic}
          onPointerDown={handleMicPointerDown}
          onPointerUp={handleMicPointerUpOrCancel}
          onPointerCancel={handleMicPointerUpOrCancel}
          title="Tap or hold to speak"
          aria-label={voiceListening ? 'Stop voice input' : 'Start voice input (tap or hold)'}
          aria-pressed={voiceListening}
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border cursor-pointer ${
            voiceListening
              ? 'border-rose-500 bg-rose-600 text-white'
              : `${theme.borderClass} bg-white/5`
          }`}
        >
          {voiceListening ? <MicOff size={16} /> : <Mic size={16} />}
        </button>

        {/* Expand / Split View Button */}
        <button
          type="button"
          onClick={() => {
            if (project) {
              setSplitPreview((v) => !v);
              if (!codingMode && onToggleCodingMode) onToggleCodingMode(true);
            } else {
              setEditorExpanded((v) => !v);
            }
          }}
          aria-label="Toggle split view"
          title="Toggle split preview / expand"
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border cursor-pointer ${
            splitPreview || editorExpanded ? theme.chipActiveClass : `${theme.borderClass} bg-white/5`
          }`}
        >
          {splitPreview || editorExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>

        {/* Call Toggle: Red End-Call Button when active (matching video), Start Call when idle */}
        <button
          type="button"
          onClick={onToggleCall}
          aria-label={callState !== 'disconnected' ? 'End live call' : 'Start live call'}
          aria-pressed={callState !== 'disconnected'}
          className={`inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-2xl border px-2.5 text-[11px] font-semibold cursor-pointer ${
            callState !== 'disconnected'
              ? 'border-rose-400/70 bg-rose-600 text-white shadow-[0_0_16px_rgba(244,63,94,0.45)]'
              : `${theme.borderClass} bg-white/5`
          }`}
        >
          {callState !== 'disconnected' ? (
            <>
              <PhoneOff size={14} />
              <span className="font-mono tabular-nums">{formatTimer(callSeconds)}</span>
            </>
          ) : (
            <PhoneCall size={15} />
          )}
        </button>

        {/* Send / Stop Button */}
        {busy ? (
          <button
            type="button"
            onClick={onStopGeneration}
            aria-label="Stop agent"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-rose-600 text-white hover:bg-rose-500 cursor-pointer"
          >
            <Square size={15} />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() && referenceImages.length === 0 && attachedLinks.length === 0}
            aria-label="Send instruction"
            style={{ backgroundColor: theme.accentHex }}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-slate-950 font-semibold disabled:opacity-45 cursor-pointer"
          >
            <Send size={15} />
          </button>
        )}
      </form>
    </div>
  );
};
