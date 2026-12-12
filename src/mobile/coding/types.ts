export type LanguageId =
  | 'html'
  | 'css'
  | 'javascript'
  | 'kotlin'
  | 'python'
  | 'java'
  | 'c'
  | 'cpp'
  | 'sql'
  | 'json'
  | 'xml'
  | 'markdown'
  | 'text';

export type EditorThemeId =
  | 'obsidian'
  | 'one-dark'
  | 'midnight-neon'
  | 'crisp-daylight';

export type AgentThemeId =
  | 'neon-cyan'
  | 'matrix-green'
  | 'crimson-red'
  | 'violet-pulse'
  | 'gold-black'
  | 'ice-blue'
  | 'light';

export type ProjectTemplateId =
  | 'web-app'
  | 'landing-page'
  | 'portfolio-site'
  | 'admin-dashboard'
  | 'pwa-app'
  | 'game-app'
  | 'api-app'
  | 'management-system'
  | 'login-system'
  | 'kotlin-android'
  | 'python-cli'
  | 'java-cli'
  | 'c-app'
  | 'cpp-app';

export type OfficeSectionId =
  | 'dashboard'
  | 'voice-call'
  | 'ide'
  | 'preview'
  | 'debugger'
  | 'packages'
  | 'files';

export interface PreviewConsoleLine {
  id: number;
  level: string;
  text: string;
  at?: number;
}

export interface OfficeOperationLog {
  id: string;
  at: number;
  operation: string;
  detail: string;
  status: 'ok' | 'error';
}

export type AgentStepPhase = 'searching' | 'planning' | 'writing' | 'running' | 'testing' | 'fixing' | 'summary';
export type AgentStepStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped';

export interface AgentTerminalCardItem {
  id: string;
  command: string;
  status: 'awaiting_approval' | 'running' | 'success' | 'error' | 'cancelled';
  exitCode?: number;
  output: string;
  at: number;
  riskReason?: string;
}

export interface AgentStepItem {
  id: string;
  phase: AgentStepPhase;
  label: string;
  detail?: string;
  status: AgentStepStatus;
  startedAt: number;
  finishedAt?: number;
}

export type StudioLogLevel = 'info' | 'warning' | 'error';

export interface StudioLogEntry {
  id: string;
  at: number;
  level: StudioLogLevel;
  stepLabel?: string;
  message: string;
  detail?: string;
}

