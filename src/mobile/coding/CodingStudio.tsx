import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Bot,
  Bug,
  Code2,
  Cpu,
  Download,
  FolderTree,
  Globe,
  Hammer,
  History,
  LayoutDashboard,
  Menu,
  Mic,
  MicOff,
  Moon,
  MoreHorizontal,
  Package,
  Pencil,
  PhoneCall,
  PhoneOff,
  Play,
  RotateCcw,
  Save,
  SplitSquareHorizontal,
  Square,
  Sun,
  Terminal as TerminalIcon,
  TestTube2,
  Wrench,
  X,
} from 'lucide-react';
import { MyraaAudioSession, type LiveState } from '../../lib/audio';
import { getMobileBridge } from '../mobileTypes';
import {
  extractFetchPhotoQueries,
  applyPatchesToProject,
  applyWorkspaceOperations,
  buildSpokenCodingSummary,
  buildWorkspaceContext,
  executeOfficeWorkspaceAction,
  extractWorkspaceOperations,
  parseStreamingFilesProgress,
  promptRequestsMediaAssets,
  requestAutonomousBuild,
  requestCodingAssistant,
  requestDeepResearchOrReview,
  resolveNaturalLanguageWorkspaceAction,
  runAutonomousMediaEnrichment,
  type AutonomousBuildEvent,
  type CodeReviewFinding,
  type DeepResearchResult,
  type OfficeToolExecutionHooks,
  type WorkspaceOperations,
} from './aiProtocol';
import {
  AgentPane,
  extractConciseAgentSummary,
  extractLatestInstructionFromChat,
  isBinaryImageAssetPath,
  type AgentTestRunState,
  type StudioLinkAttachment,
} from './AgentPane';
import {
  loadSavedAgentThemeId,
  parseAgentThemeCommand,
  saveAgentThemeId,
} from './agentThemes';
import {
  AgentTimelinePane,
  DestructiveConfirmModal,
  DiffReviewModal,
  ProLogsPanel,
} from './AgentTimelinePane';
import { validatePatchSafety } from './codeChecks';
import {
  buildConciseVoiceStartReply,
  buildPendingDiffProposal,
  computeAdaptiveTypingChars,
  detectCodingModeToggle,
  isRiskyTerminalCommand,
  needsWebOrDocSearch,
  sanitizeVoiceControlCommand,
} from './codingModeRouter';
import { CodeEditorPane, type StreamingEditorFile } from './CodeEditorPane';
import { CodingAssistantPane } from './CodingAssistantPane';
import {
  compressPickedImageInBackground,
  saveAttachedPhotosAsProjectWebpAssets,
} from './imageTools';
import {
  loadOnDeviceSpeakerProfile,
  type OnDeviceSpeakerProfile,
} from './speakerProfile';
import {
  parseNeedApiKeyDirective,
  saveStudioApiKey,
  type StudioApiKeyRequirement,
} from './studioSecrets';
import { CodingOfficeTransport } from './CodingOfficeTransport';
import type { CyberHudBackdrop } from './CyberScene3D';
import { DebuggerPane } from './DebuggerPane';
import { analyzeCodeDiagnostics } from './diagnostics';
import { FileExplorerPane } from './FileExplorerPane';
import { OfficeDashboardPane, type AutoBuildPanelState } from './OfficeDashboardPane';
import { PackagesAndBuildPane } from './PackagesAndBuildPane';
import { PreviewPane, type QuickStudioAction } from './PreviewPane';
import {
  copyVirtualNode,
  createStarterProject,
  deleteVirtualNode,
  loadCodingStudioState,
  makeNodeId,
  normalizeVirtualPath,
  renameVirtualNode,
  saveCodingStudioState,
  upsertVirtualNode,
} from './storage';
import {
  canUndoProject,
  peekUndoLabel,
  pushUndoSnapshot,
  undoLastSnapshot,
} from './undoStack';
import {
  classifyVoiceConfirmation,
  createTerminalEntry,
  createTermuxSession,
  downloadTermuxFile,
  executeHostShellCommand,
  executeHostShellCommandStream,
  executeNativeBridgeShell,
  fetchTermuxEnvironmentStatus,
  inspectIntegrationCredential,
  inspectPackageBeforeInstall,
  isAndroidApkWebView,
  isTermuxApiCommandName,
  looksLikeNaturalLanguageTerminalPrompt,
  readTermuxBridgeDiagnostics,
  requestAndroidTermuxPermission,
  requestTerminalAiPlan,
  requestTerminalErrorExplanation,
  runTerminalCommand,
  type TerminalCommandResult,
} from './terminalEngine';
import { requestCodingAssistant as requestAiCodingRepair } from './aiProtocol';
import { TerminalPane, type TerminalSubTab } from './TerminalPane';
import type {
  AgentStepItem,
  AgentStepPhase,
  AgentStepStatus,
  AgentTerminalCardItem,
  AgentThemeId,
  CodeDiagnostic,
  CodingMessage,
  CodingStudioPersistedState,
  HostToolchainStatus,
  LanguageId,
  OfficeOperationLog,
  OfficeSectionId,
  PendingDiffProposal,
  PreviewConsoleLine,
  ProjectTemplateId,
  ProposedFilePatch,
  ReferenceImageItem,
  SavedTerminalCommand,
  StudioLogEntry,
  StudioLogLevel,
  StudioProject,
  StudioSettings,
  StudioVoiceSettings,
  TerminalAiPlan,
  TerminalDownloadItem,
  TerminalEntry,
  TerminalInstallRecord,
  TermuxSession,
  VoiceConversationPhase,
} from './types';
import {
  evaluateVoiceClarity,
  startBrowserVadMonitor,
  type BrowserMicMonitor,
} from './voiceController';
import { VoiceCallPane } from './VoiceCallPane';
import {
  buildPreviewHtmlFromProject,
  exportProjectAsZip,
  exportSingleProjectFile,
  exportStandaloneHtmlBundle,
  importZipToProject,
  parsePackageDependencies,
} from './zipService';

interface CodingStudioProps {
  onClose: () => void;
  codingMode?: boolean;
  onToggleCodingMode?: (enabled: boolean) => void;
  initialPrompt?: { id: string; text: string; source: 'text' | 'voice' } | null;
  onConsumeInitialPrompt?: () => void;
  autoStartCallNonce?: number;
}

const MAX_AUTO_FIX_ATTEMPTS = 3;

type MobilePane = 'agent' | 'files' | 'editor' | 'split' | 'preview' | 'terminal' | 'assistant';
type MaximizedPane = 'none' | 'editor' | 'preview' | 'terminal' | 'assistant';

const OFFICE_SECTIONS: Array<{
  id: OfficeSectionId;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
  { id: 'dashboard', label: 'Overview', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'voice-call', label: 'AI Voice Call', shortLabel: 'Call AI', icon: PhoneCall },
  { id: 'ide', label: 'Code IDE', shortLabel: 'IDE', icon: Code2 },
  { id: 'preview', label: 'Live Preview', shortLabel: 'Preview', icon: Globe },
  { id: 'debugger', label: 'Debugger', shortLabel: 'Debug', icon: Bug },
  { id: 'packages', label: 'Packages & Build', shortLabel: 'Build', icon: Package },
  { id: 'files', label: 'Files & Import', shortLabel: 'Files', icon: FolderTree },
];

function formatCallDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function resolveSessionsForProject(
  persisted: CodingStudioPersistedState,
  projectId: string,
): { sessions: TermuxSession[]; activeId: string } {
  const existing = persisted.termuxSessionsByProject?.[projectId];
  const sessions = Array.isArray(existing) && existing.length > 0 ? existing : [createTermuxSession(1)];
  const savedActiveId = persisted.activeTermuxIdByProject?.[projectId];
  const activeId =
    savedActiveId && sessions.some((s) => s.id === savedActiveId) ? savedActiveId : sessions[0].id;
  return { sessions, activeId };
}

function mapToolAliasToEnvKey(pkgName: string): { key: string; verifyCmd: string } | null {
  const low = pkgName.toLowerCase().trim();
  if (low === 'python' || low === 'python3' || low === 'py') {
    return { key: 'python3', verifyCmd: 'python3 --version' };
  }
  if (low === 'pip' || low === 'pip3') {
    return { key: 'pip3', verifyCmd: 'pip3 --version' };
  }
  if (low === 'node' || low === 'nodejs' || low === 'node.js') {
    return { key: 'node', verifyCmd: 'node -v' };
  }
  if (low === 'npm') {
    return { key: 'npm', verifyCmd: 'npm -v' };
  }
  if (low === 'git') {
    return { key: 'git', verifyCmd: 'git --version' };
  }
  if (low === 'php') {
    return { key: 'php', verifyCmd: 'php -v' };
  }
  if (low === 'java' || low === 'javac' || low === 'openjdk' || low === 'openjdk-17') {
    return { key: 'javac', verifyCmd: 'javac -version' };
  }
  if (low === 'gcc' || low === 'clang' || low === 'g++') {
    return { key: 'gcc', verifyCmd: 'gcc --version' };
  }
  if (low === 'sqlite' || low === 'sqlite3') {
    return { key: 'sqlite3', verifyCmd: 'sqlite3 --version' };
  }
  if (low === 'curl') return { key: 'curl', verifyCmd: 'curl --version' };
  if (low === 'wget') return { key: 'wget', verifyCmd: 'wget --version' };
  if (low === 'unzip') return { key: 'unzip', verifyCmd: 'unzip -v' };
  if (low === 'zip') return { key: 'zip', verifyCmd: 'zip -v' };
  if (low === 'tar') return { key: 'tar', verifyCmd: 'tar --version' };
  if (low === 'bash') return { key: 'bash', verifyCmd: 'bash --version' };
  if (low === 'ssh' || low === 'openssh') return { key: 'ssh', verifyCmd: 'ssh -V' };
  return null;
}