export interface DiffHunkLine {
  type: 'context' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface PendingDiffItem {
  path: string;
  language: LanguageId;
  action: 'create' | 'modify';
  beforeContent: string;
  afterContent: string;
  addedLines: number;
  removedLines: number;
  diffLines: DiffHunkLine[];
}

export interface PendingDiffProposal {
  id: string;
  projectId: string;
  summary: string;
  items: PendingDiffItem[];
  deletes: string[];
  renames: Array<{ from: string; to: string }>;
  installs: Array<{ manager: 'npm' | 'pip'; pkg: string }>;
  rawReplyText: string;
}

export interface SavedTerminalCommand {
  id: string;
  label: string;
  command: string;
  category?: 'build' | 'test' | 'git' | 'runtime' | 'custom';
}

export interface StudioNode {
  id: string;
  name: string;
  path: string;
  kind: 'file' | 'folder';
  language?: LanguageId;
  content?: string;
  updatedAt: number;
}

export interface StudioProject {
  id: string;
  name: string;
  template: ProjectTemplateId;
  nodes: StudioNode[];
  openPaths: string[];
  activePath: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ReferenceImageItem {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  addedAt: number;
}

export interface ProposedFilePatch {
  path: string;
  language: LanguageId;
  content: string;
}

export interface CodingMessage {
  id: string;
  role: 'user' | 'model' | 'system';
  text: string;
  at: number;
  source?: 'text' | 'voice';
  error?: boolean;
  clarificationNeeded?: boolean;
  proposedFiles?: ProposedFilePatch[];
  images?: Array<{ name: string; dataUrl: string }>;
}

export interface TerminalEntry {
  id: string;
  kind: 'input' | 'stdout' | 'stderr' | 'info' | 'success';
  text: string;
  at: number;
  cwd?: string;
  failedCommand?: string;
  command?: string;
  exitCode?: number;
  status?: 'running' | 'success' | 'error' | 'cancelled';
  durationMs?: number;
}

export type VoiceConversationPhase =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'understanding'
  | 'generating'
  | 'speaking'
  | 'complete';

export type TerminalPackageManager = 'npm' | 'pip' | 'pkg' | 'git' | 'shell' | 'github' | 'none';

export interface TerminalDiscoveryItem {
  name: string;
  version: string;
  description: string;
  license: string;
  homepage: string;
  dependencies: string[];
  installCommand: string;
  runtimeCompatibility: string;
}

export interface TerminalDiscoveryResult {
  ok: boolean;
  manager: TerminalPackageManager;
  trustedSource: string;
  verified: boolean;
  items: TerminalDiscoveryItem[];
}

export interface HostToolchainStatus {
  ok: boolean;
  platform: string;
  arch: string;
  hostMode: string;
  tools: Record<string, { available: boolean; version: string; path?: string }>;
  termuxApp?: { installed: boolean; externalAppsHint?: string };
}

export interface TerminalAiPlan {
  id: string;
  rawPrompt: string;
  understoodIntent: string;
  action: 'install' | 'search' | 'check' | 'setup' | 'update' | 'remove' | 'run' | 'explain' | 'command' | 'clarify' | 'build_code' | 'download' | 'fix';
  packageManager: TerminalPackageManager;
  packages: string[];
  commands: string[];
  explanation: string;
  requiresConfirmation: boolean;
  riskLevel: 'low' | 'medium' | 'high';
  discovery?: TerminalDiscoveryResult | null;
  preflightReports?: Array<{
    requestedName: string;
    officialPkgName: string;
    availableInRepo: boolean;
    repoSource: string;
    version: string;
    description: string;
    dependencies: string[];
    compatibility: string;
    alreadyInstalled: boolean;
    installedVersion: string;
    verifyCommand: string;
    installCommand: string;
  }>;
}

export interface TermuxSession {
  id: string;
  title: string;
  cwd: string;
  entries: TerminalEntry[];
  commandHistory: string[];
  running: boolean;
  planning: boolean;
  pendingPlan: TerminalAiPlan | null;
  aiMode: 'natural' | 'shell';
  createdAt: number;
}

export interface TerminalDownloadItem {
  id: string;
  label: string;
  source: string;
  progress: number;
  status: 'queued' | 'verifying' | 'downloading' | 'installing' | 'completed' | 'failed' | 'cancelled';
  detail?: string;
  bytes?: number;
  destPath?: string;
  httpStatus?: number;
  errorMessage?: string;
  startedAt: number;
}

export interface TerminalInstallRecord {
  id: string;
  at: number;
  manager: TerminalPackageManager;
  packageName: string;
  version?: string;
  action: 'install' | 'update' | 'remove' | 'setup';
  status: 'installed' | 'updated' | 'removed' | 'failed';
  command: string;
  note?: string;
}

export interface CodeDiagnostic {
  from: number;
  to: number;
  line: number;
  col: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface StudioVoiceSettings {
  continuousLoop: boolean;
  voiceInputMode?: 'push-to-talk' | 'continuous';
  reviewBeforeSend?: boolean;
  speakReplies: boolean;
  language: 'en-US' | 'en-IN' | 'hi-IN' | 'bn-IN' | 'auto';
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  vadSensitivity: number;
}

export interface StudioSettings {
  themeMode: 'dark' | 'light';
  editorTheme: EditorThemeId;
  agentTheme?: AgentThemeId;
  ecoMode?: boolean;
  fontSize: number;
  tabSize: number;
  wordWrap: boolean;
  autoIndent: boolean;
  aiModel: string;
  voice: StudioVoiceSettings;
}

export interface CodingStudioPersistedState {
  version: 1;
  projects: StudioProject[];
  activeProjectId: string;
  recentProjectIds: string[];
  chatsByProject: Record<string, CodingMessage[]>;
  terminalHistoryByProject: Record<string, string[]>;
  termuxSessionsByProject?: Record<string, TermuxSession[]>;
  activeTermuxIdByProject?: Record<string, string>;
  settings: StudioSettings;
}

export const SUPPORTED_LANGUAGES: Array<{ id: LanguageId; label: string; ext: string }> = [
  { id: 'html', label: 'HTML5', ext: 'html' },
  { id: 'css', label: 'CSS3', ext: 'css' },
  { id: 'javascript', label: 'JavaScript', ext: 'js' },
  { id: 'kotlin', label: 'Kotlin', ext: 'kt' },
  { id: 'python', label: 'Python', ext: 'py' },
  { id: 'java', label: 'Java', ext: 'java' },
  { id: 'c', label: 'C', ext: 'c' },
  { id: 'cpp', label: 'C++', ext: 'cpp' },
  { id: 'sql', label: 'SQL', ext: 'sql' },
  { id: 'json', label: 'JSON', ext: 'json' },
  { id: 'xml', label: 'XML', ext: 'xml' },
  { id: 'markdown', label: 'Markdown', ext: 'md' },
  { id: 'text', label: 'Plain Text', ext: 'txt' },
];

export const EDITOR_THEMES: Array<{ id: EditorThemeId; label: string; isDark: boolean }> = [
  { id: 'obsidian', label: 'Obsidian Pro', isDark: true },
  { id: 'one-dark', label: 'One Dark', isDark: true },
  { id: 'midnight-neon', label: 'Midnight Cyber', isDark: true },
  { id: 'crisp-daylight', label: 'Crisp Daylight', isDark: false },
];

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  themeMode: 'dark',
  editorTheme: 'obsidian',
  agentTheme: 'neon-cyan',
  ecoMode: false,
  fontSize: 13,
  tabSize: 2,
  wordWrap: false,
  autoIndent: true,
  aiModel: 'auto',
  voice: {
    continuousLoop: false,
    voiceInputMode: 'push-to-talk',
    reviewBeforeSend: false,
    speakReplies: true,
    language: 'en-US',
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
    vadSensitivity: 62,
  },
};

export function inferLanguageFromPath(path: string): LanguageId {
  const lower = path.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'css';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs') || lower.endsWith('.jsx')) return 'javascript';
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.kt') || lower.endsWith('.kts')) return 'kotlin';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.cxx') || lower.endsWith('.hpp')) return 'cpp';
  if (lower.endsWith('.c') || lower.endsWith('.h')) return 'c';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.md')) return 'markdown';
  return 'text';
}