async function readImageFileToReferenceItem(file: File): Promise<ReferenceImageItem | null> {
  if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type) || file.size > 20 * 1024 * 1024) {
    return null;
  }
  try {
    const compressed = await compressPickedImageInBackground(file, 1600, 0.85);
    if (!compressed.dataUrl.startsWith('data:image/')) {
      return null;
    }
    return {
      id: makeNodeId(),
      name: file.name || 'reference.png',
      mimeType: compressed.mimeType || file.type || 'image/jpeg',
      dataUrl: compressed.dataUrl,
      addedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

export const CodingStudio: React.FC<CodingStudioProps> = ({
  onClose,
  codingMode = false,
  onToggleCodingMode,
  initialPrompt = null,
  onConsumeInitialPrompt,
  autoStartCallNonce = 0,
}) => {
  const bridge = useMemo(() => getMobileBridge(), []);
  const [studioState, setStudioState] = useState<CodingStudioPersistedState>(() =>
    loadCodingStudioState(),
  );
  const stateRef = useRef(studioState);
  stateRef.current = studioState;

  const activeProject = useMemo<StudioProject>(() => {
    return (
      studioState.projects.find((p) => p.id === studioState.activeProjectId) ||
      studioState.projects[0]
    );
  }, [studioState.projects, studioState.activeProjectId]);

  const activeChat = useMemo<CodingMessage[]>(() => {
    return studioState.chatsByProject[activeProject.id] || [];
  }, [studioState.chatsByProject, activeProject.id]);

  const activeTerminalCmdHistory = useMemo<string[]>(() => {
    return studioState.terminalHistoryByProject[activeProject.id] || [];
  }, [studioState.terminalHistoryByProject, activeProject.id]);

  // Unified AI Developer Coding Studio Navigation & Bottom Control Dock
  const [activeSection, setActiveSection] = useState<OfficeSectionId>('ide');
  const [controlsOpen, setControlsOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>('agent');
  const [maximizedPane, setMaximizedPane] = useState<MaximizedPane>('none');
  const [showExplorerDesktop, setShowExplorerDesktop] = useState(true);
  const [showAssistantDesktop, setShowAssistantDesktop] = useState(true);
  const [showPreviewSplitDesktop, setShowPreviewSplitDesktop] = useState(true);
  const [showTerminalDesktop, setShowTerminalDesktop] = useState(false);
  const [explorerWidth, setExplorerWidth] = useState(240);
  const [previewWidthPct, setPreviewWidthPct] = useState(38);
  const [terminalHeight, setTerminalHeight] = useState(224);
  const [splitEditorPath, setSplitEditorPath] = useState<string | null>(null);
  const [browserWindowOpen, setBrowserWindowOpen] = useState(false);
  const [browserViewportMode, setBrowserViewportMode] = useState<'desktop' | 'mobile'>('desktop');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [jumpRequest, setJumpRequest] = useState<{ path: string; line: number; nonce: number } | null>(null);

  const startDesktopDrag = useCallback(
    (axis: 'explorer' | 'preview' | 'terminal', e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const startExplorer = explorerWidth;
      const startPreview = previewWidthPct;
      const startTerminal = terminalHeight;
      const onMove = (ev: MouseEvent) => {
        if (axis === 'explorer') {
          setExplorerWidth(Math.max(180, Math.min(420, startExplorer + (ev.clientX - startX))));
        } else if (axis === 'preview') {
          const deltaPct = ((startX - ev.clientX) / Math.max(640, window.innerWidth)) * 100;
          setPreviewWidthPct(Math.max(24, Math.min(62, Math.round(startPreview + deltaPct))));
        } else {
          setTerminalHeight(Math.max(150, Math.min(480, startTerminal + (startY - ev.clientY))));
        }
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [explorerWidth, previewWidthPct, terminalHeight],
  );

  // Runtime Preview Logs (shared across Preview, Debugger, and AI context)
  const [runtimeLogs, setRuntimeLogs] = useState<PreviewConsoleLine[]>([]);
  const runtimeLogsRef = useRef(runtimeLogs);
  runtimeLogsRef.current = runtimeLogs;

  // Editor & Multi-Session TERMUX runtime state (persisted per project)
  const [selectedCode, setSelectedCode] = useState('');
  const initialSessionBundle = useMemo(
    () => resolveSessionsForProject(studioState, studioState.activeProjectId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [termuxSessions, setTermuxSessions] = useState<TermuxSession[]>(() => initialSessionBundle.sessions);
  const [activeTermuxId, setActiveTermuxId] = useState<string>(() => initialSessionBundle.activeId);
  const termuxSessionsRef = useRef(termuxSessions);
  termuxSessionsRef.current = termuxSessions;
  const activeTermuxSession = useMemo<TermuxSession>(() => {
    return (
      termuxSessions.find((s) => s.id === activeTermuxId) ||
      termuxSessions[0]
    );
  }, [termuxSessions, activeTermuxId]);
  const activeTermuxIdRef = useRef(activeTermuxSession.id);
  activeTermuxIdRef.current = activeTermuxSession.id;
  const cwd = activeTermuxSession.cwd;
  const terminalEntries = activeTermuxSession.entries;
  const terminalRunning = activeTermuxSession.running;
  const terminalAiMode = activeTermuxSession.aiMode === 'natural';
  const terminalPlanning = activeTermuxSession.planning;
  const pendingTerminalPlan = activeTermuxSession.pendingPlan;

  const updateTermuxSession = useCallback(
    (sessionId: string, updater: (prev: TermuxSession) => TermuxSession) => {
      setTermuxSessions((prev) => prev.map((s) => (s.id === sessionId ? updater(s) : s)));
    },
    [],
  );

  // Persist current project's Termux sessions whenever they change
  useEffect(() => {
    const projectId = stateRef.current.activeProjectId;
    if (!projectId) return;
    setStudioState((prev) => ({
      ...prev,
      termuxSessionsByProject: {
        ...(prev.termuxSessionsByProject || {}),
        [projectId]: termuxSessions,
      },
      activeTermuxIdByProject: {
        ...(prev.activeTermuxIdByProject || {}),
        [projectId]: activeTermuxId || termuxSessions[0]?.id || '',
      },
    }));
  }, [termuxSessions, activeTermuxId]);

  const workerAbortMapRef = useRef<Record<string, (() => void) | null>>({});
  const workerAbortRef = useRef<(() => void) | null>(null);
  workerAbortRef.current = () => {
    workerAbortMapRef.current[activeTermuxIdRef.current]?.();
  };
  const [terminalDownloads, setTerminalDownloads] = useState<TerminalDownloadItem[]>([]);
  const [terminalInstallHistory, setTerminalInstallHistory] = useState<TerminalInstallRecord[]>([]);
  const [terminalMicActive, setTerminalMicActive] = useState(false);
  const [hostEnv, setHostEnv] = useState<HostToolchainStatus | null>(null);
  const [termuxPermTick, setTermuxPermTick] = useState(0);
  const termuxDiagnostics = useMemo(() => {
    void termuxPermTick;
    return readTermuxBridgeDiagnostics(hostEnv);
  }, [hostEnv, termuxPermTick]);
  const speakTerminalResultRef = useRef(false);

  useEffect(() => {
    let active = true;
    void fetchTermuxEnvironmentStatus().then((status) => {
      if (active && status) {
        setHostEnv(status);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Multimodal upload, link attachments, inline API key prompt & duplicate overwrite confirmation state
  const [referenceImages, setReferenceImages] = useState<ReferenceImageItem[]>([]);
  const referenceImagesRef = useRef(referenceImages);
  referenceImagesRef.current = referenceImages;
  const [attachedLinks, setAttachedLinks] = useState<StudioLinkAttachment[]>([]);
  const attachedLinksRef = useRef(attachedLinks);
  attachedLinksRef.current = attachedLinks;
  const [pendingApiKeyRequest, setPendingApiKeyRequest] = useState<StudioApiKeyRequirement | null>(null);
  const lastSubmittedPromptRef = useRef<{ prompt: string; source: 'text' | 'voice'; attachedPhotos: boolean }>({
    prompt: '',
    source: 'text',
    attachedPhotos: false,
  });
  const [pendingOverwrite, setPendingOverwrite] = useState<{
    files: Array<{ path: string; content: string }>;
    duplicates: string[];
    inspectWithAi: boolean;
  } | null>(null);

  // Independent AI Chat & Speech Turn state + Batched Live Streaming to Editor
  const [aiBusy, setAiBusy] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [streamingEditorFile, setStreamingEditorFile] = useState<StreamingEditorFile | null>(null);
  const [streamingCompletedPaths, setStreamingCompletedPaths] = useState<string[]>([]);
  const [agentStatusLine, setAgentStatusLine] = useState('Done');
  const [agentHasActivity, setAgentHasActivity] = useState(false);
  const [agentSearchingWeb, setAgentSearchingWeb] = useState(false);
  const [agentTerminalCards, setAgentTerminalCards] = useState<AgentTerminalCardItem[]>([]);
  const pendingTerminalApprovalsRef = useRef<Map<string, (approved: boolean) => void>>(new Map());
  const [agentFileBeforeEditMap, setAgentFileBeforeEditMap] = useState<Record<string, string>>({});
  const [agentTestState, setAgentTestState] = useState<AgentTestRunState>({ status: 'idle' });
  const [previewRefreshNonce, setPreviewRefreshNonce] = useState(0);
  const [agentThemeId, setAgentThemeId] = useState<AgentThemeId>(
    () => studioState.settings.agentTheme || loadSavedAgentThemeId(),
  );
  const [ecoMode, setEcoMode] = useState<boolean>(() => Boolean(studioState.settings.ecoMode));
  const speakerProfileRef = useRef<OnDeviceSpeakerProfile | null>(loadOnDeviceSpeakerProfile());
  const [terminalSubTab, setTerminalSubTab] = useState<TerminalSubTab>('shell');
  const [draftVoiceText, setDraftVoiceText] = useState<string | null>(null);
  const activeReqIdRef = useRef<string | null>(null);
  const speakOnReplyRef = useRef(false);
  const autoFixAttemptCountRef = useRef(0);
  const isAutoFixTurnRef = useRef(false);
  const lastConsumedPromptIdRef = useRef<string | null>(null);
  const lastAutoStartCallNonceRef = useRef(0);
  const liveCallUserTurnRef = useRef('');
  const lastLiveModeToggleAtRef = useRef(0);
  const latestStreamTextRef = useRef('');
  const streamFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingTargetRef = useRef<{ path: string; language: StreamingEditorFile['language']; fullContent: string } | null>(null);
  const typingDisplayedLenRef = useRef(0);
  const typingPathRef = useRef('');
  const typingRafRef = useRef<number | null>(null);
  const typingLastTsRef = useRef(0);
  const typingCarryRef = useRef(0);
  const typingVoiceHoldRef = useRef(false);
  const typingClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const executeRawTerminalCommandRef = useRef<((cmd: string, targetSessionId?: string) => Promise<boolean>) | null>(null);
  const runAgentTerminalWithGuardRef = useRef<((cmd: string, targetSessionId?: string) => Promise<{ ok: boolean; cancelled?: boolean; output: string }>) | null>(null);
  const lastStableProjectIssuesRef = useRef(0);
  const lastAutoFixedConsoleSigRef = useRef('');
  const pendingRuntimeErrorsRef = useRef<string[]>([]);
  const runtimeErrorBatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerLightHaptic = useCallback(() => {
    try {
      if (bridge?.vibrateLight) {
        bridge.vibrateLight();
      } else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(10);
      }
    } catch {
      /* ignore haptic unavailable */
    }
  }, [bridge]);

  useEffect(() => {
    if (codingMode) {
      setActiveSection('ide');
      setMaximizedPane('none');
      setMobilePane('agent');
    }
  }, [codingMode]);

  const [agentSteps, setAgentSteps] = useState<AgentStepItem[]>([]);
  const [studioLogs, setStudioLogs] = useState<StudioLogEntry[]>([]);
  const [showLogsPanel, setShowLogsPanel] = useState(false);
  const [showTimelinePanel, setShowTimelinePanel] = useState(false);
  const [pendingDiffProposal, setPendingDiffProposal] = useState<PendingDiffProposal | null>(null);
  const [pendingDestructiveAction, setPendingDestructiveAction] = useState<{
    title: string;
    message: string;
    confirmLabel?: string;
    onConfirm: () => void;
  } | null>(null);
  const [savedTerminalCommands, setSavedTerminalCommands] = useState<SavedTerminalCommand[]>([
    { id: 'preset-test', label: 'Run tests', command: 'test', category: 'test' },
    { id: 'preset-py', label: 'Python version', command: 'python3 --version', category: 'runtime' },
    { id: 'preset-node', label: 'Node version', command: 'node -v', category: 'runtime' },
    { id: 'preset-git', label: 'Git status', command: 'git status', category: 'git' },
    { id: 'preset-ls', label: 'List files', command: 'ls -la', category: 'build' },
  ]);

  const appendStudioLog = useCallback(
    (level: StudioLogLevel, message: string, stepLabel?: string, detail?: string) => {
      setStudioLogs((prev) => [
        ...prev.slice(-119),
        { id: makeNodeId(), at: Date.now(), level, stepLabel, message, detail },
      ]);
    },
    [],
  );

  const advanceAgentStep = useCallback(
    (phase: AgentStepPhase, label: string, status: AgentStepStatus, detail?: string) => {
      setAgentSteps((prev) => {
        const now = Date.now();
        const updated = prev.map((step) =>
          step.status === 'running' && step.phase !== phase
            ? { ...step, status: 'done' as const, finishedAt: now }
            : step,
        );
        const existingIdx = updated.findIndex(
          (s) => s.phase === phase && (phase !== 'fixing' || s.label === label),
        );
        if (existingIdx !== -1) {
          const copy = [...updated];
          copy[existingIdx] = {
            ...copy[existingIdx],
            label,
            detail: detail ?? copy[existingIdx].detail,
            status,
            finishedAt: status === 'running' ? undefined : now,
          };
          return copy;
        }
        return [
          ...updated,
          {
            id: makeNodeId(),
            phase,
            label,
            detail,
            status,
            startedAt: now,
            finishedAt: status === 'running' ? undefined : now,
          },
        ];
      });
    },
    [],
  );

  const [voiceListening, setVoiceListening] = useState(false);
  const [voicePartial, setVoicePartial] = useState('');
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [voicePhase, setVoicePhase] = useState<VoiceConversationPhase>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [clarificationPrompt, setClarificationPrompt] = useState<string | null>(null);

  const browserRecRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const browserVadRef = useRef<BrowserMicMonitor | null>(null);
  const terminalVoiceTargetRef = useRef(false);
  const ttsTailUntilRef = useRef(0);
  const speechGuardLockRef = useRef(false);
  const lastVoiceTranscriptRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const continuousLoopRef = useRef(
    studioState.settings.voice.continuousLoop ||
      studioState.settings.voice.voiceInputMode === 'continuous',
  );
  continuousLoopRef.current =
    studioState.settings.voice.continuousLoop ||
    studioState.settings.voice.voiceInputMode === 'continuous';

  // Live Duplex AI Voice Call Session state (persists across Office section tabs)
  const audioSessionRef = useRef<MyraaAudioSession | null>(null);
  const [callState, setCallState] = useState<LiveState>('disconnected');
  const [callSeconds, setCallSeconds] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [callTranscript, setCallTranscript] = useState<CodingMessage[]>([]);
  const [officeOpsLog, setOfficeOpsLog] = useState<OfficeOperationLog[]>([]);

  const declaredTermuxPackages = useMemo(() => {
    const manifestNode = activeProject.nodes.find(
      (n) => n.kind === 'file' && n.path === '.termux-packages.json',
    );
    if (!manifestNode?.content) return [];
    try {
      const parsed = JSON.parse(manifestNode.content);
      const deps = parsed?.packages;
      if (!deps || typeof deps !== 'object') return [];
      return Object.entries(deps).map(([name, val]: [string, any]) => ({
        name,
        version: typeof val === 'string' ? val : String(val?.version || 'latest'),
        note: typeof val?.note === 'string' ? val.note : undefined,
      }));
    } catch {
      return [];
    }
  }, [activeProject.nodes]);

  // Count project diagnostics for Sidebar badge and conditional bottom Fix button
  // Deferred while streaming tokens into the editor to avoid O(project) lag on every chunk.
  const totalProjectIssues = useMemo(() => {
    if (streamingEditorFile) {
      return lastStableProjectIssuesRef.current;
    }
    let count = 0;
    for (const node of activeProject.nodes) {
      if (node.kind !== 'file' || node.path.startsWith('dist/')) continue;
      count += analyzeCodeDiagnostics(node.content || '', node.language || 'text').length;
    }
    lastStableProjectIssuesRef.current = count;
    return count;
  }, [activeProject.nodes, streamingEditorFile]);

  const hasTerminalError = useMemo(
    () => terminalEntries.some((e) => e.kind === 'stderr'),
    [terminalEntries],
  );
  const hasRuntimeError = useMemo(
    () => runtimeLogs.some((l) => l.level === 'error'),
    [runtimeLogs],
  );
  const hasAnyStudioError =
    totalProjectIssues > 0 ||
    hasTerminalError ||
    hasRuntimeError ||
    agentTestState.status === 'failing';

  // Call duration timer
  useEffect(() => {
    if (callState !== 'listening' && callState !== 'speaking') return;
    const id = setInterval(() => {
      setCallSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [callState]);

  // Debounced persistence (400ms) so live streaming never blocks frames with synchronous localStorage writes
  const saveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (saveDebounceRef.current) {
      clearTimeout(saveDebounceRef.current);
    }
    saveDebounceRef.current = setTimeout(() => {
      saveCodingStudioState(stateRef.current);
      saveDebounceRef.current = null;
    }, 400);
  }, [studioState]);

  useEffect(() => {
    return () => {
      if (saveDebounceRef.current) {
        clearTimeout(saveDebounceRef.current);
        saveDebounceRef.current = null;
      }
      saveCodingStudioState(stateRef.current);
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setStatusBanner(msg);
    setTimeout(() => {
      setStatusBanner((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const updateProject = useCallback(
    (projectId: string, updater: (prev: StudioProject) => StudioProject) => {
      setStudioState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? updater(p) : p)),
      }));
    },
    [],
  );

  // Mark-LVIII HUD Backdrop, Undo Stack, Autonomous Build, Deep Review & Grounded Research
  const [hudBackdrop, setHudBackdrop] = useState<CyberHudBackdrop>('grid');
  const [undoTick, setUndoTick] = useState(0);
  const canUndo = useMemo(() => {
    void undoTick;
    return canUndoProject(activeProject.id);
  }, [activeProject.id, undoTick]);
  const undoLabel = useMemo(() => {
    void undoTick;
    return peekUndoLabel(activeProject.id);
  }, [activeProject.id, undoTick]);

  const [autoBuildState, setAutoBuildState] = useState<AutoBuildPanelState>({
    running: false,
    phase: '',
    message: '',
    summary: '',
    files: [],
    reviewProblems: [],
    error: null,
  });
  const [deepReviewState, setDeepReviewState] = useState<{
    loading: boolean;
    summary: string;
    findings: CodeReviewFinding[];
    error: string | null;
  }>({ loading: false, summary: '', findings: [], error: null });
  const [researchState, setResearchState] = useState<{
    loading: boolean;
    result: DeepResearchResult | null;
    error: string | null;
  }>({ loading: false, result: null, error: null });

  const recordUndoSnapshot = useCallback((project: StudioProject, label: string) => {
    pushUndoSnapshot(project, label);
    setUndoTick((t) => t + 1);
  }, []);

  const handleUndoWorkspace = useCallback((): { ok: boolean; message: string } => {
    const current =
      stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
      stateRef.current.projects[0];
    const outcome = undoLastSnapshot(current);
    setUndoTick((t) => t + 1);
    if (!outcome) {
      showToast('Nothing to undo in this project.');
      return { ok: false, message: 'No workspace snapshots available to undo.' };
    }
    updateProject(current.id, () => outcome.restored);
    const msg = `Undid "${outcome.label}" (${outcome.detail}).`;
    showToast(msg);
    return { ok: true, message: msg };
  }, [showToast, updateProject]);

  const handleAutonomousBuild = useCallback(
    async (rawPrompt: string) => {
      const prompt = rawPrompt.trim();
      if (!prompt || autoBuildState.running) return;
      const current =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];

      setAutoBuildState({
        running: true,
        phase: 'planning',
        message: 'Designing dependency-ordered architecture...',
        summary: '',
        files: [],
        reviewProblems: [],
        error: null,
      });

      try {
        const result = await requestAutonomousBuild({
          prompt,
          project: current,
          onEvent: (ev: AutonomousBuildEvent) => {
            if (ev.type === 'phase') {
              setAutoBuildState((prev) => ({
                ...prev,
                phase: ev.phase,
                message: ev.message,
              }));
            } else if (ev.type === 'plan') {
              setAutoBuildState((prev) => ({
                ...prev,
                summary: ev.summary,
                files: ev.files.map((f) => ({
                  path: f.path,
                  action: f.action,
                  state: 'waiting',
                })),
              }));
            } else if (ev.type === 'file_state') {
              setAutoBuildState((prev) => ({
                ...prev,
                files: prev.files.map((f) =>
                  f.path === ev.path ? { ...f, state: ev.state, bytes: ev.bytes } : f,
                ),
              }));
            } else if (ev.type === 'done') {
              setAutoBuildState((prev) => ({
                ...prev,
                running: false,
                phase: 'complete',
                message: 'Autonomous build verified.',
                summary: ev.summary,
                reviewProblems: ev.reviewProblems || [],
              }));
            }
          },
        });

        const latest =
          stateRef.current.projects.find((p) => p.id === current.id) || current;
        if (result.files.length > 0) {
          recordUndoSnapshot(latest, `Auto Build: ${prompt.slice(0, 48)}`);
          const safety = validatePatchSafety(latest, result.files);
          const nextProj = applyPatchesToProject(latest, safety.accepted);
          updateProject(latest.id, () => nextProj);
          if (safety.blocked.length > 0) {
            showToast(
              `Auto Build applied ${safety.accepted.length} file(s); blocked ${safety.blocked.length} unsafe rewrite(s).`,
            );
          } else {
            showToast(`Autonomous Build generated ${safety.accepted.length} file(s) & cross-checked.`);
          }
          setActiveSection('ide');
          setShowPreviewSplitDesktop(true);
        }
        setAutoBuildState((prev) => ({
          ...prev,
          running: false,
          phase: 'complete',
          message: `Completed (${result.files.length} files).`,
        }));
      } catch (err: any) {
        setAutoBuildState((prev) => ({
          ...prev,
          running: false,
          phase: 'error',
          message: 'Autonomous build stopped.',
          error: err?.message || 'Autonomous build failed.',
        }));
      }
    },
    [autoBuildState.running, recordUndoSnapshot, showToast, updateProject],
  );

  const handleRunDeepReview = useCallback(async () => {
    const current =
      stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
      stateRef.current.projects[0];
    setDeepReviewState({ loading: true, summary: '', findings: [], error: null });
    try {
      const res = await requestDeepResearchOrReview({
        mode: 'review',
        query: 'Audit code correctness, edge cases, security, and cross-file contracts.',
        project: current,
        runtimeLogs: runtimeLogsRef.current.map((l) => `[${l.level}] ${l.text}`),
      });
      setDeepReviewState({
        loading: false,
        summary: res.summary,
        findings: res.findings || [],
        error: null,
      });
    } catch (err: any) {
      setDeepReviewState({
        loading: false,
        summary: '',
        findings: [],
        error: err?.message || 'Deep AI audit failed.',
      });
    }
  }, []);

  const handleRunResearch = useCallback(async (query: string) => {
    const current =
      stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
      stateRef.current.projects[0];
    setResearchState({ loading: true, result: null, error: null });
    try {
      const res = await requestDeepResearchOrReview({
        mode: 'research',
        query,
        project: current,
      });
      setResearchState({ loading: false, result: res, error: null });
    } catch (err: any) {
      setResearchState({
        loading: false,
        result: null,
        error: err?.message || 'Web research failed.',
      });
    }
  }, []);

  const appendChatMessages = useCallback(
    (projectId: string, ...items: CodingMessage[]) => {
      setStudioState((prev) => {
        const current = prev.chatsByProject[projectId] || [];
        return {
          ...prev,
          chatsByProject: {
            ...prev.chatsByProject,
            [projectId]: [...current.slice(-60), ...items],
          },
        };
      });
    },
    [],
  );

  const activeCallChatIdsRef = useRef<{ user: string | null; model: string | null }>({
    user: null,
    model: null,
  });

  const appendCallTranscriptChunk = useCallback(
    (role: 'user' | 'model' | 'system', rawText: string, syncToActiveChat = true) => {
      const piece = rawText;
      if (!piece.trim()) return;
      setCallTranscript((prev) => {
        const last = prev[prev.length - 1];
        if (role !== 'system' && last && last.role === role) {
          const needsSpace =
            last.text.length > 0 &&
            !/\s$/.test(last.text) &&
            !/^[\s.,!?;:']/.test(piece);
          const merged = `${last.text}${needsSpace ? ' ' : ''}${piece}`;
          return [...prev.slice(0, -1), { ...last, text: merged, at: Date.now() }];
        }
        return [
          ...prev.slice(-49),
          {
            id: makeNodeId(),
            role,
            text: piece.trim(),
            at: Date.now(),
            source: 'voice',
          },
        ];
      });

      if (syncToActiveChat && role !== 'system') {
        const otherRole = role === 'user' ? 'model' : 'user';
        activeCallChatIdsRef.current[otherRole] = null;
        setStudioState((prev) => {
          const projectId = prev.activeProjectId;
          const current = prev.chatsByProject[projectId] || [];
          const last = current[current.length - 1];
          const activeId = activeCallChatIdsRef.current[role];
          if (activeId && last && last.id === activeId && last.role === role) {
            const needsSpace =
              last.text.length > 0 &&
              !/\s$/.test(last.text) &&
              !/^[\s.,!?;:']/.test(piece);
            const merged = `${last.text}${needsSpace ? ' ' : ''}${piece}`;
            return {
              ...prev,
              chatsByProject: {
                ...prev.chatsByProject,
                [projectId]: [...current.slice(0, -1), { ...last, text: merged, at: Date.now() }],
              },
            };
          }
          const newId = makeNodeId();
          activeCallChatIdsRef.current[role] = newId;
          return {
            ...prev,
            chatsByProject: {
              ...prev.chatsByProject,
              [projectId]: [
                ...current.slice(-60),
                {
                  id: newId,
                  role,
                  text: piece.trim(),
                  at: Date.now(),
                  source: 'voice',
                },
              ],
            },
          };
        });
      }
    },
    [],
  );

  // Hooks used by Gemini Live voice call tool execution
  const officeToolHooksRef = useRef<OfficeToolExecutionHooks>({
    getProject: () =>
      stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
      stateRef.current.projects[0],
    setProject: () => {},
    createAndSelectProject: () => activeProject,
  });

  officeToolHooksRef.current = {
    getProject: () =>
      stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
      stateRef.current.projects[0],
    setProject: (nextProj, opSummary) => {
      const prevProj =
        stateRef.current.projects.find((p) => p.id === nextProj.id) || stateRef.current.projects[0];
      if (
        prevProj &&
        opSummary &&
        (opSummary.operation === 'write_file' ||
          opSummary.operation === 'delete_file' ||
          opSummary.operation === 'rename_file')
      ) {
        recordUndoSnapshot(prevProj, `${opSummary.operation}: ${opSummary.detail}`);
      }
      if (opSummary?.operation === 'write_file' && opSummary.detail) {
        const prevFileNode = prevProj?.nodes.find((n) => n.kind === 'file' && n.path === opSummary.detail);
        if (prevFileNode && !isBinaryImageAssetPath(prevFileNode.path)) {
          setAgentFileBeforeEditMap((prev) =>
            prev[prevFileNode.path] !== undefined
              ? prev
              : { ...prev, [prevFileNode.path]: prevFileNode.content || '' },
          );
        }
      }
      setStudioState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === nextProj.id ? nextProj : p)),
      }));
      if (opSummary) {
        setOfficeOpsLog((prev) => [
          ...prev.slice(-49),
          {
            id: makeNodeId(),
            at: Date.now(),
            operation: opSummary.operation,
            detail: opSummary.detail,
            status: opSummary.status || 'ok',
          },
        ]);
        appendCallTranscriptChunk('system', `${opSummary.operation}: ${opSummary.detail}`);
        if (opSummary.operation === 'write_file') {
          setAgentHasActivity(true);
          setAgentStatusLine('Done');
          setPreviewRefreshNonce((n) => n + 1);
          setShowPreviewSplitDesktop(true);
          triggerLightHaptic();
          const writtenNode = nextProj.nodes.find((n) => n.kind === 'file' && n.path === opSummary.detail);
          if (writtenNode && !isBinaryImageAssetPath(writtenNode.path)) {
            typingVoiceHoldRef.current = true;
            startOrFeedLiveTypingRef.current(
              writtenNode.path,
              writtenNode.language || 'text',
              writtenNode.content || '',
            );
          }
        }
      }
    },
    createAndSelectProject: (name, template) => {
      const created = createStarterProject(template, name);
      setStudioState((prev) => ({
        ...prev,
        projects: [created, ...prev.projects],
        activeProjectId: created.id,
        recentProjectIds: [created.id, ...prev.recentProjectIds].slice(0, 8),
        chatsByProject: { ...prev.chatsByProject, [created.id]: [] },
      }));
      setOfficeOpsLog((prev) => [
        ...prev.slice(-49),
        {
          id: makeNodeId(),
          at: Date.now(),
          operation: 'create_project',
          detail: `${created.name} (${created.template})`,
          status: 'ok',
        },
      ]);
      appendCallTranscriptChunk('system', `create_project: ${created.name} (${created.template})`);
      return created;
    },
    getRuntimeLogs: () => runtimeLogsRef.current.map((l) => `[${l.level}] ${l.text}`),
    runCommandWithGuard: (command: string) =>
      runAgentTerminalWithGuardRef.current
        ? runAgentTerminalWithGuardRef.current(command)
        : Promise.resolve({ ok: false, output: 'Terminal runner not initialized.' }),
  };

  // Stop any Coding Studio speech playback cleanly
  const stopCodingSpeech = useCallback(() => {
    if (bridge?.stopCodingSpeech) {
      bridge.stopCodingSpeech();
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
    speechGuardLockRef.current = false;
    ttsTailUntilRef.current = Date.now() + 260;
    setVoiceSpeaking(false);
    setVoicePhase((cur) => (cur === 'speaking' ? 'idle' : cur));
  }, [bridge]);

  const speakCodingAnswer = useCallback(
    (replyText: string) => {
      const spoken = buildSpokenCodingSummary(replyText);
      if (!spoken) {
        setVoicePhase('idle');
        return;
      }
      speechGuardLockRef.current = true;
      setVoicePhase('speaking');
      if (bridge?.codingSpeak) {
        bridge.codingSpeak(spoken);
        return;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(spoken);
          utter.lang =
            stateRef.current.settings.voice.language === 'auto'
              ? 'en-US'
              : stateRef.current.settings.voice.language;
          utter.onstart = () => {
            speechGuardLockRef.current = true;
            setVoiceSpeaking(true);
            setVoicePhase('speaking');
          };
          utter.onend = () => {
            speechGuardLockRef.current = false;
            ttsTailUntilRef.current = Date.now() + 650;
            setVoiceSpeaking(false);
            setVoicePhase('complete');
            if (continuousLoopRef.current) {
              setTimeout(() => toggleCodingMicRef.current(true, 'assistant'), 700);
            } else {
              setTimeout(() => setVoicePhase((cur) => (cur === 'complete' ? 'idle' : cur)), 900);
            }
          };
          utter.onerror = () => {
            speechGuardLockRef.current = false;
            ttsTailUntilRef.current = Date.now() + 300;
            setVoiceSpeaking(false);
            setVoicePhase('idle');
          };
          window.speechSynthesis.speak(utter);
        } catch {
          speechGuardLockRef.current = false;
          setVoiceSpeaking(false);
          setVoicePhase('idle');
        }
      } else {
        speechGuardLockRef.current = false;
        setVoicePhase('idle');
      }
    },
    [bridge],
  );

  // Live Duplex AI Voice Call lifecycle
  const endOfficeVoiceCall = useCallback(() => {
    const s = audioSessionRef.current;
    audioSessionRef.current = null;
    if (s) {
      s.disconnect();
    }
    setCallState('disconnected');
    setMicMuted(false);
    setSpeakerMuted(false);
  }, []);

  const startOfficeVoiceCall = useCallback(async () => {
    if (audioSessionRef.current) {
      audioSessionRef.current.disconnect();
      audioSessionRef.current = null;
    }
    stopCodingSpeech();
    setCallError(null);
    setCallSeconds(0);
    setMicMuted(false);
    setSpeakerMuted(false);

    const project =
      stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
      stateRef.current.projects[0];

    const contextSummary = buildWorkspaceContext(
      project,
      selectedCode,
      terminalEntries.slice(-6).map((e) => e.text),
      runtimeLogsRef.current.map((l) => `[${l.level}] ${l.text}`),
    );

    const session = new MyraaAudioSession({
      onlyMyVoiceProfile: speakerProfileRef.current,
      voiceStopDelayMs: 900,
      onSpeakerRejected: () => {
        setAgentStatusLine('Only My Voice: waiting');
      },
      connection: {
        createSocket: () =>
          new CodingOfficeTransport({
            contextSummary,
            voiceName: 'Zephyr',
            language: stateRef.current.settings.voice.language,
            projectName: project.name,
          }),
      },
      onStateChange: (next) => {
        setCallState(next);
        if (next === 'disconnected') {
          audioSessionRef.current = null;
        }
      },
      onTranscription: (role, text) => {
        appendCallTranscriptChunk(role, text);
        if (role === 'user') {
          liveCallUserTurnRef.current = `${liveCallUserTurnRef.current} ${text}`.trim().slice(-240);
          const candidate = liveCallUserTurnRef.current;
          const toggleHit =
            detectCodingModeToggle(candidate) ||
            (/\b(coding\s+mode\s+(?:on|off|chalu(?:\s+karo|\s+kardo)?|band(?:\s+karo|\s+kardo)?)|studio\s+kholo)\b/i.test(
              candidate,
            )
              ? detectCodingModeToggle(
                  candidate.match(
                    /\b(coding\s+mode\s+(?:on|off|chalu(?:\s+karo|\s+kardo)?|band(?:\s+karo|\s+kardo)?)|studio\s+kholo)\b/i,
                  )![0],
                )
              : null);
          const now = Date.now();
          if (toggleHit && now - lastLiveModeToggleAtRef.current > 1800) {
            lastLiveModeToggleAtRef.current = now;
            liveCallUserTurnRef.current = '';
            onToggleCodingMode?.(toggleHit.enabled);
            if (toggleHit.enabled) {
              setActiveSection('ide');
              setMaximizedPane('none');
              setMobilePane('agent');
            }
            showToast(toggleHit.confirmationText);
          }
          const themeHit = parseAgentThemeCommand(text);
          if (themeHit) {
            setAgentThemeId(themeHit.id);
            saveAgentThemeId(themeHit.id);
            setStudioState((prev) => ({
              ...prev,
              settings: { ...prev.settings, agentTheme: themeHit.id },
            }));
          }
        } else {
          liveCallUserTurnRef.current = '';
        }
      },
      onToolCall: async (_name, args, callback) => {
        const result = await executeOfficeWorkspaceAction(args || {}, officeToolHooksRef.current);
        callback(result);
      },
      onError: (errMsg) => {
        setCallError(errMsg);
        setCallState('disconnected');
        audioSessionRef.current = null;
        showToast(errMsg);
        const sid = activeTermuxIdRef.current;
        if (sid) {
          updateTermuxSession(sid, (s) => ({
            ...s,
            entries: [
              ...s.entries,
              createTerminalEntry('stderr', `CALL AI error: ${errMsg}`),
            ],
          }));
        }
      },
    });

    audioSessionRef.current = session;
    await session.connect(true);
  }, [appendCallTranscriptChunk, selectedCode, showToast, stopCodingSpeech, terminalEntries, updateTermuxSession]);

  // Cleanup live voice call on unmount
  useEffect(() => {
    return () => {
      if (audioSessionRef.current) {
        audioSessionRef.current.disconnect();
        audioSessionRef.current = null;
      }
    };
  }, []);

  const clearStreamingStreamState = useCallback(() => {
    if (streamFlushTimerRef.current) {
      clearTimeout(streamFlushTimerRef.current);
      streamFlushTimerRef.current = null;
    }
    if (typingClearTimerRef.current) {
      clearTimeout(typingClearTimerRef.current);
      typingClearTimerRef.current = null;
    }
    if (typingRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(typingRafRef.current);
      typingRafRef.current = null;
    }
    typingTargetRef.current = null;
    typingDisplayedLenRef.current = 0;
    typingPathRef.current = '';
    typingLastTsRef.current = 0;
    typingCarryRef.current = 0;
    typingVoiceHoldRef.current = false;
    latestStreamTextRef.current = '';
    setStreamingEditorFile(null);
    setStreamingCompletedPaths([]);
  }, []);

  const startOrFeedLiveTyping = useCallback(
    (targetPath: string, language: StreamingEditorFile['language'], fullContent: string) => {
      if (typingClearTimerRef.current) {
        clearTimeout(typingClearTimerRef.current);
        typingClearTimerRef.current = null;
      }
      if (typingPathRef.current !== targetPath) {
        typingPathRef.current = targetPath;
        typingDisplayedLenRef.current = 0;
        typingLastTsRef.current = 0;
        typingCarryRef.current = 0;
      } else if (fullContent.length < typingDisplayedLenRef.current) {
        typingDisplayedLenRef.current = Math.max(0, fullContent.length);
      }
      typingTargetRef.current = { path: targetPath, language, fullContent };

      if (typeof requestAnimationFrame !== 'function') {
        typingDisplayedLenRef.current = fullContent.length;
        setStreamingEditorFile({
          path: targetPath,
          language,
          content: fullContent,
          lineCount: fullContent.split('\n').length,
        });
        return;
      }

      if (typingRafRef.current !== null) return;

      const stepFrame = (nowTs?: number) => {
        const target = typingTargetRef.current;
        if (!target) {
          typingRafRef.current = null;
          typingLastTsRef.current = 0;
          typingCarryRef.current = 0;
          return;
        }
        const totalLen = target.fullContent.length;
        const curLen = typingDisplayedLenRef.current;
        const remaining = totalLen - curLen;
        if (remaining <= 0) {
          typingRafRef.current = null;
          typingLastTsRef.current = 0;
          typingCarryRef.current = 0;
          setStreamingEditorFile({
            path: target.path,
            language: target.language,
            content: target.fullContent,
            lineCount: target.fullContent.split('\n').length,
          });
          if (typingVoiceHoldRef.current) {
            typingVoiceHoldRef.current = false;
            typingClearTimerRef.current = setTimeout(() => {
              typingClearTimerRef.current = null;
              setStreamingEditorFile(null);
            }, 320);
          }
          return;
        }

        const now = typeof nowTs === 'number'
          ? nowTs
          : (typeof performance !== 'undefined' ? performance.now() : Date.now());
        const dtSec = typingLastTsRef.current > 0
          ? Math.max(0.008, Math.min(0.08, (now - typingLastTsRef.current) / 1000))
          : 1 / 60;
        typingLastTsRef.current = now;

        const rawAdvance = computeAdaptiveTypingChars(remaining, dtSec, ecoMode);
        typingCarryRef.current += rawAdvance;
        const step = Math.floor(typingCarryRef.current);
        if (step >= 1) {
          typingCarryRef.current -= step;
          const nextLen = Math.min(totalLen, curLen + step);
          typingDisplayedLenRef.current = nextLen;
          const slice = target.fullContent.slice(0, nextLen);
          setStreamingEditorFile({
            path: target.path,
            language: target.language,
            content: slice,
            lineCount: slice.split('\n').length,
          });

          if (nextLen >= totalLen) {
            typingRafRef.current = null;
            typingLastTsRef.current = 0;
            typingCarryRef.current = 0;
            if (typingVoiceHoldRef.current) {
              typingVoiceHoldRef.current = false;
              typingClearTimerRef.current = setTimeout(() => {
                typingClearTimerRef.current = null;
                setStreamingEditorFile(null);
              }, 320);
            }
            return;
          }
        }

        typingRafRef.current = requestAnimationFrame(stepFrame);
      };

      typingRafRef.current = requestAnimationFrame(stepFrame);
    },
    [ecoMode],
  );

  const startOrFeedLiveTypingRef = useRef(startOrFeedLiveTyping);
  startOrFeedLiveTypingRef.current = startOrFeedLiveTyping;

  const flushStreamToEditor = useCallback(
    (partialText: string) => {
      const project =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];
      const progress = parseStreamingFilesProgress(partialText, project.activePath);
      setStreamingReply(partialText);
      setStreamingCompletedPaths(
        progress.completedPatches.map((p) => p.path).filter((p) => !isBinaryImageAssetPath(p)),
      );

      if (progress.activeFile && !isBinaryImageAssetPath(progress.activeFile.path)) {
        const lineCount = progress.activeFile.content.split('\n').length;
        const targetPath = progress.activeFile.path;
        setAgentHasActivity(true);
        const existingNode = project.nodes.find((n) => n.kind === 'file' && n.path === targetPath);
        if (existingNode) {
          setAgentFileBeforeEditMap((prev) =>
            prev[targetPath] !== undefined ? prev : { ...prev, [targetPath]: existingNode.content || '' },
          );
        }
        typingVoiceHoldRef.current = false;
        startOrFeedLiveTyping(
          targetPath,
          progress.activeFile.language,
          progress.activeFile.content,
        );
        setAgentStatusLine(`Writing ${targetPath}`);
        advanceAgentStep(
          'writing',
          `Writing ${targetPath}`,
          'running',
          `${lineCount} lines`,
        );

        const needsTabFocus =
          project.activePath !== targetPath ||
          !project.openPaths.includes(targetPath) ||
          !project.nodes.some((n) => n.path === targetPath);
        if (needsTabFocus) {
          updateProject(project.id, (prev) => {
            const hasNode = prev.nodes.some((n) => n.path === targetPath);
            const nextNodes = hasNode
              ? prev.nodes
              : upsertVirtualNode(prev.nodes, targetPath, 'file', '');
            const nextOpen = prev.openPaths.includes(targetPath)
              ? prev.openPaths
              : [...prev.openPaths, targetPath];
            return {
              ...prev,
              nodes: nextNodes,
              openPaths: nextOpen,
              activePath: targetPath,
            };
          });
        }
      } else if (partialText.trim()) {
        setAgentStatusLine('Planning');
      }
    },
    [advanceAgentStep, startOrFeedLiveTyping, updateProject],
  );

  const scheduleStreamFlush = useCallback(
    (partialText: string) => {
      latestStreamTextRef.current = partialText;
      if (streamFlushTimerRef.current) return;
      streamFlushTimerRef.current = setTimeout(() => {
        streamFlushTimerRef.current = null;
        flushStreamToEditor(latestStreamTextRef.current);
      }, 36);
    },
    [flushStreamToEditor],
  );

  const announceAutoFixComplete = useCallback(
    (fixedPaths: string[]) => {
      const targetFile = fixedPaths[0] || 'your app';
      const fixSpeech = `Fixed the error in ${targetFile}. What should I do next?`;
      appendCallTranscriptChunk('model', fixSpeech, callState === 'disconnected');
      if (audioSessionRef.current && callState !== 'disconnected') {
        audioSessionRef.current.sendText(
          `Tell the user in 1 short sentence what was fixed in ${targetFile}, then ask "What should I do next?"`,
        );
      } else {
        speakCodingAnswer(fixSpeech);
      }
    },
    [appendCallTranscriptChunk, callState, speakCodingAnswer],
  );

  const applyAiResponseAndVerify = useCallback(
    (projectId: string, replyText: string, isAutoFixPass: boolean): WorkspaceOperations => {
      const latestProject =
        stateRef.current.projects.find((p) => p.id === projectId) || stateRef.current.projects[0];
      const ops = extractWorkspaceOperations(replyText, latestProject.activePath);
      const hasWorkspaceChanges =
        ops.patches.length > 0 ||
        ops.deletes.length > 0 ||
        ops.renames.length > 0 ||
        ops.installs.length > 0;

      if (!hasWorkspaceChanges) {
        setAgentStatusLine('Ready');
        return ops;
      }

      const safety = validatePatchSafety(latestProject, ops.patches);
      if (safety.blocked.length > 0) {
        showToast(
          `Blocked ${safety.blocked.length} unsafe edit(s): ${safety.blocked[0].path} (${safety.blocked[0].reason})`,
        );
      }

      const safeOps: WorkspaceOperations = {
        ...ops,
        patches: safety.accepted,
      };
      if (
        safeOps.patches.length === 0 &&
        safeOps.deletes.length === 0 &&
        safeOps.renames.length === 0 &&
        safeOps.installs.length === 0
      ) {
        setAgentStatusLine('Ready');
        return safeOps;
      }

      const primaryFileLabel = safeOps.patches[0]?.path || 'project files';
      advanceAgentStep(
        'writing',
        `Writing ${primaryFileLabel}`,
        'done',
        `${safeOps.patches.length} file(s) written`,
      );
      appendStudioLog(
        'info',
        `Wrote ${safeOps.patches.map((p) => p.path).join(', ') || 'workspace changes'}`,
        'Writing',
      );

      recordUndoSnapshot(
        latestProject,
        isAutoFixPass
          ? `AI Auto-Fix (${autoFixAttemptCountRef.current}/${MAX_AUTO_FIX_ATTEMPTS})`
          : `AI Edit (${safeOps.patches[0]?.path || safeOps.renames[0]?.to || 'workspace'})`,
      );
      setAgentFileBeforeEditMap((prev) => {
        const next = { ...prev };
        for (const p of safeOps.patches) {
          if (isBinaryImageAssetPath(p.path)) continue;
          if (next[p.path] === undefined) {
            const existing = latestProject.nodes.find((n) => n.kind === 'file' && n.path === p.path);
            if (existing) next[p.path] = existing.content || '';
          }
        }
        return next;
      });

      const appliedProject = applyWorkspaceOperations(latestProject, safeOps);
      const nonBinaryPatches = safeOps.patches.filter((p) => !isBinaryImageAssetPath(p.path));
      const primaryPatch =
        nonBinaryPatches.find((p) => p.path === 'index.html') ||
        nonBinaryPatches[0] ||
        safeOps.patches[0];
      const focusedProject: StudioProject = primaryPatch
        ? {
            ...appliedProject,
            openPaths: appliedProject.openPaths.includes(primaryPatch.path)
              ? appliedProject.openPaths
              : [...appliedProject.openPaths, primaryPatch.path],
            activePath: primaryPatch.path,
            updatedAt: Date.now(),
          }
        : { ...appliedProject, updatedAt: Date.now() };

      updateProject(latestProject.id, () => focusedProject);
      setAgentHasActivity(true);
      setPreviewRefreshNonce((n) => n + 1);

      const errorDiags: Array<{ path: string; line: number; message: string }> = [];
      for (const node of focusedProject.nodes) {
        if (node.kind !== 'file' || node.path.startsWith('dist/')) continue;
        const diags = analyzeCodeDiagnostics(node.content || '', node.language || 'text');
        for (const d of diags) {
          if (d.severity === 'error') {
            errorDiags.push({ path: node.path, line: d.line, message: d.message });
          }
        }
      }

      const hasWebOutput = focusedProject.nodes.some(
        (n) => n.kind === 'file' && (n.path.endsWith('.html') || n.path.endsWith('.htm')),
      );

      if (ops.patches.length > 0) {
        setActiveSection('ide');
        setMaximizedPane('none');
        if (hasWebOutput) {
          setShowPreviewSplitDesktop(true);
        }
        setMobilePane((cur) =>
          cur === 'agent' ? 'agent' : hasWebOutput && errorDiags.length === 0 ? 'split' : 'editor',
        );
      }

      const apiKeyReq = parseNeedApiKeyDirective(replyText);
      if (apiKeyReq) {
        setPendingApiKeyRequest(apiKeyReq);
      }

      if (errorDiags.length > 0 && autoFixAttemptCountRef.current < MAX_AUTO_FIX_ATTEMPTS) {
        autoFixAttemptCountRef.current += 1;
        const attemptNum = autoFixAttemptCountRef.current;
        setAgentStatusLine('Fixing');
        setAgentTestState({
          status: 'fixing',
          detail: `${errorDiags[0].path}:${errorDiags[0].line} (${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS})`,
        });
        advanceAgentStep(
          'fixing',
          `Fixing (attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS})`,
          'running',
          `${errorDiags.length} syntax issue(s) found`,
        );
        appendStudioLog(
          'warning',
          `Detected ${errorDiags.length} issue(s); starting auto-fix attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS}.`,
          'Fixing',
          errorDiags
            .slice(0, 4)
            .map((d) => `${d.path}:${d.line} - ${d.message}`)
            .join('\n'),
        );
        showToast(
          `Found ${errorDiags.length} issue(s) — auto-fixing (${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS})...`,
        );
        const fixSummary = errorDiags
          .slice(0, 6)
          .map((d) => `${d.path}:${d.line} - ${d.message}`)
          .join('\n');
        setTimeout(() => {
          void sendPromptRef.current(
            `Fix these syntax errors immediately across the project (attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS}) and output complete corrected FILE: blocks:\n${fixSummary}`,
            'text',
            true,
          );
        }, 140);
      } else if (errorDiags.length > 0) {
        setAgentStatusLine('Needs fix');
        setAgentTestState({
          status: 'failing',
          detail: `${errorDiags[0].path}:${errorDiags[0].line} - ${errorDiags[0].message}`,
        });
        advanceAgentStep(
          'summary',
          'Summary',
          'error',
          `${errorDiags.length} issue(s) remain after ${MAX_AUTO_FIX_ATTEMPTS} attempts`,
        );
        appendStudioLog(
          'error',
          `${errorDiags.length} syntax issue(s) remain after ${MAX_AUTO_FIX_ATTEMPTS} auto-fix attempts.`,
          'Summary',
        );
        showToast(
          `${errorDiags.length} issue(s) remain — inspect in Debugger or click Fix.`,
        );
      } else {
        const hasRunnableTests = focusedProject.nodes.some(
          (n) =>
            n.kind === 'file' &&
            (/\.test\.[jt]sx?$/i.test(n.path) ||
              /(?:^|\/)test_[^/]+\.py$/i.test(n.path) ||
              (n.path === 'package.json' && (n.content || '').includes('"test"'))),
        );

        if (
          hasRunnableTests &&
          executeRawTerminalCommandRef.current &&
          autoFixAttemptCountRef.current < MAX_AUTO_FIX_ATTEMPTS
        ) {
          setAgentStatusLine('Running tests');
          setAgentTestState({ status: 'running', detail: 'Verifying generated tests' });
          advanceAgentStep('testing', 'Running tests', 'running', 'Verifying project test suite');
          void executeRawTerminalCommandRef.current('test').then((testsPassed) => {
            if (testsPassed) {
              setAgentStatusLine('Done');
              setAgentTestState({ status: 'passed', detail: 'All assertions passed' });
              advanceAgentStep('testing', 'Tests passed', 'done', 'All assertions passed');
              advanceAgentStep('summary', 'Done', 'done', 'Verified with tests passing');
              triggerLightHaptic();
              showToast(`Updated ${ops.patches.length || 1} file(s) & tests passed.`);
              if (isAutoFixPass) {
                announceAutoFixComplete(safeOps.patches.map((p) => p.path));
              }
              return;
            }
            if (autoFixAttemptCountRef.current < MAX_AUTO_FIX_ATTEMPTS) {
              autoFixAttemptCountRef.current += 1;
              const attemptNum = autoFixAttemptCountRef.current;
              const sess =
                termuxSessionsRef.current.find((s) => s.id === activeTermuxIdRef.current) ||
                termuxSessionsRef.current[0];
              const failTail = (sess?.entries || [])
                .slice(-6)
                .map((e) => e.text)
                .join('\n')
                .slice(0, 900);
              setAgentStatusLine('Fixing');
              setAgentTestState({
                status: 'failing',
                detail: failTail.split('\n')[0] || `Fixing (attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS})`,
              });
              advanceAgentStep(
                'fixing',
                `Fixing (attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS})`,
                'running',
                'Repairing failing test assertions',
              );
              showToast(
                `Tests failed — auto-fixing (${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS})...`,
              );
              setTimeout(() => {
                setAgentTestState({
                  status: 'fixing',
                  detail: `Auto-fix attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS}`,
                });
                void sendPromptRef.current(
                  `Fix these failing tests immediately (attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS}) and return complete corrected FILE: blocks:\n${failTail}`,
                  'text',
                  true,
                );
              }, 160);
            } else {
              setAgentStatusLine('Tests failed');
              setAgentTestState({ status: 'failing', detail: 'Tests failed after auto-fix attempts' });
              advanceAgentStep(
                'summary',
                'Summary',
                'error',
                `Tests still failing after ${MAX_AUTO_FIX_ATTEMPTS} attempts`,
              );
              showToast('Tests still failing — click Fix to inspect.');
            }
          });
        } else {
          setAgentStatusLine('Done');
          setAgentTestState((cur) => (cur.status === 'fixing' ? { status: 'passed', detail: 'Issue fixed cleanly' } : { status: 'idle' }));
          advanceAgentStep(
            'summary',
            'Summary',
            'done',
            `${ops.patches.length || 1} file(s) ready with zero syntax errors`,
          );
          triggerLightHaptic();
          appendStudioLog(
            'info',
            `Verified ${ops.patches.length || 1} file(s) with zero syntax errors.`,
            'Summary',
          );
          showToast(
            hasWebOutput
              ? `Updated ${ops.patches.length || 1} file(s) live in Preview.`
              : `Updated ${ops.patches.length || 1} file(s).`,
          );
          if (isAutoFixPass) {
            announceAutoFixComplete(safeOps.patches.map((p) => p.path));
          }
        }
      }

      return ops;
    },
    [advanceAgentStep, announceAutoFixComplete, appendStudioLog, recordUndoSnapshot, showToast, triggerLightHaptic, updateProject],
  );

  const handleNewTermuxSession = useCallback(() => {
    const nextIdx = termuxSessionsRef.current.length + 1;
    const created = createTermuxSession(nextIdx);
    setTermuxSessions((prev) => [...prev, created]);
    setActiveTermuxId(created.id);
    setActiveSection('ide');
    setMaximizedPane('none');
    setShowTerminalDesktop(true);
    setMobilePane('terminal');
    showToast(`Opened ${created.title}`);
    return created;
  }, [showToast]);

  const handleCloseTermuxSession = useCallback((id: string) => {
    workerAbortMapRef.current[id]?.();
    setTermuxSessions((prev) => {
      if (prev.length <= 1) return prev;
      const remaining = prev.filter((s) => s.id !== id);
      if (activeTermuxIdRef.current === id && remaining.length > 0) {
        setActiveTermuxId(remaining[0].id);
      }
      return remaining;
    });
  }, []);

  // Send AI Coding prompt (native bridge OR Express /api/coding-studio/chat) + NLU Workspace Actions
  const handleSendCodingPrompt = useCallback(
    async (rawText: string, source: 'text' | 'voice' = 'text', isAutoFixPass = false) => {
      const prompt = rawText.trim();
      if (!prompt || aiBusy) return;

      const project =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];

      const themeCmd = !isAutoFixPass ? parseAgentThemeCommand(prompt) : null;
      if (themeCmd) {
        setAgentThemeId(themeCmd.id);
        saveAgentThemeId(themeCmd.id);
        setStudioState((prev) => ({
          ...prev,
          settings: { ...prev.settings, agentTheme: themeCmd.id },
        }));
        const msg = `Switched AI Agent theme to ${themeCmd.label}.`;
        showToast(msg);
        if (source === 'voice') {
          speakCodingAnswer(msg);
        }
        return;
      }

      const modeToggle = detectCodingModeToggle(prompt);
      if (modeToggle && !isAutoFixPass) {
        const enabled = modeToggle.enabled;
        onToggleCodingMode?.(enabled);
        if (enabled) {
          setActiveSection('ide');
          setMaximizedPane('none');
          setMobilePane('agent');
        }
        const msg = enabled
          ? 'Coding mode is now ON — commands go straight to building.'
          : 'Coding mode is now OFF — back to normal assistant mode.';
        appendChatMessages(project.id, {
          id: makeNodeId(),
          role: 'user',
          text: prompt,
          at: Date.now(),
          source,
        }, {
          id: makeNodeId(),
          role: 'model',
          text: msg,
          at: Date.now(),
        });
        appendStudioLog('info', msg, 'Coding mode');
        if (source === 'voice' || stateRef.current.settings.voice.speakReplies) {
          speakCodingAnswer(msg);
        }
        return;
      }

      if (!isAutoFixPass) {
        autoFixAttemptCountRef.current = 0;
        lastAutoFixedConsoleSigRef.current = '';
        pendingRuntimeErrorsRef.current = [];
        setAgentHasActivity(true);
        setAgentFileBeforeEditMap({});
        setAgentTestState({ status: 'idle' });
        setAgentSteps([
          {
            id: makeNodeId(),
            phase: 'planning',
            label: 'Planning',
            detail: prompt.slice(0, 72),
            status: 'running',
            startedAt: Date.now(),
          },
        ]);
        appendStudioLog('info', `Prompt (${source}): ${prompt}`, 'Planning');
      }
      isAutoFixTurnRef.current = isAutoFixPass;

      const historySnapshot = stateRef.current.chatsByProject[project.id] || [];
      const attachedImages = isAutoFixPass ? [] : [...referenceImagesRef.current];

      const userMsg: CodingMessage = {
        id: makeNodeId(),
        role: 'user',
        text: prompt,
        at: Date.now(),
        source,
        images: attachedImages.length
          ? attachedImages.map((img) => ({ name: img.name, dataUrl: img.dataUrl }))
          : undefined,
      };
      appendChatMessages(project.id, userMsg);
      if (source === 'voice') {
        appendCallTranscriptChunk('user', prompt, false);
      }

      // Check bounded Android dialer action + Natural Language Workspace Action Engine first
      if (!isAutoFixPass && attachedImages.length === 0) {
        const callMatch = prompt.match(/^(?:call|dial|phone)\s+([a-zA-Z0-9+\-\s().]{2,36})$/i);
        if (callMatch && bridge?.mobileAction) {
          const recipient = callMatch[1].trim();
          bridge.mobileAction(
            `dial_${makeNodeId()}`,
            'mobile_action',
            JSON.stringify({ action: 'dial_call', recipient }),
          );
          const reply = `Opening Android phone dialer for "${recipient}".`;
          appendChatMessages(project.id, {
            id: makeNodeId(),
            role: 'model',
            text: reply,
            at: Date.now(),
          });
          setVoicePhase('idle');
          if (source === 'voice' || stateRef.current.settings.voice.speakReplies) {
            speakCodingAnswer(reply);
          }
          return;
        }

        const nlu = await resolveNaturalLanguageWorkspaceAction(
          prompt,
          project,
          stateRef.current.projects,
        );

        if (nlu.action !== 'chat_or_code') {
          let actionReply = nlu.explanation || 'Completed workspace action.';
          if (nlu.action === 'open_terminal_window') {
            const created = handleNewTermuxSession();
            actionReply = `${nlu.explanation || 'Opened new TERMUX tab:'} (${created.title})`;
          } else if (nlu.action === 'show_split_files') {
            const files = project.nodes.filter((n) => n.kind === 'file' && !n.path.startsWith('dist/'));
            const primary = nlu.targetPath || project.activePath || files[0]?.path || null;
            const secondary =
              nlu.secondaryPath && nlu.secondaryPath !== primary
                ? nlu.secondaryPath
                : files.find((f) => f.path !== primary)?.path || primary;
            if (primary) {
              updateProject(project.id, (prev) => ({
                ...prev,
                openPaths: prev.openPaths.includes(primary) ? prev.openPaths : [...prev.openPaths, primary],
                activePath: primary,
              }));
            }
            if (secondary) {
              setSplitEditorPath(secondary);
            }
            setActiveSection('ide');
            setMaximizedPane('none');
            setMobilePane('editor');
            actionReply = `Opened dual side-by-side editor (${primary || 'primary'} | ${secondary || 'secondary'}).`;
          } else if (nlu.action === 'open_file' && nlu.targetPath) {
            const matched = project.nodes.find(
              (n) =>
                n.kind === 'file' &&
                (n.path === nlu.targetPath ||
                  n.name.toLowerCase() === nlu.targetPath!.toLowerCase()),
            );
            if (matched) {
              updateProject(project.id, (prev) => ({
                ...prev,
                openPaths: prev.openPaths.includes(matched.path)
                  ? prev.openPaths
                  : [...prev.openPaths, matched.path],
                activePath: matched.path,
              }));
              setActiveSection('ide');
              setMobilePane('editor');
              actionReply = `Opened ${matched.path} in the code editor.`;
            } else {
              actionReply = `Could not find "${nlu.targetPath}" in this project. Available files: ${project.nodes
                .filter((n) => n.kind === 'file')
                .slice(0, 6)
                .map((n) => n.path)
                .join(', ')}`;
            }
          } else if (nlu.action === 'open_preview') {
            setActiveSection('ide');
            setMaximizedPane('none');
            setShowPreviewSplitDesktop(true);
            setMobilePane('preview');
          } else if (nlu.action === 'open_browser_preview') {
            setBrowserWindowOpen(true);
          } else if (nlu.action === 'open_voice_call') {
            setActiveSection('voice-call');
          } else if (nlu.action === 'open_project' && nlu.projectName) {
            const foundProj = stateRef.current.projects.find((p) =>
              p.name.toLowerCase().includes(nlu.projectName!.toLowerCase()),
            );
            if (foundProj) {
              setStudioState((prev) => ({
                ...prev,
                activeProjectId: foundProj.id,
                recentProjectIds: [
                  foundProj.id,
                  ...prev.recentProjectIds.filter((id) => id !== foundProj.id),
                ].slice(0, 8),
              }));
              actionReply = `Switched active workspace to "${foundProj.name}".`;
            } else {
              actionReply = `No saved project matched "${nlu.projectName}".`;
            }
          } else if (nlu.action === 'run_code') {
            quickActionRef.current('run');
          } else if (nlu.action === 'build_project') {
            quickActionRef.current('build');
          } else if (nlu.action === 'export_zip') {
            void exportProjectAsZip(project).then((res) => showToast(res.message));
          } else if (nlu.action === 'clarify') {
            actionReply =
              nlu.clarificationQuestion ||
              'Could you clarify which file, command, or screen you want me to work on?';
            setClarificationPrompt(actionReply);
          }

          appendChatMessages(project.id, {
            id: makeNodeId(),
            role: 'model',
            text: actionReply,
            at: Date.now(),
            clarificationNeeded: nlu.action === 'clarify',
          });
          setVoicePhase('idle');
          if (source === 'voice') {
            speakCodingAnswer(actionReply);
          }
          return;
        }
      }

      // Persist any attached photos immediately as compressed responsive WebP assets inside assets/*.webp + CREDITS.md
      // Automatically distinguish brand Logos (extracting dominant hex palette) vs Product photos.
      let enrichedPrompt = prompt;
      let workingProject = project;
      if (!isAutoFixPass && attachedImages.length > 0) {
        setAgentStatusLine('Adding images');
        const assetResult = await saveAttachedPhotosAsProjectWebpAssets(
          workingProject,
          attachedImages,
          prompt,
        );
        workingProject = assetResult.project;
        updateProject(workingProject.id, () => assetResult.project);
        const logoAssets = assetResult.savedAssets.filter((a) => a.role === 'logo');
        const productAssets = assetResult.savedAssets.filter((a) => a.role !== 'logo');
        const sections: string[] = [];
        if (logoAssets.length > 0) {
          const logoSummary = logoAssets
            .map(
              (a) =>
                `- Logo ${a.path} (alt: "${a.alt}"${a.paletteHexes?.length ? `, extracted palette: ${a.paletteHexes.join(', ')}` : ''})`,
            )
            .join('\n');
          sections.push(
            `[BRAND LOGO & DOMINANT COLOR PALETTE]\n${logoSummary}\nPlace the logo cleanly with object-fit:contain in the header navbar, <link rel="icon">, footer, and loading splash, and derive primary/accent CSS colors from the extracted logo palette.`,
          );
        }
        if (productAssets.length > 0) {
          const productSummary = productAssets
            .map((a) => `- Product ${a.path} (small: ${a.smallPath}, alt: "${a.alt}")`)
            .join('\n');
          sections.push(
            `[SAVED PRODUCT WEBP ASSETS TO SHOWCASE]\n${productSummary}\nRender crisp responsive cards with realistic names, prices, and alt text (also listed in CREDITS.md).`,
          );
        }
        enrichedPrompt = `${prompt}\n\n${sections.join('\n\n')}`;
        setReferenceImages([]);
      }
      if (!isAutoFixPass && attachedLinksRef.current.length > 0) {
        setAttachedLinks([]);
      }
      lastSubmittedPromptRef.current = {
        prompt,
        source,
        attachedPhotos: attachedImages.length > 0,
      };

      const reqId = `code_${makeNodeId()}`;
      activeReqIdRef.current = reqId;
      // Strict modality rule: voice input answers by voice; typed text answers in text ONLY (never TTS).
      speakOnReplyRef.current = !isAutoFixPass && source === 'voice';
      setAiBusy(true);
      setStreamingReply('');
      clearStreamingStreamState();

      // Trigger Searching only when the prompt genuinely requires web or documentation lookup
      const needsSearch = !isAutoFixPass && needsWebOrDocSearch(prompt);
      if (needsSearch) {
        setAgentSearchingWeb(true);
        setAgentStatusLine('Searching web & documentation...');
        advanceAgentStep('searching', 'Searching web & documentation...', 'running', prompt.slice(0, 72));
        try {
          const research = await Promise.race([
            requestDeepResearchOrReview({
              mode: 'research',
              query: prompt,
              project: workingProject,
            }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 1400)),
          ]);
          if (research && 'summary' in research && research.summary) {
            enrichedPrompt = `${enrichedPrompt}\n\n[WEB & DOC RESEARCH]\n${research.summary.slice(0, 1400)}`;
          }
        } catch {
          /* continue cleanly even if search is unavailable offline */
        } finally {
          setAgentSearchingWeb(false);
          advanceAgentStep('searching', 'Searching web & documentation...', 'done');
        }
      } else {
        setAgentSearchingWeb(false);
      }

      setAgentStatusLine(isAutoFixPass ? 'Fixing' : 'Planning');
      if (source === 'voice') {
        setVoicePhase('generating');
        if (!isAutoFixPass && callState === 'disconnected') {
          speakCodingAnswer(buildConciseVoiceStartReply(prompt));
        }
      }

      const context = buildWorkspaceContext(
        workingProject,
        selectedCode,
        activeTermuxSession.entries.slice(-8).map((e) => e.text),
        runtimeLogsRef.current.map((l) => `[${l.level}] ${l.text}`),
        prompt,
      );

      if (bridge?.codingChat) {
        bridge.codingChat(
          reqId,
          JSON.stringify({
            prompt: enrichedPrompt,
            context,
            model: stateRef.current.settings.aiModel,
            language: stateRef.current.settings.voice.language,
            speakReply: false,
            images: attachedImages.slice(0, 4).map((img) => ({
              name: img.name,
              mimeType: img.mimeType,
              dataUrl: img.dataUrl,
            })),
            history: historySnapshot
              .filter((m) => m.role === 'user' || m.role === 'model')
              .slice(-14)
              .map((m) => ({ role: m.role, text: m.text })),
          }),
        );
        return;
      }

      try {
        const res = await requestCodingAssistant({
          id: reqId,
          prompt: enrichedPrompt,
          history: historySnapshot,
          context,
          model: stateRef.current.settings.aiModel,
          language: stateRef.current.settings.voice.language,
          speakReply: speakOnReplyRef.current,
          images: attachedImages.slice(0, 4).map((img) => ({
            name: img.name,
            mimeType: img.mimeType,
            dataUrl: img.dataUrl,
          })),
          onChunk: (partial) => {
            if (activeReqIdRef.current === reqId) {
              scheduleStreamFlush(partial);
            }
          },
        });
        if (activeReqIdRef.current !== reqId) return;
        activeReqIdRef.current = null;
        clearStreamingStreamState();
        setStreamingReply('');

        let ops = applyAiResponseAndVerify(project.id, res.text, isAutoFixPass);
        const latestSnapshot =
          stateRef.current.projects.find((p) => p.id === project.id) || project;
        if (
          !isAutoFixPass &&
          (extractFetchPhotoQueries(res.text).length > 0 || promptRequestsMediaAssets(prompt))
        ) {
          setAgentStatusLine('Adding product photos');
          const mediaOutcome = await runAutonomousMediaEnrichment({
            project: latestSnapshot,
            prompt,
            replyText: res.text,
            alreadyHasAttachedPhotos: attachedImages.length > 0,
          });
          if (mediaOutcome.addedCount > 0) {
            updateProject(project.id, () => mediaOutcome.project);
            showToast(`Added ${mediaOutcome.addedCount} WebP photo(s), products catalog & CREDITS.md.`);
          } else if (mediaOutcome.needsApiKey) {
            setPendingApiKeyRequest(mediaOutcome.needsApiKey);
          }
        }

        setAiBusy(false);
        setAgentStatusLine((cur) => (cur === 'Fixing' || cur === 'Tests failed' || cur === 'Needs fix' ? cur : 'Done'));

        appendChatMessages(project.id, {
          id: makeNodeId(),
          role: 'model',
          text: res.text,
          at: Date.now(),
          proposedFiles: ops.patches.length ? ops.patches : undefined,
        });
        const cmdMatches = Array.from(res.text.matchAll(/^\s*RUN_COMMAND:\s*(.+)$/gim)).slice(0, 3);
        if (cmdMatches.length > 0 && runAgentTerminalWithGuardRef.current) {
          for (const m of cmdMatches) {
            const cmdLine = (m[1] || '').trim();
            if (cmdLine) {
              await runAgentTerminalWithGuardRef.current(cmdLine);
            }
          }
        }
        if (source === 'voice') {
          appendCallTranscriptChunk('model', buildSpokenCodingSummary(res.text), false);
        }
        if (speakOnReplyRef.current) {
          speakCodingAnswer(res.text);
        } else if (source === 'voice') {
          setVoicePhase('complete');
          setTimeout(() => setVoicePhase((cur) => (cur === 'complete' ? 'idle' : cur)), 800);
        }
      } catch (err: any) {
        if (activeReqIdRef.current !== reqId) return;
        activeReqIdRef.current = null;
        clearStreamingStreamState();
        setAgentSearchingWeb(false);
        setAiBusy(false);
        setStreamingReply('');
        setAgentStatusLine('Done');
        setVoicePhase('idle');
        appendChatMessages(project.id, {
          id: makeNodeId(),
          role: 'model',
          text: err?.message || 'Coding Assistant failed to respond.',
          at: Date.now(),
          error: true,
        });
      }
    },
    [
      activeTermuxSession.entries,
      aiBusy,
      appendCallTranscriptChunk,
      appendChatMessages,
      appendStudioLog,
      applyAiResponseAndVerify,
      bridge,
      callState,
      handleNewTermuxSession,
      onToggleCodingMode,
      selectedCode,
      showToast,
      speakCodingAnswer,
      updateProject,
    ],
  );

  const sendPromptRef = useRef(handleSendCodingPrompt);
  sendPromptRef.current = handleSendCodingPrompt;

  useEffect(() => {
    if (!initialPrompt || !initialPrompt.text.trim()) return;
    if (lastConsumedPromptIdRef.current === initialPrompt.id) return;
    lastConsumedPromptIdRef.current = initialPrompt.id;
    setActiveSection('ide');
    setMaximizedPane('none');
    setMobilePane('agent');
    onConsumeInitialPrompt?.();
    void sendPromptRef.current(initialPrompt.text, initialPrompt.source);
  }, [initialPrompt, onConsumeInitialPrompt]);

  useEffect(() => {
    if (!autoStartCallNonce || lastAutoStartCallNonceRef.current === autoStartCallNonce) return;
    lastAutoStartCallNonceRef.current = autoStartCallNonce;
    setActiveSection('ide');
    setMaximizedPane('none');
    setMobilePane('agent');
    if (callState === 'disconnected') {
      void startOfficeVoiceCall();
    }
  }, [autoStartCallNonce, callState, startOfficeVoiceCall]);

  // Voice Input Starter (supports Native Android SpeechRecognizer, Web Speech API, & Audio Transcribe fallback)
  const stopBrowserMic = useCallback(() => {
    try {
      browserRecRef.current?.stop();
    } catch {
      /* ignore */
    }
    browserRecRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    mediaRecorderRef.current = null;
    browserVadRef.current?.stop();
    browserVadRef.current = null;
    setVoiceListening(false);
    setTerminalMicActive(false);
    setVoicePartial('');
    setVoiceLevel(0);
    setVoicePhase((cur) => (cur === 'listening' ? 'idle' : cur));
  }, []);

  const handleVoiceTranscript = useCallback(
    (rawTranscript: string, confidence: number) => {
      const cleaned = rawTranscript.trim();
      if (!cleaned) {
        setVoicePhase('idle');
        return;
      }
      const now = Date.now();
      // Duplicate speech lock: drop identical transcript firing twice within 1.2s
      if (
        lastVoiceTranscriptRef.current.text.toLowerCase() === cleaned.toLowerCase() &&
        now - lastVoiceTranscriptRef.current.at < 1200
      ) {
        setVoicePhase('idle');
        return;
      }
      lastVoiceTranscriptRef.current = { text: cleaned, at: now };

      const voiceCtrl = sanitizeVoiceControlCommand(cleaned);
      if (voiceCtrl === 'stop') {
        terminalVoiceTargetRef.current = false;
        stopBrowserMic();
        stopCodingSpeech();
        activeReqIdRef.current = null;
        bridge?.cancelCodingChat?.();
        clearStreamingStreamState();
        setAiBusy(false);
        setStreamingReply('');
        setAgentStatusLine('Ready');
        workerAbortRef.current?.();
        setVoicePhase('idle');
        showToast('Stopped voice and active tasks.');
        appendStudioLog('info', 'Voice "stop" halted mic, speech, and running tasks.', 'Voice');
        return;
      }

      const themeCmd = parseAgentThemeCommand(cleaned);
      if (themeCmd) {
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        setVoicePhase('idle');
        setAgentThemeId(themeCmd.id);
        saveAgentThemeId(themeCmd.id);
        setStudioState((prev) => ({
          ...prev,
          settings: { ...prev.settings, agentTheme: themeCmd.id },
        }));
        const msg = `Switched Agent theme to ${themeCmd.label}.`;
        showToast(msg);
        if (stateRef.current.settings.voice.speakReplies) {
          speakCodingAnswer(msg);
        }
        return;
      }

      const modeCmd = detectCodingModeToggle(cleaned);
      if (modeCmd) {
        const enabled = modeCmd.enabled;
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        setVoicePhase('idle');
        onToggleCodingMode?.(enabled);
        if (enabled) {
          setActiveSection('ide');
          setMaximizedPane('none');
          setMobilePane('agent');
        }
        const msg = enabled
          ? 'Coding mode on. Ready to build.'
          : 'Coding mode off. Back to chat.';
        showToast(msg);
        if (stateRef.current.settings.voice.speakReplies) {
          speakCodingAnswer(msg);
        }
        return;
      }

      setVoicePhase('processing');
      const clarity = evaluateVoiceClarity(cleaned, confidence);
      if (!clarity.clear) {
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        setVoicePhase('idle');
        setClarificationPrompt(clarity.clarificationPrompt || 'Please repeat your coding request clearly.');
        if (stateRef.current.settings.voice.speakReplies && clarity.clarificationPrompt) {
          speakCodingAnswer(clarity.clarificationPrompt);
        }
        return;
      }

      if (/^(?:undo|undo\s+last(?:\s+(?:edit|change))?|revert)$/i.test(cleaned)) {
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        setVoicePhase('idle');
        const outcome = handleUndoWorkspace();
        if (stateRef.current.settings.voice.speakReplies) {
          speakCodingAnswer(outcome.message);
        }
        return;
      }

      const activeSess =
        termuxSessionsRef.current.find((s) => s.id === activeTermuxIdRef.current) ||
        termuxSessionsRef.current[0];

      // Listen-First Voice Confirmation Flow when an AI Termux plan is awaiting user approval
      if (activeSess?.pendingPlan) {
        const decision = classifyVoiceConfirmation(cleaned);
        if (decision === 'confirm') {
          terminalVoiceTargetRef.current = false;
          setTerminalMicActive(false);
          setVoicePhase('idle');
          void approveTerminalPlanRef.current(activeSess.pendingPlan);
          return;
        }
        if (decision === 'cancel') {
          terminalVoiceTargetRef.current = false;
          setTerminalMicActive(false);
          setVoicePhase('idle');
          updateTermuxSession(activeSess.id, (s) => ({
            ...s,
            pendingPlan: null,
            entries: [
              ...s.entries,
              createTerminalEntry('info', `Cancelled plan "${activeSess.pendingPlan?.understoodIntent || ''}" by voice.`),
            ],
          }));
          if (stateRef.current.settings.voice.speakReplies) {
            speakCodingAnswer('Cancelled. Plan was not executed.');
          }
          return;
        }
      }

      if (terminalVoiceTargetRef.current) {
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        setVoicePhase('idle');
        speakTerminalResultRef.current = true;
        void runTerminalRef.current(cleaned);
        return;
      }

      // Optional Review-Before-Send mode puts transcript into Assistant input for inspection
      if (stateRef.current.settings.voice.reviewBeforeSend) {
        setDraftVoiceText(cleaned);
        setVoicePhase('idle');
        setActiveSection('ide');
        setShowAssistantDesktop(true);
        setMobilePane('assistant');
        showToast('Voice transcript loaded into composer — review and press Send.');
        return;
      }

      setVoicePhase('understanding');
      void sendPromptRef.current(cleaned, 'voice');
    },
    [showToast, speakCodingAnswer],
  );

  const toggleCodingMic = useCallback(
    async (forceStart = false, target: 'assistant' | 'terminal' = 'assistant') => {
      if (voiceListening && !forceStart) {
        if (bridge?.stopCodingVoiceInput) {
          bridge.stopCodingVoiceInput();
        }
        terminalVoiceTargetRef.current = false;
        // If MediaRecorder fallback is actively recording, stopping triggers onstop transcription
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
          mediaRecorderRef.current.stop();
          return;
        }
        stopBrowserMic();
        return;
      }

      // Guard auto continuous re-arm while TTS or post-TTS speaker echo tail is still settling
      if (forceStart && (speechGuardLockRef.current || Date.now() < ttsTailUntilRef.current)) {
        return;
      }

      stopCodingSpeech();
      terminalVoiceTargetRef.current = target === 'terminal';
      setTerminalMicActive(target === 'terminal');
      setVoiceError(null);
      setClarificationPrompt(null);
      setVoicePhase('listening');

      if (bridge?.startCodingVoiceInput) {
        setVoiceListening(true);
        bridge.startCodingVoiceInput(stateRef.current.settings.voice.language);
        return;
      }

      const monitor = await startBrowserVadMonitor(stateRef.current.settings.voice, {
        onLevel: (norm) => setVoiceLevel(norm),
        onPermissionError: (msg) => {
          terminalVoiceTargetRef.current = false;
          setTerminalMicActive(false);
          setVoiceError(msg);
          setVoiceListening(false);
          setVoicePhase('idle');
        },
      });
      if (!monitor) {
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        setVoicePhase('idle');
        return;
      }
      browserVadRef.current = monitor;

      const w = window as unknown as {
        SpeechRecognition?: new () => any;
        webkitSpeechRecognition?: new () => any;
      };
      const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (!Ctor) {
        // Fallback to MediaRecorder + /api/audio/transcribe when browser SpeechRecognition is missing
        if (typeof MediaRecorder !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
          try {
            const recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const chunks: Blob[] = [];
            const mr = new MediaRecorder(recStream);
            mr.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) chunks.push(ev.data);
            };
            mr.onstop = async () => {
              recStream.getTracks().forEach((t) => t.stop());
              mediaRecorderRef.current = null;
              monitor.stop();
              browserVadRef.current = null;
              setVoiceListening(false);
              setVoicePartial('');
              setVoiceLevel(0);
              const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
              if (blob.size < 256) {
                setVoicePhase('idle');
                return;
              }
              setVoicePhase('processing');
              try {
                const reader = new FileReader();
                const dataUrl = await new Promise<string>((resolve, reject) => {
                  reader.onload = () => resolve(String(reader.result || ''));
                  reader.onerror = () => reject(new Error('Audio read failed'));
                  reader.readAsDataURL(blob);
                });
                const [, base64 = ''] = dataUrl.split(',');
                const res = await fetch('/api/audio/transcribe', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    audioBase64: base64,
                    mimeType: blob.type || 'audio/webm',
                    language: stateRef.current.settings.voice.language,
                  }),
                });
                const payload = await res.json().catch(() => ({}));
                if (!res.ok || !payload?.text) {
                  throw new Error(payload?.error || 'Could not transcribe audio.');
                }
                handleVoiceTranscript(String(payload.text), 0.9);
              } catch (err: any) {
                setVoicePhase('idle');
                setVoiceError(err?.message || 'Audio transcription failed.');
              }
            };
            mediaRecorderRef.current = mr;
            mr.start();
            setVoiceListening(true);
            setVoicePartial('Recording audio... tap Stop when finished');
            return;
          } catch {
            /* fall through to friendly message */
          }
        }
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        setVoicePhase('idle');
        setVoiceError(
          'Voice capture requires native Android SpeechRecognizer in the APK or a browser supporting Web Speech / MediaRecorder.',
        );
        monitor.stop();
        browserVadRef.current = null;
        return;
      }

      try {
        const rec = new Ctor();
        rec.continuous = false;
        rec.interimResults = true;
        rec.lang =
          stateRef.current.settings.voice.language === 'auto'
            ? 'en-US'
            : stateRef.current.settings.voice.language;

        rec.onstart = () => {
          setVoiceListening(true);
          setVoicePhase('listening');
        };
        rec.onresult = (e: any) => {
          let transcript = '';
          let confidence = -1;
          let isFinal = false;
          for (let i = e.resultIndex; i < e.results.length; i++) {
            transcript += e.results[i]?.[0]?.transcript || '';
            if (typeof e.results[i]?.[0]?.confidence === 'number') {
              confidence = e.results[i][0].confidence;
            }
            if (e.results[i]?.isFinal) isFinal = true;
          }
          if (transcript) setVoicePartial(transcript);
          if (isFinal) {
            stopBrowserMic();
            handleVoiceTranscript(transcript, confidence);
          }
        };
        rec.onerror = (ev: any) => {
          terminalVoiceTargetRef.current = false;
          setTerminalMicActive(false);
          stopBrowserMic();
          setVoicePhase('idle');
          const msg =
            ev?.error === 'not-allowed'
              ? 'Microphone permission denied. Enable microphone permission in browser settings.'
              : ev?.error === 'no-speech'
                ? 'No clear speech detected. Could you please clarify your coding instruction?'
                : 'Speech recognition could not capture audio. Tap mic to try again.';
          setVoiceError(msg);
        };
        rec.onend = () => {
          stopBrowserMic();
        };
        browserRecRef.current = rec;
        rec.start();
      } catch {
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        stopBrowserMic();
        setVoicePhase('idle');
        setVoiceError('Could not start speech recognizer.');
      }
    },
    [bridge, handleVoiceTranscript, stopBrowserMic, stopCodingSpeech, voiceListening],
  );

  const toggleCodingMicRef = useRef(toggleCodingMic);
  toggleCodingMicRef.current = toggleCodingMic;

  // Listen to isolated native Coding Studio events
  useEffect(() => {
    const onNativeCodingEvent = (event: any) => {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'coding-reply-chunk' && event.id === activeReqIdRef.current) {
        scheduleStreamFlush(String(event.text || ''));
        return;
      }
      if (event.type === 'coding-reply' && event.id === activeReqIdRef.current) {
        activeReqIdRef.current = null;
        clearStreamingStreamState();
        setStreamingReply('');
        const text = String(event.text || '').trim();
        const project =
          stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
          stateRef.current.projects[0];
        const ops = applyAiResponseAndVerify(project.id, text, isAutoFixTurnRef.current);
        appendChatMessages(project.id, {
          id: makeNodeId(),
          role: 'model',
          text,
          at: Date.now(),
          proposedFiles: ops.patches.length ? ops.patches : undefined,
        });
        const nativeCmdMatches = Array.from(text.matchAll(/^\s*RUN_COMMAND:\s*(.+)$/gim)).slice(0, 3);
        if (nativeCmdMatches.length > 0 && runAgentTerminalWithGuardRef.current) {
          void (async () => {
            for (const m of nativeCmdMatches) {
              const cmdLine = (m[1] || '').trim();
              if (cmdLine) {
                await runAgentTerminalWithGuardRef.current?.(cmdLine);
              }
            }
          })();
        }
        const meta = lastSubmittedPromptRef.current;
        if (
          !isAutoFixTurnRef.current &&
          (extractFetchPhotoQueries(text).length > 0 || promptRequestsMediaAssets(meta.prompt))
        ) {
          setAgentStatusLine('Adding product photos');
          void runAutonomousMediaEnrichment({
            project: stateRef.current.projects.find((p) => p.id === project.id) || project,
            prompt: meta.prompt,
            replyText: text,
            alreadyHasAttachedPhotos: meta.attachedPhotos,
          }).then((mediaOutcome) => {
            if (mediaOutcome.addedCount > 0) {
              updateProject(project.id, () => mediaOutcome.project);
            } else if (mediaOutcome.needsApiKey) {
              setPendingApiKeyRequest(mediaOutcome.needsApiKey);
            }
            setAiBusy(false);
            setAgentStatusLine('Done');
          });
        } else {
          setAiBusy(false);
          setAgentStatusLine((cur) => (cur === 'Fixing' || cur === 'Tests failed' || cur === 'Needs fix' ? cur : 'Done'));
        }
        if (speakOnReplyRef.current) {
          speakCodingAnswer(text);
        } else {
          setVoicePhase((cur) => (cur === 'generating' ? 'idle' : cur));
        }
        return;
      }
      if (event.type === 'coding-error' && (!event.id || event.id === activeReqIdRef.current)) {
        activeReqIdRef.current = null;
        clearStreamingStreamState();
        setAiBusy(false);
        setStreamingReply('');
        setAgentStatusLine('Ready');
        setVoicePhase('idle');
        const project =
          stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
          stateRef.current.projects[0];
        appendChatMessages(project.id, {
          id: makeNodeId(),
          role: 'model',
          text: String(event.message || 'Coding Studio AI request failed.'),
          at: Date.now(),
          error: true,
        });
        return;
      }
      if (event.type === 'coding-voice-input-state') {
        const active = Boolean(event.active);
        setVoiceListening(active);
        if (!active) {
          setTerminalMicActive(false);
          setVoicePartial('');
          setVoiceLevel(0);
          setVoicePhase((cur) => (cur === 'listening' ? 'idle' : cur));
        } else {
          setVoicePhase('listening');
        }
        return;
      }
      if (event.type === 'coding-voice-input-partial') {
        setVoicePartial(String(event.text || ''));
        return;
      }
      if (event.type === 'coding-voice-rms') {
        const db = Number(event.rms ?? -2);
        const norm = Math.max(0, Math.min(1, (db + 2) / 12));
        setVoiceLevel(norm);
        return;
      }
      if (event.type === 'coding-voice-input-result') {
        setVoiceListening(false);
        setVoicePartial('');
        setVoiceLevel(0);
        const text = String(event.text || '').trim();
        const conf = typeof event.confidence === 'number' ? event.confidence : -1;
        handleVoiceTranscript(text, conf);
        return;
      }
      if (event.type === 'coding-voice-input-error') {
        terminalVoiceTargetRef.current = false;
        setTerminalMicActive(false);
        setVoiceListening(false);
        setVoicePartial('');
        setVoiceLevel(0);
        setVoicePhase('idle');
        if (event.code === 'NO_MATCH' || event.code === 'EMPTY') {
          setClarificationPrompt(String(event.message || 'Please repeat your coding request clearly.'));
        } else {
          setVoiceError(String(event.message || 'Voice input failed.'));
        }
        return;
      }
      if (event.type === 'coding-speech') {
        const active = Boolean(event.active);
        speechGuardLockRef.current = active;
        setVoiceSpeaking(active);
        if (active) {
          setVoicePhase('speaking');
        } else {
          ttsTailUntilRef.current = Date.now() + 650;
          setVoicePhase('complete');
          if (continuousLoopRef.current) {
            setTimeout(() => toggleCodingMicRef.current(true, 'assistant'), 700);
          } else {
            setTimeout(() => setVoicePhase((cur) => (cur === 'complete' ? 'idle' : cur)), 900);
          }
        }
        return;
      }
      if (event.type === 'termux-permission') {
        setTermuxPermTick((t) => t + 1);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('myraa:native', { detail: event }));
        }
        showToast(
          event.granted
            ? 'Termux RUN_COMMAND permission granted.'
            : 'Termux RUN_COMMAND permission not granted.',
        );
        return;
      }
      if (event.type === 'termux-exec-status') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('darkmask:termux-status', { detail: event }));
        }
        const msg = String(event.message || 'Dispatched command to Termux.');
        const sid = activeTermuxIdRef.current;
        if (event.permissionMissing) {
          setTermuxPermTick((t) => t + 1);
        }
        updateTermuxSession(sid, (s) => ({
          ...s,
          running: event.ok ? s.running : false,
          entries: [
            ...s.entries,
            createTerminalEntry(event.ok ? 'info' : 'stderr', msg),
          ],
        }));
        showToast(msg);
        return;
      }
      if (event.type === 'termux-exec-result') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('darkmask:termux-result', { detail: event }));
        }
        const evId = String(event.id || '');
        if (!evId.startsWith('nat_')) {
          const sid = activeTermuxIdRef.current;
          const outText = String(event.stdout || '').trimEnd();
          const errText = String(event.stderr || event.errmsg || '').trimEnd();
          const exitCode = Number(event.exitCode ?? (event.ok ? 0 : 1));
          const status: TerminalEntry['status'] = event.ok ? 'success' : 'error';
          const newEntries: TerminalEntry[] = [];
          if (outText) newEntries.push(createTerminalEntry('stdout', outText, undefined, undefined, { exitCode, status }));
          if (errText) newEntries.push(createTerminalEntry('stderr', errText, undefined, undefined, { exitCode, status: 'error' }));
          if (!newEntries.length) {
            newEntries.push(
              createTerminalEntry(
                event.ok ? 'success' : 'stderr',
                `Termux command finished with exit code ${exitCode}.`,
                undefined,
                undefined,
                { exitCode, status },
              ),
            );
          }
          updateTermuxSession(sid, (s) => ({
            ...s,
            running: false,
            entries: [...s.entries, ...newEntries],
          }));
        }
        return;
      }
      if (event.type === 'coding-export-result') {
        showToast(String(event.message || (event.ok ? 'Exported file.' : 'Export failed.')));
      }
    };

    const prevHandler = (window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents;
    const wrapped = (ev: any) => {
      onNativeCodingEvent(ev);
      if (prevHandler) prevHandler(ev);
    };
    (window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents = wrapped;
    return () => {
      stopBrowserMic();
      stopCodingSpeech();
      clearStreamingStreamState();
      bridge?.cancelCodingChat?.();
      bridge?.stopCodingVoiceInput?.();
      workerAbortRef.current?.();
      if ((window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents === wrapped) {
        (window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents = prevHandler;
      }
    };
  }, [
    appendChatMessages,
    applyAiResponseAndVerify,
    bridge,
    clearStreamingStreamState,
    handleVoiceTranscript,
    scheduleStreamFlush,
    showToast,
    speakCodingAnswer,
    stopBrowserMic,
    stopCodingSpeech,
    updateTermuxSession,
  ]);

  const openTabs = useMemo(() => {
    const map = new Map(activeProject.nodes.filter((n) => n.kind === 'file').map((n) => [n.path, n]));
    return activeProject.openPaths.map((p) => map.get(p)).filter((n): n is NonNullable<typeof n> => Boolean(n));
  }, [activeProject.nodes, activeProject.openPaths]);

  const activeFile = useMemo(() => {
    if (!activeProject.activePath) return null;
    return (
      activeProject.nodes.find((n) => n.path === activeProject.activePath && n.kind === 'file') ||
      null
    );
  }, [activeProject.nodes, activeProject.activePath]);

  const activeDiagnostics = useMemo(() => {
    if (!activeFile || (streamingEditorFile && streamingEditorFile.path === activeFile.path)) {
      return [];
    }
    return analyzeCodeDiagnostics(activeFile.content || '', activeFile.language || 'text');
  }, [activeFile, streamingEditorFile]);

  const splitSecondaryFile = useMemo(() => {
    if (!splitEditorPath) return null;
    return (
      activeProject.nodes.find((n) => n.path === splitEditorPath && n.kind === 'file') || null
    );
  }, [activeProject.nodes, splitEditorPath]);

  const handleDownloadFile = useCallback(
    async (rawUrl: string, destPath?: string, targetSessionId?: string): Promise<boolean> => {
      const cleanUrl = rawUrl.trim();
      if (!cleanUrl) return false;
      const dlId = makeNodeId();
      const label = destPath?.trim() || cleanUrl.split('/').pop() || 'download';
      const sid = targetSessionId || activeTermuxIdRef.current;
      const sessionSnap =
        termuxSessionsRef.current.find((s) => s.id === sid) || termuxSessionsRef.current[0];
      const project =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];

      setTerminalDownloads((prev) => [
        {
          id: dlId,
          label,
          source: cleanUrl,
          progress: 28,
          status: 'downloading',
          destPath: destPath?.trim() || undefined,
          startedAt: Date.now(),
        },
        ...prev,
      ]);

      const outcome = await downloadTermuxFile(cleanUrl, project, sessionSnap?.cwd || '', destPath);
      if (outcome.ok) {
        if (outcome.nextProject) {
          updateProject(project.id, () => outcome.nextProject!);
        }
        setTerminalDownloads((prev) =>
          prev.map((d) =>
            d.id === dlId
              ? {
                  ...d,
                  progress: 100,
                  status: 'completed',
                  bytes: outcome.bytesDownloaded,
                  destPath: outcome.savedPath,
                  httpStatus: outcome.httpStatus,
                  detail: `${outcome.bytesDownloaded ?? 0} bytes -> ${outcome.savedPath}`,
                }
              : d,
          ),
        );
        updateTermuxSession(sid, (s) => ({
          ...s,
          entries: [
            ...s.entries,
            createTerminalEntry(
              'success',
              `Downloaded ${outcome.bytesDownloaded ?? 0} bytes (HTTP ${outcome.httpStatus ?? 200}) -> ${outcome.savedPath}`,
            ),
          ],
        }));
        showToast(`Downloaded ${outcome.savedPath} (${outcome.bytesDownloaded ?? 0} B)`);
        return true;
      }

      setTerminalDownloads((prev) =>
        prev.map((d) =>
          d.id === dlId
            ? {
                ...d,
                progress: 100,
                status: 'failed',
                httpStatus: outcome.httpStatus,
                errorMessage: outcome.error || 'Download failed',
                detail: outcome.error || 'Download failed',
              }
            : d,
        ),
      );
      updateTermuxSession(sid, (s) => ({
        ...s,
        entries: [
          ...s.entries,
          createTerminalEntry('stderr', `Download failed: ${outcome.error || 'Unknown error'}`, sessionSnap?.cwd || '', `download ${cleanUrl}`),
        ],
      }));
      showToast(outcome.error || 'Download failed.');
      return false;
    },
    [showToast, updateProject, updateTermuxSession],
  );

  // Multi-Session TERMUX Execution Helper (Host Shell Stream + Android Bridge + AI Verification)
  const executeRawTerminalCommand = useCallback(
    async (cmd: string, targetSessionId?: string): Promise<boolean> => {
      const sessionId = targetSessionId || activeTermuxIdRef.current;
      const sessionSnap =
        termuxSessionsRef.current.find((s) => s.id === sessionId) || termuxSessionsRef.current[0];
      const sessionCwd = sessionSnap?.cwd || '';
      const project =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];

      updateTermuxSession(sessionId, (s) => ({
        ...s,
        entries: [...s.entries, createTerminalEntry('input', cmd, sessionCwd)],
        commandHistory: [...s.commandHistory.slice(-49), cmd],
        running: true,
      }));
      setStudioState((prev) => ({
        ...prev,
        terminalHistoryByProject: {
          ...prev.terminalHistoryByProject,
          [project.id]: [...(prev.terminalHistoryByProject[project.id] || []).slice(-49), cmd],
        },
      }));

      const abortController = new AbortController();
      workerAbortMapRef.current[sessionId] = () => abortController.abort();
      let streamEntryId: string | null = null;
      let streamBuffer = '';

      try {
        const dlMatch = cmd.match(/^download\s+(https:\/\/[^\s]+)(?:\s+([^\s]+))?$/i);
        if (dlMatch) {
          return await handleDownloadFile(dlMatch[1], dlMatch[2], sessionId);
        }

        const cmdWord = (cmd.trim().split(/\s+/)[0] || '').toLowerCase();

        // Android APK native routing
        if (isAndroidApkWebView()) {
          const NATIVE_WORKSPACE_CMDS = new Set([
            'sh', 'id', 'uname', 'whoami', 'df', 'date', 'pwd', 'ls', 'cd', 'mkdir', 'touch',
            'cat', 'cp', 'mv', 'rm', 'find', 'grep', 'head', 'tail', 'wc', 'sort', 'echo', 'chmod',
          ]);
          const TERMUX_APP_CMDS = new Set([
            'pkg', 'apt', 'apt-get', 'python', 'python3', 'pip', 'pip3', 'git', 'node', 'npm',
            'php', 'bash', 'curl', 'wget', 'unzip', 'zip', 'tar', 'ssh', 'gcc', 'g++', 'java', 'javac',
          ]);
          if (bridge?.execNativeShell && NATIVE_WORKSPACE_CMDS.has(cmdWord)) {
            const nativeRes = await executeNativeBridgeShell(cmd, sessionCwd);
            if (nativeRes) {
              const outEntries: TerminalEntry[] = [];
              if (nativeRes.stdout.trim()) {
                outEntries.push(
                  createTerminalEntry(
                    'stdout',
                    nativeRes.stdout.trimEnd(),
                    sessionCwd,
                    undefined,
                    { command: cmd, exitCode: nativeRes.exitCode, status: nativeRes.exitCode === 0 ? 'success' : 'error' },
                  ),
                );
              }
              if (nativeRes.stderr.trim()) {
                outEntries.push(
                  createTerminalEntry(
                    'stderr',
                    nativeRes.stderr.trimEnd(),
                    sessionCwd,
                    nativeRes.exitCode !== 0 ? cmd : undefined,
                    { command: cmd, exitCode: nativeRes.exitCode, status: 'error' },
                  ),
                );
              }
              if (!outEntries.length) {
                outEntries.push(
                  createTerminalEntry(
                    nativeRes.exitCode === 0 ? 'success' : 'stderr',
                    `Exited with code ${nativeRes.exitCode}.`,
                    sessionCwd,
                    nativeRes.exitCode !== 0 ? cmd : undefined,
                    { command: cmd, exitCode: nativeRes.exitCode, status: nativeRes.exitCode === 0 ? 'success' : 'error' },
                  ),
                );
              }
              updateTermuxSession(sessionId, (s) => ({
                ...s,
                entries: [...s.entries, ...outEntries],
                running: false,
              }));
              return nativeRes.exitCode === 0;
            }
          } else if (isTermuxApiCommandName(cmdWord)) {
            if (!bridge?.runTermuxApiCommand || !bridge?.isTermuxInstalled?.() || !bridge?.isTermuxApiInstalled?.()) {
              const apiRes = await runTerminalCommand(cmd, project, sessionCwd, sessionSnap?.commandHistory || []);
              updateTermuxSession(sessionId, (s) => ({
                ...s,
                running: false,
                entries: [
                  ...s.entries,
                  ...apiRes.entries.map((e) => createTerminalEntry(e.kind, e.text, sessionCwd, e.failedCommand)),
                ],
              }));
              return (apiRes.exitCode ?? 0) === 0;
            }
            const parsedTokens = cmd.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
            const apiArgs = parsedTokens
              .slice(1)
              .map((t) =>
                (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))
                  ? t.slice(1, -1)
                  : t,
              );
            const reqId = `tapi_${makeNodeId()}`;
            const waitPromise = new Promise<boolean>((resolve) => {
              let done = false;
              const cleanup = (ok: boolean) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                window.removeEventListener('darkmask:termux-result', onResult as EventListener);
                window.removeEventListener('darkmask:termux-status', onStatus as EventListener);
                abortController.signal.removeEventListener('abort', onAbort);
                resolve(ok);
              };
              const timer = setTimeout(() => cleanup(false), 60_000);
              const onResult = (ev: Event) => {
                const d = (ev as CustomEvent).detail;
                if (d?.id === reqId) cleanup(Boolean(d.ok));
              };
              const onStatus = (ev: Event) => {
                const d = (ev as CustomEvent).detail;
                if (d?.id === reqId && d.ok === false) cleanup(false);
              };
              const onAbort = () => cleanup(false);
              window.addEventListener('darkmask:termux-result', onResult as EventListener);
              window.addEventListener('darkmask:termux-status', onStatus as EventListener);
              abortController.signal.addEventListener('abort', onAbort);
            });
            bridge.runTermuxApiCommand(reqId, cmdWord, JSON.stringify(apiArgs));
            return await waitPromise;
          } else if (TERMUX_APP_CMDS.has(cmdWord)) {
            const installed = Boolean(bridge?.isTermuxInstalled?.());
            if (!installed) {
              updateTermuxSession(sessionId, (s) => ({
                ...s,
                running: false,
                entries: [
                  ...s.entries,
                  createTerminalEntry(
                    'stderr',
                    `Android Termux app (com.termux) is not installed on this device. Install Termux from F-Droid and enable allow-external-apps=true in ~/.termux/termux.properties to run: ${cmd}`,
                    sessionCwd,
                    cmd,
                    { command: cmd, exitCode: 127, status: 'error' },
                  ),
                ],
              }));
              return false;
            }
            if (bridge?.runTermuxShellCommand) {
              const reqId = `tx_${makeNodeId()}`;
              const waitPromise = new Promise<boolean>((resolve) => {
                let done = false;
                const cleanup = (ok: boolean) => {
                  if (done) return;
                  done = true;
                  clearTimeout(timer);
                  window.removeEventListener('darkmask:termux-result', onResult as EventListener);
                  window.removeEventListener('darkmask:termux-status', onStatus as EventListener);
                  abortController.signal.removeEventListener('abort', onAbort);
                  resolve(ok);
                };
                const timer = setTimeout(() => cleanup(false), 120_000);
                const onResult = (ev: Event) => {
                  const d = (ev as CustomEvent).detail;
                  if (d?.id === reqId) cleanup(Boolean(d.ok));
                };
                const onStatus = (ev: Event) => {
                  const d = (ev as CustomEvent).detail;
                  if (d?.id === reqId && d.ok === false) cleanup(false);
                };
                const onAbort = () => cleanup(false);
                window.addEventListener('darkmask:termux-result', onResult as EventListener);
                window.addEventListener('darkmask:termux-status', onStatus as EventListener);
                abortController.signal.addEventListener('abort', onAbort);
              });
              bridge.runTermuxShellCommand(reqId, cmd, '');
              return await waitPromise;
            }
          }
        }

        // Express / Browser preview: stream real host CLI output live
        streamEntryId = makeNodeId();
        const pushStreamChunk = (chunk: string, isErr: boolean) => {
          streamBuffer = (streamBuffer + chunk).slice(-32_000);
          updateTermuxSession(sessionId, (s) => {
            const idx = s.entries.findIndex((e) => e.id === streamEntryId);
            const liveEntry: TerminalEntry = {
              id: streamEntryId!,
              kind: isErr ? 'stderr' : 'stdout',
              text: streamBuffer.trimEnd(),
              at: Date.now(),
              cwd: sessionCwd,
              command: cmd,
              status: 'running',
            };
            if (idx === -1) {
              return { ...s, entries: [...s.entries, liveEntry] };
            }
            const nextEntries = [...s.entries];
            nextEntries[idx] = liveEntry;
            return { ...s, entries: nextEntries };
          });
        };

        const hostRes =
          (await executeHostShellCommandStream(cmd, project, sessionCwd, {
            signal: abortController.signal,
            onStdout: (c) => pushStreamChunk(c, false),
            onStderr: (c) => pushStreamChunk(c, true),
          })) || (await executeHostShellCommand(cmd, project, sessionCwd));

        const nativeRes =
          !hostRes &&
          bridge?.execNativeShell &&
          new Set(['sh', 'id', 'uname', 'whoami', 'df', 'date', 'pwd']).has(cmdWord)
            ? await executeNativeBridgeShell(cmd, sessionCwd)
            : null;

        const res: TerminalCommandResult =
          hostRes ||
          (nativeRes
            ? {
                nextCwd: sessionCwd,
                exitCode: nativeRes.exitCode,
                entries: [
                  ...(nativeRes.stdout.trim()
                    ? [{ kind: 'stdout' as const, text: nativeRes.stdout.trimEnd(), command: cmd, exitCode: nativeRes.exitCode, status: (nativeRes.exitCode === 0 ? 'success' : 'error') as TerminalEntry['status'] }]
                    : []),
                  ...(nativeRes.stderr.trim()
                    ? [
                        {
                          kind: 'stderr' as const,
                          text: nativeRes.stderr.trimEnd(),
                          failedCommand: nativeRes.exitCode !== 0 ? cmd : undefined,
                          command: cmd,
                          exitCode: nativeRes.exitCode,
                          status: 'error' as const,
                        },
                      ]
                    : []),
                ],
              }
            : await runTerminalCommand(
                cmd,
                project,
                sessionCwd,
                sessionSnap?.commandHistory || [],
                (abortFn) => {
                  workerAbortMapRef.current[sessionId] = () => {
                    abortController.abort();
                    abortFn?.();
                  };
                },
              ));

        updateTermuxSession(sessionId, (s) => {
          const baseEntries = streamEntryId
            ? s.entries.filter((e) => e.id !== streamEntryId)
            : s.entries;
          return {
            ...s,
            cwd: res.nextCwd,
            entries: res.clearTerminal
              ? []
              : [
                  ...baseEntries,
                  ...res.entries.map((e) =>
                    createTerminalEntry(e.kind, e.text, sessionCwd, e.failedCommand, {
                      command: e.command || cmd,
                      exitCode: e.exitCode ?? res.exitCode,
                      status: e.status ?? (e.kind === 'stderr' ? 'error' : undefined),
                      durationMs: e.durationMs ?? res.durationMs,
                    }),
                  ),
                ],
            running: false,
          };
        });
        if (res.triggerUndo) {
          const outcome = handleUndoWorkspace();
          updateTermuxSession(sessionId, (s) => ({
            ...s,
            entries: [
              ...s.entries,
              createTerminalEntry(outcome.ok ? 'success' : 'info', outcome.message, sessionCwd),
            ],
          }));
        }
        if (res.nextProject) {
          updateProject(project.id, () => res.nextProject!);
        }
        if (res.openFilePath) {
          setActiveSection('ide');
          setMaximizedPane('none');
          setMobilePane('editor');
          showToast(`Opened ${res.openFilePath} in Code Editor.`);
        }
        const lastOut = res.entries[res.entries.length - 1];
        if (
          lastOut?.text &&
          (cmd.startsWith('npm ') ||
            cmd.startsWith('pip ') ||
            cmd.startsWith('pkg ') ||
            cmd.startsWith('apt ') ||
            cmd === 'build' ||
            cmd === 'clean')
        ) {
          showToast(lastOut.text.split('\n')[0].slice(0, 90));
        }
        return (res.exitCode ?? 0) === 0 && !res.entries.some((e) => e.kind === 'stderr');
      } finally {
        workerAbortMapRef.current[sessionId] = null;
        updateTermuxSession(sessionId, (s) => ({ ...s, running: false }));
      }
    },
    [bridge, handleDownloadFile, showToast, updateProject, updateTermuxSession],
  );

  executeRawTerminalCommandRef.current = executeRawTerminalCommand;

  const handleApproveAgentTerminalCard = useCallback((cardId: string) => {
    const resolver = pendingTerminalApprovalsRef.current.get(cardId);
    if (resolver) {
      pendingTerminalApprovalsRef.current.delete(cardId);
      resolver(true);
    }
  }, []);

  const handleCancelAgentTerminalCard = useCallback((cardId: string) => {
    const resolver = pendingTerminalApprovalsRef.current.get(cardId);
    if (resolver) {
      pendingTerminalApprovalsRef.current.delete(cardId);
      resolver(false);
    }
    setAgentTerminalCards((prev) =>
      prev.map((c) =>
        c.id === cardId
          ? { ...c, status: 'cancelled', output: 'Cancelled by user before execution.' }
          : c,
      ),
    );
  }, []);

  const runAgentTerminalWithGuard = useCallback(
    async (
      rawCommand: string,
      targetSessionId?: string,
    ): Promise<{ ok: boolean; cancelled?: boolean; output: string }> => {
      const cmd = rawCommand.trim();
      if (!cmd) return { ok: false, output: 'Empty command.' };
      const cardId = `tcard_${makeNodeId()}`;
      const risk = isRiskyTerminalCommand(cmd);
      setAgentHasActivity(true);

      if (risk.risky) {
        setAgentStatusLine('Awaiting command approval');
        setAgentTerminalCards((prev) => [
          ...prev.slice(-14),
          {
            id: cardId,
            command: cmd,
            status: 'awaiting_approval',
            output: '',
            at: Date.now(),
            riskReason: risk.reason,
          },
        ]);
        const approved = await new Promise<boolean>((resolve) => {
          pendingTerminalApprovalsRef.current.set(cardId, resolve);
        });
        if (!approved) {
          setAgentStatusLine('Done');
          return { ok: false, cancelled: true, output: 'Command cancelled by user.' };
        }
      }

      setAgentStatusLine('Running command');
      advanceAgentStep('running', `Running ${cmd.slice(0, 32)}`, 'running', cmd);
      setAgentTerminalCards((prev) => {
        const exists = prev.some((c) => c.id === cardId);
        const nextCard: AgentTerminalCardItem = {
          id: cardId,
          command: cmd,
          status: 'running',
          output: 'Executing in workspace terminal...',
          at: Date.now(),
          riskReason: risk.risky ? risk.reason : undefined,
        };
        return exists
          ? prev.map((c) => (c.id === cardId ? nextCard : c))
          : [...prev.slice(-14), nextCard];
      });

      const sessionId = targetSessionId || activeTermuxIdRef.current;
      const beforeEntries =
        termuxSessionsRef.current.find((s) => s.id === sessionId)?.entries.length || 0;
      const ok = await executeRawTerminalCommand(cmd, sessionId);
      const afterSession = termuxSessionsRef.current.find((s) => s.id === sessionId);
      const addedEntries = (afterSession?.entries || []).slice(beforeEntries);
      const collectedText = addedEntries
        .filter((e) => e.kind !== 'input')
        .map((e) => e.text)
        .join('\n')
        .trim();
      const exitCode =
        addedEntries.find((e) => typeof e.exitCode === 'number')?.exitCode ?? (ok ? 0 : 1);
      const finalOutput = (
        collectedText || (ok ? 'Command completed with exit code 0.' : 'Command failed.')
      ).slice(0, 3500);

      setAgentTerminalCards((prev) =>
        prev.map((c) =>
          c.id === cardId
            ? {
                ...c,
                status: ok ? 'success' : 'error',
                exitCode,
                output: finalOutput,
              }
            : c,
        ),
      );
      advanceAgentStep('running', `Ran ${cmd.slice(0, 32)}`, ok ? 'done' : 'error');
      setAgentStatusLine(ok ? 'Done' : 'Command failed');
      return { ok, output: finalOutput };
    },
    [advanceAgentStep, executeRawTerminalCommand],
  );

  runAgentTerminalWithGuardRef.current = runAgentTerminalWithGuard;

  const handleRunTerminalCommand = useCallback(
    async (cmd: string, targetSessionId?: string) => {
      const trimmed = cmd.trim();
      if (!trimmed) return;
      const shouldSpeak = speakTerminalResultRef.current;
      speakTerminalResultRef.current = false;

      const sessionId = targetSessionId || activeTermuxIdRef.current;
      const sessionSnap =
        termuxSessionsRef.current.find((s) => s.id === sessionId) || termuxSessionsRef.current[0];
      const sessionCwd = sessionSnap?.cwd || '';
      const useAi = sessionSnap ? sessionSnap.aiMode === 'natural' : true;

      if (/^[0-9a-f]{64}$/i.test(trimmed)) {
        const report = inspectIntegrationCredential(trimmed);
        updateTermuxSession(sessionId, (s) => ({
          ...s,
          entries: [
            ...s.entries,
            createTerminalEntry('input', trimmed, sessionCwd),
            createTerminalEntry(
              'info',
              `${report.summary}\n${report.guidance}`,
              sessionCwd,
            ),
          ],
        }));
        if (shouldSpeak || stateRef.current.settings.voice.speakReplies) {
          speakCodingAnswer(`${report.summary} ${report.guidance}`);
        }
        return;
      }

      if (useAi && looksLikeNaturalLanguageTerminalPrompt(trimmed)) {
        const project =
          stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
          stateRef.current.projects[0];

        updateTermuxSession(sessionId, (s) => ({
          ...s,
          entries: [...s.entries, createTerminalEntry('input', trimmed, sessionCwd)],
          commandHistory: [...s.commandHistory.slice(-49), trimmed],
          planning: true,
        }));
        setStudioState((prev) => ({
          ...prev,
          terminalHistoryByProject: {
            ...prev.terminalHistoryByProject,
            [project.id]: [...(prev.terminalHistoryByProject[project.id] || []).slice(-49), trimmed],
          },
        }));

        const npmInstalled = Object.keys(parsePackageDependencies(project));
        const reqNode = project.nodes.find((n) => n.kind === 'file' && n.path === 'requirements.txt');
        const pipInstalled = (reqNode?.content || '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const termuxInstalled = declaredTermuxPackages.map((p) => p.name);
        const allInstalled = [...npmInstalled, ...pipInstalled, ...termuxInstalled];

        try {
          const [plan, freshEnv] = await Promise.all([
            requestTerminalAiPlan(
              trimmed,
              `${project.name} (${project.template}), active=${project.activePath || 'none'}`,
              allInstalled,
              stateRef.current.settings.aiModel,
            ),
            fetchTermuxEnvironmentStatus(),
          ]);
          if (freshEnv) setHostEnv(freshEnv);

          if (
            (plan.action === 'install' || plan.action === 'setup' || plan.action === 'check' || plan.action === 'search') &&
            plan.packages.length > 0 &&
            (plan.packageManager === 'pkg' || plan.packageManager === 'npm' || plan.packageManager === 'pip')
          ) {
            const preflightReports = await Promise.all(
              plan.packages
                .slice(0, 4)
                .map((pkg) => inspectPackageBeforeInstall(pkg, plan.packageManager, freshEnv || hostEnv, project)),
            );
            plan.preflightReports = preflightReports;
          }

          updateTermuxSession(sessionId, (s) => ({ ...s, planning: false }));

          if (plan.action === 'build_code') {
            updateTermuxSession(sessionId, (s) => ({
              ...s,
              entries: [
                ...s.entries,
                createTerminalEntry(
                  'info',
                  `AI Developer → ${plan.understoodIntent} (generating files into Code Editor + Live Preview)`,
                ),
              ],
            }));
            setActiveSection('ide');
            setShowAssistantDesktop(true);
            setShowPreviewSplitDesktop(true);
            setMobilePane('assistant');
            void sendPromptRef.current(trimmed, shouldSpeak ? 'voice' : 'text');
            return;
          }

          // Environment-first probe for system runtime installs (e.g. Python, Git, Node, PHP)
          if (
            (plan.action === 'install' || plan.action === 'setup' || plan.action === 'check') &&
            plan.packageManager === 'pkg' &&
            plan.packages.length > 0 &&
            freshEnv?.hostMode === 'server-sandbox'
          ) {
            const alreadyInstalled: Array<{ pkg: string; version: string; verifyCmd: string }> = [];
            const missingTools: Array<{ pkg: string; verifyCmd: string }> = [];
            for (const pkg of plan.packages) {
              const mapped = mapToolAliasToEnvKey(pkg);
              if (mapped) {
                const info = freshEnv.tools?.[mapped.key];
                if (info?.available) {
                  alreadyInstalled.push({ pkg, version: info.version, verifyCmd: mapped.verifyCmd });
                } else {
                  missingTools.push({ pkg, verifyCmd: mapped.verifyCmd });
                }
              }
            }
            if (alreadyInstalled.length > 0 && missingTools.length === 0) {
              updateTermuxSession(sessionId, (s) => ({
                ...s,
                entries: [
                  ...s.entries,
                  createTerminalEntry(
                    'success',
                    `Environment check: ${alreadyInstalled.map((t) => `${t.pkg} is already installed (${t.version})`).join('; ')}. Verifying version:`,
                  ),
                ],
              }));
              let verifyAllOk = true;
              for (const item of alreadyInstalled) {
                const ok = await executeRawTerminalCommand(item.verifyCmd, sessionId);
                if (!ok) verifyAllOk = false;
              }
              if (shouldSpeak || stateRef.current.settings.voice.speakReplies) {
                speakCodingAnswer(
                  verifyAllOk
                    ? `${alreadyInstalled.map((t) => t.pkg).join(', ')} pehle se installed hai aur version verify ho gaya hai.`
                    : `Environment verify karte waqt error aaya.`,
                );
              }
              return;
            }
            if (missingTools.length > 0) {
              plan.explanation = `${plan.explanation} Missing on host: ${missingTools.map((m) => m.pkg).join(', ')}. Real execution will report host binary/Termux availability honestly.`;
            }
          }

          if (plan.requiresConfirmation || plan.action === 'search' || plan.action === 'clarify') {
            updateTermuxSession(sessionId, (s) => ({
              ...s,
              pendingPlan: plan,
              entries: [
                ...s.entries,
                createTerminalEntry(
                  'info',
                  `AI Plan: ${plan.understoodIntent}${plan.commands.length ? ` → [awaiting confirmation: ${plan.commands.join(' && ')}]` : ''}`,
                ),
              ],
            }));
            if (shouldSpeak && plan.explanation) {
              speakCodingAnswer(plan.explanation);
            }
            return;
          }

          if (plan.commands.length > 0) {
            updateTermuxSession(sessionId, (s) => ({
              ...s,
              entries: [
                ...s.entries,
                createTerminalEntry('info', `AI Assistant → ${plan.understoodIntent}`),
              ],
            }));
            let allOk = true;
            for (const subCmd of plan.commands) {
              const ok = await executeRawTerminalCommand(subCmd, sessionId);
              if (!ok) allOk = false;
            }
            if (shouldSpeak) {
              speakCodingAnswer(
                allOk
                  ? `${plan.understoodIntent} completed in TERMUX.`
                  : `${plan.understoodIntent} finished with errors in TERMUX.`,
              );
            }
            return;
          }
        } catch (err: any) {
          updateTermuxSession(sessionId, (s) => ({
            ...s,
            planning: false,
            entries: [
              ...s.entries,
              createTerminalEntry(
                'stderr',
                err?.message || 'Could not plan AI terminal command.',
                sessionCwd,
                trimmed,
              ),
            ],
          }));
          return;
        }
      }

      const ok = await executeRawTerminalCommand(trimmed, sessionId);
      if (shouldSpeak) {
        speakCodingAnswer(ok ? `Executed ${trimmed} in TERMUX.` : `Command ${trimmed} reported errors.`);
      }
    },
    [declaredTermuxPackages, executeRawTerminalCommand, speakCodingAnswer, updateTermuxSession],
  );

  const runTerminalRef = useRef(handleRunTerminalCommand);
  runTerminalRef.current = handleRunTerminalCommand;

  const handleApproveTerminalPlan = useCallback(
    async (plan: TerminalAiPlan) => {
      const sessionId = activeTermuxIdRef.current;
      updateTermuxSession(sessionId, (s) => ({ ...s, pendingPlan: null }));
      const pkgs = plan.packages.length ? plan.packages : [];
      const downloadIds = pkgs.map(() => makeNodeId());

      if (pkgs.length > 0) {
        const sourceLabel =
          plan.discovery?.trustedSource ||
          (plan.packageManager === 'pip'
            ? 'pypi.org'
            : plan.packageManager === 'pkg'
              ? 'Termux Catalog'
              : 'registry.npmjs.org');
        setTerminalDownloads((prev) => [
          ...prev,
          ...pkgs.map((pkg, idx) => ({
            id: downloadIds[idx],
            label: `${pkg} (${plan.packageManager})`,
            source: sourceLabel,
            progress: 15,
            status: 'installing' as const,
            detail: `Executing real ${plan.packageManager} flow...`,
            startedAt: Date.now(),
          })),
        ]);
      }

      if (plan.action === 'download' && plan.packages[0]?.startsWith('https://')) {
        const dlOk = await handleDownloadFile(plan.packages[0], undefined, sessionId);
        if (stateRef.current.settings.voice.speakReplies) {
          speakCodingAnswer(dlOk ? 'File download completed cleanly.' : 'File download failed.');
        }
        return;
      }

      let failed = false;
      for (const cmdLine of plan.commands) {
        try {
          const ok = await executeRawTerminalCommand(cmdLine, sessionId);
          if (!ok) failed = true;
        } catch {
          failed = true;
        }
      }

      // Real post-install runtime verification using actual version check
      if (!failed && (plan.action === 'install' || plan.action === 'setup') && pkgs.length > 0) {
        const verifyCommands: string[] = [];
        for (const pkg of pkgs) {
          const mapped = mapToolAliasToEnvKey(pkg);
          if (mapped && !plan.commands.some((c) => c.trim().toLowerCase() === mapped.verifyCmd)) {
            verifyCommands.push(mapped.verifyCmd);
          }
        }
        if (plan.packageManager === 'npm' && !plan.commands.some((c) => c.includes('--version') || c.endsWith('-v'))) {
          verifyCommands.push('npm ls --depth=0');
        }
        for (const vCmd of Array.from(new Set(verifyCommands))) {
          const vOk = await executeRawTerminalCommand(vCmd, sessionId);
          if (!vOk) failed = true;
        }
      }

      if (downloadIds.length > 0) {
        setTerminalDownloads((prev) =>
          prev.map((d) =>
            downloadIds.includes(d.id)
              ? {
                  ...d,
                  progress: 100,
                  status: failed ? 'failed' : 'completed',
                  detail: failed ? 'Command or verification failed (non-zero exit).' : 'Verified via command exit 0.',
                }
              : d,
          ),
        );
      }

      if (pkgs.length > 0) {
        setTerminalInstallHistory((prev) =>
          [
            ...pkgs.map((pkg) => ({
              id: makeNodeId(),
              packageName: pkg,
              manager: plan.packageManager,
              action: (plan.action === 'remove' ? 'remove' : 'install') as 'install' | 'remove',
              status: (failed ? 'failed' : plan.action === 'remove' ? 'removed' : 'installed') as
                | 'installed'
                | 'removed'
                | 'failed',
              at: Date.now(),
              command: plan.commands.join(' && '),
              note: plan.understoodIntent,
            })),
            ...prev,
          ].slice(0, 40),
        );
      }

      if (stateRef.current.settings.voice.speakReplies) {
        speakCodingAnswer(
          failed
            ? 'Command finished with errors. Check TERMUX output.'
            : pkgs.length
              ? `Verified ${pkgs.join(', ')} in TERMUX.`
              : 'TERMUX execution finished.',
        );
      }
    },
    [executeRawTerminalCommand, handleDownloadFile, speakCodingAnswer, updateTermuxSession],
  );

  const approveTerminalPlanRef = useRef(handleApproveTerminalPlan);
  approveTerminalPlanRef.current = handleApproveTerminalPlan;

  const handleExplainTerminalError = useCallback(
    async (entry: TerminalEntry) => {
      const sessionId = activeTermuxIdRef.current;
      const project =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];
      const diag = await requestTerminalErrorExplanation(
        entry.failedCommand || '',
        entry.text,
        `${project.name} (${project.template})`,
      );
      const lines = [
        `AI Diagnosis: ${diag.explanation}`,
        ...(diag.steps.length ? diag.steps.map((s, idx) => `  ${idx + 1}. ${s}`) : []),
        ...(diag.fixCommand ? [`Suggested command: ${diag.fixCommand}`] : []),
      ];
      updateTermuxSession(sessionId, (s) => ({
        ...s,
        entries: [...s.entries, createTerminalEntry('info', lines.join('\n'))],
      }));

      // Locate affected workspace file if referenced in stderr or failed command
      const targetNode = project.nodes.find(
        (n) =>
          n.kind === 'file' &&
          (entry.text.includes(n.path) ||
            entry.text.includes(n.name) ||
            (entry.failedCommand || '').includes(n.path) ||
            (entry.failedCommand || '').includes(n.name)),
      );
      if (targetNode) {
        updateTermuxSession(sessionId, (s) => ({
          ...s,
          entries: [
            ...s.entries,
            createTerminalEntry('info', `Located affected file: ${targetNode.path} — applying AI repair...`),
          ],
        }));
        try {
          const repair = await requestAiCodingRepair({
            id: `rep_${makeNodeId()}`,
            prompt: `Fix this exact execution error in ${targetNode.path}:\nCommand: ${entry.failedCommand || 'shell'}\nError: ${entry.text}\nReturn only corrected complete FILE: block(s).`,
            history: [],
            context: buildWorkspaceContext(project, targetNode.content || '', [entry.text], []),
            model: stateRef.current.settings.aiModel,
            language: stateRef.current.settings.voice.language,
            speakReply: false,
          });
          const ops = extractWorkspaceOperations(repair.text, targetNode.path);
          if (ops.patches.length > 0) {
            const patchedProject = applyWorkspaceOperations(project, ops);
            updateProject(project.id, () => patchedProject);
            updateTermuxSession(sessionId, (s) => ({
              ...s,
              entries: [
                ...s.entries,
                createTerminalEntry(
                  'success',
                  `Auto-repaired ${ops.patches.map((p) => p.path).join(', ')}. Re-running ${entry.failedCommand || 'check'}...`,
                ),
              ],
            }));
            if (stateRef.current.settings.voice.speakReplies) {
              speakCodingAnswer(`Fixed ${targetNode.path} and verifying your command now.`);
            }
            if (entry.failedCommand) {
              await executeRawTerminalCommand(entry.failedCommand, sessionId);
            }
            return;
          }
        } catch {
          /* keep deterministic diagnosis output visible */
        }
      }

      if (stateRef.current.settings.voice.speakReplies) {
        speakCodingAnswer(diag.explanation);
      }
    },
    [executeRawTerminalCommand, speakCodingAnswer, updateProject, updateTermuxSession],
  );

  const handleApplyTerminalErrorFix = useCallback(
    async (entry: TerminalEntry) => {
      const sessionId = activeTermuxIdRef.current;
      const project =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];
      const diag = await requestTerminalErrorExplanation(
        entry.failedCommand || '',
        entry.text,
        `${project.name} (${project.template})`,
      );
      appendStudioLog('warning', `Applying fix for terminal error: ${entry.failedCommand || 'command'}`, 'Fixing', diag.explanation);
      if (diag.fixCommand && !/rm\s+-rf|sudo|mkfs|dd\s+if=/i.test(diag.fixCommand)) {
        updateTermuxSession(sessionId, (s) => ({
          ...s,
          entries: [
            ...s.entries,
            createTerminalEntry('info', `Applying fix command: ${diag.fixCommand}`),
          ],
        }));
        await executeRawTerminalCommand(diag.fixCommand, sessionId);
        return;
      }
      await handleExplainTerminalError(entry);
    },
    [appendStudioLog, executeRawTerminalCommand, handleExplainTerminalError, updateTermuxSession],
  );

  const handleLaunchTermux = useCallback(
    (command: string) => {
      const sessionId = activeTermuxIdRef.current;
      if (bridge?.runTermuxShellCommand) {
        const reqId = `tx_${makeNodeId()}`;
        bridge.runTermuxShellCommand(reqId, command, '');
        showToast('Sending command to Android Termux...');
        return;
      }
      if (bridge?.launchTermuxCommand) {
        bridge.launchTermuxCommand(command);
        showToast('Launching native Termux session...');
        return;
      }
      updateTermuxSession(sessionId, (s) => ({
        ...s,
        entries: [
          ...s.entries,
          createTerminalEntry(
            'info',
            `Native Termux launcher requires Android APK + com.termux installed. Prepared command:\n$ ${command}`,
          ),
        ],
      }));
      showToast('Native Termux launch runs inside Android APK.');
    },
    [bridge, showToast, updateTermuxSession],
  );

  // Project Controls
  const handleSaveProject = () => {
    if (saveDebounceRef.current) {
      clearTimeout(saveDebounceRef.current);
      saveDebounceRef.current = null;
    }
    saveCodingStudioState(stateRef.current);
    showToast(`Saved "${activeProject.name}" locally.`);
  };

  const handleExportZip = async () => {
    const res = await exportProjectAsZip(activeProject);
    showToast(res.message);
  };

  const handleExportDistHtml = async () => {
    const res = await exportStandaloneHtmlBundle(activeProject);
    showToast(res.message);
  };

  const handleImportZip = async (file: File, inspectWithAi = false) => {
    try {
      const imported = await importZipToProject(file);
      setStudioState((prev) => ({
        ...prev,
        projects: [imported, ...prev.projects],
        activeProjectId: imported.id,
        recentProjectIds: [imported.id, ...prev.recentProjectIds].slice(0, 8),
        chatsByProject: { ...prev.chatsByProject, [imported.id]: [] },
      }));
      showToast(`Imported "${imported.name}" (${imported.nodes.length} items).`);
      setActiveSection('ide');
      setMobilePane('editor');
      if (inspectWithAi) {
        setShowAssistantDesktop(true);
        setMobilePane('assistant');
        setTimeout(() => {
          void sendPromptRef.current(
            `Inspect the uploaded ZIP project "${imported.name}", summarize its architecture, spot any syntax or runtime issues, and propose fixes.`,
            'text',
          );
        }, 120);
      }
    } catch (err: any) {
      showToast(err?.message || 'Could not read ZIP archive.');
    }
  };

  const commitUploadedTextFiles = useCallback(
    (entries: Array<{ path: string; content: string }>, overwriteDuplicates: boolean, inspectWithAi: boolean) => {
      if (!entries.length) return;
      let importedCount = 0;
      let firstImported: string | null = null;
      updateProject(activeProject.id, (prev) => {
        let nextNodes = [...prev.nodes];
        let nextOpen = [...prev.openPaths];
        for (const item of entries) {
          const exists = nextNodes.some((n) => n.path === item.path);
          if (exists && !overwriteDuplicates) continue;
          nextNodes = upsertVirtualNode(nextNodes, item.path, 'file', item.content);
          importedCount += 1;
          if (!firstImported) firstImported = item.path;
          if (!nextOpen.includes(item.path)) nextOpen.push(item.path);
        }
        return {
          ...prev,
          nodes: nextNodes,
          openPaths: nextOpen,
          activePath: firstImported || prev.activePath,
          updatedAt: Date.now(),
        };
      });
      if (importedCount > 0) {
        showToast(`Imported ${importedCount} file(s) into "${activeProject.name}".`);
        setActiveSection('ide');
        setMobilePane('editor');
        if (inspectWithAi) {
          setShowAssistantDesktop(true);
          setMobilePane('assistant');
          setTimeout(() => {
            void sendPromptRef.current(
              `Inspect the ${importedCount} uploaded file(s) inside "${activeProject.name}", identify any bugs, encoding/XML/syntax issues or improvements, and return fixed FILE: updates.`,
              'text',
            );
          }, 120);
        }
      } else {
        showToast('Skipped duplicate files — existing project files kept unchanged.');
      }
    },
    [activeProject.id, activeProject.name, showToast, updateProject],
  );

  const handleImportFiles = async (files: FileList, inspectWithAi = false) => {
    try {
      const all = Array.from(files);
      const imageFiles = all.filter((f) => /^image\/(png|jpe?g|webp|gif)$/i.test(f.type));
      const zipFiles = all.filter((f) => f.name.toLowerCase().endsWith('.zip'));
      const textFiles = all.filter(
        (f) => !imageFiles.includes(f) && !zipFiles.includes(f),
      );

      if (imageFiles.length > 0) {
        const converted = (
          await Promise.all(imageFiles.slice(0, 4).map(readImageFileToReferenceItem))
        ).filter((x): x is ReferenceImageItem => Boolean(x));
        if (converted.length > 0) {
          setReferenceImages((prev) => [...prev, ...converted].slice(0, 4));
          showToast(
            `Attached ${converted.length} reference image(s) for AI Visual Cloning & Preview Compare.`,
          );
          if (inspectWithAi) {
            setActiveSection('ide');
            setShowAssistantDesktop(true);
            setMobilePane('assistant');
          }
        }
      }

      if (zipFiles.length > 0) {
        await handleImportZip(zipFiles[0], inspectWithAi);
      }

      if (textFiles.length > 0) {
        const parsedEntries: Array<{ path: string; content: string }> = [];
        for (const f of textFiles) {
          const rawRel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
          let clean = '';
          try {
            clean = normalizeVirtualPath(rawRel);
          } catch {
            continue;
          }
          if (!clean) continue;
          const content = await f.text();
          if (content.length > 512_000) continue;
          parsedEntries.push({ path: clean, content });
        }

        const existingPaths = new Set(
          activeProject.nodes.filter((n) => n.kind === 'file').map((n) => n.path),
        );
        const duplicates = parsedEntries
          .filter((e) => existingPaths.has(e.path))
          .map((e) => e.path);

        if (duplicates.length > 0) {
          setPendingOverwrite({ files: parsedEntries, duplicates, inspectWithAi });
          return;
        }
        commitUploadedTextFiles(parsedEntries, true, inspectWithAi);
      }
    } catch (err: any) {
      showToast(err?.message || 'Could not import selected files.');
    }
  };

  const handleApplyPatches = (patches: ProposedFilePatch[]) => {
    const safety = validatePatchSafety(activeProject, patches);
    if (safety.blocked.length > 0) {
      showToast(`Skipped ${safety.blocked.length} unsafe patch(es): ${safety.blocked[0].reason}`);
    }
    if (!safety.accepted.length) return;
    if (safety.accepted.length >= 2) {
      const summary = `Review ${safety.accepted.length} file update(s)`;
      const proposal = buildPendingDiffProposal(
        activeProject,
        safety.accepted,
        [],
        [],
        [],
        summary,
        summary,
      );
      setPendingDiffProposal(proposal);
      return;
    }
    recordUndoSnapshot(activeProject, `Apply ${safety.accepted.length} patch(es)`);
    updateProject(activeProject.id, (prev) => applyPatchesToProject(prev, safety.accepted));
    appendStudioLog('info', `Applied ${safety.accepted.length} file update(s).`, 'Writing');
    showToast(`Applied ${safety.accepted.length} file update(s).`);
  };

  const handleApplyOperations = (ops: WorkspaceOperations) => {
    const safety = validatePatchSafety(activeProject, ops.patches);
    if (safety.blocked.length > 0) {
      showToast(`Blocked ${safety.blocked.length} unsafe patch(es): ${safety.blocked[0].reason}`);
    }
    const safeOps: WorkspaceOperations = { ...ops, patches: safety.accepted };
    if (safeOps.patches.length >= 2 || safeOps.deletes.length > 0) {
      const summary = `Review ${safeOps.patches.length} patch(es)${safeOps.deletes.length ? ` & ${safeOps.deletes.length} delete(s)` : ''}`;
      const proposal = buildPendingDiffProposal(
        activeProject,
        safeOps.patches,
        safeOps.deletes,
        safeOps.renames,
        safeOps.installs,
        summary,
        summary,
      );
      setPendingDiffProposal(proposal);
      return;
    }
    recordUndoSnapshot(activeProject, 'Apply AI Workspace Ops');
    updateProject(activeProject.id, (prev) => applyWorkspaceOperations(prev, safeOps));
    const total = safeOps.patches.length + safeOps.deletes.length + safeOps.renames.length + safeOps.installs.length;
    appendStudioLog('info', `Applied ${total} workspace update(s).`, 'Writing');
    showToast(`Applied ${total} workspace update(s).`);
  };

  const handleAskAiFix = (diags: CodeDiagnostic[]) => {
    const summary = diags
      .slice(0, 8)
      .map((d) => `Line ${d.line}: ${d.message}`)
      .join('; ');
    setActiveSection('ide');
    setShowAssistantDesktop(true);
    setMobilePane('assistant');
    void handleSendCodingPrompt(
      `Automatically fix all errors and warnings in ${activeFile?.path || 'active file'}: ${summary}`,
      'text',
    );
  };

  const handleJumpToLocation = (filePath: string, line: number) => {
    updateProject(activeProject.id, (prev) => ({
      ...prev,
      openPaths: prev.openPaths.includes(filePath) ? prev.openPaths : [...prev.openPaths, filePath],
      activePath: filePath,
    }));
    setActiveSection('ide');
    setMaximizedPane('none');
    setMobilePane('editor');
    setJumpRequest({ path: filePath, line, nonce: Date.now() });
  };

  const handleConsoleEvent = useCallback((entry: PreviewConsoleLine) => {
    setRuntimeLogs((prev) => [...prev.slice(-49), entry]);
    if (entry.level === 'error' && entry.text?.trim()) {
      const cleanErr = entry.text.trim().slice(0, 320);
      if (!pendingRuntimeErrorsRef.current.includes(cleanErr)) {
        pendingRuntimeErrorsRef.current = [...pendingRuntimeErrorsRef.current, cleanErr].slice(-4);
      }
      if (runtimeErrorBatchTimerRef.current) {
        clearTimeout(runtimeErrorBatchTimerRef.current);
      }
      runtimeErrorBatchTimerRef.current = setTimeout(() => {
        runtimeErrorBatchTimerRef.current = null;
        if (aiBusy || autoFixAttemptCountRef.current >= MAX_AUTO_FIX_ATTEMPTS) return;
        const collected = pendingRuntimeErrorsRef.current;
        pendingRuntimeErrorsRef.current = [];
        if (!collected.length) return;
        const sig = collected.join(' | ').slice(0, 220);
        if (sig === lastAutoFixedConsoleSigRef.current) return;
        lastAutoFixedConsoleSigRef.current = sig;
        autoFixAttemptCountRef.current += 1;
        const attemptNum = autoFixAttemptCountRef.current;
        setAgentStatusLine('Fixing');
        setAgentTestState({
          status: 'fixing',
          detail: `Preview error (${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS}): ${collected[0].slice(0, 64)}`,
        });
        advanceAgentStep(
          'fixing',
          `Fixing (attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS})`,
          'running',
          collected[0].slice(0, 80),
        );
        appendStudioLog('warning', `Auto-fixing Preview runtime error (${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS}): ${collected[0]}`, 'Fixing');
        void sendPromptRef.current(
          `Fix these live Preview runtime error(s) immediately (attempt ${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS}) and return complete corrected FILE: blocks:\n${collected.join('\n')}`,
          'text',
          true,
        );
      }, 420);
    }
  }, [advanceAgentStep, aiBusy, appendStudioLog]);

  const handleClearConsole = useCallback(() => {
    setRuntimeLogs([]);
  }, []);

  const handleSendCallNote = (text: string) => {
    const cleaned = text.trim();
    if (!cleaned) return;
    if (cleaned.startsWith('$ ') && cleaned.length > 2) {
      void runAgentTerminalWithGuard(cleaned.slice(2).trim());
      return;
    }
    const modeCmd = detectCodingModeToggle(cleaned);
    if (modeCmd) {
      onToggleCodingMode?.(modeCmd.enabled);
      if (modeCmd.enabled) {
        setActiveSection('ide');
        setMaximizedPane('none');
        setMobilePane('agent');
      }
      appendCallTranscriptChunk('user', cleaned);
      appendCallTranscriptChunk('model', modeCmd.confirmationText);
      showToast(modeCmd.confirmationText);
      return;
    }
    const themeCmd = parseAgentThemeCommand(cleaned);
    if (themeCmd) {
      setAgentThemeId(themeCmd.id);
      saveAgentThemeId(themeCmd.id);
      setStudioState((prev) => ({
        ...prev,
        settings: { ...prev.settings, agentTheme: themeCmd.id },
      }));
      showToast(`Switched Agent theme to ${themeCmd.label}.`);
      return;
    }
    if (audioSessionRef.current && callState !== 'disconnected') {
      setAgentHasActivity(true);
      appendCallTranscriptChunk('user', cleaned);
      audioSessionRef.current.sendText(cleaned);
    } else {
      void handleSendCodingPrompt(cleaned, 'voice');
    }
  };

  const handleQuickStudioAction = (action: QuickStudioAction) => {
    if (action === 'test') {
      setActiveSection('ide');
      setMaximizedPane('none');
      setShowTerminalDesktop(true);
      setMobilePane('terminal');
      void handleRunTerminalCommand('test');
      return;
    }
    if (action === 'run') {
      const hasWebEntry =
        activeFile?.language === 'html' ||
        activeProject.nodes.some((n) => n.kind === 'file' && n.path.endsWith('.html'));
      if (hasWebEntry) {
        setActiveSection('ide');
        setMaximizedPane('none');
        setShowPreviewSplitDesktop(true);
        setShowTerminalDesktop(true);
        setMobilePane('preview');
        void handleRunTerminalCommand(
          activeFile?.language === 'html' ? `check ${activeFile.path}` : 'check',
        );
      } else {
        setActiveSection('ide');
        setMaximizedPane('none');
        setShowTerminalDesktop(true);
        setMobilePane('terminal');
        void handleRunTerminalCommand('run');
      }
      return;
    }
    if (action === 'edit') {
      setActiveSection('ide');
      setMaximizedPane('none');
      setMobilePane('editor');
      return;
    }
    if (action === 'fix') {
      const projectIssues: string[] = [];
      for (const node of activeProject.nodes) {
        if (node.kind !== 'file' || node.path.startsWith('dist/')) continue;
        const diags = analyzeCodeDiagnostics(node.content || '', node.language || 'text');
        for (const d of diags.slice(0, 4)) {
          projectIssues.push(`${node.path}:${d.line} [${d.severity}] ${d.message}`);
        }
      }
      const runtimeErrors = runtimeLogs
        .filter((l) => l.level === 'error')
        .slice(-5)
        .map((l) => `runtime: ${l.text}`);
      const allIssues = [...projectIssues, ...runtimeErrors].slice(0, 8);
      setActiveSection('ide');
      setMaximizedPane('none');
      setShowAssistantDesktop(true);
      setMobilePane('assistant');
      void handleSendCodingPrompt(
        allIssues.length
          ? `Automatically fix all errors and issues across this project and return complete corrected FILE: blocks:\n${allIssues.join('\n')}`
          : `Audit ${activeFile?.path || 'the workspace'}, fix any subtle bugs, improve layout responsiveness, and return complete updated FILE: blocks.`,
        'text',
      );
      return;
    }
    if (action === 'build') {
      setActiveSection('ide');
      setMaximizedPane('none');
      setShowTerminalDesktop(true);
      setMobilePane('terminal');
      void handleRunTerminalCommand('build');
      return;
    }
    if (action === 'download') {
      void handleExportZip();
    }
  };

  const quickActionRef = useRef(handleQuickStudioAction);
  quickActionRef.current = handleQuickStudioAction;

  const isDark = studioState.settings.themeMode === 'dark';

  const explorerNode = (
    <FileExplorerPane
      projects={studioState.projects}
      recentProjectIds={studioState.recentProjectIds}
      activeProject={activeProject}
      onSelectProject={(projectId) => {
        setStudioState((prev) => ({
          ...prev,
          activeProjectId: projectId,
          recentProjectIds: [projectId, ...prev.recentProjectIds.filter((id) => id !== projectId)].slice(0, 8),
        }));
        const restored = resolveSessionsForProject(stateRef.current, projectId);
        setTermuxSessions(restored.sessions);
        setActiveTermuxId(restored.activeId);
        setSplitEditorPath(null);
        setRuntimeLogs([]);
        setAgentHasActivity(false);
        setAgentFileBeforeEditMap({});
        setAgentTestState({ status: 'idle' });
      }}
      onCreateProject={(name, template: ProjectTemplateId) => {
        const proj = createStarterProject(template, name);
        const fresh = createTermuxSession(1);
        setStudioState((prev) => ({
          ...prev,
          projects: [proj, ...prev.projects],
          activeProjectId: proj.id,
          recentProjectIds: [proj.id, ...prev.recentProjectIds].slice(0, 8),
          chatsByProject: { ...prev.chatsByProject, [proj.id]: [] },
          termuxSessionsByProject: {
            ...(prev.termuxSessionsByProject || {}),
            [proj.id]: [fresh],
          },
          activeTermuxIdByProject: {
            ...(prev.activeTermuxIdByProject || {}),
            [proj.id]: fresh.id,
          },
        }));
        setTermuxSessions([fresh]);
        setActiveTermuxId(fresh.id);
        setSplitEditorPath(null);
        setRuntimeLogs([]);
        setAgentHasActivity(false);
        setAgentFileBeforeEditMap({});
        setAgentTestState({ status: 'idle' });
        showToast(`Created project "${proj.name}".`);
      }}
      onRenameProject={(projectId, newName) => {
        updateProject(projectId, (p) => ({ ...p, name: newName, updatedAt: Date.now() }));
      }}
      onDeleteProject={(projectId) => {
        setStudioState((prev) => {
          const remaining = prev.projects.filter((p) => p.id !== projectId);
          if (!remaining.length) return prev;
          const nextActive =
            prev.activeProjectId === projectId ? remaining[0].id : prev.activeProjectId;
          return {
            ...prev,
            projects: remaining,
            activeProjectId: nextActive,
            recentProjectIds: prev.recentProjectIds.filter((id) => id !== projectId),
          };
        });
      }}
      onOpenFile={(path) => {
        updateProject(activeProject.id, (prev) => ({
          ...prev,
          openPaths: prev.openPaths.includes(path) ? prev.openPaths : [...prev.openPaths, path],
          activePath: path,
        }));
        setActiveSection('ide');
        setMobilePane('editor');
      }}
      onCreateNode={(rawPath, kind) => {
        const clean = normalizeVirtualPath(rawPath);
        updateProject(activeProject.id, (prev) => {
          const nextNodes = upsertVirtualNode(prev.nodes, clean, kind, '');
          return {
            ...prev,
            nodes: nextNodes,
            openPaths:
              kind === 'file' && !prev.openPaths.includes(clean)
                ? [...prev.openPaths, clean]
                : prev.openPaths,
            activePath: kind === 'file' ? clean : prev.activePath,
            updatedAt: Date.now(),
          };
        });
      }}
      onRenameNode={(oldPath, newPath) => {
        updateProject(activeProject.id, (prev) => ({
          ...prev,
          nodes: renameVirtualNode(prev.nodes, oldPath, newPath),
          openPaths: prev.openPaths.map((p) => (p === oldPath ? newPath : p)),
          activePath: prev.activePath === oldPath ? newPath : prev.activePath,
          updatedAt: Date.now(),
        }));
      }}
      onCopyNode={(srcPath, dstPath) => {
        updateProject(activeProject.id, (prev) => ({
          ...prev,
          nodes: copyVirtualNode(prev.nodes, srcPath, dstPath),
          updatedAt: Date.now(),
        }));
        showToast(`Copied ${srcPath} -> ${dstPath}`);
      }}
      onDeleteNode={(path) => {
        recordUndoSnapshot(activeProject, `Delete ${path}`);
        updateProject(activeProject.id, (prev) => {
          const nextNodes = deleteVirtualNode(prev.nodes, path);
          const prefix = `${path}/`;
          const nextOpen = prev.openPaths.filter((p) => p !== path && !p.startsWith(prefix));
          const activeGone =
            prev.activePath === path || (prev.activePath || '').startsWith(prefix);
          return {
            ...prev,
            nodes: nextNodes,
            openPaths: nextOpen,
            activePath: activeGone ? nextOpen[0] || null : prev.activePath,
            updatedAt: Date.now(),
          };
        });
      }}
      onImportZip={(f) => void handleImportZip(f, false)}
      onImportFiles={(fs) => void handleImportFiles(fs, false)}
      onExportZip={handleExportZip}
      onDownloadNode={(node) => {
        void exportSingleProjectFile(node).then((res) => showToast(res.message));
      }}
    />
  );

  const workspaceFilesList = useMemo(
    () => activeProject.nodes.filter((n) => n.kind === 'file' && !n.path.startsWith('dist/')),
    [activeProject.nodes],
  );

  const primaryEditorNode = (
    <CodeEditorPane
      openTabs={openTabs}
      activeFile={activeFile}
      settings={studioState.settings}
      jumpRequest={jumpRequest}
      streamingFile={streamingEditorFile}
      streamingCompletedPaths={streamingCompletedPaths}
      isMaximized={maximizedPane === 'editor'}
      onToggleMaximize={() =>
        setMaximizedPane((m) => (m === 'editor' ? 'none' : 'editor'))
      }
      onSelectTab={(path) =>
        updateProject(activeProject.id, (prev) => ({ ...prev, activePath: path }))
      }
      onCloseTab={(path) =>
        updateProject(activeProject.id, (prev) => {
          const nextOpen = prev.openPaths.filter((p) => p !== path);
          return {
            ...prev,
            openPaths: nextOpen,
            activePath: prev.activePath === path ? nextOpen[nextOpen.length - 1] || null : prev.activePath,
          };
        })
      }
      onChangeContent={(path, nextContent) =>
        updateProject(activeProject.id, (prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) =>
            n.path === path ? { ...n, content: nextContent, updatedAt: Date.now() } : n,
          ),
          updatedAt: Date.now(),
        }))
      }
      onChangeLanguage={(path, lang: LanguageId) =>
        updateProject(activeProject.id, (prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) => (n.path === path ? { ...n, language: lang } : n)),
        }))
      }
      onUpdateSettings={(patch: Partial<StudioSettings>) =>
        setStudioState((prev) => ({
          ...prev,
          settings: { ...prev.settings, ...patch },
        }))
      }
      onSelectionChange={setSelectedCode}
      onDownloadFile={async (node) => {
        const res = await exportSingleProjectFile(node);
        showToast(res.message);
      }}
      onSaveProject={handleSaveProject}
      onAskAiFix={handleAskAiFix}
    />
  );

  const editorNode =
    splitEditorPath && splitSecondaryFile ? (
      <div className="flex h-full min-h-0 flex-col md:flex-row overflow-hidden">
        <div className="flex-1 min-w-0 min-h-0 border-b md:border-b-0 md:border-r border-slate-200 dark:border-cyan-500/25 overflow-hidden">
          {primaryEditorNode}
        </div>
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-[#080d1a] px-2.5 py-1 text-[11px] font-sans shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <SplitSquareHorizontal size={12} className="text-cyan-500 shrink-0" />
              <span className="font-semibold text-cyan-700 dark:text-cyan-300 shrink-0">Side 2:</span>
              <select
                aria-label="Secondary split editor file"
                value={splitSecondaryFile.path}
                onChange={(e) => setSplitEditorPath(e.target.value)}
                className="rounded border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0b1222] px-1.5 py-0.5 text-[11px] font-mono text-slate-800 dark:text-slate-100 outline-none max-w-[190px]"
              >
                {workspaceFilesList.map((f) => (
                  <option key={f.id} value={f.path}>
                    {f.path}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => setSplitEditorPath(null)}
              title="Close secondary split editor"
              className="rounded border border-slate-300 dark:border-white/15 px-1.5 py-0.5 text-[10px] font-sans font-medium text-slate-600 dark:text-slate-300 hover:border-rose-500/50 cursor-pointer"
            >
              Close Split
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-hidden">
            <CodeEditorPane
              openTabs={[splitSecondaryFile]}
              activeFile={splitSecondaryFile}
              settings={studioState.settings}
              jumpRequest={null}
              onSelectTab={(path) => setSplitEditorPath(path)}
              onCloseTab={() => setSplitEditorPath(null)}
              onChangeContent={(path, nextContent) =>
                updateProject(activeProject.id, (prev) => ({
                  ...prev,
                  nodes: prev.nodes.map((n) =>
                    n.path === path ? { ...n, content: nextContent, updatedAt: Date.now() } : n,
                  ),
                  updatedAt: Date.now(),
                }))
              }
              onChangeLanguage={(path, lang: LanguageId) =>
                updateProject(activeProject.id, (prev) => ({
                  ...prev,
                  nodes: prev.nodes.map((n) => (n.path === path ? { ...n, language: lang } : n)),
                }))
              }
              onUpdateSettings={(patch: Partial<StudioSettings>) =>
                setStudioState((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, ...patch },
                }))
              }
              onSelectionChange={setSelectedCode}
              onDownloadFile={async (node) => {
                const res = await exportSingleProjectFile(node);
                showToast(res.message);
              }}
              onSaveProject={handleSaveProject}
              onAskAiFix={handleAskAiFix}
            />
          </div>
        </div>
      </div>
    ) : (
      primaryEditorNode
    );

  const previewNode = (
    <PreviewPane
      project={activeProject}
      refreshNonce={previewRefreshNonce}
      isMaximized={maximizedPane === 'preview'}
      referenceImages={referenceImages}
      onAttachReferenceImage={(files) => void handleImportFiles(files, false)}
      onOpenBrowserWindow={() => setBrowserWindowOpen(true)}
      onToggleMaximize={() =>
        setMaximizedPane((m) => (m === 'preview' ? 'none' : 'preview'))
      }
      onConsoleEvent={handleConsoleEvent}
      onClearConsole={handleClearConsole}
      onQuickAction={handleQuickStudioAction}
    />
  );

  const computedAgentStatusText = voiceListening
    ? 'Listening'
    : aiBusy
      ? agentStatusLine || 'Planning'
      : terminalRunning
        ? 'Running tests'
        : agentStatusLine || 'Ready';

  const terminalNode = (
    <TerminalPane
      project={activeProject}
      projectName={activeProject.name}
      cwd={cwd}
      entries={terminalEntries}
      commandHistory={activeTermuxSession.commandHistory.length ? activeTermuxSession.commandHistory : activeTerminalCmdHistory}
      running={terminalRunning}
      isMaximized={maximizedPane === 'terminal'}
      externalSubTab={terminalSubTab}
      onChangeSubTab={setTerminalSubTab}
      onToggleMaximize={() =>
        setMaximizedPane((m) => (m === 'terminal' ? 'none' : 'terminal'))
      }
      onMinimize={() => {
        setMaximizedPane('none');
        setShowTerminalDesktop(false);
      }}
      onRunCommand={(cmd) => void handleRunTerminalCommand(cmd, activeTermuxSession.id)}
      onStopExecution={() => {
        workerAbortMapRef.current[activeTermuxSession.id]?.();
        updateTermuxSession(activeTermuxSession.id, (s) => ({ ...s, planning: false }));
      }}
      onClearTerminal={() =>
        updateTermuxSession(activeTermuxSession.id, (s) => ({ ...s, entries: [] }))
      }
      aiMode={terminalAiMode}
      onToggleAiMode={() =>
        updateTermuxSession(activeTermuxSession.id, (s) => ({
          ...s,
          aiMode: s.aiMode === 'natural' ? 'shell' : 'natural',
        }))
      }
      planning={terminalPlanning}
      pendingPlan={pendingTerminalPlan}
      onApprovePlan={(plan) => void handleApproveTerminalPlan(plan)}
      onCancelPlan={() =>
        updateTermuxSession(activeTermuxSession.id, (s) => ({ ...s, pendingPlan: null }))
      }
      downloads={terminalDownloads}
      installHistory={terminalInstallHistory}
      declaredTermuxPackages={declaredTermuxPackages}
      hostEnv={hostEnv}
      termuxDiagnostics={termuxDiagnostics}
      onRequestTermuxPermission={async () => {
        const res = await requestAndroidTermuxPermission();
        setTermuxPermTick((t) => t + 1);
        return res;
      }}
      onInspectPackage={(pkgName) =>
        inspectPackageBeforeInstall(pkgName, 'pkg', hostEnv, activeProject)
      }
      onExplainError={(entry) => void handleExplainTerminalError(entry)}
      onApplyErrorFix={(entry) => void handleApplyTerminalErrorFix(entry)}
      onLaunchTermux={handleLaunchTermux}
      savedCommands={savedTerminalCommands}
      onSaveCommand={(label, command) => {
        setSavedTerminalCommands((prev) =>
          prev.some((c) => c.command === command)
            ? prev
            : [...prev, { id: makeNodeId(), label, command, category: 'custom' }],
        );
        showToast(`Saved command: ${label}`);
      }}
      onDeleteSavedCommand={(id) =>
        setSavedTerminalCommands((prev) => prev.filter((c) => c.id !== id))
      }
      sessions={termuxSessions}
      activeSessionId={activeTermuxSession.id}
      onSelectSession={(id) => setActiveTermuxId(id)}
      onNewSession={() => void handleNewTermuxSession()}
      onCloseSession={handleCloseTermuxSession}
    />
  );

  const assistantNode = (
    <CodingAssistantPane
      messages={activeChat}
      streamingText={streamingReply}
      busy={aiBusy}
      agentStatusText={computedAgentStatusText}
      voiceListening={voiceListening}
      voicePartial={voicePartial}
      voiceLevel={voiceLevel}
      voiceSpeaking={voiceSpeaking}
      voicePhase={voicePhase}
      voiceError={voiceError}
      callState={callState}
      callSeconds={callSeconds}
      onToggleVoiceCall={() => {
        if (callState === 'disconnected') {
          void startOfficeVoiceCall();
        } else {
          endOfficeVoiceCall();
        }
      }}
      clarificationPrompt={clarificationPrompt}
      voiceSettings={studioState.settings.voice}
      selectedModel={studioState.settings.aiModel}
      hasSelection={Boolean(selectedCode.trim())}
      hasDiagnostics={activeDiagnostics.length > 0}
      isMaximized={maximizedPane === 'assistant'}
      canUndo={canUndo}
      undoLabel={undoLabel}
      researchLoading={researchState.loading}
      researchResult={researchState.result}
      researchError={researchState.error}
      referenceImages={referenceImages}
      draftVoiceText={draftVoiceText}
      onConsumeDraftVoiceText={() => setDraftVoiceText(null)}
      onAttachUploadFiles={(files) => void handleImportFiles(files, false)}
      onRemoveReferenceImage={(id) =>
        setReferenceImages((prev) => prev.filter((img) => img.id !== id))
      }
      onToggleMaximize={() =>
        setMaximizedPane((m) => (m === 'assistant' ? 'none' : 'assistant'))
      }
      onSendPrompt={handleSendCodingPrompt}
      onStopGeneration={() => {
        activeReqIdRef.current = null;
        bridge?.cancelCodingChat?.();
        clearStreamingStreamState();
        setAiBusy(false);
        setStreamingReply('');
        setAgentStatusLine('Ready');
      }}
      onToggleMic={() => void toggleCodingMic(false, 'assistant')}
      onStopSpeaking={stopCodingSpeech}
      onClearChat={() => {
        if (activeChat.length === 0) return;
        setPendingDestructiveAction({
          title: 'Clear coding chat history?',
          message: `Remove ${activeChat.length} conversation message(s) from "${activeProject.name}"? Project files will not be deleted.`,
          confirmLabel: 'Clear chat',
          onConfirm: () => {
            setStudioState((prev) => ({
              ...prev,
              chatsByProject: { ...prev.chatsByProject, [activeProject.id]: [] },
            }));
          },
        });
      }}
      onApplyPatches={handleApplyPatches}
      onApplyOperations={handleApplyOperations}
      onUpdateVoiceSettings={(patch: Partial<StudioVoiceSettings>) =>
        setStudioState((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            voice: {
              ...prev.settings.voice,
              ...patch,
              ...(patch.continuousLoop !== undefined
                ? { voiceInputMode: patch.continuousLoop ? 'continuous' : 'push-to-talk' }
                : {}),
              ...(patch.voiceInputMode !== undefined
                ? { continuousLoop: patch.voiceInputMode === 'continuous' }
                : {}),
            },
          },
        }))
      }
      onUpdateModel={(aiModel) =>
        setStudioState((prev) => ({
          ...prev,
          settings: { ...prev.settings, aiModel },
        }))
      }
      onDismissClarification={() => setClarificationPrompt(null)}
      onRunQuickFix={() => handleAskAiFix(activeDiagnostics)}
      onUndoWorkspace={() => handleUndoWorkspace()}
      onRunResearch={(q) => void handleRunResearch(q)}
      onClearResearch={() => setResearchState({ loading: false, result: null, error: null })}
    />
  );

  const latestUserInstruction = useMemo(
    () => extractLatestInstructionFromChat(activeChat, callTranscript),
    [activeChat, callTranscript],
  );
  const latestAgentSummary = useMemo(
    () => extractConciseAgentSummary(activeChat, callTranscript),
    [activeChat, callTranscript],
  );

  const displayedAgentFilePath =
    streamingEditorFile && !isBinaryImageAssetPath(streamingEditorFile.path)
      ? streamingEditorFile.path
      : activeFile && !isBinaryImageAssetPath(activeFile.path, activeFile.content)
        ? activeFile.path
        : '';

  const agentPaneNode = (
    <AgentPane
      project={activeProject}
      projectName={activeProject.name}
      projectTemplate={activeProject.template}
      hasActivity={agentHasActivity}
      codingMode={codingMode}
      onToggleCodingMode={(enabled) => onToggleCodingMode?.(enabled)}
      selectedModel={studioState.settings.aiModel}
      onSelectModel={(aiModel) =>
        setStudioState((prev) => ({
          ...prev,
          settings: { ...prev.settings, aiModel },
        }))
      }
      searchingWeb={agentSearchingWeb}
      chatMessages={activeChat}
      callTranscript={callTranscript}
      terminalCards={agentTerminalCards}
      onApproveTerminalCard={handleApproveAgentTerminalCard}
      onCancelTerminalCard={handleCancelAgentTerminalCard}
      streamingFile={streamingEditorFile}
      activeFile={activeFile}
      openFilePaths={activeProject.openPaths}
      onSelectFileTab={(filePath) =>
        updateProject(activeProject.id, (prev) => ({
          ...prev,
          openPaths: prev.openPaths.includes(filePath) ? prev.openPaths : [...prev.openPaths, filePath],
          activePath: filePath,
        }))
      }
      previousFileContent={
        displayedAgentFilePath ? agentFileBeforeEditMap[displayedAgentFilePath] : undefined
      }
      streamingCompletedPaths={streamingCompletedPaths}
      busy={aiBusy}
      statusLine={computedAgentStatusText}
      testState={agentTestState}
      latestUserInstruction={latestUserInstruction}
      latestAgentSummary={latestAgentSummary}
      canUndo={canUndo}
      undoLabel={undoLabel}
      onUndoWorkspace={() => void handleUndoWorkspace()}
      previewRefreshNonce={previewRefreshNonce}
      onPreviewConsoleEvent={handleConsoleEvent}
      agentThemeId={agentThemeId}
      ecoMode={ecoMode}
      voiceListening={voiceListening}
      voicePartial={voicePartial}
      voiceLevel={voiceLevel}
      voiceSpeaking={voiceSpeaking}
      callState={callState}
      callSeconds={callSeconds}
      callMicMuted={micMuted}
      inputAnalyser={audioSessionRef.current?.inputAnalyser || null}
      outputAnalyser={audioSessionRef.current?.outputAnalyser || null}
      clarificationPrompt={clarificationPrompt}
      pendingApiKeyRequest={pendingApiKeyRequest}
      referenceImages={referenceImages}
      attachedLinks={attachedLinks}
      draftText={draftVoiceText}
      onConsumeDraftText={() => setDraftVoiceText(null)}
      onSelectAgentTheme={(themeId) => {
        setAgentThemeId(themeId);
        saveAgentThemeId(themeId);
        setStudioState((prev) => ({
          ...prev,
          settings: { ...prev.settings, agentTheme: themeId },
        }));
      }}
      onToggleEcoMode={(nextEco) => {
        setEcoMode(nextEco);
        setStudioState((prev) => ({
          ...prev,
          settings: { ...prev.settings, ecoMode: nextEco },
        }));
      }}
      onOpenFileInCode={(filePath) => {
        updateProject(activeProject.id, (prev) => ({
          ...prev,
          openPaths: prev.openPaths.includes(filePath) ? prev.openPaths : [...prev.openPaths, filePath],
          activePath: filePath,
        }));
        setActiveSection('ide');
        setMaximizedPane('none');
        setMobilePane('editor');
      }}
      onOpenPreview={() => {
        setActiveSection('ide');
        setMaximizedPane('none');
        setShowPreviewSplitDesktop(true);
        setMobilePane('preview');
      }}
      onSendInstruction={(prompt, source = 'text') => {
        if (prompt.trim().startsWith('$ ') && prompt.trim().length > 2) {
          void runAgentTerminalWithGuard(prompt.trim().slice(2).trim());
          return;
        }
        if (
          callState !== 'disconnected' &&
          audioSessionRef.current &&
          referenceImagesRef.current.length === 0 &&
          attachedLinksRef.current.length === 0
        ) {
          handleSendCallNote(prompt);
        } else {
          void handleSendCodingPrompt(prompt, source);
        }
      }}
      onStopGeneration={() => {
        activeReqIdRef.current = null;
        bridge?.cancelCodingChat?.();
        clearStreamingStreamState();
        setAiBusy(false);
        setStreamingReply('');
        setAgentStatusLine('Done');
      }}
      onAttachPhotos={(files) => void handleImportFiles(files, false)}
      onRemovePhoto={(id) =>
        setReferenceImages((prev) => prev.filter((img) => img.id !== id))
      }
      onAddLink={(url, mode) =>
        setAttachedLinks((prev) => [...prev.slice(-3), { id: makeNodeId(), url, mode }])
      }
      onRemoveLink={(id) =>
        setAttachedLinks((prev) => prev.filter((l) => l.id !== id))
      }
      onToggleMic={() => void toggleCodingMic(false, 'assistant')}
      onHoldMicStart={() => void toggleCodingMic(true, 'assistant')}
      onHoldMicEnd={() => {
        if (voiceListening) void toggleCodingMic(false, 'assistant');
      }}
      onToggleCall={() => {
        if (callState === 'disconnected') {
          void startOfficeVoiceCall();
        } else {
          endOfficeVoiceCall();
        }
      }}
      onToggleCallMute={() => {
        const nextMuted = !micMuted;
        setMicMuted(nextMuted);
        audioSessionRef.current?.setMicMuted(nextMuted);
      }}
      onStopSpeaking={stopCodingSpeech}
      onDismissClarification={() => setClarificationPrompt(null)}
      onSubmitApiKey={async (service, keyValue) => {
        const res = await saveStudioApiKey(service, keyValue);
        showToast(res.message);
        if (res.ok) {
          setPendingApiKeyRequest(null);
          if (promptRequestsMediaAssets(lastSubmittedPromptRef.current.prompt) || service === 'unsplash' || service === 'pexels' || service === 'pixabay') {
            setAgentStatusLine('Adding images');
            const latestProj =
              stateRef.current.projects.find((p) => p.id === activeProject.id) || activeProject;
            const mediaOutcome = await runAutonomousMediaEnrichment({
              project: latestProj,
              prompt: lastSubmittedPromptRef.current.prompt || 'add products',
              replyText: '',
            });
            if (mediaOutcome.addedCount > 0) {
              updateProject(activeProject.id, () => mediaOutcome.project);
              setPreviewRefreshNonce((n) => n + 1);
            }
            setAgentStatusLine('Done');
          }
        }
      }}
      onDismissApiKeyRequest={() => setPendingApiKeyRequest(null)}
      onSpeakerProfileUpdated={(profile) => {
        speakerProfileRef.current = profile;
        audioSessionRef.current?.setOnlyMyVoiceProfile(profile);
        if (profile) showToast('Only My Voice enabled on-device.');
      }}
    />
  );

  const browserBundle = useMemo(
    () => (browserWindowOpen ? buildPreviewHtmlFromProject(activeProject) : null),
    [activeProject, browserWindowOpen],
  );

  const handleCloseOffice = () => {
    endOfficeVoiceCall();
    onClose();
  };

  return (
    <section
      id="ai-coding-studio"
      aria-label="DARK MASK AI Coding Studio"
      className={`${isDark ? 'dark' : ''} fixed inset-0 z-[75] flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-100 dark:bg-[#050811] text-slate-900 dark:text-slate-100 font-sans`}
    >
      {/* Clean Top Bar: Back + Coding mode + AI Agent / Code / Preview / Terminal / Files + One Menu button */}
      <header className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-cyan-500/20 bg-white dark:bg-[#050914] px-3 py-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={handleCloseOffice}
            aria-label="Back to AI Chat"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-[#0d1526] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <ArrowLeft size={14} />
            <span className="hidden sm:inline">AI Chat</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-sans text-xs sm:text-sm font-semibold truncate">
                AI Coding Studio
              </h1>
              <button
                type="button"
                onClick={() => onToggleCodingMode?.(!codingMode)}
                title="Toggle global Coding mode"
                className={`inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer shrink-0 ${
                  codingMode
                    ? 'text-cyan-600 dark:text-cyan-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    codingMode ? 'bg-cyan-400' : 'bg-slate-400'
                  }`}
                />
                <span>Coding mode</span>
              </button>
            </div>
            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
              {activeProject.name} {activeFile ? `· ${activeFile.path}` : ''}
            </div>
          </div>
        </div>

        {/* AI Agent (first tab) + 4 Core Views + Single Menu Button */}
        <div className="flex items-center gap-1.5 shrink-0 min-w-0">
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 dark:border-cyan-500/25 bg-slate-100 dark:bg-[#080d1a] p-1 overflow-x-auto">
            {(
              [
                { id: 'agent', label: 'AI Agent', Icon: Bot },
                { id: 'editor', label: 'Code', Icon: Code2 },
                { id: 'preview', label: 'Preview', Icon: Globe },
                { id: 'terminal', label: 'Terminal', Icon: TerminalIcon },
                { id: 'files', label: 'Files', Icon: FolderTree },
              ] as const
            ).map(({ id, label, Icon }) => {
              const isSelected =
                activeSection === 'ide'
                  ? mobilePane === id || (id === 'terminal' && showTerminalDesktop && mobilePane !== 'agent')
                  : activeSection === id || (id === 'editor' && activeSection === 'ide');
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveSection('ide');
                    setMaximizedPane('none');
                    setMobilePane(id);
                    if (id === 'terminal') setShowTerminalDesktop(true);
                    if (id === 'preview') setShowPreviewSplitDesktop(true);
                    if (id === 'files') setShowExplorerDesktop(true);
                  }}
                  aria-pressed={isSelected}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-sans font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-200 border border-cyan-500/50'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon size={12} />
                  <span className={id === 'agent' ? 'inline' : 'hidden sm:inline'}>{label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setControlsOpen((v) => !v)}
            aria-label="Toggle studio menu"
            aria-expanded={controlsOpen}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-sans font-medium cursor-pointer shrink-0 ${
              controlsOpen
                ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-700 dark:text-cyan-200'
                : 'border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-[#0d1526] text-slate-700 dark:text-slate-200'
            }`}
          >
            {controlsOpen ? <X size={15} /> : <Menu size={15} />}
            <span className="hidden md:inline">Menu</span>
          </button>
        </div>
      </header>

      {/* Persistent Active Voice Call Strip when user switches away from AI Agent to Code / Preview / Debugger */}
      {callState !== 'disconnected' &&
        activeSection !== 'voice-call' &&
        !(activeSection === 'ide' && mobilePane === 'agent') && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5 text-xs font-sans shrink-0 ${
            callState === 'connecting'
              ? 'border-amber-500/35 bg-amber-500/12'
              : 'border-emerald-500/35 bg-emerald-500/12'
          }`}
        >
          <div
            className={`flex items-center gap-2 ${
              callState === 'connecting'
                ? 'text-amber-800 dark:text-amber-200'
                : 'text-emerald-800 dark:text-emerald-200'
            }`}
          >
            <PhoneCall
              size={13}
              className={`${callState === 'connecting' ? 'text-amber-500' : 'text-emerald-500'} shrink-0`}
            />
            <span className="font-semibold">
              {callState === 'connecting' ? 'Connecting live call...' : 'Voice call active'}
            </span>
            <span className="font-mono tabular-nums">{formatCallDuration(callSeconds)}</span>
            {callState !== 'connecting' && (
              <span className="hidden sm:inline text-emerald-700/80 dark:text-emerald-300/80">
                {callState === 'speaking' ? '· AI speaking' : '· Listening'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveSection('voice-call')}
              className="rounded-lg border border-emerald-500/45 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 dark:text-emerald-100 cursor-pointer"
            >
              Open Call
            </button>
            <button
              type="button"
              onClick={endOfficeVoiceCall}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/50 bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
            >
              <PhoneOff size={11} />
              <span>End</span>
            </button>
          </div>
        </div>
      )}

      {statusBanner && (
        <div
          role="status"
          className="cyber-panel-enter border-b border-cyan-500/30 bg-cyan-500/12 px-4 py-1 text-center text-[11px] font-sans text-cyan-800 dark:text-cyan-200 shrink-0"
        >
          {statusBanner}
        </div>
      )}

      {(agentSteps.length > 0 && showTimelinePanel) && (
        <div className="border-b border-slate-200 dark:border-cyan-500/20 bg-slate-50 dark:bg-[#050914] p-3 shrink-0">
          <AgentTimelinePane steps={agentSteps} compact />
        </div>
      )}

      {showLogsPanel && (
        <div className="border-b border-slate-200 dark:border-cyan-500/20 bg-slate-50 dark:bg-[#050914] p-3 space-y-3 shrink-0">
          {agentSteps.length > 0 && <AgentTimelinePane steps={agentSteps} compact />}
          <ProLogsPanel
            logs={studioLogs}
            onClear={() => setStudioLogs([])}
            onClose={() => setShowLogsPanel(false)}
          />
        </div>
      )}

      {/* Main Office Shell: Left Navigation Rail (Desktop) + Active Section Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <aside
          aria-label="AI Developer Office navigation"
          className="hidden lg:flex w-48 shrink-0 flex-col justify-between border-r border-slate-200 dark:border-white/10 bg-white dark:bg-[#060913] p-2.5"
        >
          <div className="space-y-1">
            <div className="px-2 pb-1 text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
              Studio
            </div>
            {OFFICE_SECTIONS.map((sec) => {
              const Icon = sec.icon;
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => {
                    setMaximizedPane('none');
                    setActiveSection(sec.id);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`flex w-full min-h-[38px] items-center justify-between gap-2 rounded-xl border px-3 text-xs font-sans font-medium transition cursor-pointer ${
                    active
                      ? 'border-cyan-500/50 bg-cyan-500/16 text-cyan-800 dark:text-cyan-200'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon size={15} className="shrink-0" />
                    <span className="truncate">{sec.label}</span>
                  </span>
                  {sec.id === 'debugger' && totalProjectIssues > 0 && (
                    <span className="font-mono text-[10px] text-rose-500 tabular-nums">
                      {totalProjectIssues}
                    </span>
                  )}
                  {sec.id === 'voice-call' && callState !== 'disconnected' && (
                    <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] p-2.5 text-[11px] font-mono space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Active Project</div>
            <div className="font-semibold truncate text-slate-800 dark:text-slate-100">
              {activeProject.name}
            </div>
            <div className="text-slate-500 tabular-nums">
              {activeProject.nodes.filter((n) => n.kind === 'file' && !n.path.startsWith('dist/')).length} files · {activeProject.template}
            </div>
          </div>
        </aside>

        {/* Active Office Section Content */}
        <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
          {activeSection === 'dashboard' && (
            <OfficeDashboardPane
              projects={studioState.projects}
              activeProject={activeProject}
              runtimeLogs={runtimeLogs}
              aiBusy={aiBusy}
              hudBackdrop={hudBackdrop}
              canUndo={canUndo}
              undoLabel={undoLabel}
              autoBuildState={autoBuildState}
              onChangeHudBackdrop={setHudBackdrop}
              onUndoWorkspace={() => handleUndoWorkspace()}
              onSelectProject={(projectId) => {
                setStudioState((prev) => ({
                  ...prev,
                  activeProjectId: projectId,
                  recentProjectIds: [projectId, ...prev.recentProjectIds.filter((id) => id !== projectId)].slice(0, 8),
                }));
                const restored = resolveSessionsForProject(stateRef.current, projectId);
                setTermuxSessions(restored.sessions);
                setActiveTermuxId(restored.activeId);
                setSplitEditorPath(null);
                setRuntimeLogs([]);
              }}
              onCreateProject={(name, template) => {
                const proj = createStarterProject(template, name);
                const fresh = createTermuxSession(1);
                setStudioState((prev) => ({
                  ...prev,
                  projects: [proj, ...prev.projects],
                  activeProjectId: proj.id,
                  recentProjectIds: [proj.id, ...prev.recentProjectIds].slice(0, 8),
                  chatsByProject: { ...prev.chatsByProject, [proj.id]: [] },
                  termuxSessionsByProject: {
                    ...(prev.termuxSessionsByProject || {}),
                    [proj.id]: [fresh],
                  },
                  activeTermuxIdByProject: {
                    ...(prev.activeTermuxIdByProject || {}),
                    [proj.id]: fresh.id,
                  },
                }));
                setTermuxSessions([fresh]);
                setActiveTermuxId(fresh.id);
                setSplitEditorPath(null);
                setRuntimeLogs([]);
                showToast(`Created "${proj.name}".`);
              }}
              onBuildWithAi={(prompt) => {
                setActiveSection('ide');
                setShowAssistantDesktop(true);
                setMobilePane('assistant');
                void handleSendCodingPrompt(prompt, 'text');
              }}
              onAutonomousBuild={(prompt) => void handleAutonomousBuild(prompt)}
              onNavigateSection={(sec) => {
                setActiveSection(sec);
                setMaximizedPane('none');
              }}
              onImportFiles={(files, inspect) => void handleImportFiles(files, inspect)}
              onImportZip={(file, inspect) => void handleImportZip(file, inspect)}
              onExportZip={handleExportZip}
              onExportDistHtml={handleExportDistHtml}
            />
          )}

          {activeSection === 'voice-call' && (
            <VoiceCallPane
              projectName={activeProject.name}
              activePath={activeProject.activePath}
              callState={callState}
              callSeconds={callSeconds}
              micMuted={micMuted}
              speakerMuted={speakerMuted}
              callError={callError}
              transcript={callTranscript}
              operationsLog={officeOpsLog}
              inputAnalyser={audioSessionRef.current?.inputAnalyser || null}
              outputAnalyser={audioSessionRef.current?.outputAnalyser || null}
              fallbackListening={voiceListening}
              onStartCall={() => void startOfficeVoiceCall()}
              onEndCall={endOfficeVoiceCall}
              onToggleMicMute={() => {
                const next = !micMuted;
                setMicMuted(next);
                audioSessionRef.current?.setMicMuted(next);
              }}
              onToggleSpeakerMute={() => {
                const next = !speakerMuted;
                setSpeakerMuted(next);
                audioSessionRef.current?.setSpeakerMuted(next);
              }}
              onInterrupt={() => audioSessionRef.current?.interruptPlayback()}
              onSendCallNote={handleSendCallNote}
              onToggleTurnVoiceFallback={() => void toggleCodingMic(false)}
              onNavigateSection={(sec) => setActiveSection(sec)}
            />
          )}

          {activeSection === 'preview' && <div className="flex-1 min-h-0">{previewNode}</div>}

          {activeSection === 'debugger' && (
            <DebuggerPane
              project={activeProject}
              runtimeLogs={runtimeLogs}
              aiBusy={aiBusy}
              canUndo={canUndo}
              deepReviewLoading={deepReviewState.loading}
              deepReviewSummary={deepReviewState.summary}
              deepReviewFindings={deepReviewState.findings}
              deepReviewError={deepReviewState.error}
              onRunDeepReview={() => void handleRunDeepReview()}
              onUndoWorkspace={() => handleUndoWorkspace()}
              onJumpToLocation={handleJumpToLocation}
              onFixWithAi={(summaryPrompt) => {
                setActiveSection('ide');
                setShowAssistantDesktop(true);
                setMobilePane('assistant');
                void handleSendCodingPrompt(summaryPrompt, 'text');
              }}
              onRunCommand={(cmd) => void handleRunTerminalCommand(cmd)}
              onClearRuntimeLogs={handleClearConsole}
              onNavigateSection={(sec) => setActiveSection(sec)}
            />
          )}

          {activeSection === 'packages' && (
            <PackagesAndBuildPane
              project={activeProject}
              terminalRunning={terminalRunning}
              downloads={terminalDownloads}
              onRunTerminalCommand={(cmd) => void handleRunTerminalCommand(cmd)}
              onDownloadUrl={(url, dest) => void handleDownloadFile(url, dest)}
              onExportZip={handleExportZip}
              onExportDistHtml={handleExportDistHtml}
            />
          )}

          {activeSection === 'files' && <div className="flex-1 min-h-0">{explorerNode}</div>}

          {activeSection === 'ide' && (
            <>
              {/* Desktop: Code-First AI Agent tab view OR Resizable Multi-Pane PC IDE */}
              <div className="hidden lg:flex flex-1 min-h-0 overflow-hidden">
                {mobilePane === 'agent' ? (
                  <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
                    {agentPaneNode}
                  </div>
                ) : maximizedPane !== 'none' ? (
                  <div className="flex-1 min-h-0 min-w-0">
                    {maximizedPane === 'editor' && editorNode}
                    {maximizedPane === 'preview' && previewNode}
                    {maximizedPane === 'terminal' && terminalNode}
                    {maximizedPane === 'assistant' && assistantNode}
                  </div>
                ) : (
                  <>
                    {showExplorerDesktop && (
                      <>
                        <aside
                          style={{ width: `${explorerWidth}px` }}
                          className="shrink-0 border-r border-slate-200 dark:border-white/10 min-h-0 overflow-hidden"
                        >
                          {explorerNode}
                        </aside>
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          aria-label="Resize Explorer Pane"
                          onMouseDown={(e) => startDesktopDrag('explorer', e)}
                          className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-cyan-500/50 transition-colors"
                        />
                      </>
                    )}

                    <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
                      <div className="flex flex-1 min-h-0 overflow-hidden">
                        <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
                          {editorNode}
                        </div>
                        {showPreviewSplitDesktop && (
                          <>
                            <div
                              role="separator"
                              aria-orientation="vertical"
                              aria-label="Resize Preview Pane"
                              onMouseDown={(e) => startDesktopDrag('preview', e)}
                              className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-cyan-500/50 transition-colors"
                            />
                            <div
                              style={{ width: `${previewWidthPct}%` }}
                              className="max-w-[680px] min-w-[240px] border-l border-slate-200 dark:border-white/10 min-h-0 overflow-hidden"
                            >
                              {previewNode}
                            </div>
                          </>
                        )}
                      </div>

                      {showTerminalDesktop && (
                        <>
                          <div
                            role="separator"
                            aria-orientation="horizontal"
                            aria-label="Resize TERMUX Pane"
                            onMouseDown={(e) => startDesktopDrag('terminal', e)}
                            className="h-1.5 shrink-0 cursor-row-resize bg-slate-200/60 dark:bg-white/5 hover:bg-cyan-500/50 transition-colors"
                          />
                          <div
                            style={{ height: `${terminalHeight}px` }}
                            className="shrink-0 border-t border-slate-200 dark:border-white/10 min-h-0 overflow-hidden"
                          >
                            {terminalNode}
                          </div>
                        </>
                      )}
                    </div>

                    {showAssistantDesktop && (
                      <aside className="w-[330px] xl:w-[375px] shrink-0 border-l border-slate-200 dark:border-white/10 min-h-0 overflow-hidden">
                        {assistantNode}
                      </aside>
                    )}
                  </>
                )}
              </div>

              {/* Android Mobile & Compact Tablet View — switches cleanly between AI Agent, Code, Preview, Terminal, Files */}
              <div className="flex lg:hidden flex-1 min-h-0 flex-col overflow-hidden">
                <div className="flex-1 min-h-0 overflow-hidden">
                  {mobilePane === 'agent' && agentPaneNode}
                  {mobilePane === 'files' && explorerNode}
                  {mobilePane === 'editor' && editorNode}
                  {mobilePane === 'split' && (
                    <div className="flex h-full min-h-0 flex-col overflow-hidden">
                      <div className="h-[54%] min-h-[160px] border-b border-slate-200 dark:border-cyan-500/25 overflow-hidden">
                        {editorNode}
                      </div>
                      <div className="flex-1 min-h-[160px] overflow-hidden">
                        {previewNode}
                      </div>
                    </div>
                  )}
                  {mobilePane === 'preview' && previewNode}
                  {mobilePane === 'terminal' && terminalNode}
                  {mobilePane === 'assistant' && assistantNode}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Live Voice Listening Feedback Bar anchored right above bottom controls */}
      {(voiceListening || voicePartial || clarificationPrompt) && (
        <div className="flex items-center justify-between gap-2 border-t border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-sans shrink-0">
          <div className="min-w-0 truncate text-cyan-800 dark:text-cyan-200">
            {clarificationPrompt
              ? `Clarify: ${clarificationPrompt}`
              : voicePartial
                ? `Heard: "${voicePartial}"`
                : 'Listening for your coding command...'}
          </div>
          <button
            type="button"
            onClick={() => {
              if (voiceListening) void toggleCodingMic(false);
              setClarificationPrompt(null);
            }}
            className="rounded-lg border border-rose-500/50 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-200 cursor-pointer shrink-0"
          >
            {voiceListening ? 'Stop' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* Grouped Studio Menu Sheet: File · Build · Tools · View */}
      {controlsOpen && (
        <div
          aria-label="Studio More Controls Sheet"
          className="cyber-drawer-enter border-t border-cyan-500/30 bg-white/95 dark:bg-[#070c18]/98 p-3 space-y-3 shrink-0 backdrop-blur-xl max-h-[60dvh] overflow-y-auto"
        >
          <div className="flex items-center justify-between">
            <span className="font-sans text-xs font-semibold text-cyan-700 dark:text-cyan-300">
              Studio menu
            </span>
            <button
              type="button"
              onClick={() => setControlsOpen(false)}
              className="rounded-xl border border-slate-300 dark:border-white/15 p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              aria-label="Close studio menu"
            >
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Group 1: File */}
            <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] p-3 space-y-2">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">File</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    handleQuickStudioAction('edit');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Pencil size={13} className="text-cyan-500" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    handleSaveProject();
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Save size={13} className="text-cyan-500" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setActiveSection('ide');
                    setMobilePane('files');
                    setShowExplorerDesktop((v) => !v);
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <FolderTree size={13} className="text-cyan-500" />
                  <span>Files</span>
                </button>
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={() => {
                    setControlsOpen(false);
                    handleUndoWorkspace();
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/45 bg-amber-500/12 px-2 text-xs font-medium text-amber-800 dark:text-amber-200 disabled:opacity-40 cursor-pointer"
                >
                  <RotateCcw size={13} />
                  <span>Undo</span>
                </button>
              </div>
            </div>

            {/* Group 2: Build */}
            <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] p-3 space-y-2">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Build</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    handleQuickStudioAction('build');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Hammer size={13} className="text-cyan-500" />
                  <span>Build</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setActiveSection('packages');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Package size={13} className="text-cyan-500" />
                  <span>Packages</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    handleQuickStudioAction('download');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-cyan-500/55 bg-cyan-500/15 px-2 text-xs font-semibold text-cyan-800 dark:text-cyan-200 cursor-pointer"
                >
                  <Download size={13} />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    void handleExportDistHtml();
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Globe size={13} className="text-cyan-500" />
                  <span>Dist HTML</span>
                </button>
              </div>
            </div>

            {/* Group 3: Tools */}
            <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] p-3 space-y-2">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Tools</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setActiveSection('ide');
                    setMobilePane('agent');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Bot size={13} className="text-cyan-500" />
                  <span>AI Agent</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setActiveSection((prev) => (prev === 'voice-call' ? 'ide' : 'voice-call'));
                  }}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-medium cursor-pointer ${
                    callState !== 'disconnected'
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-200'
                      : 'border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526]'
                  }`}
                >
                  <PhoneCall size={13} className={callState !== 'disconnected' ? 'text-emerald-400' : 'text-cyan-500'} />
                  <span>
                    {callState === 'listening' || callState === 'speaking'
                      ? `Call (${formatCallDuration(callSeconds)})`
                      : 'Live call'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setActiveSection('debugger');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Bug size={13} className={totalProjectIssues > 0 ? 'text-rose-500' : 'text-emerald-500'} />
                  <span>Debug ({totalProjectIssues})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    void handleNewTermuxSession();
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <TerminalIcon size={13} className="text-cyan-500" />
                  <span>New shell</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setTerminalSubTab('toolchains');
                    setActiveSection('ide');
                    setShowTerminalDesktop(true);
                    setMobilePane('terminal');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Package size={13} className="text-cyan-500" />
                  <span>Toolchains</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setTerminalSubTab('api');
                    setActiveSection('ide');
                    setShowTerminalDesktop(true);
                    setMobilePane('terminal');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Cpu size={13} className="text-cyan-500" />
                  <span>Setup &amp; API</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setTerminalSubTab('history');
                    setActiveSection('ide');
                    setShowTerminalDesktop(true);
                    setMobilePane('terminal');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <History size={13} className="text-cyan-500" />
                  <span>History</span>
                </button>
              </div>
            </div>

            {/* Group 4: View */}
            <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] p-3 space-y-2">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">View</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setActiveSection('dashboard');
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <LayoutDashboard size={13} className="text-cyan-500" />
                  <span>Overview</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setActiveSection('ide');
                    setMobilePane('split');
                    setShowPreviewSplitDesktop((v) => !v);
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <SplitSquareHorizontal size={13} className="text-cyan-500" />
                  <span>Split view</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    if (splitEditorPath) {
                      setSplitEditorPath(null);
                    } else {
                      const files = activeProject.nodes.filter(
                        (n) => n.kind === 'file' && !n.path.startsWith('dist/'),
                      );
                      const secondary =
                        files.find((f) => f.path !== activeProject.activePath)?.path ||
                        files[0]?.path ||
                        null;
                      setSplitEditorPath(secondary);
                      setActiveSection('ide');
                      setMobilePane('editor');
                    }
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <SplitSquareHorizontal size={13} className="text-cyan-500" />
                  <span>{splitEditorPath ? 'Single file' : '2 files'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlsOpen(false);
                    setShowLogsPanel((v) => !v);
                  }}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  <Activity size={13} className="text-cyan-500" />
                  <span>Logs ({studioLogs.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStudioState((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        themeMode: prev.settings.themeMode === 'dark' ? 'light' : 'dark',
                        editorTheme:
                          prev.settings.themeMode === 'dark' ? 'crisp-daylight' : 'obsidian',
                      },
                    }))
                  }
                  className="col-span-2 flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2 text-xs font-medium cursor-pointer"
                >
                  {isDark ? <Sun size={13} className="text-amber-400" /> : <Moon size={13} className="text-cyan-500" />}
                  <span>{isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Clean Single-Row Bottom Bar (AI Agent · Run · Test · [Fix] · Voice · More) */}
      <footer
        aria-label="AI Coding Studio Bottom Bar"
        className="cyber-bottom-dock border-t border-slate-200 dark:border-cyan-500/30 bg-white/95 dark:bg-[#040812] px-2 py-2.5 sm:p-3 shrink-0"
      >
        <div
          className={`mx-auto grid max-w-4xl ${
            hasAnyStudioError ? 'grid-cols-6' : 'grid-cols-5'
          } gap-1.5 sm:gap-2.5`}
        >
          {/* 1. AI Agent */}
          <button
            type="button"
            onClick={() => {
              setActiveSection('ide');
              setMaximizedPane('none');
              setMobilePane('agent');
            }}
            aria-pressed={activeSection === 'ide' && mobilePane === 'agent'}
            className={`cyber-3d-btn flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
              activeSection === 'ide' && mobilePane === 'agent'
                ? 'border-cyan-500/75 bg-cyan-500/24 text-cyan-800 dark:text-cyan-200 cyber-3d-cyan-active'
                : 'border-cyan-500/45 bg-cyan-500/12 text-cyan-800 dark:text-cyan-200'
            }`}
          >
            <Bot size={16} />
            <span>AI Agent</span>
          </button>

          {/* 2. Run */}
          {terminalRunning ? (
            <button
              type="button"
              onClick={() => workerAbortRef.current?.()}
              className="cyber-3d-btn cyber-3d-rose-glow flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl border border-rose-500/65 bg-rose-500/20 px-1 text-[11px] font-semibold whitespace-nowrap text-rose-700 dark:text-rose-200 cursor-pointer"
            >
              <Square size={16} />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleQuickStudioAction('run')}
              className="cyber-3d-btn cyber-3d-emerald-glow flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl border border-emerald-500/55 bg-emerald-500/18 px-1 text-[11px] font-semibold whitespace-nowrap text-emerald-800 dark:text-emerald-200 cursor-pointer"
            >
              <Play size={16} />
              <span>Run</span>
            </button>
          )}

          {/* 3. Test */}
          <button
            type="button"
            onClick={() => handleQuickStudioAction('test')}
            className="cyber-3d-btn cyber-3d-cyan-active flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl border border-cyan-500/50 bg-cyan-500/15 px-1 text-[11px] font-semibold whitespace-nowrap text-cyan-800 dark:text-cyan-200 cursor-pointer"
          >
            <TestTube2 size={16} />
            <span>Test</span>
          </button>

          {/* 4. Conditional Fix (shown strictly when an error exists) */}
          {hasAnyStudioError && (
            <button
              type="button"
              onClick={() => handleQuickStudioAction('fix')}
              disabled={aiBusy}
              className="cyber-3d-btn cyber-3d-amber-glow flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl border border-amber-500/55 bg-amber-500/16 px-1 text-[11px] font-semibold whitespace-nowrap text-amber-800 dark:text-amber-200 disabled:opacity-45 cursor-pointer"
            >
              <Wrench size={16} />
              <span>Fix</span>
            </button>
          )}

          {/* 5. Voice */}
          <button
            type="button"
            onClick={() => void toggleCodingMic(false)}
            aria-pressed={voiceListening}
            className={`cyber-3d-btn flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
              voiceListening
                ? 'border-rose-500/75 bg-rose-500/24 text-rose-700 dark:text-rose-200 cyber-3d-rose-glow'
                : 'border-cyan-500/45 bg-cyan-500/12 text-cyan-800 dark:text-cyan-200'
            }`}
          >
            {voiceListening ? <MicOff size={16} /> : <Mic size={16} />}
            <span>Voice</span>
          </button>

          {/* 6. More */}
          <button
            type="button"
            onClick={() => setControlsOpen((v) => !v)}
            aria-expanded={controlsOpen}
            className={`cyber-3d-btn flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
              controlsOpen
                ? 'border-cyan-500/70 bg-cyan-500/24 text-cyan-800 dark:text-cyan-200 cyber-3d-cyan-active'
                : 'border-slate-300 dark:border-white/20 bg-slate-100 dark:bg-[#0d1526] text-slate-700 dark:text-slate-200'
            }`}
          >
            <MoreHorizontal size={16} />
            <span>More</span>
          </button>
        </div>
      </footer>

      {/* Detached In-App Browser Preview Window Modal */}
      {browserWindowOpen && browserBundle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="In-App Browser Preview Window"
          className="fixed inset-0 z-[95] flex flex-col bg-slate-950/95 backdrop-blur-md"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/30 bg-[#050914] px-3 py-2 text-xs font-mono text-slate-100">
            <div className="flex items-center gap-2 min-w-0">
              <Globe size={15} className="text-cyan-400 shrink-0" />
              <span className="font-bold text-cyan-300 truncate">
                BROWSER PREVIEW · {activeProject.name} ({browserBundle.entryPath || 'index.html'})
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setBrowserViewportMode('mobile')}
                className={`rounded border px-2 py-1 text-[11px] font-mono cursor-pointer ${
                  browserViewportMode === 'mobile'
                    ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                    : 'border-white/15 text-slate-300'
                }`}
              >
                Mobile
              </button>
              <button
                type="button"
                onClick={() => setBrowserViewportMode('desktop')}
                className={`rounded border px-2 py-1 text-[11px] font-mono cursor-pointer ${
                  browserViewportMode === 'desktop'
                    ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                    : 'border-white/15 text-slate-300'
                }`}
              >
                Full
              </button>
              <button
                type="button"
                onClick={() => setBrowserWindowOpen(false)}
                className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-200 cursor-pointer"
              >
                <X size={13} />
                <span>Close</span>
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-0 flex items-stretch justify-center p-2 sm:p-4 overflow-auto">
            <iframe
              title="Expanded Browser Preview"
              sandbox="allow-scripts allow-modals"
              srcDoc={browserBundle.html}
              className={`h-full bg-white rounded-xl border border-cyan-500/30 shadow-2xl ${
                browserViewportMode === 'mobile' ? 'w-[390px] max-w-full' : 'w-full'
              }`}
            />
          </div>
        </div>
      )}

      {/* Duplicate File Overwrite Confirmation Modal (No native window.confirm) */}
      {pendingOverwrite && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm file overwrite"
          className="fixed inset-0 z-[96] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-amber-500/45 bg-[#080d1a] p-4 text-slate-100 shadow-2xl space-y-3">
            <div className="text-sm font-sans font-semibold text-amber-300">
              {pendingOverwrite.duplicates.length} existing file(s) already exist
            </div>
            <p className="text-xs text-slate-300">
              Choose whether to overwrite existing workspace files or keep your originals unchanged:
            </p>
            <ul className="max-h-28 overflow-auto rounded-lg border border-white/10 bg-black/40 p-2 text-[11px] font-mono text-amber-200 space-y-0.5">
              {pendingOverwrite.duplicates.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingOverwrite(null)}
                className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-sans font-medium text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const snap = pendingOverwrite;
                  setPendingOverwrite(null);
                  commitUploadedTextFiles(snap.files, false, snap.inspectWithAi);
                }}
                className="rounded-lg border border-cyan-500/50 bg-cyan-500/15 px-3 py-1.5 text-xs font-sans font-medium text-cyan-200 cursor-pointer"
              >
                Skip Existing
              </button>
              <button
                type="button"
                onClick={() => {
                  const snap = pendingOverwrite;
                  setPendingOverwrite(null);
                  commitUploadedTextFiles(snap.files, true, snap.inspectWithAi);
                }}
                className="rounded-lg border border-amber-500/60 bg-amber-500/25 px-3 py-1.5 text-xs font-sans font-semibold text-amber-100 cursor-pointer"
              >
                Overwrite ({pendingOverwrite.duplicates.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDiffProposal && (
        <DiffReviewModal
          proposal={pendingDiffProposal}
          canUndo={canUndo}
          onConfirmApply={() => {
            const snap = pendingDiffProposal;
            setPendingDiffProposal(null);
            recordUndoSnapshot(activeProject, snap.summary || 'Apply reviewed changes');
            const patches: ProposedFilePatch[] = snap.items.map((item) => ({
              path: item.path,
              language: item.language,
              content: item.afterContent,
            }));
            updateProject(activeProject.id, (prev) =>
              applyWorkspaceOperations(prev, {
                patches,
                deletes: snap.deletes,
                renames: snap.renames,
                installs: snap.installs,
              }),
            );
            appendStudioLog('info', `Applied ${patches.length} reviewed file(s).`, 'Writing');
            showToast(`Applied ${patches.length} reviewed change(s).`);
          }}
          onUndo={() => {
            setPendingDiffProposal(null);
            handleUndoWorkspace();
          }}
          onCancel={() => setPendingDiffProposal(null)}
        />
      )}

      {pendingDestructiveAction && (
        <DestructiveConfirmModal
          title={pendingDestructiveAction.title}
          message={pendingDestructiveAction.message}
          confirmLabel={pendingDestructiveAction.confirmLabel}
          onConfirm={() => {
            const fn = pendingDestructiveAction.onConfirm;
            setPendingDestructiveAction(null);
            fn();
          }}
          onCancel={() => setPendingDestructiveAction(null)}
        />
      )}
    </section>
  );
};
