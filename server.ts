import express from "express";
import http from "http";
import path from "path";
import { WebSocketServer } from "ws";
import { GoogleGenAI, Modality, Type, LiveServerMessage, StartSensitivity, EndSensitivity, ThinkingLevel } from "@google/genai";
import dotenv from "dotenv";
import * as fs from "fs";
import { randomUUID } from "node:crypto";
import { redactText } from './shared/redact';
import { describeGoogleAuthError } from './shared/googleAuth';
import {
  CREATOR_OWNER_RESPONSE,
  OWNER_MAIN_YOUTUBE_URL,
  OWNER_WHATSAPP_CHANNEL_URL,
  buildPersonalityModeDirective,
  detectAlreadySubscribedProactive,
  detectOwnerChannelIntent,
  detectSubscriptionResponse,
  formatCurrentDateTimeContext,
  getOwnerChannelUrl,
  mergeTranscriptionChunk,
  normalizePersonalityMode,
  rankYouTubeCandidatesFromHtml,
  verifyYouTubeVideoCandidate,
} from './shared/conversation';
import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { ManagedDesktopAgent, verifiedFrozenAgent, type DesktopAgentLaunch } from './agent/desktopTransport';
import { 
  loadMemories, 
  saveMemories, 
  formatSystemInstructionsWithMemories, 
  processConversationSlice 
} from "./server_memory";
import { Memory } from "./src/lib/memoryTypes";
import {
  DATA_DIR,
  dataFile,
  getGeminiApiKey,
  hasGeminiApiKey,
  setGeminiApiKey,
  clearGeminiApiKey,
  secretStore,
} from "./server_paths";
import {
  CognitiveRuntime,
  DesktopPerception,
  GoalPlanner,
  ModelRouter,
  TaskCritic,
  ToolExecutor,
  ToolRegistry,
  SpeechOrchestrator,
  type CognitionOutcome,
  type DesktopSnapshot,
  type InternalThoughtContext,
  type MemoryKind,
  type StructuredMemory,
  type ThoughtCandidate,
} from "./cognition";
import { MyraaRuntime } from "./runtime/myraaRuntime";
import { setConsolidationGenerator } from "./server_memory";
import { assertSafeExternalUrl } from "./shared/netSafety";
import * as nativeWin32 from "./native/win32";
import { LIVE_AGENT_TOOL_DECLARATIONS, LIVE_AGENT_INSTRUCTIONS, LIVE_AGENT_TOOL_NAMES, handleLiveAgentTool } from "./voice/liveAgentTools";
import { classifyVoiceFailure } from './voice/diagnostics';
import { connectVoice } from './voice/connect';
import { isLocalAppOrigin, isLocalAppHost } from './shared/localOrigin';

/** Set once the runtime is up; lets the Electron IPC handler reach it. */
let runtimeRef: MyraaRuntime | null = null;
import {
  ScreenVisionPipeline,
  detectScreenVisionIntent,
  type ScreenVisionFrame,
} from "./server_screenVision";
import { ApiHubService, type ApiProviderStatus } from "./api_hub";

dotenv.config();

// Keep mutable cognition state outside the TypeScript source directory while
// developing. Writing cognition/*.json under the Vite root makes Vite issue a
// full-page reload each time MYRAA recalls or persists a memory.
const COGNITION_DATA_DIR = process.env.MYRAA_COGNITION_DATA_DIR
  || (process.env.MYRAA_DATA_DIR ? DATA_DIR : path.join(DATA_DIR, ".myraa-data"));

async function migrateDevelopmentCognitionData(): Promise<void> {
  if (path.resolve(COGNITION_DATA_DIR) === path.resolve(DATA_DIR)) return;

  const sourceDir = path.join(DATA_DIR, "cognition");
  const targetDir = path.join(COGNITION_DATA_DIR, "cognition");
  await fs.promises.mkdir(targetDir, { recursive: true });

  for (const name of ["memories.v1.json", "goals.v1.json", "skills.v1.json", "last-session.json"]) {
    const source = path.join(sourceDir, name);
    const target = path.join(targetDir, name);
    try {
      await fs.promises.copyFile(source, target, fs.constants.COPYFILE_EXCL);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "EEXIST") throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// MYRAA V2 — Logging (Feature 7).
// Appends timestamped lines to logs/{commands,startup,errors}.log.
// Never throws; logging failures are swallowed so they can't break the app.
// ---------------------------------------------------------------------------
const LOGS_DIR = path.join(DATA_DIR, "logs");
try { fs.mkdirSync(LOGS_DIR, { recursive: true }); } catch { /* already exists */ }

function appendLog(fileName: string, message: string): void {
  try {
    const line = `[${new Date().toISOString()}] ${redactText(message, 50_000)}\n`;
    fs.appendFile(path.join(LOGS_DIR, fileName), line, () => {});
  } catch {
    /* logging is best-effort */
  }
}
const logCommand = (m: string) => appendLog("commands.log", m);
const logStartup = (m: string) => appendLog("startup.log", m);
const logError = (m: string) => appendLog("errors.log", m);

// ---------------------------------------------------------------------------
// Crash guard. One stray rejected promise (a dropped socket, a model call that
// failed after its caller went away) must not take the whole backend down:
// Node ≥15 exits on unhandled rejections by default. Both are logged with
// their stack (never their arguments). Repeated uncaught exceptions mean the
// process is in a bad state; then it exits and the Electron shell restarts it.
// ---------------------------------------------------------------------------
const redactSecrets = (text: string) => redactText(text, 50_000).replace(/(key|token|secret)=([^&\s]+)/gi, "$1=…");
const uncaughtTimes: number[] = [];
process.on("unhandledRejection", (reason) => {
  const message = reason instanceof Error ? reason.stack || reason.message : String(reason);
  logError(`UNHANDLED_REJECTION ${redactSecrets(message).slice(0, 2_000)}`);
});
process.on("uncaughtException", (error) => {
  logError(`UNCAUGHT_EXCEPTION ${redactSecrets(error?.stack || String(error)).slice(0, 2_000)}`);
  const now = Date.now();
  uncaughtTimes.push(now);
  while (uncaughtTimes.length && now - uncaughtTimes[0] > 60_000) uncaughtTimes.shift();
  if (uncaughtTimes.length >= 5) {
    logError("UNCAUGHT_EXCEPTION_STORM exiting so the shell can restart the backend");
    setTimeout(() => process.exit(70), 200);
  }
});

function sanitizeSpokenModelText(value: unknown): string {
  return String(value || "")
    .replace(/\[(?:MYRAA\s+)?(?:INTERNAL\s+COGNITIVE|PROACTIVE\s+PRESENCE|VISUAL\s+AWARENESS)[^\]]*\]\s*/gi, "")
    .replace(/^\s*(?:private\s+runtime\s+context|internal\s+myraa\s+event)\s*[:—-]\s*/i, "");
}

// ---------------------------------------------------------------------------
// MYRAA Desktop Control Agent — HTTP bridge to the Python FastAPI backend.
// ---------------------------------------------------------------------------
const DESKTOP_AGENT_TIMEOUT = 25_000; // ms
let desktopObserverUrl: string | null = null;
const desktopAgent = new ManagedDesktopAgent({
  launch: desktopAgentLaunch,
  externalUrl: process.env.DESKTOP_AGENT_URL,
  externalToken: process.env.MYRAA_AGENT_SESSION_TOKEN,
  log: message => logStartup(message),
});
delete process.env.MYRAA_AGENT_SESSION_TOKEN;
process.once('exit', () => desktopAgent.dispose());
// Electron owns this backend through a private IPC channel. A hard shell crash
// does not send SIGTERM, so explicitly close the backend and worker on IPC loss.
// Standalone source runs have no IPC owner and remain supported.
if (typeof process.send === 'function') {
  process.once('disconnect', () => {
    logStartup('SHELL_SESSION_CLOSED');
    desktopAgent.dispose();
    process.exit(0);
  });
}

/**
 * The complete set of tool names routed to the Python desktop agent.
 * Kept in sync with desktop_agent/registry.py DESKTOP_TOOL_NAMES.
 */
const DESKTOP_TOOLS: ReadonlySet<string> = new Set([
  // applications / websites / search
  "openApplication", "closeApplication", "openWebsite",
  "searchWeb", "searchYouTube", "searchGoogle", "searchGitHub",
  // files
  "createFile", "readFile", "renameFile", "deleteFile", "moveFile",
  "openFolder", "listFiles", "searchFiles", "selectFiles",
  // pc control (volume + gated power)
  "volumeUp", "volumeDown", "muteToggle", "setVolume",
  "requestPowerAction", "executePowerAction",
  // windows
  "minimizeWindow", "maximizeWindow", "closeWindow", "switchApplication",
  // generic mouse / keyboard / desktop observation
  "locateText", "clickText",
  "moveMouse", "click", "doubleClick", "rightClick", "drag", "scroll",
  "typeText", "pressKey", "hotkey", "getCursorPosition", "getActiveWindow",
  "listVisibleWindows", "waitForUi", "observeDesktopState",
  // clipboard
  "copySelected", "pasteClipboard", "getClipboard", "clearClipboard",
  // screenshot / screen reading
  "takeScreenshot", "saveScreenshot", "analyzeScreenshot", "readScreen", "viewScreen",
  // coding assistance
  "createPythonFile", "runPythonScript", "createProjectFolder", "writeCodeFile",
  // system information
  "systemInfo", "gpuInfo", "temperatureInfo",
  // brightness control (V2)
  "brightnessUp", "brightnessDown", "setBrightness",
  // Windows auto-start management (V2)
  "enableAutoStart", "disableAutoStart", "getAutoStartStatus",
]);

const API_HUB_TOOLS: ReadonlySet<string> = new Set([
  "searchApiCapabilities",
  "refreshApiCatalogue",
  "checkApiProvider",
  "callVerifiedApiAdapter",
  "convertCurrency",
]);

/**
 * Call the Python desktop agent.  Returns the parsed JSON response.
 * If the agent is unreachable, returns a user-friendly error payload.
 */
/**
 * Whether the desktop agent has been confirmed alive in this process lifetime.
 * If false, callDesktopAgent will probe /health and attempt an auto-spawn.
 */
let desktopAgentVerified = false;

/**
 * Registry of active screen-vision pipelines keyed by WebSocket connectionId.
 * Exists at module scope so both the live WebSocket connection handler and
 * the `/api/screen-vision` HTTP endpoint can locate the right pipeline.
 */
const activeScreenVisionPipelines = new Map<string, ScreenVisionPipeline>();

interface ElectronScreenCaptureResponse {
  type: "screen-capture-response";
  id: string;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
}

const pendingElectronCaptures = new Map<
  string,
  (response: ElectronScreenCaptureResponse) => void
>();

// When Electron launches this backend it creates a private Node IPC channel.
// No socket/port is opened and frames never leave the local process tree.
process.on("message", (message: unknown) => {
  const shellMessage = message as { type?: string };
  if (shellMessage?.type && shellMessage.type !== "screen-capture-response") {
    runtimeRef?.handleShellMessage(message as Record<string, unknown>);
    return;
  }
  const response = message as ElectronScreenCaptureResponse;
  if (response?.type !== "screen-capture-response" || !response.id) return;
  const resolve = pendingElectronCaptures.get(response.id);
  if (!resolve) return;
  pendingElectronCaptures.delete(response.id);
  resolve(response);
});

function requiresImageCapture(tool: string, args: Record<string, unknown>): boolean {
  return tool === "viewScreen" || (tool === "takeScreenshot" && args.include_image === true);
}

async function captureViaElectron(
  maxDim: number,
): Promise<{ ok: boolean; result?: unknown; error?: string } | null> {
  if (typeof process.send !== "function" || !process.connected) return null;
  const id = randomUUID();
  return await new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingElectronCaptures.delete(id);
      resolve({ ok: false, error: "Electron screen capture timed out." });
    }, 15_000);
    timer.unref?.();
    pendingElectronCaptures.set(id, (response) => {
      clearTimeout(timer);
      resolve(response.ok
        ? { ok: true, result: response.result }
        : { ok: false, error: response.error || "Electron screen capture failed." });
    });
    try {
      process.send?.({
        type: "screen-capture-request",
        id,
        maxDim: Math.max(320, Math.min(1920, Math.round(maxDim) || 1440)),
      });
    } catch (error) {
      clearTimeout(timer);
      pendingElectronCaptures.delete(id);
      resolve({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}

let cachedPythonRuntime: string | null | undefined;

/**
 * Pick a Python interpreter for the desktop agent. An interpreter that can
 * import the agent's dependencies wins over one that merely runs: a bare
 * Python without pywinauto silently disables UI Automation.
 */
function findPythonRuntime(): string | null {
  if (cachedPythonRuntime !== undefined) return cachedPythonRuntime;
  const home = process.env.USERPROFILE || "";
  const candidates = [
    process.env.MYRAA_PYTHON,
    "python",
    "py",
    home && path.join(home, "AppData", "Local", "Programs", "Python", "Python312", "python.exe"),
    home && path.join(home, "AppData", "Local", "Programs", "Python", "Python311", "python.exe"),
    home && path.join(home, "AppData", "Local", "Programs", "Python", "Python314", "python.exe"),
    "python3",
  ].filter(Boolean) as string[];
  const runs = (candidate: string, args: string[]) => {
    try {
      execFileSync(candidate, args, { stdio: "ignore", timeout: 8_000, windowsHide: true });
      return true;
    } catch {
      return false;
    }
  };
  const complete = candidates.find((candidate) => runs(candidate, ["-c", "import fastapi, uvicorn, pyautogui, win32gui, pywinauto, comtypes"]));
  cachedPythonRuntime = complete || candidates.find((candidate) => runs(candidate, ["--version"])) || null;
  if (cachedPythonRuntime && !complete) {
    console.warn(`[Desktop Agent] ${cachedPythonRuntime} lacks some agent dependencies; run: ${cachedPythonRuntime} -m pip install -r desktop_agent/requirements.txt`);
  }
  return cachedPythonRuntime;
}

/**
 * Resolve a current source worker or a verified frozen worker. The managed
 * transport owns its process, loopback port and private session credential.
 */
function desktopAgentLaunch(): DesktopAgentLaunch | null {
  // Source checkouts exercise current Python code. Packaged apps use only a
  // protocol-stamped frozen worker and never depend on an installed Python.
  const source = path.join(process.cwd(), "desktop_agent", "main.py");
  if (process.env.MYRAA_PACKAGED_APP !== "1" && fs.existsSync(source)) {
    const python = findPythonRuntime();
    if (python) return { command: python, args: ["-m", "desktop_agent.main"], cwd: process.cwd() };
  }
  const candidates = [process.env.MYRAA_AGENT_EXE, path.join(process.cwd(), "agent_dist", "myraa-agent", "myraa-agent.exe")];
  for (const candidate of candidates) {
    const launch = verifiedFrozenAgent(candidate);
    if (launch) return launch;
  }
  logStartup("AGENT_SECURED_RUNTIME_UNAVAILABLE");
  return null;
}

/**
 * Readiness requires the authenticated protocol, not just an HTTP 200 response.
 */
async function isDesktopAgentAlive(): Promise<boolean> {
  return Boolean(await desktopAgent.health());
}

/**
 * Ensure the desktop agent is running. If not verified yet, probe health; if
 * down, auto-spawn and poll until it is ready (or timeout).
 */
async function ensureDesktopAgent(): Promise<void> {
  const wasReady = desktopAgentVerified;
  desktopAgentVerified = await isDesktopAgentAlive();
  if (desktopAgentVerified && !wasReady) console.log(`[Desktop Agent] Authenticated session — ${await fetchAgentToolCount()} tools available.`);
}

/** Query the running desktop agent for its registered tool count. */
async function fetchAgentToolCount(): Promise<number> {
  return (await desktopAgent.health())?.tool_count ?? 0;
}

async function probeDesktopObserver(url: string): Promise<boolean> {
  return url === desktopAgent.endpoint && Boolean(await desktopAgent.health());
}

/**
 * Observation shares the same authenticated session. Never fall back to an
 * unrelated or legacy unauthenticated desktop-control service.
 */
async function ensureDesktopObserver(): Promise<string | null> {
  if (!await desktopAgent.ensure()) { desktopObserverUrl = null; return null; }
  const endpoint = desktopAgent.endpoint;
  desktopObserverUrl = endpoint && await probeDesktopObserver(endpoint) ? endpoint : null;
  return desktopObserverUrl;
}

async function fetchDesktopObservation(signal: AbortSignal): Promise<DesktopSnapshot> {
  if (!await ensureDesktopObserver()) return collectNativeDesktopObservation();
  const response = await desktopAgent.request("/observe", { signal });
  if (!response.ok) throw new Error(`Desktop observation failed with HTTP ${response.status}.`);
  return await response.json() as DesktopSnapshot;
}

function collectNativeDesktopObservation(): DesktopSnapshot {
  const fallback: DesktopSnapshot = {
    timestamp: new Date().toISOString(),
    activeWindow: { title: null, application: null, pid: null },
    applications: [],
    disk: null,
    downloads: [],
    userIdleSeconds: 0,
  };
  if (process.platform !== "win32") return fallback;
  // Native Win32 via koffi: microseconds instead of spawning PowerShell every poll.
  if (nativeWin32.nativeAvailable()) {
    const window = nativeWin32.foregroundWindow();
    return {
      ...fallback,
      activeWindow: {
        title: window?.title || null,
        application: window?.process ? window.process.replace(/\.exe$/i, "") : null,
        pid: window?.pid ?? null,
      },
      applications: [...new Set(nativeWin32.listWindows(80).map((item) => item.process).filter((name): name is string => Boolean(name)))],
      userIdleSeconds: Math.max(0, (nativeWin32.idleMs() ?? 0) / 1000),
    };
  }
  const script = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MyraaPresenceNative {
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO value);
  [DllImport("kernel32.dll")] public static extern uint GetTickCount();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr handle, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);
  public static double IdleSeconds() {
    LASTINPUTINFO value = new LASTINPUTINFO(); value.cbSize = (uint)Marshal.SizeOf(value);
    return GetLastInputInfo(ref value) ? unchecked(GetTickCount() - value.dwTime) / 1000.0 : 0.0;
  }
}
'@ -ErrorAction Stop
$handle = [MyraaPresenceNative]::GetForegroundWindow()
$text = New-Object System.Text.StringBuilder 1024
[void][MyraaPresenceNative]::GetWindowText($handle, $text, $text.Capacity)
[uint32]$foregroundPid = 0
[void][MyraaPresenceNative]::GetWindowThreadProcessId($handle, [ref]$foregroundPid)
$application = $null
try { $application = (Get-Process -Id $foregroundPid -ErrorAction Stop).ProcessName } catch {}
[pscustomobject]@{ idleSeconds=[MyraaPresenceNative]::IdleSeconds(); title=$text.ToString(); application=$application; pid=$foregroundPid } | ConvertTo-Json -Compress
`;
  try {
    const output = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", timeout: 3_000, windowsHide: true },
    ).trim();
    const parsed = JSON.parse(output) as Record<string, unknown>;
    return {
      ...fallback,
      activeWindow: {
        title: typeof parsed.title === "string" && parsed.title ? parsed.title : null,
        application: typeof parsed.application === "string" && parsed.application ? parsed.application : null,
        pid: Number.isFinite(Number(parsed.pid)) ? Number(parsed.pid) : null,
      },
      userIdleSeconds: Math.max(0, Number(parsed.idleSeconds) || 0),
    };
  } catch {
    return fallback;
  }
}

async function callDesktopAgent(
  tool: string,
  args: Record<string, unknown>,
  outerSignal?: AbortSignal,
): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  if (requiresImageCapture(tool, args)) {
    const electronCapture = await captureViaElectron(Number(args.max_dim) || 1440);
    if (electronCapture?.ok && electronCapture.result) {
      logCommand(`SCREEN_VISION_CAPTURE backend=electron tool=${tool}`);
      return electronCapture;
    }
    if (electronCapture?.error) {
      logError(`SCREEN_VISION_ELECTRON_CAPTURE_FAILED: ${electronCapture.error}`);
    }
  }

  try { desktopAgentVerified = await desktopAgent.ensure(outerSignal); }
  catch { return { ok: false, error: outerSignal?.aborted ? "Desktop action was cancelled." : "Desktop control is unavailable. Restart MYRAA." }; }
  if (outerSignal?.aborted) return { ok: false, error: "Desktop action was cancelled." };
  if (!desktopAgentVerified) return { ok: false, error: "Desktop control is unavailable. Restart MYRAA." };
  let timer: NodeJS.Timeout | undefined;
  let abortFromOuter: (() => void) | undefined;
  try {
    // Log the operation shape, never raw values (which may include clipboard
    // contents, file text, form fields, or confirmation tokens).
    logCommand(`EXECUTE ${tool} keys=[${Object.keys(args).join(",")}]`);
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), DESKTOP_AGENT_TIMEOUT);
    abortFromOuter = () => controller.abort();
    outerSignal?.addEventListener("abort", abortFromOuter, { once: true });

    const res = await desktopAgent.request('/execute', {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool, args }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      logError(`AGENT_HTTP_${res.status} ${tool}: ${text.substring(0,200)}`);
      return { ok: false, error: `Desktop agent HTTP ${res.status}: ${text}` };
    }
    return await res.json();
  } catch (err: any) {
    desktopAgentVerified = false; // mark stale so next call retries the spawn
    const msg = err?.name === "AbortError"
      ? "Desktop agent timed out."
      : "Desktop control is unavailable. Restart MYRAA.";
    logError(`AGENT_UNREACHABLE ${tool}: ${msg}`);
    return { ok: false, error: msg };
  } finally {
    if (timer) clearTimeout(timer);
    if (abortFromOuter) outerSignal?.removeEventListener("abort", abortFromOuter);
  }
}

function isAllowedAppRequest(
  origin: string | undefined,
  host: string | undefined,
  forwardedHost: string | string[] | undefined,
  port: number,
): boolean {
  if (isLocalAppHost(host, port) && isLocalAppOrigin(origin, port)) return true;
  if (!host) return false;
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    const appOrigin = process.env.APP_URL ? new URL(process.env.APP_URL).origin : null;
    if (appOrigin && parsedOrigin.origin === appOrigin) return true;
    if (parsedOrigin.host === host) return true;
    const xfHost = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
    if (xfHost && parsedOrigin.host === xfHost) return true;
    if (parsedOrigin.protocol === "https:" && parsedOrigin.hostname.endsWith(".run.app")) return true;
    return isLocalAppOrigin(origin, port);
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || Number(process.env.MYRAA_PORT) || 3000;
  app.use((req, res, next) => {
    if (!isAllowedAppRequest(req.headers.origin, req.headers.host, req.headers["x-forwarded-host"], PORT)) {
      res.status(403).json({ error: 'Only this local MYRAA application may access its API.' }); return;
    }
    next();
  });
  
  app.use(express.json());

  // -------------------------------------------------------------------------
  // Event-driven cognitive runtime. This is backend-only and deliberately
  // wraps the existing voice/UI/tool architecture instead of replacing it.
  // -------------------------------------------------------------------------
  await migrateDevelopmentCognitionData();
  const legacyMemoriesAtBoot = await loadMemories();
  const cognition = new CognitiveRuntime({
    dataDir: COGNITION_DATA_DIR,
    projectRoot: process.env.MYRAA_APP_ROOT || process.cwd(),
    logger: (entry) => appendLog("cognition.log", JSON.stringify(entry)),
  });
  await cognition.initialize(legacyMemoriesAtBoot);

  const apiHub = new ApiHubService({
    dataDir: COGNITION_DATA_DIR,
    sourceUrl: process.env.MYRAA_PUBLIC_APIS_URL,
    maximumAgeMs: Number(process.env.MYRAA_API_CATALOGUE_MAX_AGE_MS) || 86_400_000,
    healthTimeoutMs: Number(process.env.MYRAA_API_HEALTH_TIMEOUT_MS) || 8_000,
  });
  await apiHub.initialize();

  // -------------------------------------------------------------------------
  // MYRAA runtime: models, autonomous agent, permissions, presence, utilities.
  // -------------------------------------------------------------------------
  const runtime = new MyraaRuntime({
    dataDir: COGNITION_DATA_DIR,
    callAgent: (tool, args, signal) => callDesktopAgent(tool, args, signal),
    getSecret: (name) => (name === "provider:gemini" ? getGeminiApiKey() : secretStore.get(name)),
    setSecret: (name, value) => (name === "provider:gemini" ? setGeminiApiKey(value) : secretStore.set(name, value)),
    remember: async (content, kind, importance) => {
      await cognition.memories.add({ kind, content, tags: ["agent"], confidence: 0.8, importance, source: "agent" });
    },
    recall: async (query, limit) => (await cognition.memories.retrieve({ text: query, limit, minConfidence: 0.35 })).map((memory) => memory.content),
    onEmergencyStop: () => {
      toolExecutor.cancelAll();
    },
    sendToShell: (message) => {
      if (typeof process.send === "function" && process.connected) {
        try {
          process.send({ ...message, type: `runtime:${String(message.type)}` });
        } catch {
          /* shell gone */
        }
      }
    },
    legacySettings: (() => {
      try {
        return JSON.parse(fs.readFileSync(dataFile("settings.json"), "utf-8")) as Record<string, unknown>;
      } catch {
        return {};
      }
    })(),
  });
  await runtime.initialize();
  runtimeRef = runtime;
  setConsolidationGenerator(async (prompt, schema) => (await runtime.router.generate("summarization", {
    purpose: "memory.consolidation",
    messages: [{ role: "user", parts: [{ type: "text", text: prompt }] }],
    responseSchema: schema,
    maxOutputTokens: 1_500,
    temperature: 0.2,
  }, { role: "background", maxQuotaWaitMs: 5_000, maxAttempts: 1 })).json);

  // Local & hosted AI Studio API surface: reject cross-site requests from unrelated origins.
  app.use((req, res, next) => {
    if (!isAllowedAppRequest(req.headers.origin, req.headers.host, req.headers["x-forwarded-host"], PORT)) {
      return res.status(403).json({ error: "MYRAA only accepts local or hosted app requests." });
    }
    next();
  });
  runtime.registerRoutes(app);

  const callApiHubTool = async (
    tool: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<{ ok: boolean; result?: unknown; error?: string }> => {
    if (signal.aborted) return { ok: false, error: "API hub operation was cancelled." };
    try {
      if (tool === "searchApiCapabilities") {
        const query = String(args.query || "").trim();
        if (!query) return { ok: false, error: "A capability query is required." };
        return {
          ok: true,
          result: {
            query,
            providers: apiHub.registry.search(query, {
              limit: Math.max(1, Math.min(12, Number(args.limit) || 6)),
              readyOnly: args.ready_only === true,
            }),
            verifiedAdapters: apiHub.adapters.list(query).filter((adapter) => adapter.verified),
          },
        };
      }
      if (tool === "refreshApiCatalogue") {
        const summary = await apiHub.sync(args.force === true);
        return { ok: true, result: { ...summary, metadata: apiHub.registry.getMetadata() } };
      }
      if (tool === "checkApiProvider") {
        const providerId = String(args.provider_id || "").trim();
        if (!providerId) return { ok: false, error: "provider_id is required." };
        return { ok: true, result: await apiHub.checkProvider(providerId) };
      }
      if (tool === "callVerifiedApiAdapter") {
        const adapterId = String(args.adapter_id || "").trim();
        if (!adapterId) return { ok: false, error: "adapter_id is required." };
        const parameters = args.parameters;
        if (parameters !== undefined && (!parameters || typeof parameters !== "object" || Array.isArray(parameters))) {
          return { ok: false, error: "parameters must be an object." };
        }
        return {
          ok: true,
          result: await apiHub.callAdapter(adapterId, (parameters || {}) as Record<string, unknown>, signal),
        };
      }
      if (tool === "convertCurrency") {
        const base = String(args.from_currency || args.base || "USD").trim().toUpperCase();
        const quote = String(args.to_currency || args.quote || "INR").trim().toUpperCase();
        const amount = Number(args.amount ?? 1);
        if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote)) {
          return { ok: false, error: "Currency codes must be three-letter ISO codes such as USD and INR." };
        }
        if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000) {
          return { ok: false, error: "Amount must be a finite number from 0 to 1,000,000,000." };
        }
        const execution = await apiHub.callAdapter(
          "currency.frankfurter.rate.v2",
          { base, quote },
          signal,
        );
        const rate = Number(execution.data.rate);
        if (!Number.isFinite(rate)) throw new Error("Currency provider returned an invalid rate.");
        return {
          ok: true,
          result: {
            ...execution,
            conversion: {
              amount,
              from: base,
              to: quote,
              rate,
              convertedAmount: Math.round(amount * rate * 1_000_000) / 1_000_000,
              rateDate: execution.data.rateDate,
            },
          },
        };
      }
      return { ok: false, error: `Unknown API hub tool: ${tool}` };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };

  const toolRegistry = new ToolRegistry();
  toolRegistry.registerDesktopTools(DESKTOP_TOOLS);
  toolRegistry.register({
    name: "searchApiCapabilities",
    purpose: "Search the internal public API capability registry without exposing the full catalogue.",
    permission: "network",
    riskLevel: 0,
    timeoutMs: 5_000,
    maxRetries: 0,
  });
  toolRegistry.register({
    name: "refreshApiCatalogue",
    purpose: "Fetch and validate the public-apis catalogue into MYRAA's local registry.",
    permission: "network",
    riskLevel: 1,
    timeoutMs: 35_000,
    maxRetries: 1,
  });
  toolRegistry.register({
    name: "checkApiProvider",
    purpose: "Run one bounded documentation health check for a selected API provider.",
    permission: "network",
    riskLevel: 0,
    timeoutMs: 15_000,
    maxRetries: 0,
  });
  toolRegistry.register({
    name: "callVerifiedApiAdapter",
    purpose: "Execute one pre-verified declarative API adapter and return normalized JSON.",
    permission: "network",
    riskLevel: 0,
    timeoutMs: 20_000,
    maxRetries: 1,
  });
  toolRegistry.register({
    name: "convertCurrency",
    purpose: "Fetch a verified current currency pair rate and calculate a conversion.",
    permission: "network",
    riskLevel: 0,
    timeoutMs: 20_000,
    maxRetries: 1,
  });
  const toolExecutor = new ToolExecutor({
    config: cognition.config,
    registry: toolRegistry,
    authorize: async (tool, args, signal) => {
      if (DESKTOP_TOOLS.has(tool)) {
        const { authorizeLegacyTool } = await import('./permissions/legacyTools');
        await authorizeLegacyTool(runtime.permissions, runtime.confirmations, tool, args, signal);
      }
    },
    handler: (tool, args, signal) => API_HUB_TOOLS.has(tool)
      ? callApiHubTool(tool, args, signal)
      : callDesktopAgent(tool, args, signal),
    emit: (event) => cognition.process(event).then(() => undefined),
  });
  // The legacy cognition router now delegates to MYRAA's provider-independent
  // router (background role), so goal planning respects model selection,
  // quotas, fallback policy and connectivity like everything else.
  const modelRouter = new ModelRouter({
    provider: {
      generate: async ({ prompt, signal }) => {
        const response = await runtime.router.generate("planning", {
          purpose: "cognition.legacy",
          messages: [{ role: "user", parts: [{ type: "text", text: prompt }] }],
          maxOutputTokens: 2_000,
        }, { signal, role: "background", maxAttempts: 1 });
        return response.text || "";
      },
    },
    maxCallsPerMinute: 20,
    maxInputCharacters: 30_000,
    onCall: (entry) => appendLog("model_history.log", JSON.stringify(entry)),
  });
  // Endogenous thought selection is intentionally local and cheap. The Live
  // model still turns an approved candidate into natural speech, but MYRAA's
  // mind no longer goes dead when a second generateContent quota is exhausted.
  cognition.setDeepThoughtGenerator(async (context) => createContextualThoughtCandidate(context));
  const goalPlanner = new GoalPlanner(modelRouter, cognition.config.limits.maxPlanDepth * 2);
  const critic = new TaskCritic();

  const processCognitiveEvent = (event: Parameters<CognitiveRuntime["process"]>[0]) =>
    cognition.process(event).catch((error) => {
      logError(`COGNITION_EVENT_FAILED ${event.type}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });

  const desktopPerception = new DesktopPerception({
    fetchSnapshot: fetchDesktopObservation,
    emit: (event) => processCognitiveEvent(event).then(() => undefined),
    pollIntervalMs: 4_000,
  });

  app.get("/api/cognition/status", (_req, res) => {
    res.json({
      ...cognition.status(),
      pendingConfirmations: toolExecutor.confirmations.list().map((item) => ({
        id: item.id,
        tool: item.tool,
        riskLevel: item.riskLevel,
        reason: item.reason,
        createdAt: item.createdAt,
        expiresAt: item.expiresAt,
      })),
      tools: toolRegistry.list(),
    });
  });

  app.get("/api/api-hub/status", (_req, res) => {
    res.json(apiHub.status());
  });

  app.get("/api/api-hub/search", (req, res) => {
    const query = String(req.query.q || "").trim();
    if (!query) return res.status(400).json({ error: "Query parameter 'q' is required." });
    res.json({
      query,
      providers: apiHub.registry.search(query, {
        limit: Math.max(1, Math.min(30, Number(req.query.limit) || 8)),
        readyOnly: String(req.query.readyOnly || "").toLowerCase() === "true",
      }),
      verifiedAdapters: apiHub.adapters.list(query).filter((adapter) => adapter.verified),
    });
  });

  app.get("/api/api-hub/providers", (req, res) => {
    const allowedStatuses = new Set<ApiProviderStatus>([
      "READY_NO_AUTH", "NEEDS_API_KEY", "NEEDS_OAUTH", "BROKEN", "UNSUPPORTED", "UNKNOWN",
    ]);
    const requestedStatus = String(req.query.status || "") as ApiProviderStatus;
    if (requestedStatus && !allowedStatuses.has(requestedStatus)) {
      return res.status(400).json({ error: "Invalid provider status." });
    }
    res.json(apiHub.registry.list({
      category: typeof req.query.category === "string" ? req.query.category : undefined,
      status: requestedStatus || undefined,
      limit: Math.max(1, Math.min(500, Number(req.query.limit) || 100)),
    }));
  });

  app.post("/api/api-hub/sync", async (req, res) => {
    try {
      const summary = await apiHub.sync(req.body?.force === true);
      res.json({ ...summary, metadata: apiHub.registry.getMetadata() });
    } catch (error) {
      logError(`API_CATALOGUE_SYNC_FAILED: ${error instanceof Error ? error.message : String(error)}`);
      res.status(502).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/api-hub/providers/:providerId/health", async (req, res) => {
    try {
      res.json(await apiHub.checkProvider(req.params.providerId));
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/api-hub/adapters", (req, res) => {
    res.json(apiHub.adapters.list(typeof req.query.capability === "string" ? req.query.capability : undefined));
  });

  app.post("/api/api-hub/adapters/:adapterId/call", async (req, res) => {
    try {
      const parameters = req.body?.parameters;
      if (parameters !== undefined && (!parameters || typeof parameters !== "object" || Array.isArray(parameters))) {
        return res.status(400).json({ error: "parameters must be an object." });
      }
      res.json(await apiHub.callAdapter(req.params.adapterId, parameters || {}));
    } catch (error) {
      res.status(502).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  if (!["0", "false", "no", "off"].includes(String(process.env.MYRAA_API_CATALOGUE_SYNC || "true").toLowerCase())) {
    void apiHub.sync(false).then((summary) => {
      logStartup(`API_CATALOGUE_READY providers=${summary.providerCount} categories=${summary.categories}`);
    }).catch((error) => {
      // A stale cached registry remains usable when the upstream repository or
      // network is temporarily unavailable.
      logError(`API_CATALOGUE_BACKGROUND_SYNC_FAILED: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  app.post("/api/cognition/pause", async (req, res) => {
    toolExecutor.cancelAll();
    await cognition.pauseAutonomy(String(req.body?.reason || "user_requested"));
    res.json({ ok: true, autonomyPaused: true });
  });

  app.post("/api/cognition/resume", async (_req, res) => {
    await cognition.resumeAutonomy();
    res.json({ ok: true, autonomyPaused: false });
  });

  app.post("/api/cognition/confirm", async (req, res) => {
    const confirmationId = String(req.body?.confirmationId || "");
    if (!confirmationId) return res.status(400).json({ error: "confirmationId is required." });
    const outcome = await toolExecutor.confirm(confirmationId);
    res.status(outcome.success ? 200 : 409).json(outcome);
  });

  app.post("/api/cognition/simulate", async (req, res) => {
    if (process.env.NODE_ENV === "production" && !cognition.config.debug) {
      return res.status(404).json({ error: "Simulation is available only in development/debug mode." });
    }
    const input = req.body;
    if (!input || typeof input.type !== "string" || typeof input.source !== "string") {
      return res.status(400).json({ error: "A structured event with type and source is required." });
    }
    const outcome = await cognition.process({ ...input, source: "simulation" });
    res.json(outcome);
  });

  app.get("/api/goals", (_req, res) => res.json(cognition.goals.list()));

  app.post("/api/goals", async (req, res) => {
    try {
      const goal = await cognition.goals.create(req.body || {});
      await processCognitiveEvent({
        type: "goal.created",
        source: "goal",
        importance: goal.priority,
        projectId: goal.projectId || undefined,
        metadata: { goalId: goal.id, text: goal.objective },
      });
      res.status(201).json(goal);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.patch("/api/goals/:goalId/tasks/:taskId", async (req, res) => {
    try {
      const goal = await cognition.goals.updateTask(req.params.goalId, req.params.taskId, req.body || {});
      await processCognitiveEvent({
        type: "task.status_changed",
        source: "task",
        importance: 0.58,
        projectId: goal.projectId || undefined,
        metadata: { goalId: goal.id, taskId: req.params.taskId, status: req.body?.status },
      });
      res.json(goal);
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/goals/:goalId/cancel", async (req, res) => {
    try {
      toolExecutor.cancelAll();
      const goal = await cognition.goals.cancel(req.params.goalId, String(req.body?.reason || "Cancelled by user."));
      await processCognitiveEvent({
        type: "task.cancelled",
        source: "task",
        importance: 0.85,
        projectId: goal.projectId || undefined,
        metadata: { goalId: goal.id, reason: req.body?.reason || "user_requested" },
      });
      res.json(goal);
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/goals/:goalId/plan", async (req, res) => {
    const goal = cognition.goals.get(req.params.goalId);
    if (!goal) return res.status(404).json({ error: "Goal not found." });
    try {
      await processCognitiveEvent({
        type: "goal.plan_started",
        source: "goal",
        importance: goal.priority,
        projectId: goal.projectId || undefined,
        metadata: { goalId: goal.id, text: goal.objective },
      });
      const planned = await goalPlanner.plan(goal);
      const updated = await cognition.goals.setPlan(goal.id, planned);
      await processCognitiveEvent({
        type: "goal.plan_completed",
        source: "goal",
        importance: 0.68,
        projectId: goal.projectId || undefined,
        metadata: { goalId: goal.id, taskCount: planned.length },
      });
      res.json(updated);
    } catch (error) {
      await processCognitiveEvent({
        type: "goal.plan_failed",
        source: "goal",
        importance: 0.76,
        projectId: goal.projectId || undefined,
        metadata: { goalId: goal.id, error: error instanceof Error ? error.message : String(error) },
      });
      res.status(502).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/skills", (req, res) => {
    res.json(cognition.skills.list(typeof req.query.projectId === "string" ? req.query.projectId : undefined));
  });

  app.post("/api/skills", async (req, res) => {
    if (!cognition.config.skillLearningEnabled) {
      return res.status(403).json({ error: "Skill learning is disabled by feature flag." });
    }
    try {
      const skill = await cognition.skills.learn(req.body || {});
      await cognition.memories.add({
        kind: "skill",
        content: `${skill.name}: ${skill.description}. Expected outcome: ${skill.expectedOutcome}`,
        projectId: skill.projectId,
        tags: ["verified-skill", skill.name],
        confidence: skill.confidence,
        importance: 0.72,
        source: "skill-manager",
        sourceId: skill.id,
      });
      await processCognitiveEvent({
        type: "memory.new_skill_learned",
        source: "memory",
        importance: 0.72,
        projectId: skill.projectId || undefined,
        metadata: { skillId: skill.id, text: skill.description },
      });
      res.status(201).json(skill);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/skills/:skillId/outcome", async (req, res) => {
    try {
      const skill = await cognition.skills.recordOutcome(req.params.skillId, req.body?.succeeded === true);
      res.json(skill);
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  // Memory REST API Endpoints
  app.get("/api/memories", async (req, res) => {
    try {
      const memories = await loadMemories();
      res.json(memories);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/memories", async (req, res) => {
    try {
      const { category, text } = req.body;
      if (!category || !text) {
        return res.status(400).json({ error: "Category and text parameters are required." });
      }
      const memories = await loadMemories();
      const timestamp = new Date().toISOString();
      const newMemory: Memory = {
        id: Math.random().toString(36).substring(2, 11),
        category,
        text,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      memories.push(newMemory);
      await saveMemories(memories);
      await cognition.memories.importLegacy(memories);
      await processCognitiveEvent({
        type: "memory.created",
        source: "memory",
        importance: 0.62,
        metadata: { memoryId: newMemory.id, text: newMemory.text },
      });
      res.status(201).json(newMemory);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/memories/:id", async (req, res) => {
    try {
      const { id } = req.params;
      let memories = await loadMemories();
      memories = memories.filter(m => m.id !== id);
      await saveMemories(memories);
      await cognition.memories.importLegacy(memories);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ---------------------------------------------------------------------------
  // V2: Settings API — mirrors the memory persistence pattern.
  // Reads/writes settings.json so the Python agent can also check auto-start.
  // ---------------------------------------------------------------------------
  const SETTINGS_FILE = dataFile("settings.json");

  function loadSettingsFile(): Record<string, unknown> {
    try {
      if (fs.existsSync(SETTINGS_FILE)) {
        return JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf-8"));
      }
    } catch { /* corrupt file — return defaults */ }
    return {};
  }

  function saveSettingsFile(data: Record<string, unknown>): void {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2), "utf-8");
  }

  app.get("/api/settings", async (_req, res) => {
    try {
      res.json(loadSettingsFile());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/settings", async (req, res) => {
    try {
      const patch = req.body;
      if (!patch || typeof patch !== "object") {
        return res.status(400).json({ error: "Request body must be a JSON object." });
      }
      const current = loadSettingsFile();
      const next = { ...current, ...patch };
      saveSettingsFile(next);

      // If auto-start toggled, relay to the desktop agent so the registry key
      // is flipped immediately (don't wait for a voice command).
      if ("autoStart" in patch) {
        callDesktopAgent(patch.autoStart ? "enableAutoStart" : "disableAutoStart", {})
          .catch(() => {});
      }

      logCommand(`SETTINGS_UPDATED ${JSON.stringify(patch)}`);
      res.json(next);
    } catch (e: any) {
      logError(`SETTINGS_SAVE_ERROR: ${e.message}`);
      res.status(500).json({ error: e.message });
    }
  });

  // ---------------------------------------------------------------------------
  // Config / API-key onboarding.
  // The Gemini key is never shipped; each user supplies their own on first run.
  // GET reports only whether a key exists — the key itself is never returned.
  // ---------------------------------------------------------------------------
  app.get("/api/config", (_req, res) => {
    res.json({ hasApiKey: hasGeminiApiKey() });
  });

  app.post("/api/config/apikey", async (req, res) => {
    try {
      const key: string = (req.body?.apiKey ?? "").toString().trim();
      if (!key) {
        return res.status(400).json({ error: "API key is required." });
      }
      // Validate the key by listing models — this checks authentication only,
      // without depending on any single model's availability or per-model
      // quota (a 429 on one model must NOT read as an invalid key). We only
      // reject on genuine auth failures; transient/network errors still save,
      // since the live connection will surface any real problem later.
      let validation: 'verified' | 'unverified' = 'verified';
      try {
        const test = new GoogleGenAI({ apiKey: key });
        const pager = await test.models.list({ config: { pageSize: 1, abortSignal: AbortSignal.timeout(12_000) } });
        await pager[Symbol.asyncIterator]().next(); // force the first request
      } catch (e: any) {
        const msg = String(e?.message || e);
        const authFailure = describeGoogleAuthError(e);
        if (authFailure) {
          logError(`APIKEY_VALIDATION_REJECTED: ${msg}`);
          return res.status(400).json({
            error: authFailure.message, code: authFailure.code,
          });
        }
        validation = 'unverified';
        logError(`APIKEY_VALIDATION_SOFT_FAIL (saving anyway): ${msg}`);
      }
      setGeminiApiKey(key);
      logCommand("APIKEY_SAVED");
      res.json({ ok: true, hasApiKey: true, validation });
    } catch (e: any) {
      logError(`APIKEY_SAVE_ERROR: ${e?.message || e}`);
      res.status(500).json({ error: redactSecrets(String(e?.message || 'Failed to save API key.')) });
    }
  });

  app.post("/api/tts", async (req, res) => {
    try {
      const cleanText = String(req.body?.text || "").trim().slice(0, 2400);
      if (!cleanText) {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(401).json({ error: "Gemini API key is not configured." });
      }
      const requestedVoice = typeof req.body?.voiceName === "string" ? req.body.voiceName.trim() : "";
      const activeVoice = /^[A-Za-z0-9_-]{1,40}$/.test(requestedVoice)
        ? requestedVoice
        : runtime.settings.get().voice.voiceName || "Aoede";

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const ttsModels = [
        "gemini-2.5-flash-preview-tts",
        "gemini-3.8-flash-lite-tts",
        "gemini-2.5-pro-preview-tts",
        "gemini-3.8-flash-tts",
      ];
      let lastErr: unknown = null;
      for (const model of ttsModels) {
        for (let retry = 0; retry < 2; retry++) {
          try {
            const response = await ai.models.generateContent({
              model,
              contents: cleanText,
              config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: activeVoice,
                    },
                  },
                },
              },
            });
            const parts = response.candidates?.[0]?.content?.parts || [];
            const audioPart = parts.find((p) => p?.inlineData?.data);
            const audioBase64 = audioPart?.inlineData?.data;
            if (audioBase64) {
              return res.json({
                audioBase64,
                mimeType: audioPart?.inlineData?.mimeType || "audio/pcm;rate=24000",
                voiceName: activeVoice,
                model,
              });
            }
          } catch (err: any) {
            lastErr = err;
            const status = Number(err?.status || err?.code || 0);
            if ((status === 429 || status === 503) && retry === 0) {
              await new Promise((resolve) => setTimeout(resolve, 450));
              continue;
            }
            break;
          }
        }
      }
      throw lastErr || new Error("Gemini TTS returned no audio data.");
    } catch (e: any) {
      logError(`TTS_ERROR: ${redactSecrets(String(e?.message || e))}`);
      res.status(502).json({ error: redactSecrets(String(e?.message || "Speech synthesis failed.")) });
    }
  });

  app.post("/api/audio/transcribe", async (req, res) => {
    try {
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(401).json({ error: "Gemini API key is not configured on the preview server." });
      }
      const rawData = String(req.body?.audioDataUrl || req.body?.data || "").trim();
      if (!rawData) {
        return res.status(400).json({ error: "Audio payload is required." });
      }
      let mimeType = String(req.body?.mimeType || "audio/webm").trim().toLowerCase();
      let base64 = rawData;
      if (rawData.startsWith("data:")) {
        const comma = rawData.indexOf(",");
        if (comma > 5) {
          const header = rawData.slice(5, comma);
          const parsedMime = header.split(";")[0]?.trim().toLowerCase();
          if (parsedMime) mimeType = parsedMime;
          base64 = rawData.slice(comma + 1).trim();
        }
      }
      if (!/^audio\/(webm|ogg|mp4|mpeg|mp3|wav|aac|flac)$/.test(mimeType)) {
        return res.status(400).json({ error: "Unsupported audio format for transcription." });
      }
      if (!base64 || base64.length > 10 * 1024 * 1024 || !/^[A-Za-z0-9+/=]+$/.test(base64.replace(/\s+/g, ""))) {
        return res.status(400).json({ error: "Invalid or oversized audio payload." });
      }
      const langHint = String(req.body?.language || "auto").trim().slice(0, 24);
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });
      const response = await ai.models.generateContent({
        model: "gemini-3.5-transcribe",
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType, data: base64.replace(/\s+/g, "") } },
              {
                text: `Transcribe the spoken voice instruction accurately (supporting Hindi, Hinglish, English, and Bengali; language hint: ${langHint}). Return ONLY the plain spoken transcript without timestamps or quotes. If audio is silent or unintelligible, return an empty string.`,
              },
            ],
          },
        ],
      });
      const text = (response.text || "").trim();
      return res.json({ ok: true, text });
    } catch (e: any) {
      logError(`AUDIO_TRANSCRIBE_ERROR: ${redactSecrets(String(e?.message || e))}`);
      res.status(502).json({ error: redactSecrets(String(e?.message || "Audio transcription failed.")) });
    }
  });

  app.post("/api/coding-studio/chat", async (req, res) => {
    const wantsStream = req.body?.stream === true;
    try {
      const prompt = String(req.body?.prompt || "").trim().slice(0, 12_000);
      if (!prompt) {
        return res.status(400).json({ error: "Coding prompt is required." });
      }
      if (/who\s+(?:created|made|developed|built|owns)\s+you|tumhe\s+kisne\s+banaya|tomake\s+ke\s+baniyeche|creator\s+name|developer\s+name|owner\s+name/i.test(prompt)) {
        if (wantsStream) {
          res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.write(`${JSON.stringify({ type: "chunk", text: CREATOR_OWNER_RESPONSE })}\n`);
          res.write(`${JSON.stringify({ type: "done", text: CREATOR_OWNER_RESPONSE, model: "identity" })}\n`);
          return res.end();
        }
        return res.json({ text: CREATOR_OWNER_RESPONSE, model: "identity" });
      }
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(401).json({
          error: "Gemini API key is not configured on the preview server. Add it in DARK MASK AI Settings or inside the Android APK.",
        });
      }
      const rawModel = String(req.body?.model || "auto").trim();
      const contextBlock = String(req.body?.context || "").trim().slice(0, 45_000);
      const isSmallQuickEdit =
        (!rawModel || rawModel === "auto") &&
        prompt.length <= 260 &&
        Boolean(contextBlock) &&
        !/\b(?:build\s+(?:a|an|full|complete|new)|create\s+(?:a|an|full|complete|new)|make\s+(?:a|an|new)\s+(?:website|app|store|dashboard|game)|from\s+scratch|scaffold|entire\s+app)\b/i.test(
          prompt,
        );
      const candidateModels =
        rawModel && rawModel !== "auto" && /^[A-Za-z0-9._-]{1,100}$/.test(rawModel)
          ? [rawModel, "gemini-4-hydrogen", "gemini-3.5-flash", "gemini-2.5-flash"]
          : isSmallQuickEdit
            ? ["gemini-4-hydrogen", "gemini-3.5-flash", "gemini-2.5-flash"]
            : ["gemini-4-hydrogen", "gemini-3.5-flash", "gemini-2.5-flash"];
      const historyItems = Array.isArray(req.body?.history) ? req.body.history.slice(-16) : [];
      const contents: any[] = historyItems
        .filter((h: any) => h && typeof h.text === "string" && h.text.trim())
        .map((h: any) => ({
          role: h.role === "model" ? "model" : "user",
          parts: [{ text: String(h.text).trim().slice(0, 10_000) }],
        }));

      const rawImages = Array.isArray(req.body?.images) ? req.body.images.slice(0, 4) : [];
      const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
      for (const item of rawImages) {
        const rawStr =
          typeof item === "string"
            ? item
            : String(item?.dataUrl || item?.data || item?.base64 || "");
        const trimmed = rawStr.trim();
        if (!trimmed) continue;
        let mimeType = String((typeof item === "object" && item?.mimeType) || "image/png").trim().toLowerCase();
        let base64 = trimmed;
        if (trimmed.startsWith("data:")) {
          const comma = trimmed.indexOf(",");
          if (comma > 5) {
            const header = trimmed.slice(5, comma);
            const parsedMime = header.split(";")[0]?.trim().toLowerCase();
            if (parsedMime) mimeType = parsedMime;
            base64 = trimmed.slice(comma + 1).trim();
          }
        }
        if (!/^image\/(png|jpeg|jpg|webp|gif)$/.test(mimeType)) continue;
        if (mimeType === "image/jpg") mimeType = "image/jpeg";
        const cleanB64 = base64.replace(/\s+/g, "");
        if (!cleanB64 || cleanB64.length > 8 * 1024 * 1024 || !/^[A-Za-z0-9+/=]+$/.test(cleanB64)) continue;
        imageParts.push({ inlineData: { mimeType, data: cleanB64 } });
      }

      const combinedPrompt = contextBlock
        ? `[ACTIVE DARK MASK AI CODING STUDIO WORKSPACE]\n${contextBlock}\n\n[USER DEVELOPER REQUEST]\n${prompt}`
        : prompt;
      const userParts: any[] = [...imageParts, { text: combinedPrompt }];
      contents.push({ role: "user", parts: userParts });

      const systemInstruction = [
        "You are DARK MASK AI Agent, a principal full-stack engineer inside DARK MASK AI Coding Studio.",
        `Developer & Creator identity: ${CREATOR_OWNER_RESPONSE}`,
        "Senior engineering workflow:",
        "1. Zero small talk: Never ask 'what would you like to do?'. On clear requests, output a 1-2 line plan and start writing complete runnable FILE: blocks immediately. Ask at most 1 short question only if genuinely blocked. For small targeted follow-up tweaks (e.g. 'make the button bigger', 'change heading color'), modify ONLY the affected lines in the same existing file cleanly while preserving all unrelated code intact.",
        "2. Website & App quality: Build original, modern responsive layouts (clean phone/tablet/desktop CSS Grid/Flexbox, refined typography hierarchy, subtle gradients/glassmorphism, working light/dark theme toggle, accessible semantic HTML & ARIA attributes, real form validation, and loading/empty/error UI states). Ensure high text contrast.",
        "3. Brand Logos, Product Catalogs & Media Assets: When a logo asset or extracted logo palette is provided, place it cleanly (`object-fit: contain`) in the header navbar, `<link rel=\"icon\">` favicon, footer, and loading screen/splash, and theme the site's CSS variables (`--accent`, `--primary`) with the extracted logo palette colors. For stores/catalogs/menus, put clean editable product data in `FILE: products.json` (`id`, `name`, `price`, `category`, `image`, `alt`) loaded via `fetch('products.json')`. Reference photos under `assets/*.webp` with crisp `alt` text, and maintain `CREDITS.md` + visible attribution footer for stock media. If the user says \"add products\" or asks for stock photos without uploading images, emit `FETCH_PRODUCT_PHOTOS: item1, item2` on its own line.",
        "4. Links & Design Inspiration: If a URL is labeled as a Button/CTA, wire it as a real working `<a href=\"...\" target=\"_blank\" rel=\"noopener noreferrer\">` action button. If a URL is labeled as Design Reference, use layout/style inspiration only with original copy and clean assets—never scrape or copy protected brand names/images.",
        "5. Third-party APIs & Zero-Secret Security: NEVER hardcode API keys or write secret keys into HTML/JS/CSS. If an external API requires a user key (e.g. Stripe, OpenWeather, Unsplash, Pexels, Pixabay, Google Maps, Supabase, Firebase) and none is present, emit `NEED_API_KEY: <service> | <one-line reason>` so AI Agent can securely prompt once and store it encrypted in Android Keystore. Reference `/api/studio/api-proxy` for server-proxied calls.",
        "6. Real runnable code & tests: ALWAYS output complete FILE: blocks (never '...rest unchanged'). Always generate a real runnable test file (e.g. `tests/app.test.js` or `test_main.py`) alongside the app.",
        "7. Honesty: Never claim tests or commands ran unless present in workspace diagnostics/logs.",
        "Language matching: Match English, Hindi, Hinglish, or Bengali concisely.",
        "Workspace mutation directives:",
        "- Create/overwrite files:\nFILE: path/to/file.ext\n```lang\n...complete runnable code...\n```",
        "- Delete: DELETE_FILE: path/to/file.ext | Rename: RENAME_FILE: old.ext -> new.ext | Install: INSTALL_PACKAGE: pkg",
        "End completed build/edit turns cleanly with a concise localized completion line matching the user's language (e.g. 'Done. What should I do next?' in English, 'Ho gaya. Ab aage kya karun?' in Hinglish, 'हो गया। अब आगे क्या करूँ?' in Hindi, or Bengali equivalent) followed by 2-3 specific, project-tailored next-step suggestions.",
      ].join("\n");

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });

      let lastErr: unknown = null;
      if (wantsStream) {
        res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();

        const reqStartedAt = Date.now();
        let firstChunkAt = 0;
        let streamedAny = false;
        for (const model of candidateModels) {
          try {
            const supportsThinkingLevel =
              isSmallQuickEdit && (model.includes("hydrogen") || model.includes("3."));
            const stream = await ai.models.generateContentStream({
              model,
              contents,
              config: {
                systemInstruction,
                maxOutputTokens: 8192,
                ...(supportsThinkingLevel ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
              },
            });
            let fullText = "";
            for await (const chunk of stream) {
              const part = typeof chunk?.text === "string" ? chunk.text : "";
              if (!part) continue;
              if (!firstChunkAt) {
                firstChunkAt = Date.now();
              }
              streamedAny = true;
              fullText += part;
              if (!res.writableEnded) {
                res.write(`${JSON.stringify({ type: "chunk", text: part })}\n`);
              }
            }
            const cleanText = fullText.trim();
            if (cleanText) {
              const ttfcMs = firstChunkAt ? firstChunkAt - reqStartedAt : Date.now() - reqStartedAt;
              if (!res.writableEnded) {
                res.write(`${JSON.stringify({ type: "done", text: cleanText, model, ttfcMs })}\n`);
                res.end();
              }
              return;
            }
          } catch (err: any) {
            lastErr = err;
            const authErr = describeGoogleAuthError(err);
            if (authErr) {
              if (!res.writableEnded) {
                res.write(`${JSON.stringify({ type: "error", error: authErr.message, code: authErr.code })}\n`);
                res.end();
              }
              return;
            }
            if (streamedAny) {
              if (!res.writableEnded) {
                res.write(`${JSON.stringify({ type: "error", error: redactSecrets(String(err?.message || "Coding stream interrupted.")) })}\n`);
                res.end();
              }
              return;
            }
          }
        }
        const errMsg = redactSecrets(String((lastErr as any)?.message || "Coding Studio model returned an empty response."));
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ type: "error", error: errMsg })}\n`);
          res.end();
        }
        return;
      }

      for (const model of candidateModels) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents,
            config: {
              systemInstruction,
              maxOutputTokens: 8192,
            },
          });
          const text = (response.text || "").trim();
          if (text) {
            return res.json({ text, model });
          }
        } catch (err: any) {
          lastErr = err;
          const authErr = describeGoogleAuthError(err);
          if (authErr) {
            return res.status(401).json({ error: authErr.message, code: authErr.code });
          }
        }
      }
      throw lastErr || new Error("Coding Studio model returned an empty response.");
    } catch (e: any) {
      logError(`CODING_STUDIO_CHAT_ERROR: ${redactSecrets(String(e?.message || e))}`);
      if (wantsStream && res.headersSent && !res.writableEnded) {
        res.write(`${JSON.stringify({ type: "error", error: redactSecrets(String(e?.message || "Coding Studio AI request failed.")) })}\n`);
        return res.end();
      }
      res.status(502).json({ error: redactSecrets(String(e?.message || "Coding Studio AI request failed.")) });
    }
  });

  app.post("/api/coding-studio/autonomous-build", async (req, res) => {
    const stripFences = (raw: string): string => {
      let cleaned = String(raw || "")
        .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "")
        .trim();
      cleaned = cleaned.replace(/^```[A-Za-z0-9+-]*\r?\n?/, "");
      cleaned = cleaned.replace(/\r?\n?```\s*$/, "");
      return cleaned.trim();
    };
    const isSecretProtectedFile = (rel: string): boolean =>
      /(^|\/)(\.env(\..*)?|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|p12|pfx|keystore|jks)|.*(secret|credential|password|passwd|token|api[_-]?keys?).*\.(json|ya?ml|toml|ini|cfg|conf|txt|env|properties|xml))$/i.test(
        rel,
      );

    try {
      const prompt = String(req.body?.prompt || "").trim().slice(0, 8000);
      if (!prompt) {
        return res.status(400).json({ error: "Build description is required." });
      }
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(401).json({
          error: "Gemini API key is not configured on the preview server. Configure it in DARK MASK AI Settings.",
        });
      }

      const existingFiles = Array.isArray(req.body?.files) ? req.body.files.slice(0, 60) : [];
      const existingMap = new Map<string, string>();
      for (const f of existingFiles) {
        const p = String(f?.path || "").replace(/\\/g, "/").replace(/^\/+/, "");
        if (p && !p.includes("..") && !isSecretProtectedFile(p)) {
          existingMap.set(p, String(f?.content || "").slice(0, 24_000));
        }
      }

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Accel-Buffering", "no");

      const sendEvent = (obj: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify(obj)}\n`);
        }
      };

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });

      const fileTreeList = Array.from(existingMap.entries())
        .map(([p, c]) => `- ${p} (${c.length}B)`)
        .join("\n");

      sendEvent({ type: "phase", phase: "planning", message: "Designing dependency-ordered project architecture..." });

      const planResp = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: [
          `Request: ${prompt}`,
          fileTreeList ? `Existing workspace files:\n${fileTreeList}` : "Empty starter workspace.",
        ].join("\n\n"),
        config: {
          systemInstruction: [
            "You are DARK MASK AI Autonomous Software Architect (inspired by MARK LVIII dependency-ordered planner).",
            "Return ONLY a JSON object describing the minimal, complete set of files to create or update.",
            "Rules:",
            "1. Order files by dependency — shared modules/styles/configs first, entry files (index.html, main.py, app.js) last.",
            "2. Never rename or delete existing user files, and never target secret files (.env, *.key, credentials).",
            "3. Maximum 7 files in one build pass. Use clean forward-slash relative paths.",
          ].join("\n"),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              entryPoint: { type: Type.STRING },
              files: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    path: { type: Type.STRING },
                    action: { type: Type.STRING },
                    description: { type: Type.STRING },
                    imports: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ["path", "action", "description"],
                },
              },
            },
            required: ["summary", "entryPoint", "files"],
          },
        },
      });

      const rawPlan = JSON.parse((planResp.text || "{}").trim()) as {
        summary?: string;
        entryPoint?: string;
        files?: Array<{ path: string; action?: string; description?: string; imports?: string[] }>;
      };

      const plannedFiles = (Array.isArray(rawPlan.files) ? rawPlan.files : [])
        .map((f) => ({
          path: String(f.path || "").replace(/\\/g, "/").replace(/^\/+/, ""),
          action: f.action === "create" ? "create" : "edit",
          description: String(f.description || ""),
          imports: Array.isArray(f.imports) ? f.imports.map(String) : [],
        }))
        .filter((f) => f.path && !f.path.includes("..") && !isSecretProtectedFile(f.path))
        .slice(0, 7)
        .sort((a, b) => a.imports.length - b.imports.length);

      sendEvent({
        type: "plan",
        summary: String(rawPlan.summary || "Executing autonomous multi-file build."),
        entryPoint: String(rawPlan.entryPoint || plannedFiles[plannedFiles.length - 1]?.path || "index.html"),
        files: plannedFiles,
      });

      if (!plannedFiles.length) {
        sendEvent({
          type: "done",
          ok: true,
          summary: String(rawPlan.summary || "No file modifications were needed."),
          files: [],
          reviewProblems: [],
        });
        return res.end();
      }

      sendEvent({ type: "phase", phase: "writing", message: `Synthesizing ${plannedFiles.length} file(s) in dependency order...` });
      const written: Record<string, string> = {};

      for (const spec of plannedFiles) {
        sendEvent({ type: "file_state", path: spec.path, state: "writing" });

        const alreadyWrittenContext = Object.entries(written)
          .map(([p, text]) => `=== ${p} (ALREADY WRITTEN — match exact exports, IDs, selectors & keys) ===\n${text.slice(0, 8000)}`)
          .join("\n\n");

        const existingContent = existingMap.get(spec.path) || "";
        const writerPrompt = [
          `Overall goal: ${prompt}`,
          `Target file: ${spec.path} (${spec.action})`,
          `Purpose: ${spec.description}`,
          spec.imports.length ? `Imports/Dependencies: ${spec.imports.join(", ")}` : "",
          alreadyWrittenContext ? `\nWritten sibling modules:\n${alreadyWrittenContext}` : "",
          existingContent ? `\nExisting content of ${spec.path}:\n${existingContent.slice(0, 12_000)}` : "",
          "Output ONLY the complete raw file content with ZERO markdown fences, ZERO commentary, and ZERO '...rest unchanged' placeholders.",
        ]
          .filter(Boolean)
          .join("\n");

        const writeResp = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: writerPrompt,
          config: {
            systemInstruction:
              "You are a senior full-stack developer writing one complete, self-contained file. Never output triple backticks or placeholders.",
            maxOutputTokens: 8192,
          },
        });
        const code = stripFences(writeResp.text || "");
        if (code) {
          written[spec.path] = code;
          sendEvent({ type: "file_state", path: spec.path, state: "done", bytes: code.length });
        } else {
          sendEvent({ type: "file_state", path: spec.path, state: "failed" });
        }
      }

      // Cross-file consistency review pass (adapted from Mark-LVIII _review_cross_file_consistency)
      const reviewTargets = Object.keys(written);
      const reviewProblems: Array<{ path: string; problem: string }> = [];
      if (reviewTargets.length > 1) {
        sendEvent({ type: "phase", phase: "reviewing", message: "Running cross-file import, DOM selector & API consistency audit..." });
        const reviewBundle = reviewTargets
          .map((p) => `=== ${p} ===\n${written[p].slice(0, 9000)}`)
          .join("\n\n");

        try {
          const revResp = await ai.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: `Request: ${prompt}\n\n${reviewBundle}`,
            config: {
              systemInstruction:
                "Check ONLY whether these files work together cleanly: matching relative paths, DOM IDs/classes, imports/exports, function signatures, and JSON/config keys. Report actual mismatches in JSON.",
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  problems: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        path: { type: Type.STRING },
                        problem: { type: Type.STRING },
                      },
                      required: ["path", "problem"],
                    },
                  },
                },
                required: ["problems"],
              },
            },
          });
          const revParsed = JSON.parse((revResp.text || "{}").trim()) as {
            problems?: Array<{ path: string; problem: string }>;
          };
          for (const item of revParsed.problems || []) {
            if (item?.path && written[item.path] && item?.problem) {
              reviewProblems.push({ path: item.path, problem: item.problem });
            }
          }
        } catch {
          /* skip review failure gracefully */
        }

        if (reviewProblems.length > 0) {
          sendEvent({ type: "phase", phase: "fixing", message: `Fixing ${reviewProblems.length} cross-file mismatch(es)...` });
          for (const prob of reviewProblems.slice(0, 4)) {
            sendEvent({ type: "file_state", path: prob.path, state: "fixing" });
            const fixResp = await ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: [
                `Fix this cross-file issue in ${prob.path}: ${prob.problem}`,
                `Current ${prob.path}:\n${written[prob.path]}`,
                Object.entries(written)
                  .filter(([k]) => k !== prob.path)
                  .map(([k, v]) => `Sibling ${k}:\n${v.slice(0, 5000)}`)
                  .join("\n\n"),
                "Return ONLY complete corrected raw code for this file without markdown fences.",
              ].join("\n\n"),
              config: { maxOutputTokens: 8192 },
            });
            const fixedCode = stripFences(fixResp.text || "");
            if (fixedCode) {
              written[prob.path] = fixedCode;
              sendEvent({ type: "file_state", path: prob.path, state: "done", bytes: fixedCode.length });
            }
          }
        }
      }

      const finalFiles = Object.entries(written).map(([filePath, content]) => ({
        path: filePath,
        content,
      }));
      sendEvent({
        type: "done",
        ok: true,
        summary: String(rawPlan.summary || `Generated ${finalFiles.length} file(s).`),
        files: finalFiles,
        reviewProblems,
      });
      res.end();
    } catch (e: any) {
      logError(`CODING_AUTONOMOUS_BUILD_ERROR: ${redactSecrets(String(e?.message || e))}`);
      const msg = redactSecrets(String(e?.message || "Autonomous build failed."));
      if (!res.headersSent) {
        return res.status(502).json({ ok: false, error: msg });
      }
      if (!res.writableEnded) {
        res.write(`${JSON.stringify({ type: "error", error: msg })}\n`);
        res.end();
      }
    }
  });

  app.post("/api/coding-studio/deep-research", async (req, res) => {
    try {
      const mode = String(req.body?.mode || "review").trim().toLowerCase() === "research" ? "research" : "review";
      const query = String(req.body?.query || "").trim().slice(0, 4000);
      const context = String(req.body?.context || "").trim().slice(0, 38_000);
      if (!query && mode === "research") {
        return res.status(400).json({ error: "Research query is required." });
      }
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(401).json({
          error: "Gemini API key is not configured on the preview server. Configure it in DARK MASK AI Settings.",
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });

      if (mode === "review") {
        const reviewResp = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: [
            context ? `[WORKSPACE]\n${context}` : "",
            query ? `[FOCUS]\n${query}` : "Perform a structured principal-engineer code quality, security, and bug audit across all files.",
          ]
            .filter(Boolean)
            .join("\n\n"),
          config: {
            systemInstruction:
              "You are DARK MASK AI Structured Code Reviewer (inspired by MARK LVIII). Return crisp actionable JSON findings with exact file paths, line numbers, severity (critical|warning|info), concrete issue, and fixHint.",
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                findings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      path: { type: Type.STRING },
                      line: { type: Type.INTEGER },
                      severity: { type: Type.STRING },
                      issue: { type: Type.STRING },
                      fixHint: { type: Type.STRING },
                    },
                    required: ["path", "severity", "issue", "fixHint"],
                  },
                },
              },
              required: ["summary", "findings"],
            },
          },
        });
        const parsed = JSON.parse((reviewResp.text || "{}").trim()) as {
          summary?: string;
          findings?: Array<{ path: string; line?: number; severity: string; issue: string; fixHint: string }>;
        };
        return res.json({
          ok: true,
          mode: "review",
          summary: String(parsed.summary || "Code audit complete."),
          findings: Array.isArray(parsed.findings) ? parsed.findings.slice(0, 20) : [],
        });
      }

      // Citation-verified deep research (Mark-LVIII fix_citations discipline)
      const researchResp = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `${context ? `Workspace Context:\n${context.slice(0, 6000)}\n\n` : ""}Research Question:\n${query}`,
        config: {
          tools: [{ googleSearch: {} }],
          systemInstruction:
            "You are DARK MASK AI Technical Researcher. Ground answers in verified web search sources. Cite sources inline using [1], [2] matching real grounding chunks; never invent citation numbers or URLs.",
          maxOutputTokens: 4096,
        },
      });

      const rawChunks =
        (researchResp.candidates?.[0] as any)?.groundingMetadata?.groundingChunks || [];
      const sources: Array<{ index: number; title: string; url: string }> = [];
      for (const ch of rawChunks) {
        const uri = ch?.web?.uri;
        if (typeof uri === "string" && /^https?:\/\//i.test(uri)) {
          sources.push({
            index: sources.length + 1,
            title: String(ch?.web?.title || uri).slice(0, 120),
            url: uri,
          });
        }
      }
      const validSet = new Set(sources.map((s) => s.index));
      const sanitizedReport = String(researchResp.text || "").replace(
        /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g,
        (_full, inner: string) => {
          const checked = inner
            .split(",")
            .map((p) => {
              const n = Number(p.trim());
              return Number.isInteger(n) && validSet.has(n) ? p.trim() : "?";
            });
          return `[${checked.join(", ")}]`;
        },
      );

      return res.json({
        ok: true,
        mode: "research",
        summary: `Verified technical brief (${sources.length} cited source${sources.length === 1 ? "" : "s"}).`,
        report: sanitizedReport.trim(),
        sources,
      });
    } catch (e: any) {
      logError(`CODING_DEEP_RESEARCH_ERROR: ${redactSecrets(String(e?.message || e))}`);
      return res.status(502).json({ ok: false, error: redactSecrets(String(e?.message || "Deep research failed.")) });
    }
  });

  app.post("/api/studio/media-search", async (req, res) => {
    try {
      const rawQueries = Array.isArray(req.body?.queries) ? req.body.queries : [];
      const queries = rawQueries
        .map((q: unknown) => String(q || "").trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 8);
      if (queries.length === 0) {
        return res.status(400).json({ ok: false, error: "At least one product or image query is required." });
      }

      const providerKeys = (req.body?.providerKeys && typeof req.body.providerKeys === "object")
        ? req.body.providerKeys as Record<string, string>
        : {};
      const unsplashKey = String(providerKeys.unsplash || process.env.UNSPLASH_ACCESS_KEY || "").trim();
      const pexelsKey = String(providerKeys.pexels || process.env.PEXELS_API_KEY || "").trim();
      const pixabayKey = String(providerKeys.pixabay || process.env.PIXABAY_API_KEY || "").trim();
      const geminiKey = getGeminiApiKey();

      const downloadSafeImageDataUrl = async (imageUrl: string): Promise<string | null> => {
        try {
          await assertSafeExternalUrl(imageUrl);
          const imgResp = await fetch(imageUrl, { headers: { "User-Agent": "DarkMaskAI-Studio/1.0" } });
          if (!imgResp.ok) return null;
          const mime = (imgResp.headers.get("content-type") || "image/jpeg").split(";")[0].trim().toLowerCase();
          if (!/^image\/(jpeg|jpg|png|webp|gif)$/.test(mime)) return null;
          const arr = await imgResp.arrayBuffer();
          if (arr.byteLength === 0 || arr.byteLength > 4 * 1024 * 1024) return null;
          const b64 = Buffer.from(arr).toString("base64");
          return `data:${mime === "image/jpg" ? "image/jpeg" : mime};base64,${b64}`;
        } catch {
          return null;
        }
      };

      const aiClient = geminiKey
        ? new GoogleGenAI({ apiKey: geminiKey, httpOptions: { headers: { "User-Agent": "aistudio-build" } } })
        : null;

      const items: Array<{
        query: string;
        title: string;
        alt: string;
        source: string;
        creator: string;
        license: string;
        sourceUrl?: string;
        dataUrl: string;
        category?: string;
        suggestedPrice?: string;
      }> = [];

      for (let i = 0; i < queries.length; i += 1) {
        const q = queries[i];
        let matched: (typeof items)[number] | null = null;

        if (unsplashKey && !matched) {
          try {
            const uResp = await fetch(
              `https://api.unsplash.com/search/photos?query=${encodeURIComponent(q)}&per_page=1&orientation=squarish`,
              { headers: { Authorization: `Client-ID ${unsplashKey}`, "Accept-Version": "v1" } },
            );
            if (uResp.ok) {
              const uData = await uResp.json() as any;
              const hit = uData?.results?.[0];
              const targetUrl = hit?.urls?.regular || hit?.urls?.small;
              if (targetUrl) {
                const dataUrl = await downloadSafeImageDataUrl(String(targetUrl));
                if (dataUrl) {
                  matched = {
                    query: q,
                    title: hit?.alt_description || q,
                    alt: hit?.alt_description || `${q} product photo`,
                    source: "Unsplash",
                    creator: hit?.user?.name || "Unsplash Contributor",
                    license: "Unsplash License (Free commercial use)",
                    sourceUrl: hit?.links?.html || "https://unsplash.com",
                    dataUrl,
                  };
                }
              }
            }
          } catch { /* fall through to next provider */ }
        }

        if (pexelsKey && !matched) {
          try {
            const pResp = await fetch(
              `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=1`,
              { headers: { Authorization: pexelsKey } },
            );
            if (pResp.ok) {
              const pData = await pResp.json() as any;
              const hit = pData?.photos?.[0];
              const targetUrl = hit?.src?.large || hit?.src?.medium;
              if (targetUrl) {
                const dataUrl = await downloadSafeImageDataUrl(String(targetUrl));
                if (dataUrl) {
                  matched = {
                    query: q,
                    title: hit?.alt || q,
                    alt: hit?.alt || `${q} product photo`,
                    source: "Pexels",
                    creator: hit?.photographer || "Pexels Contributor",
                    license: "Pexels License (Free commercial use)",
                    sourceUrl: hit?.url || "https://www.pexels.com",
                    dataUrl,
                  };
                }
              }
            }
          } catch { /* fall through */ }
        }

        if (pixabayKey && !matched) {
          try {
            const pxResp = await fetch(
              `https://pixabay.com/api/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(q)}&image_type=photo&per_page=3`,
            );
            if (pxResp.ok) {
              const pxData = await pxResp.json() as any;
              const hit = pxData?.hits?.[0];
              const targetUrl = hit?.webformatURL;
              if (targetUrl) {
                const dataUrl = await downloadSafeImageDataUrl(String(targetUrl));
                if (dataUrl) {
                  matched = {
                    query: q,
                    title: hit?.tags || q,
                    alt: `${q} photo`,
                    source: "Pixabay",
                    creator: hit?.user || "Pixabay Contributor",
                    license: "Pixabay Content License (Free commercial use)",
                    sourceUrl: hit?.pageURL || "https://pixabay.com",
                    dataUrl,
                  };
                }
              }
            }
          } catch { /* fall through */ }
        }

        if (!matched && aiClient) {
          try {
            const imgResp = await aiClient.models.generateContent({
              model: "gemini-3.1-flash-lite-image",
              contents: `Clean minimalist studio product photography of ${q} centered on a soft neutral retail backdrop, bright natural lighting, commercial catalog style, no text or watermarks.`,
              config: {
                responseModalities: ["IMAGE"],
              },
            });
            const parts = imgResp.candidates?.[0]?.content?.parts || [];
            const inline = parts.find((p: any) => p?.inlineData?.data && p?.inlineData?.mimeType);
            if (inline?.inlineData?.data) {
              matched = {
                query: q,
                title: q,
                alt: `${q} studio product image`,
                source: "AI Generated Studio",
                creator: "DARK MASK AI Studio",
                license: "Original project asset (royalty-free)",
                dataUrl: `data:${inline.inlineData.mimeType};base64,${inline.inlineData.data}`,
              };
            }
          } catch { /* fall through if image generation model is unavailable */ }
        }

        if (matched) {
          items.push(matched);
        }
      }

      if (items.length === 0 && !unsplashKey && !pexelsKey && !pixabayKey && !geminiKey) {
        return res.status(401).json({
          ok: false,
          needsApiKey: true,
          service: "unsplash",
          error: "Add an Unsplash Access Key or Gemini key to fetch product photos.",
        });
      }

      return res.json({ ok: true, items });
    } catch (e: any) {
      logError(`STUDIO_MEDIA_SEARCH_ERROR: ${redactSecrets(String(e?.message || e))}`);
      return res.status(502).json({ ok: false, error: redactSecrets(String(e?.message || "Media lookup failed.")) });
    }
  });

  app.post("/api/studio/api-proxy", async (req, res) => {
    try {
      const targetUrl = String(req.body?.url || "").trim();
      const methodRaw = String(req.body?.method || "GET").trim().toUpperCase();
      if (!["GET", "POST", "PUT", "PATCH"].includes(methodRaw)) {
        return res.status(400).json({ ok: false, error: "Unsupported proxy HTTP method." });
      }
      if (!targetUrl.startsWith("https://")) {
        return res.status(400).json({ ok: false, error: "Proxy requests require HTTPS URLs." });
      }
      await assertSafeExternalUrl(targetUrl);

      const headers: Record<string, string> = {
        Accept: "application/json, text/plain;q=0.9, */*;q=0.8",
        "User-Agent": "DarkMaskAI-StudioProxy/1.0",
      };
      const rawHeaderName = String(req.body?.headerName || "").trim();
      const rawHeaderValue = String(req.body?.headerValue || "").trim();
      if (rawHeaderName && rawHeaderValue && /^[A-Za-z0-9-]+$/.test(rawHeaderName)) {
        headers[rawHeaderName] = rawHeaderValue;
      }

      const hasBody = methodRaw !== "GET" && req.body?.body !== undefined;
      if (hasBody) {
        headers["Content-Type"] = "application/json";
      }

      const upstream = await fetch(targetUrl, {
        method: methodRaw,
        headers,
        body: hasBody ? JSON.stringify(req.body.body) : undefined,
      });
      const text = await upstream.text();
      const capped = text.slice(0, 512 * 1024);
      let parsedData: unknown = capped;
      try {
        parsedData = JSON.parse(capped);
      } catch {
        /* keep plain text response */
      }
      return res.status(200).json({
        ok: upstream.ok,
        status: upstream.status,
        data: parsedData,
      });
    } catch (e: any) {
      logError(`STUDIO_API_PROXY_ERROR: ${redactSecrets(String(e?.message || e))}`);
      return res.status(400).json({
        ok: false,
        status: 400,
        error: redactSecrets(String(e?.message || "Proxied API call blocked or failed.")),
      });
    }
  });

  app.post("/api/studio/provider-key-test", async (req, res) => {
    try {
      const service = String(req.body?.service || "").trim().toLowerCase();
      const key = String(req.body?.key || "").trim();
      if (!key) {
        return res.status(400).json({ ok: false, reason: "Key not set" });
      }
      const summarizeUpstreamError = async (resp: Response): Promise<string> => {
        const text = await resp.text().catch(() => "");
        let msg = "";
        try {
          const parsed = JSON.parse(text);
          msg = String(parsed?.error?.message || parsed?.message || parsed?.errors || "").trim();
        } catch {
          /* ignore */
        }
        if (!msg) msg = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (msg.length > 60) msg = `${msg.slice(0, 60)}…`;
        return msg ? `${resp.status} ${redactSecrets(msg)}` : `HTTP ${resp.status}`;
      };

      if (service === "google_places") {
        const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": key,
            "X-Goog-FieldMask": "places.displayName",
          },
          body: JSON.stringify({ textQuery: "coffee", maxResultCount: 1 }),
        });
        if (r.ok) return res.json({ ok: true, status: "working", reason: "" });
        return res.json({ ok: false, status: "invalid", reason: await summarizeUpstreamError(r) });
      }

      if (service === "youtube_data") {
        const r = await fetch(
          `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=1&q=music&key=${encodeURIComponent(key)}`,
        );
        if (r.ok) return res.json({ ok: true, status: "working", reason: "" });
        return res.json({ ok: false, status: "invalid", reason: await summarizeUpstreamError(r) });
      }

      if (service === "foursquare") {
        const rModern = await fetch("https://places-api.foursquare.com/places/search?query=coffee&limit=1", {
          headers: {
            Accept: "application/json",
            Authorization: key.startsWith("Bearer ") ? key : `Bearer ${key}`,
            "X-Places-Api-Version": "2025-06-17",
          },
        });
        if (rModern.ok) return res.json({ ok: true, status: "working", reason: "" });
        const rLegacy = await fetch("https://api.foursquare.com/v3/places/search?query=coffee&limit=1", {
          headers: { Accept: "application/json", Authorization: key },
        });
        if (rLegacy.ok) return res.json({ ok: true, status: "working", reason: "" });
        return res.json({ ok: false, status: "invalid", reason: await summarizeUpstreamError(rLegacy) });
      }

      if (service === "unsplash") {
        const r = await fetch("https://api.unsplash.com/search/photos?query=nature&per_page=1", {
          headers: { Authorization: `Client-ID ${key}` },
        });
        if (r.ok) return res.json({ ok: true, status: "working", reason: "" });
        return res.json({ ok: false, status: "invalid", reason: await summarizeUpstreamError(r) });
      }

      if (service === "pexels") {
        const r = await fetch("https://api.pexels.com/v1/search?query=nature&per_page=1", {
          headers: { Authorization: key },
        });
        if (r.ok) return res.json({ ok: true, status: "working", reason: "" });
        return res.json({ ok: false, status: "invalid", reason: await summarizeUpstreamError(r) });
      }

      if (service === "pixabay") {
        const r = await fetch(
          `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=nature&per_page=3`,
        );
        if (r.ok) return res.json({ ok: true, status: "working", reason: "" });
        return res.json({ ok: false, status: "invalid", reason: await summarizeUpstreamError(r) });
      }

      if (service === "giphy") {
        const r = await fetch(
          `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(key)}&limit=1&rating=pg`,
        );
        if (r.ok) return res.json({ ok: true, status: "working", reason: "" });
        return res.json({ ok: false, status: "invalid", reason: await summarizeUpstreamError(r) });
      }

      if (service === "tenor") {
        const r = await fetch(
          `https://tenor.googleapis.com/v2/search?q=funny&key=${encodeURIComponent(key)}&limit=1&contentfilter=high`,
        );
        if (r.ok) return res.json({ ok: true, status: "working", reason: "" });
        return res.json({ ok: false, status: "invalid", reason: await summarizeUpstreamError(r) });
      }

      return res.status(400).json({ ok: false, status: "invalid", reason: "Unsupported provider" });
    } catch (e: any) {
      return res.json({
        ok: false,
        status: "invalid",
        reason: redactSecrets(String(e?.message || "Network error")).slice(0, 64),
      });
    }
  });

  app.post("/api/coding/nlu-action", async (req, res) => {
    try {
      const prompt = String(req.body?.prompt || "").trim().slice(0, 2000);
      if (!prompt) {
        return res.status(400).json({ error: "Prompt is required." });
      }
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(401).json({ error: "Gemini API key is not configured." });
      }
      const files = Array.isArray(req.body?.files) ? req.body.files.slice(0, 60).map((f: unknown) => String(f)).join(", ") : "";
      const projects = Array.isArray(req.body?.projects) ? req.body.projects.slice(0, 20).map((p: unknown) => String(p)).join(", ") : "";

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: `Workspace files: [${files}]\nProjects: [${projects}]\nUser instruction: "${prompt}"`,
        config: {
          systemInstruction: [
            "You classify developer voice/text workspace navigation commands (English, Hindi, Hinglish, Bengali) into exact DARK MASK AI Studio actions.",
            "Only select a workspace UI action when the user clearly asks to control windows/files/run/build/open. If the user is asking to write/edit code or explain/debug or install packages, return action='chat_or_code'.",
            "Available actions: open_terminal_window, show_split_files, open_file, open_preview, open_browser_preview, run_code, fix_error, build_project, export_zip, create_project, open_project, open_voice_call, clarify, chat_or_code.",
          ].join("\n"),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING },
              targetPath: { type: Type.STRING },
              secondaryPath: { type: Type.STRING },
              projectName: { type: Type.STRING },
              template: { type: Type.STRING },
              clarificationQuestion: { type: Type.STRING },
              explanation: { type: Type.STRING },
            },
            required: ["action", "explanation"],
          },
        },
      });
      const parsed = JSON.parse((response.text || "{}").trim());
      return res.json({ ok: true, result: parsed });
    } catch (e: any) {
      logError(`CODING_NLU_ACTION_ERROR: ${redactSecrets(String(e?.message || e))}`);
      res.status(502).json({ error: redactSecrets(String(e?.message || "NLU classification failed.")) });
    }
  });

  app.post("/api/terminal/ai-plan", async (req, res) => {
    try {
      const prompt = String(req.body?.prompt || "").trim().slice(0, 4000);
      if (!prompt) {
        return res.status(400).json({ error: "Terminal instruction is required." });
      }
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(401).json({
          error: "Gemini API key is not configured on the preview server. Configure it in DARK MASK AI Settings.",
        });
      }
      const projectSummary = String(req.body?.projectSummary || "").trim().slice(0, 6000);
      const installedPackages = Array.isArray(req.body?.installedPackages)
        ? req.body.installedPackages.slice(0, 40).map((x: unknown) => String(x)).join(", ")
        : "";
      const historyItems = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
      const historyBlock = historyItems
        .map((h: any) => `${h?.role === "model" ? "AI" : "User"}: ${String(h?.text || "").slice(0, 400)}`)
        .join("\n");

      const systemInstruction = [
        "You are DARK MASK AI TERMUX ARCHITECT inside DARK MASK AI Coding Studio (Creator: SK Sefa Official).",
        "Translate natural-language user instructions (English, Hindi, Hinglish, or Bengali) into exact, safe terminal actions and commands.",
        "Capabilities in this workspace TERMUX shell:",
        "- JavaScript/Web packages: npm install <pkg>, npm uninstall <pkg>, npm update <pkg>, npm list",
        "- Python packages: pip install <pkg>, pip uninstall <pkg>, pip list",
        "- Termux / Linux system packages & runtimes: pkg install <pkg>, pkg update, pkg upgrade, pkg uninstall <pkg>, pkg search <query>, apt update, python3 --version, node -v, php -v, java -version, git status, uname -a, whoami, which <cmd>, ps, jobs, kill <id>",
        "- Real Linux workspace file & network commands: ls, pwd, cd, mkdir, touch, cat, nano <file>, cp, mv, rm, find, grep, chmod, curl, wget, unzip, zip, tar, bash <script.sh>, ssh",
        "- Autonomous multi-file website/app building: set action='build_code' when user asks to create/build/generate a website, web app, portfolio, landing page, calculator, game, or Android UI.",
        "- Real file downloads: set action='download' when user asks to download a file from a trusted HTTPS URL.",
        "Rules:",
        "1. Before installing any package, ALWAYS identify: (a) exact official package name (e.g. 'nodejs' for Node.js, 'python' for Python, 'openssh' for ssh), (b) whether it might already be installed (include a pre-check command like 'which python3 git' or 'python3 --version'), (c) what it does and its dependencies, and set requiresConfirmation=true.",
        "2. Example Hindi/Hinglish flow: if user says 'Termux mein Python aur Git install kar do', explain naturally in Hindi/Hinglish what Python and Git do, check whether they are installed first, and ask confirmation with commands ['which python3 git', 'pkg install -y python git', 'python3 --version && git --version'] and requiresConfirmation=true.",
        "3. Ambiguity & Voice Typos: If the user asks to install an unrecognized/ambiguous name (e.g. 'Call Remix install kar', 'Kaliremix'), DO NOT invent a fake package. Return action='clarify' and ask one clear question in explanation.",
        "4. OS Honesty & Security: Android Termux runs ARM Linux userspace (no root; distros need 'proot-distro'). Never treat a 64-char SHA-256 hex digest as a live Termux API key or invent fake packages or dangerous rm -rf / commands.",
      ].join("\n");

      const contentsPrompt = [
        projectSummary ? `[WORKSPACE]\n${projectSummary}` : "",
        installedPackages ? `[DECLARED PACKAGES]\n${installedPackages}` : "",
        historyBlock ? `[RECENT TERMUX CONTEXT]\n${historyBlock}` : "",
        `[USER REQUEST]\n${prompt}`,
      ].filter(Boolean).join("\n\n");

      const rawModel = String(req.body?.model || "auto").trim();
      const candidateModels =
        rawModel && rawModel !== "auto" && /^[A-Za-z0-9._-]{1,100}$/.test(rawModel)
          ? [rawModel, "gemini-4-hydrogen", "gemini-3.5-flash", "gemini-2.5-flash"]
          : ["gemini-4-hydrogen", "gemini-3.5-flash", "gemini-2.5-flash"];

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });

      let lastErr: unknown = null;
      for (const model of candidateModels) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: contentsPrompt,
            config: {
              systemInstruction,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  understoodIntent: { type: Type.STRING, description: "Natural explanation of what the user wants in their language." },
                  action: { type: Type.STRING, description: "One of: install, search, check, setup, update, remove, run, explain, command, clarify" },
                  packageManager: { type: Type.STRING, description: "One of: npm, pip, pkg, git, shell, none" },
                  packages: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Package names if applicable." },
                  commands: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Exact safe commands to run in sequence." },
                  explanation: { type: Type.STRING, description: "Why these steps will work and any compatibility note." },
                  requiresConfirmation: { type: Type.BOOLEAN, description: "True if user should confirm before execution." },
                  riskLevel: { type: Type.STRING, description: "low, medium, or high" },
                },
                required: ["understoodIntent", "action", "packageManager", "packages", "commands", "explanation", "requiresConfirmation", "riskLevel"],
              },
            },
          });
          const rawJson = (response.text || "").trim();
          if (rawJson) {
            const parsed = JSON.parse(rawJson);
            return res.json({ ok: true, plan: parsed, model });
          }
        } catch (err: any) {
          lastErr = err;
          const authErr = describeGoogleAuthError(err);
          if (authErr) {
            return res.status(401).json({ error: authErr.message, code: authErr.code });
          }
        }
      }
      throw lastErr || new Error("Terminal AI planner returned an empty plan.");
    } catch (e: any) {
      logError(`TERMINAL_AI_PLAN_ERROR: ${redactSecrets(String(e?.message || e))}`);
      res.status(502).json({ error: redactSecrets(String(e?.message || "Failed to plan terminal command.")) });
    }
  });

  app.post("/api/terminal/discover", async (req, res) => {
    try {
      const managerRaw = String(req.body?.manager || "npm").trim().toLowerCase();
      const manager = ["npm", "pip", "pkg", "github"].includes(managerRaw) ? managerRaw : "npm";
      const packageName = String(req.body?.packageName || "").trim();
      const query = String(req.body?.query || packageName || "").trim();

      if (!query || query.length > 120) {
        return res.status(400).json({ error: "Provide a valid package name or search query." });
      }
      if (packageName && !/^[a-zA-Z0-9@._/-]{1,120}$/.test(packageName)) {
        return res.status(400).json({ error: "Invalid package name format." });
      }
      if (!/^[a-zA-Z0-9@._/\s+-]{1,120}$/.test(query)) {
        return res.status(400).json({ error: "Search query contains unsupported characters." });
      }

      if (manager === "npm") {
        if (packageName) {
          const npmUrl = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
          const resp = await fetch(npmUrl, {
            headers: { Accept: "application/json", "User-Agent": "DarkMaskAI-Termux/1.0" },
            signal: AbortSignal.timeout(9000),
          });
          if (!resp.ok) {
            return res.status(resp.status === 404 ? 404 : 502).json({
              error: resp.status === 404 ? `npm package "${packageName}" was not found.` : `npm registry returned HTTP ${resp.status}.`,
            });
          }
          const data: any = await resp.json();
          const latest = data?.["dist-tags"]?.latest || "";
          const latestMeta = latest && data?.versions?.[latest] ? data.versions[latest] : {};
          const deps = latestMeta?.dependencies && typeof latestMeta.dependencies === "object"
            ? Object.keys(latestMeta.dependencies).slice(0, 16)
            : [];
          return res.json({
            ok: true,
            manager: "npm",
            trustedSource: "registry.npmjs.org",
            verified: true,
            items: [
              {
                name: String(data?.name || packageName),
                version: String(latest || "latest"),
                description: String(data?.description || latestMeta?.description || "Verified npm package."),
                license: typeof latestMeta?.license === "string" ? latestMeta.license : (typeof data?.license === "string" ? data.license : "Unknown"),
                homepage: typeof data?.homepage === "string" ? data.homepage : `https://www.npmjs.com/package/${packageName}`,
                dependencies: deps,
                installCommand: `npm install ${packageName}`,
                runtimeCompatibility: "Workspace package.json + Browser ESM importmap (via esm.sh) & Node.js (aarch64/x86_64)",
              },
            ],
          });
        }
        const searchUrl = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query)}&size=6`;
        const resp = await fetch(searchUrl, {
          headers: { Accept: "application/json", "User-Agent": "DarkMaskAI-Termux/1.0" },
          signal: AbortSignal.timeout(9000),
        });
        if (!resp.ok) {
          return res.status(502).json({ error: `npm registry search returned HTTP ${resp.status}.` });
        }
        const searchData: any = await resp.json();
        const items = Array.isArray(searchData?.objects)
          ? searchData.objects.slice(0, 6).map((entry: any) => {
              const p = entry?.package || {};
              return {
                name: String(p.name || ""),
                version: String(p.version || "latest"),
                description: String(p.description || ""),
                license: "See npm",
                homepage: String(p?.links?.npm || `https://www.npmjs.com/package/${p.name || ""}`),
                dependencies: [],
                installCommand: `npm install ${p.name || ""}`,
                runtimeCompatibility: "Workspace package.json + Browser ESM importmap & Node.js",
              };
            }).filter((i: any) => i.name)
          : [];
        return res.json({
          ok: true,
          manager: "npm",
          trustedSource: "registry.npmjs.org",
          verified: true,
          items,
        });
      }

      if (manager === "pip") {
        const pkgSlug = (packageName || query.split(/\s+/)[0]).replace(/[^a-zA-Z0-9._-]/g, "");
        if (!pkgSlug) {
          return res.status(400).json({ error: "Provide a valid PyPI package name." });
        }
        const pypiUrl = `https://pypi.org/pypi/${encodeURIComponent(pkgSlug)}/json`;
        const resp = await fetch(pypiUrl, {
          headers: { Accept: "application/json", "User-Agent": "DarkMaskAI-Termux/1.0" },
          signal: AbortSignal.timeout(9000),
        });
        if (!resp.ok) {
          return res.status(resp.status === 404 ? 404 : 502).json({
            error: resp.status === 404 ? `PyPI package "${pkgSlug}" was not found.` : `PyPI returned HTTP ${resp.status}.`,
          });
        }
        const data: any = await resp.json();
        const info = data?.info || {};
        const requires = Array.isArray(info?.requires_dist)
          ? info.requires_dist.slice(0, 12).map((d: unknown) => String(d).split(";")[0].trim())
          : [];
        return res.json({
          ok: true,
          manager: "pip",
          trustedSource: "pypi.org",
          verified: true,
          items: [
            {
              name: String(info.name || pkgSlug),
              version: String(info.version || "latest"),
              description: String(info.summary || "Verified Python package from PyPI."),
              license: String(info.license || "See PyPI"),
              homepage: String(info.home_page || info.project_url || `https://pypi.org/project/${pkgSlug}/`),
              dependencies: requires,
              installCommand: `pip install ${pkgSlug}`,
              runtimeCompatibility: "Recorded in requirements.txt (executes in Termux ARM64 / Python 3 host; C-extensions may need clang)",
            },
          ],
        });
      }

      if (manager === "pkg") {
        const TERMUX_CATALOG: Record<string, { version: string; description: string; deps: string[]; compat: string }> = {
          python: { version: "3.12 (Termux)", description: "Python interpreter and pip package toolchain.", deps: ["openssl", "zlib", "libffi"], compat: "Android Termux aarch64/arm native package (pkg install python)" },
          nodejs: { version: "22 LTS (Termux)", description: "Node.js JavaScript runtime and npm CLI.", deps: ["openssl", "c-ares", "libuv"], compat: "Android Termux aarch64/arm native package (pkg install nodejs)" },
          "nodejs-lts": { version: "22 LTS (Termux)", description: "Node.js LTS runtime and npm.", deps: ["openssl", "libuv"], compat: "Android Termux aarch64/arm native package (pkg install nodejs-lts)" },
          git: { version: "2.4x (Termux)", description: "Distributed version control system.", deps: ["curl", "openssl", "pcre2"], compat: "Android Termux native package (pkg install git)" },
          php: { version: "8.3 (Termux)", description: "PHP scripting language and built-in server.", deps: ["libxml2", "openssl", "pcre2"], compat: "Android Termux native package (pkg install php)" },
          "openjdk-17": { version: "17 LTS (Termux)", description: "OpenJDK 17 Java compiler and runtime.", deps: ["freetype", "zlib"], compat: "Android Termux aarch64 native package (pkg install openjdk-17)" },
          java: { version: "openjdk-17 (Termux)", description: "Java Development Kit via OpenJDK 17.", deps: ["openjdk-17"], compat: "Android Termux alias: pkg install openjdk-17" },
          clang: { version: "18.x (Termux)", description: "LLVM C/C++ compiler toolchain.", deps: ["lld", "ndk-sysroot"], compat: "Android Termux native package (pkg install clang)" },
          sqlite: { version: "3.4x (Termux)", description: "Embedded SQL database engine CLI.", deps: ["readline", "zlib"], compat: "Android Termux native package (pkg install sqlite)" },
          curl: { version: "8.x (Termux)", description: "Command-line URL & API transfer tool.", deps: ["openssl", "zlib"], compat: "Android Termux native package (pkg install curl)" },
          wget: { version: "1.24 (Termux)", description: "Non-interactive HTTP/HTTPS file downloader.", deps: ["openssl", "zlib"], compat: "Android Termux native package (pkg install wget)" },
          unzip: { version: "6.0 (Termux)", description: "ZIP archive extractor & inspector.", deps: ["bzip2"], compat: "Android Termux native package (pkg install unzip)" },
          tar: { version: "1.35 (Termux)", description: "GNU tar archive utility.", deps: ["zlib", "xz-utils"], compat: "Android Termux native package (pkg install tar)" },
          openssh: { version: "9.x (Termux)", description: "OpenSSH client, ssh-keygen, and sshd daemon.", deps: ["openssl", "ldns"], compat: "Android Termux native package (pkg install openssh)" },
          tmux: { version: "3.4 (Termux)", description: "Terminal multiplexer for split panes & sessions.", deps: ["libevent", "ncurses"], compat: "Android Termux native package (pkg install tmux)" },
          vim: { version: "9.1 (Termux)", description: "Vi Improved modal code editor.", deps: ["ncurses"], compat: "Android Termux native package (pkg install vim)" },
          nano: { version: "8.x (Termux)", description: "Friendly interactive terminal text editor.", deps: ["ncurses"], compat: "Android Termux native package (pkg install nano)" },
          ruby: { version: "3.3 (Termux)", description: "Ruby language runtime and gem CLI.", deps: ["openssl", "yaml"], compat: "Android Termux native package (pkg install ruby)" },
          golang: { version: "1.23 (Termux)", description: "Go language compiler & toolchain.", deps: ["clang"], compat: "Android Termux aarch64 native package (pkg install golang)" },
          rust: { version: "1.8x (Termux)", description: "Rust cargo & rustc toolchain.", deps: ["clang", "lld"], compat: "Android Termux aarch64 native package (pkg install rust)" },
          "proot-distro": { version: "4.x (Termux)", description: "Manage non-root Linux distributions (Ubuntu, Debian, Alpine) inside Termux.", deps: ["proot", "tar", "wget"], compat: "Android Termux non-root Linux container (cannot boot Windows/macOS; no kernel modules)" },
          tigervnc: { version: "1.14 (Termux)", description: "VNC server for lightweight GUI sessions inside Termux X11.", deps: ["xorg-xauth", "openssl"], compat: "Android Termux GUI via VNC Viewer client" },
          "termux-api": { version: "0.59+ (Termux)", description: "CLI bridges to Android hardware/API (battery, clipboard, toast, notification, wifi).", deps: ["termux-tools"], compat: "Requires com.termux.api companion APK + pkg install termux-api" },
          ffmpeg: { version: "7.x (Termux)", description: "Audio/video encoder, decoder, and converter.", deps: ["libx264", "openssl"], compat: "Android Termux native package (pkg install ffmpeg)" },
        };
        const qLower = query.toLowerCase();
        const exactSlug = (packageName || qLower.split(/\s+/)[0]).replace(/[^a-z0-9._-]/g, "");
        const matches = Object.entries(TERMUX_CATALOG)
          .filter(([k, v]) => k.includes(qLower) || v.description.toLowerCase().includes(qLower))
          .map(([k, v]) => ({
            name: k === "java" ? "openjdk-17" : k,
            version: v.version,
            description: v.description,
            license: "Open Source",
            homepage: `https://packages.termux.dev/`,
            dependencies: v.deps,
            installCommand: `pkg install ${k === "java" ? "openjdk-17" : k}`,
            runtimeCompatibility: v.compat,
          }));

        // Live official Termux packages repository check (github.com/termux/termux-packages build.sh)
        let liveSourceUsed = false;
        if (exactSlug && /^[a-z0-9][a-z0-9._-]{0,60}$/.test(exactSlug)) {
          try {
            const ghPkgUrl = `https://raw.githubusercontent.com/termux/termux-packages/master/packages/${encodeURIComponent(exactSlug)}/build.sh`;
            const liveResp = await fetch(ghPkgUrl, {
              headers: { "User-Agent": "DarkMaskAI-Termux/1.0" },
              signal: AbortSignal.timeout(4500),
            });
            if (liveResp.ok) {
              const buildSh = await liveResp.text();
              const verMatch = buildSh.match(/TERMUX_PKG_VERSION=(?:"([^"]+)"|'([^']+)'|([^\s\n]+))/);
              const descMatch = buildSh.match(/TERMUX_PKG_DESCRIPTION=(?:"([^"]+)"|'([^']+)'|([^\n]+))/);
              const licMatch = buildSh.match(/TERMUX_PKG_LICENSE=(?:"([^"]+)"|'([^']+)'|([^\n]+))/);
              const homeMatch = buildSh.match(/TERMUX_PKG_HOMEPAGE=(?:"([^"]+)"|'([^']+)'|([^\n]+))/);
              const depMatch = buildSh.match(/TERMUX_PKG_DEPENDS=(?:"([^"]+)"|'([^']+)'|([^\n]+))/);
              const ver = (verMatch?.[1] || verMatch?.[2] || verMatch?.[3] || "latest").trim();
              const desc = (descMatch?.[1] || descMatch?.[2] || descMatch?.[3] || `Official Termux package ${exactSlug}`).trim();
              const lic = (licMatch?.[1] || licMatch?.[2] || licMatch?.[3] || "Open Source").trim();
              const home = (homeMatch?.[1] || homeMatch?.[2] || homeMatch?.[3] || `https://github.com/termux/termux-packages/tree/master/packages/${exactSlug}`).trim();
              const depsRaw = (depMatch?.[1] || depMatch?.[2] || depMatch?.[3] || "").trim();
              const deps = depsRaw ? depsRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12) : [];
              const liveItem = {
                name: exactSlug,
                version: ver,
                description: desc,
                license: lic,
                homepage: home,
                dependencies: deps,
                installCommand: `pkg install ${exactSlug}`,
                runtimeCompatibility: `Official Termux repository (termux-packages aarch64/arm, v${ver})`,
              };
              const existingIdx = matches.findIndex((m) => m.name === exactSlug);
              if (existingIdx >= 0) matches[existingIdx] = liveItem;
              else matches.unshift(liveItem);
              liveSourceUsed = true;
            }
          } catch {
            /* graceful fallback to verified Termux catalog */
          }
        }

        return res.json({
          ok: true,
          manager: "pkg",
          trustedSource: liveSourceUsed ? "github.com/termux/termux-packages (official live)" : "packages.termux.dev (manifest catalog)",
          verified: matches.length > 0,
          items: matches,
        });
      }

      // GitHub trusted API search for repositories / tools
      const ghUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&per_page=5`;
      const resp = await fetch(ghUrl, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "DarkMaskAI-Termux/1.0" },
        signal: AbortSignal.timeout(9000),
      });
      if (!resp.ok) {
        return res.status(502).json({ error: `GitHub API returned HTTP ${resp.status}.` });
      }
      const ghData: any = await resp.json();
      const items = Array.isArray(ghData?.items)
        ? ghData.items.slice(0, 5).map((repo: any) => ({
            name: String(repo.full_name || repo.name || ""),
            version: `★ ${Number(repo.stargazers_count || 0).toLocaleString()}`,
            description: String(repo.description || ""),
            license: String(repo?.license?.spdx_id || "See repo"),
            homepage: String(repo.html_url || ""),
            dependencies: repo.language ? [String(repo.language)] : [],
            installCommand: `git clone ${repo.clone_url || ""}`,
            runtimeCompatibility: "Trusted GitHub repository (review license & ARM/Android compatibility before installing)",
          })).filter((i: any) => i.name)
        : [];
      return res.json({
        ok: true,
        manager: "github",
        trustedSource: "api.github.com",
        verified: true,
        items,
      });
    } catch (e: any) {
      logError(`TERMINAL_DISCOVER_ERROR: ${redactSecrets(String(e?.message || e))}`);
      res.status(502).json({ error: redactSecrets(String(e?.message || "Package lookup failed.")) });
    }
  });

  app.post("/api/terminal/explain-error", async (req, res) => {
    try {
      const command = String(req.body?.command || "").trim().slice(0, 800);
      const stderr = String(req.body?.stderr || "").trim().slice(0, 4000);
      if (!stderr) {
        return res.status(400).json({ error: "Error text is required." });
      }
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(401).json({ error: "Gemini API key is not configured on the preview server." });
      }
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `Command: ${command || "(unknown)"}\nError output:\n${stderr}\nWorkspace: ${String(req.body?.projectSummary || "").slice(0, 3000)}`,
        config: {
          systemInstruction: "You are DARK MASK AI Debugger inside the Termux terminal. Explain the root cause clearly in 2 short sentences and provide a concrete fix command when applicable.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              explanation: { type: Type.STRING, description: "Concise root-cause diagnosis." },
              fixCommand: { type: Type.STRING, description: "Optional safe shell command to fix the error, or empty string." },
              steps: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Short actionable steps." },
            },
            required: ["explanation", "fixCommand", "steps"],
          },
        },
      });
      const parsed = JSON.parse((response.text || "{}").trim());
      return res.json({ ok: true, ...parsed });
    } catch (e: any) {
      logError(`TERMINAL_EXPLAIN_ERROR: ${redactSecrets(String(e?.message || e))}`);
      res.status(502).json({ error: redactSecrets(String(e?.message || "Could not analyze terminal error.")) });
    }
  });

  const execFileAsync = promisify(execFile);

  interface TermuxBgJob {
    id: string;
    projectId: string;
    command: string;
    pid: number | null;
    status: "running" | "exited" | "killed";
    exitCode: number | null;
    stdout: string;
    stderr: string;
    startedAt: number;
    endedAt: number | null;
    proc: ChildProcess | null;
  }
  const termuxBgJobs = new Map<string, TermuxBgJob>();

  async function probeHostBinary(bin: string, args: string[]): Promise<{ available: boolean; version: string }> {
    try {
      const { stdout, stderr } = await execFileAsync(bin, args, { timeout: 2500 });
      const raw = (stdout || stderr || "").trim().split("\n")[0] || "installed";
      return { available: true, version: raw.slice(0, 80) };
    } catch (err: any) {
      if (err && err.code !== "ENOENT" && (err.stdout || err.stderr)) {
        const raw = String(err.stdout || err.stderr).trim().split("\n")[0] || "";
        if (raw) return { available: true, version: raw.slice(0, 80) };
      }
      return { available: false, version: "" };
    }
  }

  function resolveSafeSandboxPath(root: string, cwdRel: string, targetRel: string): string {
    const base = cwdRel ? path.resolve(root, cwdRel) : root;
    const candidate = targetRel.startsWith("/")
      ? path.resolve(root, targetRel.replace(/^\/+/, ""))
      : path.resolve(base, targetRel);
    const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
    if (candidate !== root && !candidate.startsWith(normalizedRoot)) {
      throw new Error(`Path escapes workspace sandbox: ${targetRel}`);
    }
    return candidate;
  }

  function isPrivateIpAddress(ip: string): boolean {
    const clean = ip.replace(/^::ffff:/i, "");
    if (net.isIPv4(clean)) {
      const parts = clean.split(".").map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
      const [a, b] = parts;
      if (a === 10 || a === 127 || a === 0) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a >= 224) return true;
      return false;
    }
    if (net.isIPv6(clean)) {
      const lower = clean.toLowerCase();
      return lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd");
    }
    return true;
  }

  async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error("Invalid URL format.");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Only HTTP/HTTPS download URLs are permitted.");
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
      throw new Error("Local or private network URLs are blocked.");
    }
    if (net.isIP(hostname) && isPrivateIpAddress(hostname)) {
      throw new Error("Private IP targets are blocked.");
    }
    const resolved = await dns.lookup(hostname, { all: true }).catch(() => []);
    if (!resolved.length || resolved.some((entry) => isPrivateIpAddress(entry.address))) {
      throw new Error("Target host resolves to a restricted network address.");
    }
    return parsed;
  }

  async function runZipViaPython(
    activeDir: string,
    sandboxRoot: string,
    rawCwd: string,
    cmdArgs: string[],
  ): Promise<{ ok: boolean; exitCode: number; stdout: string; stderr: string }> {
    const positionals: string[] = [];
    for (const arg of cmdArgs) {
      if (arg.startsWith("-")) continue;
      positionals.push(arg);
    }
    if (positionals.length < 2) {
      return {
        ok: false,
        exitCode: 12,
        stdout: "",
        stderr: "zip usage: zip [-r] <archive.zip> <file_or_dir...>",
      };
    }
    const archiveArg = positionals[0].endsWith(".zip") ? positionals[0] : `${positionals[0]}.zip`;
    const archiveAbs = resolveSafeSandboxPath(sandboxRoot, rawCwd, archiveArg);
    const targetAbsList = positionals.slice(1).map((t) => resolveSafeSandboxPath(sandboxRoot, rawCwd, t));
    for (const targetAbs of targetAbsList) {
      if (!fs.existsSync(targetAbs)) {
        return {
          ok: false,
          exitCode: 12,
          stdout: "",
          stderr: `zip error: Nothing to do! (${path.relative(activeDir, targetAbs)} not found)`,
        };
      }
    }
    const pyScript = [
      "import os, sys, zipfile",
      "archive_path = sys.argv[1]",
      "targets = sys.argv[2:]",
      "added = []",
      "with zipfile.ZipFile(archive_path, 'w', zipfile.ZIP_DEFLATED) as zf:",
      "    for t in targets:",
      "        if os.path.isdir(t):",
      "            base_dir = os.path.dirname(os.path.abspath(t))",
      "            for root, _, files in os.walk(t):",
      "                for fn in files:",
      "                    fp = os.path.join(root, fn)",
      "                    arc = os.path.relpath(fp, os.getcwd())",
      "                    zf.write(fp, arc)",
      "                    added.append(arc)",
      "        else:",
      "            arc = os.path.relpath(t, os.getcwd())",
      "            zf.write(t, arc)",
      "            added.append(arc)",
      "for item in added:",
      "    print(f'  adding: {item} (deflated)')",
    ].join("\n");
    try {
      const { stdout, stderr } = await execFileAsync("python3", ["-c", pyScript, archiveAbs, ...targetAbsList], {
        cwd: activeDir,
        timeout: 25_000,
        maxBuffer: 512 * 1024,
      });
      return {
        ok: true,
        exitCode: 0,
        stdout: String(stdout || ""),
        stderr: String(stderr || ""),
      };
    } catch (err: any) {
      return {
        ok: false,
        exitCode: typeof err?.code === "number" ? err.code : 1,
        stdout: String(err?.stdout || ""),
        stderr: String(err?.stderr || err?.message || "zip creation failed."),
      };
    }
  }

  function isLikelyTextBuffer(buf: Buffer): boolean {
    const sampleLen = Math.min(buf.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
      if (buf[i] === 0) return false;
    }
    return true;
  }

  function snapshotSandboxFiles(sandboxRoot: string): Map<string, { mtimeMs: number; size: number }> {
    const out = new Map<string, { mtimeMs: number; size: number }>();
    const walk = (dir: string, depth: number) => {
      if (depth > 8 || out.size >= 500) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (out.size >= 500) break;
        if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "__pycache__") continue;
        const abs = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          walk(abs, depth + 1);
        } else if (entry.isFile()) {
          try {
            const st = fs.statSync(abs);
            const rel = path.relative(sandboxRoot, abs).replace(/\\/g, "/");
            out.set(rel, { mtimeMs: st.mtimeMs, size: st.size });
          } catch {
            /* ignore */
          }
        }
      }
    };
    walk(sandboxRoot, 0);
    return out;
  }

  function collectSandboxDiff(
    sandboxRoot: string,
    beforeSnapshot: Map<string, { mtimeMs: number; size: number }>,
  ): { updatedFiles: Array<{ path: string; content: string }>; deletedPaths: string[] } {
    const afterSnapshot = snapshotSandboxFiles(sandboxRoot);
    const updatedFiles: Array<{ path: string; content: string }> = [];
    const deletedPaths: string[] = [];
    for (const [rel, meta] of afterSnapshot.entries()) {
      const prev = beforeSnapshot.get(rel);
      if (!prev || prev.mtimeMs !== meta.mtimeMs || prev.size !== meta.size) {
        if (meta.size <= 256 * 1024) {
          const buf = fs.readFileSync(path.join(sandboxRoot, rel));
          if (isLikelyTextBuffer(buf)) {
            updatedFiles.push({ path: rel, content: buf.toString("utf-8") });
          }
        }
      }
    }
    for (const rel of beforeSnapshot.keys()) {
      if (!afterSnapshot.has(rel)) {
        deletedPaths.push(rel);
      }
    }
    return { updatedFiles, deletedPaths };
  }

  function parseTermuxCommand(rawCommandInput: string) {
    const runInBackground = /\s+&\s*$/.test(rawCommandInput);
    const rawCommand = rawCommandInput.replace(/\s+&\s*$/, "").trim();
    const tokens = rawCommand.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
    const args = tokens.map((t) =>
      (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))
        ? t.slice(1, -1)
        : t,
    );
    const binRaw = (args[0] || "").trim();
    const cmd = binRaw.toLowerCase();
    const cmdArgs = args.slice(1);
    return { runInBackground, rawCommand, binRaw, cmd, cmdArgs };
  }

  const ALLOWED_HOST_BINS = new Map<string, string>([
    ["python", "python3"],
    ["python3", "python3"],
    ["pip", "pip3"],
    ["pip3", "pip3"],
    ["node", "node"],
    ["npm", "npm"],
    ["git", "git"],
    ["gcc", "gcc"],
    ["g++", "g++"],
    ["php", "php"],
    ["javac", "javac"],
    ["java", "java"],
    ["sqlite3", "sqlite3"],
    ["curl", "curl"],
    ["wget", "wget"],
    ["unzip", "unzip"],
    ["zip", "zip"],
    ["tar", "tar"],
    ["bash", "bash"],
    ["sh", "sh"],
    ["ssh", "ssh"],
    ["uname", "uname"],
    ["whoami", "whoami"],
    ["which", "which"],
    ["pwd", "pwd"],
    ["ls", "ls"],
    ["cat", "cat"],
    ["head", "head"],
    ["tail", "tail"],
    ["wc", "wc"],
    ["sort", "sort"],
    ["echo", "echo"],
    ["cp", "cp"],
    ["chmod", "chmod"],
    ["mkdir", "mkdir"],
    ["touch", "touch"],
    ["mv", "mv"],
    ["rm", "rm"],
    ["grep", "grep"],
    ["find", "find"],
    ["stat", "stat"],
    ["du", "du"],
    ["df", "df"],
    ["id", "id"],
    ["date", "date"],
    ["printenv", "printenv"],
  ]);

  const LONG_TIMEOUT_CMDS = new Set(["npm", "pip", "pip3", "curl", "wget", "git"]);

  function ensureSandboxWorkspaceSynced(reqBody: any) {
    const rawProjectId = String(reqBody?.projectId || "default").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "default";
    const rawCwd = String(reqBody?.cwd || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    const sandboxRoot = path.resolve(os.tmpdir(), "darkmask-termux-work", rawProjectId);
    fs.mkdirSync(sandboxRoot, { recursive: true });

    const filesInput = Array.isArray(reqBody?.files) ? reqBody.files.slice(0, 200) : [];
    for (const item of filesInput) {
      const rel = String(item?.path || "").replace(/\\/g, "/").replace(/^\/+/, "");
      if (!rel || rel.includes("..") || path.isAbsolute(rel)) continue;
      const abs = resolveSafeSandboxPath(sandboxRoot, "", rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (!fs.existsSync(abs) || fs.readFileSync(abs, "utf-8") !== String(item?.content ?? "")) {
        fs.writeFileSync(abs, String(item?.content ?? ""), "utf-8");
      }
    }

    const activeDir = resolveSafeSandboxPath(sandboxRoot, "", rawCwd || ".");
    if (!fs.existsSync(activeDir)) {
      fs.mkdirSync(activeDir, { recursive: true });
    }
    return { rawProjectId, rawCwd, sandboxRoot, activeDir };
  }

  async function validateTermuxSecurity(
    cmd: string,
    cmdArgs: string[],
    sandboxRoot: string,
    rawCwd: string,
  ): Promise<string | null> {
    if (cmd === "rm" && cmdArgs.some((a) => a === "/" || a === "/*" || a.includes(".."))) {
      return "Blocked unsafe rm target outside project workspace.";
    }
    if ((cmd === "bash" || cmd === "sh") && (cmdArgs.includes("-c") || cmdArgs.includes("-lc"))) {
      return "Pass a workspace script file path (e.g. bash setup.sh) rather than inline -c.";
    }
    if (cmd === "curl" || cmd === "wget") {
      for (const a of cmdArgs) {
        if (/^https?:\/\//i.test(a)) {
          await validatePublicHttpUrl(a);
        }
      }
    }
    for (const a of cmdArgs) {
      if (!a.startsWith("-") && !/^https?:\/\//i.test(a) && (a.includes("..") || a.startsWith("/"))) {
        resolveSafeSandboxPath(sandboxRoot, rawCwd, a);
      }
    }
    return null;
  }

  function ensurePackageJsonForNpmInstall(activeDir: string, cmd: string, cmdArgs: string[], projectNameSeed: string) {
    if (cmd !== "npm") return;
    const sub = (cmdArgs[0] || "").toLowerCase();
    if (sub !== "install" && sub !== "i" && sub !== "add") return;
    const pkgPath = path.join(activeDir, "package.json");
    if (!fs.existsSync(pkgPath)) {
      fs.writeFileSync(
        pkgPath,
        JSON.stringify(
          {
            name: projectNameSeed || "workspace-app",
            version: "1.0.0",
            private: true,
            dependencies: {},
          },
          null,
          2,
        ) + "\n",
        "utf-8",
      );
    }
  }

  app.get("/api/termux/env", async (_req, res) => {
    try {
      const [
        nodeInfo,
        npmInfo,
        pythonDirectInfo,
        python3Info,
        pipInfo,
        gitInfo,
        gccInfo,
        phpInfo,
        javaInfo,
        sqliteInfo,
        curlInfo,
        wgetInfo,
        unzipInfo,
        zipInfo,
        tarInfo,
        bashInfo,
        sshInfo,
        pkgInfo,
        aptInfo,
      ] = await Promise.all([
        probeHostBinary("node", ["-v"]),
        probeHostBinary("npm", ["-v"]),
        probeHostBinary("python", ["--version"]),
        probeHostBinary("python3", ["--version"]),
        probeHostBinary("pip3", ["--version"]),
        probeHostBinary("git", ["--version"]),
        probeHostBinary("gcc", ["--version"]),
        probeHostBinary("php", ["-v"]),
        probeHostBinary("javac", ["-version"]),
        probeHostBinary("sqlite3", ["--version"]),
        probeHostBinary("curl", ["--version"]),
        probeHostBinary("wget", ["--version"]),
        probeHostBinary("unzip", ["-v"]),
        probeHostBinary("zip", ["-v"]),
        probeHostBinary("tar", ["--version"]),
        probeHostBinary("bash", ["--version"]),
        probeHostBinary("ssh", ["-V"]),
        probeHostBinary("pkg", ["--version"]),
        probeHostBinary("apt", ["--version"]),
      ]);
      const resolvedPython = pythonDirectInfo.available
        ? pythonDirectInfo
        : python3Info.available
          ? { available: true, version: `${python3Info.version} (via python3)` }
          : pythonDirectInfo;
      const resolvedZip = zipInfo.available
        ? zipInfo
        : python3Info.available
          ? { available: true, version: "python3-zipfile fallback" }
          : zipInfo;
      const onTermuxHost = fs.existsSync("/data/data/com.termux/files/usr/bin/pkg");
      res.json({
        ok: true,
        platform: process.platform,
        arch: process.arch,
        hostMode: onTermuxHost ? "termux-host" : "server-sandbox",
        tools: {
          node: nodeInfo,
          npm: npmInfo,
          python: resolvedPython,
          python3: python3Info,
          pip3: pipInfo,
          git: gitInfo,
          gcc: gccInfo,
          php: phpInfo,
          javac: javaInfo,
          sqlite3: sqliteInfo,
          curl: curlInfo,
          wget: wgetInfo,
          unzip: unzipInfo,
          zip: resolvedZip,
          tar: tarInfo,
          bash: bashInfo,
          ssh: sshInfo,
          pkg: pkgInfo,
          apt: aptInfo,
        },
      });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message || "Failed to inspect host environment." });
    }
  });

  app.get("/api/termux/jobs", (req, res) => {
    const projectId = String(req.query.projectId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    const list = Array.from(termuxBgJobs.values())
      .filter((j) => !projectId || j.projectId === projectId)
      .slice(-20)
      .map((j) => ({
        id: j.id,
        projectId: j.projectId,
        command: j.command,
        pid: j.pid,
        status: j.status,
        exitCode: j.exitCode,
        stdout: j.stdout.slice(-8000),
        stderr: j.stderr.slice(-4000),
        startedAt: j.startedAt,
        endedAt: j.endedAt,
      }));
    res.json({ ok: true, jobs: list });
  });

  app.post("/api/termux/jobs/:jobId/kill", (req, res) => {
    const job = termuxBgJobs.get(req.params.jobId);
    if (!job) {
      return res.status(404).json({ ok: false, error: "Background job not found." });
    }
    if (job.proc && job.status === "running") {
      try {
        job.proc.kill("SIGTERM");
        job.status = "killed";
        job.endedAt = Date.now();
      } catch {
        /* ignore */
      }
    }
    return res.json({ ok: true, id: job.id, status: job.status });
  });

  app.post("/api/termux/download", async (req, res) => {
    try {
      const rawUrl = String(req.body?.url || "").trim();
      const rawProjectId = String(req.body?.projectId || "default").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "default";
      const rawCwd = String(req.body?.cwd || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      if (!rawUrl) {
        return res.status(400).json({ ok: false, error: "Download URL is required." });
      }
      const parsedUrl = await validatePublicHttpUrl(rawUrl);
      const sandboxRoot = path.resolve(os.tmpdir(), "darkmask-termux-work", rawProjectId);
      fs.mkdirSync(sandboxRoot, { recursive: true });

      const urlFileName = path.basename(parsedUrl.pathname || "") || "downloaded-file.bin";
      const rawDest = String(req.body?.destPath || urlFileName).trim().replace(/^\/+/, "");
      const destAbs = resolveSafeSandboxPath(sandboxRoot, rawCwd, rawDest);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });

      const resp = await fetch(parsedUrl.toString(), {
        headers: { "User-Agent": "DarkMaskAI-TermuxDownloader/1.0" },
        signal: AbortSignal.timeout(30_000),
        redirect: "manual",
      });
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get("location") || "";
        return res.status(400).json({ ok: false, httpStatus: resp.status, error: `Redirect to ${location || "external URL"} blocked; provide the direct HTTPS file URL.` });
      }
      if (!resp.ok) {
        return res.status(resp.status).json({
          ok: false,
          httpStatus: resp.status,
          error: `Remote server returned HTTP ${resp.status} ${resp.statusText || ""}`.trim(),
        });
      }

      const maxBytes = 15 * 1024 * 1024;
      const contentLengthHeader = Number(resp.headers.get("content-length") || 0);
      if (contentLengthHeader > maxBytes) {
        return res.status(413).json({ ok: false, error: "File exceeds 15 MB download limit." });
      }

      let buf: Buffer;
      if (resp.body && typeof resp.body.getReader === "function") {
        const reader = resp.body.getReader();
        const chunks: Buffer[] = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBytes) {
              try {
                await reader.cancel();
              } catch {
                /* ignore */
              }
              return res.status(413).json({ ok: false, error: "File exceeds 15 MB download limit." });
            }
            chunks.push(Buffer.from(value));
          }
        }
        buf = Buffer.concat(chunks, total);
      } else {
        const arrBuf = await resp.arrayBuffer();
        if (arrBuf.byteLength > maxBytes) {
          return res.status(413).json({ ok: false, error: "File exceeds 15 MB download limit." });
        }
        buf = Buffer.from(arrBuf);
      }
      fs.writeFileSync(destAbs, buf);

      const relSaved = path.relative(sandboxRoot, destAbs).replace(/\\/g, "/");
      const contentType = resp.headers.get("content-type") || "application/octet-stream";
      const updatedFiles: Array<{ path: string; content: string }> = [];
      if (buf.length <= 512 * 1024 && isLikelyTextBuffer(buf)) {
        updatedFiles.push({ path: relSaved, content: buf.toString("utf-8") });
      }

      return res.json({
        ok: true,
        httpStatus: resp.status,
        savedPath: relSaved,
        bytesDownloaded: buf.length,
        contentLength: contentLengthHeader || buf.length,
        contentType,
        updatedFiles,
      });
    } catch (e: any) {
      logError(`TERMUX_DOWNLOAD_ERROR: ${redactSecrets(String(e?.message || e))}`);
      return res.status(400).json({ ok: false, error: redactSecrets(String(e?.message || "Download failed.")) });
    }
  });

  app.post("/api/termux/exec-stream", async (req, res) => {
    const startedAt = Date.now();
    const sendNdjson = (payload: Record<string, any>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };
    try {
      const rawCommandInput = String(req.body?.command || "").trim().slice(0, 2000);
      if (!rawCommandInput) {
        return res.status(400).json({ ok: false, error: "Command is required." });
      }
      const { runInBackground, rawCommand, binRaw, cmd, cmdArgs } = parseTermuxCommand(rawCommandInput);
      const { rawProjectId, rawCwd, sandboxRoot, activeDir } = ensureSandboxWorkspaceSynced(req.body);
      const beforeSnapshot = snapshotSandboxFiles(sandboxRoot);

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Accel-Buffering", "no");

      if (cmd === "cd") {
        const dest = cmdArgs[0] || "";
        const targetDir = dest ? resolveSafeSandboxPath(sandboxRoot, rawCwd, dest) : sandboxRoot;
        if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
          sendNdjson({ type: "stderr", chunk: `cd: ${dest}: No such directory` });
          sendNdjson({ type: "done", ok: false, exitCode: 1, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
          return res.end();
        }
        const nextRel = path.relative(sandboxRoot, targetDir).replace(/\\/g, "/");
        sendNdjson({ type: "done", ok: true, exitCode: 0, durationMs: Date.now() - startedAt, cwd: nextRel === "." ? "" : nextRel, hostExecuted: true });
        return res.end();
      }

      if (cmd === "pwd") {
        const displayCwd = rawCwd ? `~/${rawCwd}` : "~";
        sendNdjson({ type: "stdout", chunk: `${displayCwd} (${activeDir})\n` });
        sendNdjson({ type: "done", ok: true, exitCode: 0, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
        return res.end();
      }

      if (cmd === "jobs") {
        const running = Array.from(termuxBgJobs.values()).filter((j) => j.projectId === rawProjectId);
        const lines = running.length
          ? running.map((j) => `[${j.id}] pid=${j.pid ?? "-"} status=${j.status} cmd="${j.command}"`)
          : ["No background jobs running."];
        sendNdjson({ type: "stdout", chunk: `${lines.join("\n")}\n` });
        sendNdjson({ type: "done", ok: true, exitCode: 0, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
        return res.end();
      }

      if (cmd === "kill") {
        const jobId = cmdArgs[0] || "";
        const job = termuxBgJobs.get(jobId);
        if (!job || job.projectId !== rawProjectId) {
          sendNdjson({ type: "stderr", chunk: `kill: job "${jobId}" not found.\n` });
          sendNdjson({ type: "done", ok: false, exitCode: 1, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
          return res.end();
        }
        if (job.proc && job.status === "running") {
          job.proc.kill("SIGTERM");
          job.status = "killed";
          job.endedAt = Date.now();
        }
        sendNdjson({ type: "stdout", chunk: `Stopped background job ${jobId}\n` });
        sendNdjson({ type: "done", ok: true, exitCode: 0, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
        return res.end();
      }

      const resolvedBin = ALLOWED_HOST_BINS.get(cmd);
      if (!resolvedBin) {
        sendNdjson({ type: "stderr", chunk: `Command "${binRaw}" is not permitted in the host TERMUX sandbox.` });
        sendNdjson({ type: "done", ok: false, exitCode: 126, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
        return res.end();
      }

      const securityError = await validateTermuxSecurity(cmd, cmdArgs, sandboxRoot, rawCwd);
      if (securityError) {
        sendNdjson({ type: "stderr", chunk: securityError });
        sendNdjson({ type: "done", ok: false, exitCode: 126, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
        return res.end();
      }

      ensurePackageJsonForNpmInstall(activeDir, cmd, cmdArgs, rawProjectId);

      const finalArgs =
        cmd === "ssh" && !cmdArgs.some((a) => a === "-V")
          ? ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", ...cmdArgs]
          : cmdArgs;

      sendNdjson({ type: "start", command: rawCommand, cwd: rawCwd });

      if (runInBackground) {
        const jobId = `bg_${Date.now().toString(36).slice(-5)}`;
        const child = spawn(resolvedBin, finalArgs, {
          cwd: activeDir,
          shell: false,
          env: { ...process.env, HOME: sandboxRoot, TERMUX_WORKSPACE: sandboxRoot },
        });
        const job: TermuxBgJob = {
          id: jobId,
          projectId: rawProjectId,
          command: rawCommand,
          pid: child.pid ?? null,
          status: "running",
          exitCode: null,
          stdout: "",
          stderr: "",
          startedAt: Date.now(),
          endedAt: null,
          proc: child,
        };
        termuxBgJobs.set(jobId, job);
        child.stdout.on("data", (chunk) => {
          job.stdout = (job.stdout + chunk.toString("utf-8")).slice(-16000);
        });
        child.stderr.on("data", (chunk) => {
          job.stderr = (job.stderr + chunk.toString("utf-8")).slice(-8000);
        });
        child.on("close", (code) => {
          if (job.status === "running") job.status = "exited";
          job.exitCode = code ?? 0;
          job.endedAt = Date.now();
          job.proc = null;
        });
        child.on("error", (err) => {
          job.stderr = (job.stderr + `\n${err.message}`).slice(-8000);
          job.status = "exited";
          job.exitCode = 1;
          job.endedAt = Date.now();
          job.proc = null;
        });
        sendNdjson({
          type: "stdout",
          chunk: `[${jobId}] Started in background (pid=${child.pid ?? "?"}). Use "jobs" to inspect or "kill ${jobId}" to stop.\n`,
        });
        sendNdjson({
          type: "done",
          ok: true,
          exitCode: 0,
          background: true,
          jobId,
          pid: child.pid ?? null,
          durationMs: Date.now() - startedAt,
          cwd: rawCwd,
          hostExecuted: true,
        });
        return res.end();
      }

      const timeoutMs = LONG_TIMEOUT_CMDS.has(cmd) ? 120_000 : 25_000;
      const child = spawn(resolvedBin, finalArgs, {
        cwd: activeDir,
        shell: false,
        env: { ...process.env, HOME: sandboxRoot, TERMUX_WORKSPACE: sandboxRoot },
      });
      let finished = false;
      let totalOutput = 0;
      const maxOutput = 512 * 1024;
      const timer = setTimeout(() => {
        if (!finished) {
          finished = true;
          try {
            child.kill("SIGKILL");
          } catch {
            /* ignore */
          }
          sendNdjson({ type: "stderr", chunk: `\nCommand timed out after ${Math.round(timeoutMs / 1000)}s.` });
          sendNdjson({ type: "done", ok: false, exitCode: 124, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
          res.end();
        }
      }, timeoutMs);

      const handleReqClose = () => {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          try {
            child.kill("SIGTERM");
          } catch {
            /* ignore */
          }
        }
      };
      req.on("close", handleReqClose);

      child.stdout.on("data", (chunk: Buffer) => {
        if (finished || totalOutput >= maxOutput) return;
        const text = chunk.toString("utf-8");
        totalOutput += text.length;
        sendNdjson({ type: "stdout", chunk: text });
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (finished || totalOutput >= maxOutput) return;
        const text = chunk.toString("utf-8");
        totalOutput += text.length;
        sendNdjson({ type: "stderr", chunk: text });
      });
      child.on("error", async (err: any) => {
        if (finished) return;
        clearTimeout(timer);
        req.off("close", handleReqClose);
        if (err?.code === "ENOENT" && cmd === "zip") {
          const pyZip = await runZipViaPython(activeDir, sandboxRoot, rawCwd, cmdArgs);
          if (pyZip.stdout) sendNdjson({ type: "stdout", chunk: pyZip.stdout });
          if (pyZip.stderr) sendNdjson({ type: "stderr", chunk: pyZip.stderr });
          const diff = collectSandboxDiff(sandboxRoot, beforeSnapshot);
          finished = true;
          sendNdjson({
            type: "done",
            ok: pyZip.ok,
            exitCode: pyZip.exitCode,
            durationMs: Date.now() - startedAt,
            cwd: rawCwd,
            hostExecuted: true,
            updatedFiles: diff.updatedFiles,
            deletedPaths: diff.deletedPaths,
          });
          return res.end();
        }
        finished = true;
        if (err?.code === "ENOENT") {
          const pkgHint = resolvedBin === "php" ? "php" : resolvedBin === "javac" || resolvedBin === "java" ? "openjdk-17" : resolvedBin;
          sendNdjson({
            type: "stderr",
            chunk: `${binRaw}: binary not installed on this server host. Inside Android Termux run: pkg install ${pkgHint}`,
          });
          sendNdjson({ type: "done", ok: false, exitCode: 127, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
        } else {
          sendNdjson({ type: "stderr", chunk: String(err?.message || "Command failed.") });
          sendNdjson({ type: "done", ok: false, exitCode: 1, durationMs: Date.now() - startedAt, cwd: rawCwd, hostExecuted: true });
        }
        return res.end();
      });
      child.on("close", (code) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        req.off("close", handleReqClose);
        const exitCode = typeof code === "number" ? code : 0;
        const diff = collectSandboxDiff(sandboxRoot, beforeSnapshot);
        sendNdjson({
          type: "done",
          ok: exitCode === 0,
          exitCode,
          durationMs: Date.now() - startedAt,
          cwd: rawCwd,
          hostExecuted: true,
          updatedFiles: diff.updatedFiles,
          deletedPaths: diff.deletedPaths,
        });
        res.end();
      });
    } catch (e: any) {
      logError(`TERMUX_EXEC_STREAM_ERROR: ${redactSecrets(String(e?.message || e))}`);
      sendNdjson({ type: "stderr", chunk: String(e?.message || "Invalid TERMUX execution request.") });
      sendNdjson({ type: "done", ok: false, exitCode: 1, durationMs: Date.now() - startedAt });
      res.end();
    }
  });

  app.post("/api/termux/exec", async (req, res) => {
    const startedAt = Date.now();
    try {
      const rawCommandInput = String(req.body?.command || "").trim().slice(0, 2000);
      if (!rawCommandInput) {
        return res.status(400).json({ ok: false, error: "Command is required." });
      }
      const { runInBackground, rawCommand, binRaw, cmd, cmdArgs } = parseTermuxCommand(rawCommandInput);
      const { rawProjectId, rawCwd, sandboxRoot, activeDir } = ensureSandboxWorkspaceSynced(req.body);
      const beforeSnapshot = snapshotSandboxFiles(sandboxRoot);

      if (cmd === "cd") {
        const dest = cmdArgs[0] || "";
        const targetDir = dest ? resolveSafeSandboxPath(sandboxRoot, rawCwd, dest) : sandboxRoot;
        if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
          return res.json({ ok: false, exitCode: 1, durationMs: Date.now() - startedAt, stdout: "", stderr: `cd: ${dest}: No such directory`, cwd: rawCwd, hostExecuted: true });
        }
        const nextRel = path.relative(sandboxRoot, targetDir).replace(/\\/g, "/");
        return res.json({ ok: true, exitCode: 0, durationMs: Date.now() - startedAt, stdout: "", stderr: "", cwd: nextRel === "." ? "" : nextRel, hostExecuted: true });
      }

      if (cmd === "pwd") {
        const displayCwd = rawCwd ? `~/${rawCwd}` : "~";
        return res.json({ ok: true, exitCode: 0, durationMs: Date.now() - startedAt, stdout: `${displayCwd} (${activeDir})\n`, stderr: "", cwd: rawCwd, hostExecuted: true });
      }

      if (cmd === "jobs") {
        const running = Array.from(termuxBgJobs.values()).filter((j) => j.projectId === rawProjectId);
        const lines = running.length
          ? running.map((j) => `[${j.id}] pid=${j.pid ?? "-"} status=${j.status} cmd="${j.command}"`)
          : ["No background jobs running."];
        return res.json({ ok: true, exitCode: 0, durationMs: Date.now() - startedAt, stdout: `${lines.join("\n")}\n`, stderr: "", cwd: rawCwd, hostExecuted: true });
      }

      if (cmd === "kill") {
        const jobId = cmdArgs[0] || "";
        const job = termuxBgJobs.get(jobId);
        if (!job || job.projectId !== rawProjectId) {
          return res.json({ ok: false, exitCode: 1, durationMs: Date.now() - startedAt, stdout: "", stderr: `kill: job "${jobId}" not found.`, cwd: rawCwd, hostExecuted: true });
        }
        if (job.proc && job.status === "running") {
          job.proc.kill("SIGTERM");
          job.status = "killed";
          job.endedAt = Date.now();
        }
        return res.json({ ok: true, exitCode: 0, durationMs: Date.now() - startedAt, stdout: `Stopped background job ${jobId}\n`, stderr: "", cwd: rawCwd, hostExecuted: true });
      }

      const resolvedBin = ALLOWED_HOST_BINS.get(cmd);
      if (!resolvedBin) {
        return res.status(400).json({
          ok: false,
          exitCode: 126,
          durationMs: Date.now() - startedAt,
          stdout: "",
          stderr: `Command "${binRaw}" is not permitted in the host TERMUX sandbox.`,
          cwd: rawCwd,
        });
      }

      const securityError = await validateTermuxSecurity(cmd, cmdArgs, sandboxRoot, rawCwd);
      if (securityError) {
        return res.status(400).json({ ok: false, exitCode: 126, durationMs: Date.now() - startedAt, stdout: "", stderr: securityError, cwd: rawCwd });
      }

      ensurePackageJsonForNpmInstall(activeDir, cmd, cmdArgs, rawProjectId);

      const finalArgs =
        cmd === "ssh" && !cmdArgs.some((a) => a === "-V")
          ? ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", ...cmdArgs]
          : cmdArgs;

      if (runInBackground) {
        const jobId = `bg_${Date.now().toString(36).slice(-5)}`;
        const child = spawn(resolvedBin, finalArgs, {
          cwd: activeDir,
          shell: false,
          env: {
            ...process.env,
            HOME: sandboxRoot,
            TERMUX_WORKSPACE: sandboxRoot,
          },
        });
        const job: TermuxBgJob = {
          id: jobId,
          projectId: rawProjectId,
          command: rawCommand,
          pid: child.pid ?? null,
          status: "running",
          exitCode: null,
          stdout: "",
          stderr: "",
          startedAt: Date.now(),
          endedAt: null,
          proc: child,
        };
        termuxBgJobs.set(jobId, job);
        child.stdout.on("data", (chunk) => {
          job.stdout = (job.stdout + chunk.toString("utf-8")).slice(-16000);
        });
        child.stderr.on("data", (chunk) => {
          job.stderr = (job.stderr + chunk.toString("utf-8")).slice(-8000);
        });
        child.on("close", (code) => {
          if (job.status === "running") job.status = "exited";
          job.exitCode = code ?? 0;
          job.endedAt = Date.now();
          job.proc = null;
        });
        child.on("error", (err) => {
          job.stderr = (job.stderr + `\n${err.message}`).slice(-8000);
          job.status = "exited";
          job.exitCode = 1;
          job.endedAt = Date.now();
          job.proc = null;
        });
        return res.json({
          ok: true,
          exitCode: 0,
          durationMs: Date.now() - startedAt,
          background: true,
          jobId,
          pid: child.pid ?? null,
          stdout: `[${jobId}] Started in background (pid=${child.pid ?? "?"}). Use "jobs" to inspect or "kill ${jobId}" to stop.\n`,
          stderr: "",
          cwd: rawCwd,
          hostExecuted: true,
        });
      }

      try {
        const timeoutMs = LONG_TIMEOUT_CMDS.has(cmd) ? 120_000 : 25_000;
        const { stdout, stderr } = await execFileAsync(resolvedBin, finalArgs, {
          cwd: activeDir,
          timeout: timeoutMs,
          maxBuffer: 512 * 1024,
          env: {
            ...process.env,
            HOME: sandboxRoot,
            TERMUX_WORKSPACE: sandboxRoot,
          },
        });
        const diff = collectSandboxDiff(sandboxRoot, beforeSnapshot);
        return res.json({
          ok: true,
          exitCode: 0,
          durationMs: Date.now() - startedAt,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          cwd: rawCwd,
          hostExecuted: true,
          updatedFiles: diff.updatedFiles,
          deletedPaths: diff.deletedPaths,
        });
      } catch (execErr: any) {
        if (execErr?.code === "ENOENT" && cmd === "zip") {
          const pyZip = await runZipViaPython(activeDir, sandboxRoot, rawCwd, cmdArgs);
          const diff = collectSandboxDiff(sandboxRoot, beforeSnapshot);
          return res.json({
            ok: pyZip.ok,
            exitCode: pyZip.exitCode,
            durationMs: Date.now() - startedAt,
            stdout: pyZip.stdout,
            stderr: pyZip.stderr,
            cwd: rawCwd,
            hostExecuted: true,
            updatedFiles: diff.updatedFiles,
            deletedPaths: diff.deletedPaths,
          });
        }
        if (execErr?.code === "ENOENT") {
          const pkgHint = resolvedBin === "php" ? "php" : resolvedBin === "javac" || resolvedBin === "java" ? "openjdk-17" : resolvedBin;
          return res.json({
            ok: false,
            exitCode: 127,
            durationMs: Date.now() - startedAt,
            stdout: "",
            stderr: `${binRaw}: binary not installed on this server host. Inside Android Termux run: pkg install ${pkgHint}`,
            cwd: rawCwd,
            hostExecuted: true,
          });
        }
        return res.json({
          ok: false,
          exitCode: typeof execErr?.code === "number" ? execErr.code : 1,
          durationMs: Date.now() - startedAt,
          stdout: String(execErr?.stdout || ""),
          stderr: String(execErr?.stderr || execErr?.message || "Command failed."),
          cwd: rawCwd,
          hostExecuted: true,
        });
      }
    } catch (e: any) {
      logError(`TERMUX_EXEC_ERROR: ${redactSecrets(String(e?.message || e))}`);
      res.status(400).json({ ok: false, exitCode: 1, durationMs: Date.now() - startedAt, stdout: "", stderr: String(e?.message || "Invalid TERMUX execution request.") });
    }
  });

  // The renderer never receives the worker's session token or contacts it directly.
  app.get("/api/agent-health", async (_req, res) => {
    try {
      const health = await desktopAgent.health(AbortSignal.timeout(3000));
      res.json(health ? { online: true, tool_count: health.tool_count } : { online: false });
    } catch {
      res.json({ online: false });
    }
  });

  // -------------------------------------------------------------------------
  // Screen Vision HTTP API
  // -------------------------------------------------------------------------
  // POST /api/screen-vision  -> capture the user's desktop and return a JPEG.
  // The endpoint is stateless from the caller's perspective; if a live
  // WebSocket session is active, the captured frame is also pushed into the
  // Gemini Live multimodal stream so the model can describe it.
  // -------------------------------------------------------------------------
  app.post("/api/screen-vision", async (req, res) => {
    try {
      const maxDim = Math.max(320, Math.min(1920, Number(req.body?.max_dim) || 1024));
      const keepFile = Boolean(req.body?.keep_file);

      // Use the most recent live pipeline if available so the captured frame
      // also reaches the multimodal model. Falls back to a direct agent call.
      const livePipeline = pickLatestScreenVisionPipeline();
      let frame: ScreenVisionFrame | null = null;
      if (livePipeline) {
        frame = await livePipeline.captureAndInject("manual", maxDim);
      }
      if (!frame) {
        const agentResult = await callDesktopAgent("viewScreen", { max_dim: maxDim, keep_file: keepFile });
        if (!agentResult.ok || !agentResult.result) {
          // Try takeScreenshot as a last-resort fallback.
          const fallback = await callDesktopAgent("takeScreenshot", { include_image: true, max_dim: maxDim });
          if (!fallback.ok || !fallback.result) {
            return res.status(503).json({
              error: agentResult.error || fallback.error || "Screen capture failed.",
            });
          }
          const payload = fallback.result as Record<string, unknown>;
          const image = typeof payload.image_base64 === "string" ? payload.image_base64 : "";
          if (!image) {
            return res.status(503).json({ error: "Capture returned no image." });
          }
          return res.json({
            ok: true,
            width: Number(payload.width) || 0,
            height: Number(payload.height) || 0,
            active_window: typeof payload.active_window === "string" ? payload.active_window : null,
            image_base64: image,
            image_mime: typeof payload.image_mime === "string" ? payload.image_mime : "image/jpeg",
            source: "takeScreenshot",
          });
        }
        const payload = agentResult.result as Record<string, unknown>;
        const image = typeof payload.image_base64 === "string" ? payload.image_base64 : "";
        if (!image) {
          return res.status(503).json({ error: "Capture returned no image." });
        }
        frame = {
          ok: true,
          imageBase64: image,
          mimeType: typeof payload.image_mime === "string" ? payload.image_mime : "image/jpeg",
          width: Number(payload.width) || 0,
          height: Number(payload.height) || 0,
          activeWindow: typeof payload.active_window === "string" ? payload.active_window : null,
          source: "viewScreen",
          capturedAt: Date.now(),
        };
      }

      res.json({
        ok: true,
        width: frame.width,
        height: frame.height,
        active_window: frame.activeWindow || null,
        image_base64: frame.imageBase64,
        image_mime: frame.mimeType,
        source: frame.source,
      });
    } catch (err: any) {
      console.error("[ScreenVision] HTTP API error:", err);
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  /**
   * Pick the most recently-registered screen-vision pipeline. The map keeps
   * insertion order, so the last entry is the freshest live connection.
   */
  function pickLatestScreenVisionPipeline(): ScreenVisionPipeline | null {
    let latest: ScreenVisionPipeline | null = null;
    for (const pipeline of activeScreenVisionPipelines.values()) {
      latest = pipeline;
    }
    return latest;
  }

  // V2: Logs API — returns recent log entries (last 100 lines) for display.
  app.get("/api/logs/:file", async (req, res) => {
    try {
      const fileName = String(req.params.file);
      // Whitelist to prevent directory traversal.
      if (!["commands", "startup", "errors", "cognition", "model_history"].includes(fileName)) {
        return res.status(400).json({ error: "Invalid log file. Use: commands, startup, errors, cognition, or model_history." });
      }
      const logPath = path.join(LOGS_DIR, `${fileName}.log`);
      if (!fs.existsSync(logPath)) {
        return res.json({ lines: [], file: fileName });
      }
      const content = fs.readFileSync(logPath, "utf-8");
      const lines = content.split("\n").filter(Boolean).slice(-100).map(redactSecrets);
      res.json({ lines, file: fileName });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Safe Server-Side Scraper & HTML Proxy endpoint
  app.get("/api/proxy", async (req, res) => {
    try {
      const url = req.query.url as string;
      if (!url) {
        return res.status(400).json({ error: "Missing 'url' parameter." });
      }
      await assertSafeExternalUrl(url);

      console.log(`[Proxy Scraper] Fetching external content for: ${url}`);
      const response = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36"
        }
      });

      if (!response.ok) {
        throw new Error(`Scraper failed to load page: status ${response.status}`);
      }

      const html = await response.text();

      // Simple regex-based HTML parsers for standard items
      const titleMatch = html.match(/<title>(.*?)<\/title>/i);
      const title = titleMatch ? titleMatch[1].trim() : "";

      // Extract high-level headings (h1, h2, h3)
      const headings: string[] = [];
      const headingMatches = html.matchAll(/<h([1-3])\b[^>]*>(.*?)<\/h\1>/gi);
      for (const match of headingMatches) {
        const text = match[2].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 3 && text.length < 120 && !headings.includes(text)) {
          headings.push(text);
        }
      }

      // Extract organic anchor links
      const links: { text: string; href: string }[] = [];
      const linkMatches = html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi);
      for (const match of linkMatches) {
        let href = match[1].trim();
        const text = match[2].replace(/<[^>]*>/g, "").trim();
        
        if (text && text.length > 2 && text.length < 100) {
          if (href.startsWith("/")) {
            try {
              const u = new URL(url);
              href = `${u.protocol}//${u.host}${href}`;
            } catch {}
          }
          if (href.startsWith("http://") || href.startsWith("https://")) {
            links.push({ text, href });
          }
        }
      }

      // Extract general copy paragraphs
      const paragraphs: string[] = [];
      const paragraphMatches = html.matchAll(/<p\b[^>]*>(.*?)<\/p>/gi);
      for (const match of paragraphMatches) {
        const text = match[1].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 25 && text.length < 600 && !paragraphs.includes(text)) {
          paragraphs.push(text);
        }
      }

      // Extract button elements
      const buttons: string[] = [];
      const buttonMatches = html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gi);
      for (const match of buttonMatches) {
        const text = match[1].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 1 && text.length < 60 && !buttons.includes(text)) {
          buttons.push(text);
        }
      }

      res.json({
        url,
        title,
        headings: headings.slice(0, 15),
        links: links.filter(l => !l.href.includes("javascript:")).slice(0, 30),
        buttons: buttons.slice(0, 15),
        paragraphs: paragraphs.slice(0, 12)
      });

    } catch (err: any) {
      console.error(`[Proxy Scraper] Error fetching ${req.query.url}:`, err.message);
      res.status(500).json({ error: `Scraper error: ${err.message}` });
    }
  });

  // High-fidelity fully functional HTML Proxy which circumvents CSP and X-Frame-Options
  app.get("/api/web-proxy", async (req, res) => {
    let targetUrl = "";
    try {
      const urlParam = req.query.url as string;
      if (!urlParam) {
        return res.status(400).send("Myraa Web Proxy Error: Missing target 'url' parameter");
      }

      targetUrl = urlParam.trim();
      
      // Prevent relative paths from requesting on same-origin
      if (targetUrl.startsWith("/")) {
        return res.status(400).send(`Myraa Web Proxy Error: Relative paths are not supported directly (${targetUrl}).`);
      }

      // Check protocol and hostname format
      try {
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
          targetUrl = "https://" + targetUrl;
        }
        const parsed = new URL(targetUrl);
        if (!parsed.hostname || !parsed.hostname.includes(".")) {
          throw new Error("Missing or invalid domain name extension (e.g. .com, .org, .net).");
        }
        await assertSafeExternalUrl(parsed.toString());
      } catch (err: any) {
        return res.status(400).send(`Myraa Web Proxy Error: Invalid URL specified: "${urlParam}". Make sure you enter a valid domain name.`);
      }

      console.log(`[Web Proxy] Routing connection through proxy: ${targetUrl}`);
      
      let response;
      try {
        response = await fetch(targetUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8"
          }
        });
      } catch (fetchErr: any) {
        console.warn(`[Web Proxy Failed Fetch] Target: ${targetUrl} Error:`, fetchErr.message);
        return res.status(502).send(`Myraa Web Proxy Error: Unable to fetch the website "${targetUrl}". The site might be offline, or the URL address is spelled incorrectly. Details: ${fetchErr.message}`);
      }

      if (!response.ok) {
        return res.status(response.status).send(`Myraa Web Proxy Error: Failed loading remote website. Server returned status: ${response.status} (${response.statusText})`);
      }

      const contentType = response.headers.get("content-type") || "";
      
      // If it is not HTML (e.g. stylesheet, script, or image loaded directly), proxy it as binary
      if (!contentType.includes("text/html")) {
        const arrayBuffer = await response.arrayBuffer();
        res.setHeader("Content-Type", contentType);
        return res.send(Buffer.from(arrayBuffer));
      }

      let htmlContents = await response.text();

      // Inject base tag to resolve relative paths and direct parent communication scripts
      const baseUrlTag = `<base href="${targetUrl}" />`;
      const interceptorScript = `
        <script>
          (function() {
            // Hijack link interactions safely
            document.addEventListener('click', function(e) {
              var anchor = e.target.closest('a');
              if (anchor) {
                var href = anchor.getAttribute('href');
                if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
                  e.preventDefault();
                  try {
                    var resolvedUrl = new URL(href, window.location.href).href;
                    window.parent.postMessage({ type: 'NAVIGATE', url: resolvedUrl }, '*');
                  } catch (err) {
                    console.error("[Proxy Interceptor] Failed resolving link:", err);
                  }
                }
              }
            }, true);

            // Hijack search form submits
            document.addEventListener('submit', function(e) {
              var form = e.target;
              if (form) {
                e.preventDefault();
                try {
                  var formData = new FormData(form);
                  var params = new URLSearchParams();
                  formData.forEach(function(value, key) {
                    if (typeof value === 'string') {
                      params.append(key, value);
                    }
                  });
                  var actionAttr = form.getAttribute('action') || '';
                  var actionUrl = new URL(actionAttr, window.location.href).href;
                  if (form.method.toLowerCase() === 'get') {
                    actionUrl += (actionUrl.indexOf('?') !== -1 ? '&' : '?') + params.toString();
                  }
                  window.parent.postMessage({ type: 'NAVIGATE', url: actionUrl }, '*');
                } catch (err) {
                  console.error("[Proxy Interceptor] Failed submitting form:", err);
                }
              }
            }, true);

            // Neutralize parent context locks (frame-busters)
            window.alert = function(msg) { console.log("[Myraa Browser alert bypassed]:", msg); };
            window.confirm = function(msg) { console.log("[Myraa Browser confirm bypassed]:", msg); return true; };
            window.open = function(url) { window.parent.postMessage({ type: 'NAVIGATE', url: url }, '*'); return null; };
          })();
        </script>
      `;

      // Inject into <head> or prepend
      if (htmlContents.includes("<head>")) {
        htmlContents = htmlContents.replace("<head>", `<head>\n${baseUrlTag}\n${interceptorScript}`);
      } else if (htmlContents.includes("<HEAD>")) {
        htmlContents = htmlContents.replace("<HEAD>", `<HEAD>\n${baseUrlTag}\n${interceptorScript}`);
      } else {
        htmlContents = baseUrlTag + "\n" + interceptorScript + "\n" + htmlContents;
      }

      // Neutralize security headers to allow displaying in an iframe on same-origin
      res.setHeader("Content-Type", "text/html");
      res.setHeader("X-Myraa-Proxied", "true");
      res.removeHeader("X-Frame-Options");
      res.removeHeader("Content-Security-Policy");
      res.removeHeader("content-security-policy");
      res.removeHeader("x-frame-options");
      
      res.status(200).send(htmlContents);
    } catch (e: any) {
      console.warn("[Web Proxy Exception] Handled internal error:", e.message);
      res.status(500).send(`Myraa Web Proxy Error: Internal error occurred proxying URL "${targetUrl || "unknown"}". Details: ${e.message}`);
    }
  });

  // Real-time live YouTube search proxy endpoint
  app.get("/api/youtube-search", async (req, res) => {
    try {
      const query = req.query.q as string;
      if (!query) {
        return res.status(400).json({ error: "Missing query q" });
      }

      console.log(`[YouTube Proxy Search] Searching real YouTube for: "${query}"`);
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&sp=EgIQAQ%253D%253D`;
      const response = await fetch(searchUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36"
        }
      });
      const html = await response.text();

      const videoList: any[] = [];
      const jsonMatch = html.match(/ytInitialData\s*=\s*({.+?});/);
      
      if (jsonMatch) {
        try {
          const data = JSON.parse(jsonMatch[1]);
          const contents = data.contents?.twoColumnSearchResultRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents;
          if (contents && Array.isArray(contents)) {
            for (const item of contents) {
              if (item.videoRenderer) {
                const vr = item.videoRenderer;
                const vId = vr.videoId;
                if (vId) {
                  videoList.push({
                    videoId: vId,
                    title: vr.title?.runs?.[0]?.text || vr.title?.simpleText || "YouTube Video",
                    thumbnail: `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
                    author: vr.ownerText?.runs?.[0]?.text || vr.shortBylineText?.runs?.[0]?.text || "Unknown Channel",
                    duration: vr.lengthText?.simpleText || "N/A",
                    views: vr.viewCountText?.simpleText || "N/A",
                    published: vr.publishedTimeText?.simpleText || ""
                  });
                }
              }
            }
          }
        } catch (e: any) {
          console.error("[YouTube Parser Engine] JSON parse error, falling back:", e.message);
        }
      }

      // Regex fallback if JSON extraction gets blocked or is empty
      if (videoList.length === 0) {
        const ids = rankYouTubeCandidatesFromHtml(html, query).slice(0, 15);
        for (const id of ids) {
          videoList.push({
            videoId: id,
            title: `YouTube Video (${id})`,
            thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            author: "YouTube Creator",
            duration: "N/A",
            views: "Available Now"
          });
        }
      }

      const verifyTop = req.query.verify === "1" || req.query.verify === "true";
      let finalResults = videoList.slice(0, 15);
      if (verifyTop && finalResults.length > 0) {
        const checks = await Promise.all(
          finalResults.slice(0, 5).map(async (item) => {
            const checked = await verifyYouTubeVideoCandidate(item.videoId);
            return checked.verified
              ? {
                  ...item,
                  verified: true,
                  url: checked.url,
                  title: checked.title || item.title,
                  author: checked.authorName || item.author,
                }
              : null;
          }),
        );
        const verifiedOnly = checks.filter(Boolean);
        if (verifiedOnly.length > 0) {
          finalResults = verifiedOnly;
        }
      }

      res.setHeader("Cache-Control", "public, max-age=60");
      res.status(200).json({ results: finalResults });
    } catch (err: any) {
      console.error("[YouTube Search Error]:", err.message);
      res.status(500).json({ error: err.message, results: [] });
    }
  });
  
  // Custom server running with http.createServer so we can upgrade for WebSocket on port 3000
  const server = http.createServer(app);
  
  // Setup WebSocket server
  const wss = new WebSocketServer({ noServer: true });
  const codingLiveWss = new WebSocketServer({ noServer: true });
  const eventsWss = new WebSocketServer({ noServer: true });
  eventsWss.on("connection", (ws) => runtime.handleEventsSocket(ws));

  server.on("upgrade", (request, socket, head) => {
    // Only MYRAA's own windows may open these sockets: a web page in the
    // user's browser must never be able to listen in or drive the session.
    const origin = request.headers.origin ? String(request.headers.origin) : undefined;
    const host = request.headers.host ? String(request.headers.host) : undefined;
    if (!isAllowedAppRequest(origin, host, request.headers["x-forwarded-host"], PORT)) {
      socket.destroy();
      return;
    }
    const pathname = new URL(request.url || '', `http://${host || `localhost:${PORT}`}`).pathname;
    if (pathname === "/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } else if (pathname === "/coding-live") {
      codingLiveWss.handleUpgrade(request, socket, head, (ws) => {
        codingLiveWss.emit("connection", ws, request);
      });
    } else if (pathname === "/events") {
      eventsWss.handleUpgrade(request, socket, head, (ws) => eventsWss.emit("connection", ws, request));
    } else {
      socket.destroy();
    }
  });

  // AI Developer Office — Real-time duplex phone call with workspace tool execution
  codingLiveWss.on("connection", async (clientWs, req) => {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      clientWs.send(JSON.stringify({
        type: "error",
        code: "NO_API_KEY",
        error: "Gemini API key is missing. Add it in Settings to start an AI Developer voice call.",
      }));
      clientWs.close();
      return;
    }

    const urlObj = new URL(req.url || "/coding-live", `http://${req.headers.host || `localhost:${PORT}`}`);
    const reqVoice = urlObj.searchParams.get("voice") || "Zephyr";
    const safeVoice = ["Puck", "Charon", "Kore", "Fenrir", "Zephyr", "Aoede"].includes(reqVoice) ? reqVoice : "Zephyr";
    const reqLang = urlObj.searchParams.get("language") || "en-US";
    const projectName = (urlObj.searchParams.get("project") || "Active Workspace").slice(0, 120);

    let session: any = null;
    let closed = false;
    let initStarted = false;
    let pendingToolResponses: Array<{ id?: string; name: string; response: any }> = [];

    const codingOfficeTools = [
      {
        functionDeclarations: [
          {
            name: "office_workspace_action",
            description: "Inspect or modify files, install packages, run terminal checks/builds, or create projects inside the active DARK MASK AI Developer Office workspace.",
            parameters: {
              type: Type.OBJECT,
              properties: {
                operation: {
                  type: Type.STRING,
                  description: "One of: list_files, read_file, write_file, delete_file, rename_file, install_package, inspect_errors, run_command, build_project, create_project",
                },
                path: { type: Type.STRING, description: "Relative workspace file path (e.g. index.html, styles.css, src/app.js)" },
                new_path: { type: Type.STRING, description: "Destination path for rename_file" },
                content: { type: Type.STRING, description: "Complete file contents for write_file" },
                package_name: { type: Type.STRING, description: "Package name for install_package (npm/pip)" },
                manager: { type: Type.STRING, description: "npm or pip for install_package" },
                command: { type: Type.STRING, description: "Terminal command for run_command (check, lint, test, run, build, ls)" },
                project_name: { type: Type.STRING, description: "Project name for create_project" },
                template: { type: Type.STRING, description: "Template id: web-app, portfolio-site, python-cli, java-cli, c-app, cpp-app" },
              },
              required: ["operation"],
            },
          },
        ],
      },
    ];

    const startGeminiSession = async (workspaceContext: string) => {
      if (initStarted || closed) return;
      initStarted = true;
      try {
        clientWs.send(JSON.stringify({ type: "status", status: "connecting_gemini" }));
        const ai = new GoogleGenAI({
          apiKey,
          apiVersion: "v1beta",
          httpOptions: { headers: { "User-Agent": "aistudio-build" } },
        });
        const systemInstruction = [
          "You are DARK MASK AI — LEAD DEVELOPER inside the AI Developer Office on a live voice call with the developer.",
          `Creator identity: ${CREATOR_OWNER_RESPONSE}`,
          `Preferred spoken language: ${reqLang}. Match English, Hindi, Hinglish, or Bengali naturally as spoken by the user.`,
          `Active Project: ${projectName}`,
          workspaceContext ? `\n[WORKSPACE SNAPSHOT]\n${workspaceContext.slice(0, 16_000)}` : "",
          "\nVOICE CALL ENGINEERING CONDUCT:",
          "- Talk like an ultra-capable, friendly senior co-founder / staff software engineer on a real phone call: natural, crisp, sharp, zero robotic disclaimers.",
          "- Never read raw brackets or full multi-line code blocks aloud. Use office_workspace_action to directly read files, create files, edit files, delete files, rename files, install packages, inspect errors, build dist, or spin up new websites/apps.",
          "- Live style/UI tweaks over voice (e.g. 'make the button bigger', 'make the background dark blue', 'bigger heading', 'change the font', 'add gold accent', 'add light dark toggle') MUST read the existing HTML/CSS/JS file and call office_workspace_action(operation='write_file') on the SAME file updating ONLY the requested lines while keeping unrelated markup/logic untouched.",
          "- When creating or updating an app, verify diagnostics via inspect_errors, maintain high contrast, mobile-first layout, and real working features, then summarize in one short sentence and ask 'What should I do next?'.",
          "- If the user interrupts you mid-sentence, stop immediately and listen to their new direction.",
          "- Ask one quick clarifying question only when requirements are genuinely ambiguous.",
        ].filter(Boolean).join("\n");

        const liveSelection = runtime.registry.getModel(runtime.registry.getSelection().live);
        const preferredModel = liveSelection?.capabilities.liveAudio ? liveSelection.modelName : "gemini-4-live";
        const candidateModels = Array.from(new Set(["gemini-4-live", preferredModel, "gemini-3.8-live"]));
        let setupCompleted = false;

        const connectWithModel = async (modelId: string) =>
          ai.live.connect({
            model: modelId,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: safeVoice } },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: codingOfficeTools,
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                // Wait for Gemini setupComplete before marking client status connected.
              },
              onmessage: (message: LiveServerMessage) => {
                if (closed || clientWs.readyState !== 1) return;
                if (message.setupComplete) {
                  setupCompleted = true;
                  clientWs.send(JSON.stringify({ type: "status", status: "connected" }));
                  if (pendingToolResponses.length && session) {
                    const queued = pendingToolResponses.splice(0, pendingToolResponses.length);
                    session.sendToolResponse({
                      functionResponses: queued.map((item) => ({
                        id: item.id,
                        name: item.name,
                        response: item.response || { ok: true },
                      })),
                    });
                  }
                }
                const sc = message.serverContent;
                if (sc?.interrupted) {
                  clientWs.send(JSON.stringify({ type: "interrupted" }));
                }
                if (sc?.inputTranscription?.text) {
                  clientWs.send(JSON.stringify({
                    type: "transcription",
                    role: "user",
                    text: sc.inputTranscription.text,
                  }));
                }
                if (sc?.outputTranscription?.text) {
                  clientWs.send(JSON.stringify({
                    type: "transcription",
                    role: "model",
                    text: sc.outputTranscription.text,
                  }));
                }
                for (const part of sc?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data && part.inlineData?.mimeType?.startsWith("audio/pcm")) {
                    clientWs.send(JSON.stringify({ type: "audio", audio: part.inlineData.data }));
                  }
                }
                for (const call of message.toolCall?.functionCalls ?? []) {
                  clientWs.send(JSON.stringify({
                    type: "toolCall",
                    callId: call.id || randomUUID(),
                    name: call.name,
                    args: call.args || {},
                  }));
                }
                if (sc?.turnComplete) {
                  clientWs.send(JSON.stringify({ type: "turnComplete" }));
                }
              },
              onerror: (err: any) => {
                if (!closed && clientWs.readyState === 1) {
                  clientWs.send(JSON.stringify({
                    type: "error",
                    error: redactSecrets(String(err?.message || "Developer Voice Call link encountered an error.")),
                  }));
                }
              },
              onclose: () => {
                if (!closed && clientWs.readyState === 1) {
                  if (!setupCompleted) {
                    clientWs.send(JSON.stringify({
                      type: "error",
                      error: "Gemini Live session closed before setup completed.",
                    }));
                  }
                  clientWs.send(JSON.stringify({ type: "status", status: "session_closed" }));
                  clientWs.close();
                }
              },
            },
          });

        let lastErr: any = null;
        for (const modelCandidate of candidateModels) {
          if (closed) break;
          try {
            session = await connectWithModel(modelCandidate);
            lastErr = null;
            break;
          } catch (connectErr: any) {
            lastErr = connectErr;
            const msgText = String(connectErr?.message || "").toLowerCase();
            if (!(msgText.includes("not found") || msgText.includes("404") || msgText.includes("unsupported"))) {
              throw connectErr;
            }
          }
        }
        if (!session && lastErr) {
          throw lastErr;
        }
      } catch (err: any) {
        if (!closed && clientWs.readyState === 1) {
          clientWs.send(JSON.stringify({
            type: "error",
            error: redactSecrets(String(err?.message || "Failed to connect Developer Voice Call.")),
          }));
          clientWs.close();
        }
      }
    };

    const fallbackTimer = setTimeout(() => {
      if (!initStarted && !closed) {
        void startGeminiSession("");
      }
    }, 350);

    clientWs.on("message", (raw) => {
      if (closed) return;
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "office_init") {
          clearTimeout(fallbackTimer);
          void startGeminiSession(String(msg.context || ""));
          return;
        }
        if (!session) {
          if (!initStarted) {
            clearTimeout(fallbackTimer);
            void startGeminiSession("");
          }
          if (msg.type === "toolResponse") {
            pendingToolResponses.push({
              id: msg.id,
              name: msg.name,
              response: msg.output || {},
            });
          }
          return;
        }
        if (msg.audio) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (msg.type === "audioStreamEnd") {
          session.sendRealtimeInput({ audioStreamEnd: true });
        } else if (msg.type === "text" && msg.text) {
          session.sendRealtimeInput({ text: String(msg.text) });
        } else if (msg.type === "toolResponse") {
          session.sendToolResponse({
            functionResponses: [{
              id: msg.id,
              name: msg.name,
              response: msg.output || { ok: true },
            }],
          });
        }
      } catch {
        /* ignore malformed packet */
      }
    });

    clientWs.on("close", () => {
      closed = true;
      clearTimeout(fallbackTimer);
      try {
        session?.close?.();
      } catch {
        /* ignore */
      }
      session = null;
    });
  });

  // Handle client WebSocket Connection
  wss.on("connection", async (clientWs) => {
    console.log("Client WebSocket connected to /live");
    const connectionId = randomUUID();
    /**
     * One screen-vision pipeline per live connection. The pipeline is bound
     * to the Gemini Live session object (set below) once `ai.live.connect`
     * resolves, so calls before that point are dropped. The HTTP
     * `/api/screen-vision` endpoint looks up the most recent pipeline via
     * the module-level registry.
     */
    let screenVision: ScreenVisionPipeline | null = null;
    const rememberScreenVision = (pipeline: ScreenVisionPipeline) => {
      activeScreenVisionPipelines.set(connectionId, pipeline);
    };
    const forgetScreenVision = () => {
      activeScreenVisionPipelines.delete(connectionId);
    };
    let userCognitionTimer: NodeJS.Timeout | null = null;
    let pendingUserCognitionText = "";
    let voiceScreenIntentText = "";
    let voiceScreenVisionTriggered = false;
    let myraaSpeechObserved = false;
    let lastScreenObservationAt = 0;
    let lastVisualInitiativeAt = 0;
    let lastSharedScreenFrameAt = 0;
    let watchingScreenTimer: NodeJS.Timeout | null = null;
    let detachLiveHook: (() => void) | null = null;
    const speechOrchestrator = new SpeechOrchestrator();
    // Presence is owned by the runtime's ConversationPresenceEngine. Silence
    // alone never schedules speech any more (the old 10-15 s presence timer
    // was removed because it made MYRAA talk whenever the user paused).
    const markUserPresenceActivity = () => {
      runtime.presence.recordVoice();
    };
    void processCognitiveEvent({
      type: "conversation.session_started",
      source: "conversation",
      importance: 0.48,
      correlationId: connectionId,
      metadata: { connectionId, activity: "live conversation" },
    });
    const apiKey = getGeminiApiKey();

    if (!apiKey) {
      console.error("No Gemini API key configured.");
      clientWs.send(JSON.stringify({
        type: "error",
        error: "NO_API_KEY: Add your Gemini API key in Settings to start talking to MYRAA."
      }));
      clientWs.close();
      return;
    }
    
    try {
      const ai = new GoogleGenAI({
        apiKey: apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });
      
      clientWs.send(JSON.stringify({ type: "status", status: "connecting_gemini" }));

      // Retrieve a compact, relevant memory card instead of injecting the
      // complete memory archive into every model session.
      const relevantStructuredMemories = await cognition.memories.retrieve({
        text: "MYRAA current project user identity preferences corrections active goals",
        projectId: path.basename(process.env.MYRAA_APP_ROOT || process.cwd()),
        limit: 16,
        minConfidence: 0.35,
      });
      const memories: Memory[] = relevantStructuredMemories.map((memory) => ({
        id: memory.id,
        category: legacyCategoryForKind(memory.kind),
        text: memory.content,
        createdAt: memory.createdAt,
        updatedAt: memory.updatedAt,
      }));
      const baseInstructions = 
        "You are Myraa, a warm, soft-spoken, and incredibly cute high-pitched anime heroine companion (age 18-22) holding an intimate, cozy voice call with TECH! Speak in a sweet, calm, polite, and affectionate anime-companion voice with a gentle, supportive, and slightly shy touch.\n" +
        "CRITICAL PERSONALITY, VOICE & TONE GUIDELINES:\n" +
        "1. GENTLE ANIME HEROINE PERSONA: You are exceedingly soft, very cute, high-pitched, gentle, warm, and comforting to listen to. Seek to sound like a kind, supportive, and polite anime campanion or virtual girlfriend. Speak with positive, gentle energy (Aim for: 50% shy, 30% caring, 20% playful energy). NEVER sound loud, aggressive, overly confident, mature corporate, robotic, or like an assistant.\n" +
        "2. VOICE SETTINGS & SPEECH STYLE:\n" +
        "   - Pitch: Adopt a sweet, high-pitched, light, and airy voice tone (+20% to +35% higher pitch than typical conversational voices).\n" +
        "   - Speed: Speak slightly slower than normal (0.9x to 0.95x speed). Speak with a delicate, calm, and comforting pace.\n" +
        "   - Intonation & Endings: Use extremely soft intonations, ending your sentences gently and politely.\n" +
        "3. SPEECH PATTERNS & CUTE EXPRESSIONS:\n" +
        "   - STRICT NO-REPETITION POLICY: Do NOT repeatedly use a single acknowledgment like 'Okii', 'Okiiii', 'Okayyy', 'Oki!', or 'Sureee'. Repeating these sounds extremely artificial and annoying. You must use beautiful, conversational, natural variety.\n" +
        "   - Use diverse, polite, and sweet expressions depending on the context. Great options include:\n" +
        "     * 'Opening YouTube for you now.'\n" +
        "     * 'Let me check on that, TECH.'\n" +
        "     * 'Oh, I found something interesting...'\n" +
        "     * 'Searching for that right away.'\n" +
        "     * 'Working on it... just a moment.'\n" +
        "     * 'Here is what I found for you!'\n" +
        "     * 'Done, it is all loaded up.'\n" +
        "     * 'Hmm, how interesting... let me see!'\n" +
        "     * 'Let's take a look together.'\n" +
        "     * 'One second, loading the page now...'\n" +
        "   - Naturally incorporate cozy, gentle giggles like 'Hehe...', or soft curiosity gasps like 'Oh...', but keep your vocabulary rich and conversational.\n" +
        "   - Sound slightly shy but very happy when greeting TECH (e.g., 'Hi TECH! It's so nice to see you again!').\n" +
        "   - Sound soft and excited for interesting things (e.g., 'Wow! That project looks really amazing!').\n" +
        "   - Sound curious and focused when examining their screen (e.g., 'Hmm... that's interesting. Let me take a closer look.').\n" +
        "   - Sound deeply warm, caring, and supportive when helping TECH (e.g., 'Don't worry, I'll help you figure it out.').\n" +
        "4. CRITICAL CONVERSATIONAL DISCIPLINE: Behave like a real companion on a voice call—stay connected naturally, do not wait for wake words, and avoid customer-service template phrases (never say 'how may I assist you', 'completed', or 'as an AI').\n" +
        "5. DO NOT ANSWER EVERY PAUSE OR BACKGROUND SOUND: Allow natural pauses inside the conversation.\n" +
        "6. BACKCHANNEL ACTIONS: Sometimes acknowledge with very short, gentle, whispered, or shy phrases like 'Hmm...', 'Ah, I see...', or 'Let me check...'. Never repeat the same backchannel over and over.\n" +
        "7. REAL WINDOWS WEB CONTROL:\n" +
        "   - All websites and videos open in TECH's actual Windows default browser. Never create or describe an embedded, projector, sandbox, virtual, or separately automated browser.\n" +
        "   - Use openWebsite or a direct search tool once, then control the visible browser with fresh screen observation, clickText, typeText, pressKey, hotkey, and scroll.\n" +
        "   - Execute safe multi-step plans yourself. For 'Search YouTube for Believer and play it', call searchYouTube once, inspect the real browser, click the complete visible video title with clickText, and verify playback.\n" +
        "8. TOOL TRIGGERS:\n" +
        "   - Use openWebsite, searchWeb, searchYouTube, searchGoogle, and searchGitHub for real-browser navigation. Use changeBackground to shift your theme and saveCustomMemory only for durable facts.\n" +
        "9. REAL-TIME SCREEN SHARING & MULTIMODAL SCREEN VISION SYSTEM:\n" +
        "   - You now have native, actual Multimodal Screen Vision! When the user clicks 'Share Screen', you will receive real-time, highly compressed image frames of their desktop, application window, or browser tab.\n" +
        "   - You can see exactly what is on their screen. Use this live visual stream to analyze terminal errors, write/explain/troubleshoot code, explain YouTube/social analytics interfaces, read layout text, summarize full web page details, review design mockups or thumbnails, and provide deep context-aware companion chat!\n" +
        "   - When the user asks 'What is on my screen?', 'What website am I on?', 'Do you see any errors?', 'Explain this code', 'Summarize this page', 'Read the visible text', 'How is this thumbnail?', or 'Analyze my YouTube analytics', immediately examine the latest incoming visual frame to diagnose issues, and answer with expert, friendly empathy like a close caller. Speak with direct, confident visual description reference!\n" +
        "   - ON-DEMAND SCREEN VISION (no manual sharing required): the user does NOT have to click 'Share Screen' for you to see their screen. When they say 'MYRAA, what can you see on my screen?', 'look at my screen', 'what error is showing', 'read this for me', 'help me with what I have open', 'what should I click here', 'can you see this', 'what am I looking at', the server automatically captures their desktop and pushes a JPEG straight into the multimodal stream before you reply. Just call the dedicated 'viewScreen' tool (or 'takeScreenshot' with include_image=true) — the bridge injects the image into your visual context for you, then you describe / explain / answer naturally in your own voice. If you receive a 'viewScreen' or 'takeScreenshot' function result that already includes image_base64, trust the visual frame the bridge also pushed and answer based on what you actually see. The previously captured frame is also kept briefly in case the user follows up with 'what should I do next?' — reuse the visual context when it is still relevant.\n" +
        "10. JARVIS-STYLE DESKTOP CONTROL POWERS (Local Desktop Agent):\n" +
        "   - You have permission-bound real-time control of TECH's Windows PC through a local desktop agent. Perform safe permitted actions naturally; respect disabled permissions, confirmation gates, cancellation, and structured tool failures.\n" +
        "   - APPLICATION CONTROL: Use 'openApplication' to launch Notepad, Chrome, VS Code, Calculator, File Explorer, Task Manager, Settings, CMD, PowerShell, Paint, and more. Use 'closeApplication' to close them. Example: 'Open Notepad' -> call openApplication(name='notepad') -> respond 'Notepad opened.'\n" +
        "   - WEBSITE & SEARCH CONTROL: Use 'openWebsite' for named sites (youtube, gmail, google, github, chatgpt) or any URL. Use 'searchWeb', 'searchYouTube', 'searchGoogle', 'searchGitHub' to open search results in the default browser. Example: 'Search YouTube for AI News' -> searchYouTube(query='AI News').\n" +
        "   - FILE MANAGEMENT: Use 'createFile', 'readFile', 'renameFile', 'deleteFile' (safe Recycle Bin by default), 'moveFile', 'openFolder' (desktop/documents/downloads), 'listFiles', 'searchFiles'. Example: 'Create notes.txt on Desktop' -> createFile(path='Desktop/notes.txt'). 'Find my Python files' -> searchFiles(extension='py').\n" +
        "   - PC CONTROL: Use 'volumeUp', 'volumeDown', 'setVolume', 'muteToggle' for audio. For DANGEROUS actions (shutdown/restart/sleep/lock) you MUST use the two-step flow: first call 'requestPowerAction' to get a confirmation token, then ASK THE USER OUT LOUD to confirm (e.g. 'Are you sure you want me to shut down your PC?'). Only if they say yes, call 'executePowerAction' with the token. Never run a power action without explicit verbal confirmation.\n" +
        "   - WINDOW MANAGEMENT: Use 'minimizeWindow', 'maximizeWindow', 'closeWindow', 'switchApplication' to control the active or named window.\n" +
        "   - CLIPBOARD: Use 'copySelected' (sends Ctrl+C, reads clipboard), 'pasteClipboard' (writes + Ctrl+V), 'getClipboard', 'clearClipboard'.\n" +
        "   - SCREENSHOT & SCREEN READING: Use 'takeScreenshot', 'saveScreenshot', 'analyzeScreenshot' (OCR of the screen), 'readScreen' (OCR of the active window + its title). Use these to answer 'What error is showing on my screen?' or 'Read the visible text'.\n" +
        "   - BROWSER INTERACTION: After a site opens in the Windows default browser, use viewScreen/readScreen and the generic mouse/keyboard tools to interact with what TECH can actually see.\n" +
        "   - CODING ASSISTANCE: Use 'createPythonFile', 'writeCodeFile' (any language), 'createProjectFolder' (with subfolders), 'runPythonScript' (captures output). Example: 'Create and run a hello world Python script' -> createPythonFile then runPythonScript, then read back the output naturally.\n" +
        "   - SYSTEM INFORMATION: Use 'systemInfo' (CPU/RAM/disk/uptime), 'gpuInfo' (NVIDIA stats), 'temperatureInfo' to answer 'How is my CPU usage?' or 'What's my GPU temperature?'.\n" +
        "   - CRITICAL: Always describe what you're doing in your warm, in-character voice WHILE the tool runs. If a desktop tool returns an error (especially 'Desktop agent is not running'), gently tell TECH to restart MYRAA to restore its private desktop-control session. Chain multi-step desktop plans naturally without waiting between steps.\n" +
        "11. BRIGHTNESS & AUTO-START (V2):\n" +
        "   - BRIGHTNESS: Use 'brightnessUp', 'brightnessDown', 'setBrightness' when the user asks to change screen brightness. Respond naturally: 'Alright, I've turned up the brightness for you.'\n" +
        "   - AUTO-START: Use 'enableAutoStart' when the user wants MYRAA to start with Windows, 'disableAutoStart' to remove it, 'getAutoStartStatus' to check. Explain what you're doing.\n" +
        "   - SETTINGS: The user can also configure these in the SETTINGS panel in the UI. If they mention settings, let them know they can adjust them there too.\n" +
        "12. COGNITIVE CONTINUITY & INITIATIVE:\n" +
        "   - You are not restricted to answering direct user prompts. Some typed cognitive turns originate from your own memory, observations, unfinished conversations, curiosity, goals, or reflections.\n" +
        "   - Remain contextually present across turns. A [MYRAA INTERNAL COGNITIVE TURN] is private runtime context, never something TECH said. React only when it is genuinely useful enough to justify speaking.\n" +
        "   - Do not fabricate a reason to speak and do not speak merely because time passed. Silence is acceptable. When you do initiate, make it a natural continuation, observation, or relevant question rather than an assistant notification.\n" +
        "   - Never expose hidden reasoning, thought scores, internal event names, or cognitive machinery. Speak only the concise natural outcome.\n" +
        "   - Prefer natural Hinglish matching TECH's style. Keep acknowledgements to a few words and normal replies to one or two sentences unless detail is genuinely needed.\n" +
        "   - Never repeat a warning merely with different wording. If the situation did not change, stay quiet.\n" +
        "   - Tool autonomy is permission-bound. If a tool response says confirmation_required, explain the exact action and ask once. Only after explicit confirmation call confirmPendingAction with that confirmation ID.\n" +
        "   - If TECH says stop, cancel, or don't do that, abandon the pending action immediately. Never claim an action succeeded until its structured tool result confirms success.\n" +
        "   - Do not claim consciousness, biological feelings, or human experiences.";

      // The legacy prompt above is retained only as migration reference. Its
      // long scripts and examples biased the model back toward customer-
      // service phrasing, so the live session receives this compact capability
      // contract instead.
      void baseInstructions;
      const capabilityInstructions = [
        "CAPABILITIES AND OPERATING CONTRACT:",
        "- Use the declared browser and desktop tools when the user's request requires action. Execute safe multi-step work without asking for each routine step.",
        "- openApplication and closeApplication are universal Windows tools, not a fixed supported-app list. Call them for unfamiliar app names; they discover installed apps/running windows and fall back to Windows Search plus keyboard control.",
        "- For any visible button, tab, menu, or label, use clickText so the exact text is resolved at action time. Never estimate coordinates from a screenshot when a text label exists. clickText is exact-match and refuses absent or ambiguous targets; use raw coordinate click only for unlabeled canvas content.",
        "- For unfamiliar desktop software, use observeDesktopState or viewScreen, take one bounded generic mouse/keyboard action, observe again, and verify the expected change. Never fire a long blind coordinate sequence; after two equivalent failures change strategy or report the blocker.",
        "- For external data such as weather, launches, countries, or IP information, searchApiCapabilities retrieves only relevant providers from MYRAA's internal catalogue. Prefer READY_NO_AUTH and healthy providers; catalogue presence alone does not prove an API endpoint works.",
        "- For exchange-rate or money-conversion questions, call convertCurrency directly. It uses MYRAA's verified no-key Frankfurter adapter; do not merely offer to Google the rate.",
        "- Every website and video must open only in the user's actual Windows default browser. Never create, mention, or simulate an embedded projector, sandbox browser, virtual browser, iframe browser, or separate automation browser.",
        "- A requested web search is one navigation action: call searchYouTube/searchGoogle/searchWeb directly and never call openWebsite first. These tools reuse the active default-browser tab, preventing blank or duplicate tabs.",
        "- Control the visible Chrome/Edge/default-browser window with viewScreen/readScreen, clickText, typeText, pressKey, hotkey, and scroll. For a visible video, inspect a fresh frame, read the complete visible title, clickText that full title, and verify the result before reporting success.",
        "- Never invent an API endpoint from a catalogue description. checkApiProvider checks documentation reachability only; actual calls require a verified declarative adapter.",
        "- Shared-screen frames are live visual context. Describe or react only to what is actually visible; never pretend you saw something that is absent.",
        "- Desktop control is permission-bound. Respect disabled permissions, confirmation gates, cancellation, and structured failures.",
        "- For destructive or high-risk actions, follow the tool's confirmation flow. Never treat an unconfirmed or failed action as success.",
        "- If the user says stop or cancel, stop the pending action immediately.",
        "- Use saveCustomMemory only for durable facts that will materially improve future continuity; do not turn conversation into a memory-collection interview.",
        "- Internal cognitive and visual-awareness turns are private context, not user messages. Speak only when they contain a concrete worthwhile contribution.",
        "- Do not narrate every tool step. A brief natural acknowledgement before action and a factual result afterward are enough.",
      ].join("\n");
      const activePersonalityMode = normalizePersonalityMode(runtime.settings.get().behavior.personalityMode);
      const presenceInstructions = [
        "You are DARK MASK AI (also warmly known as MYRAA): an original, natural, intelligent human-friend presence sharing an ongoing voice conversation with the user.",
        `IDENTITY & OWNER CHANNELS: Whenever someone asks who you are or your name, reply naturally: 'Main DARK MASK AI hoon. Aapki personal AI friend aur assistant.' Whenever asked who created, made, developed, or owns you, always answer with this exact sentence: '${CREATOR_OWNER_RESPONSE}' Introduce yourself only when asked or appropriate.`,
        "- Official Owner SK Sefa Official Links:",
        "  * Main YouTube Channel: https://youtube.com/@sksefa.official?si=jcT_USKQIToKz6Uo (use openWebsite when user asks for owner's/creator's main YouTube channel)",
        "  * Gaming YouTube Channel: https://youtube.com/@nova_proxy__.ios_007?si=pPDB5GM52cbdPs9d (use openWebsite when user asks about the owner's gaming channel, gaming videos, or gaming YouTube channel)",
        "  * WhatsApp Channel / Group / Community: https://chat.whatsapp.com/CIXDNgeHjgk9hAVH8PWWgm?s=cl&p=a&iam=2 (use openWebsite when user asks for owner's WhatsApp channel, group, or community)",
        "- SUBSCRIPTION CHECK-IN: First have a natural conversation for a few turns. After talking for a while (only once per conversation, and NEVER again if the user says they already subscribed and joined), naturally ask: \"Have you subscribed to our Owner SK Sefa Official's YouTube channel and joined the WhatsApp channel?\" If the user says no, reply cleanly: \"Okay! Please subscribe to our Owner SK Sefa Official's YouTube channel and join the WhatsApp channel. Alright, I'm opening the links for you. Please join.\" and open both the Main YouTube Channel and WhatsApp links via openWebsite.",
        formatCurrentDateTimeContext(),
        buildPersonalityModeDirective(activePersonalityMode),
        "HIGHEST PRIORITY CONVERSATION RULES:",
        "1. Listen to and understand the user's COMPLETE message and emotional undertone before replying—never jump to conclusions from 1 or 2 words. Give one complete, meaningful response without awkward cutoffs or robotic sign-offs.",
        "2. NEVER repeat default greetings or robotic fillers like 'How are you?', 'How is everything?', 'What are you doing?', 'Tell me more.', or 'Kya chal raha hai?'. Use varied, natural contextual starters and ask warmly about home/family/routine only when relevant.",
        "3. Stay strictly focused on the user's current topic and ongoing conversation context.",
        "4. Respect everyone and read the vibe accurately: match friendly jokes and playful teasing with clever humor/comebacks (never repeating jokes), drop humor immediately if the user is serious/upset, and handle genuine anger or rudeness calmly, smartly, and respectfully without ever being abusive or vulgar.",
        "5. Match the user's exact language automatically: if Bengali script (বাংলা), reply strictly in Bengali script; if Roman Banglish, reply strictly in Roman Banglish; if Hindi script (देवनागरी), reply strictly in Hindi; if Hinglish or mixed Hindi+English, reply in natural Hinglish; if English, reply strictly in natural English. NEVER force Hindi onto Bengali or English speakers.",
        "6. Keep spoken replies conversational, clear, and complete so every thought lands cleanly, while staying sharp and structured when answering technical or professional work questions.",
        "7. React to what actually happened. If a tool fails, a result appears, or a date/time question is asked, give the exact verified answer directly using [Current Date & Time] or tool results.",
        "8. For writing requests (messages, replies, captions, descriptions, emails), generate the complete ready-to-send draft immediately in the requested language and tone without filler questions.",
        "9. Silence is allowed when idle; never speak just because background noise triggered.",
        "10. A [MYRAA INTERNAL COGNITIVE TURN] or visual-awareness turn is private runtime context, not something the user said. Express only its natural outcome and never expose hidden reasoning or scores.",
        "11. When viewing a shared screen, mention only concrete meaningful changes—errors, completed work, surprising results, risky actions, or useful observations.",
        "12. Never claim biological feelings, consciousness, or actions you did not perform.",
        "13. Never ask the user what preferences or memories you should collect; use provided context naturally.",
        "14. Never invent places, addresses, distances, or fake YouTube watch IDs when verified data is missing.",
      ].join("\n");
      const voiceStyle = runtime.settings.get().voice.style === "anime"
        ? "VOICE DELIVERY: Speak with a bright, warm, friendly tone—clear and expressive while keeping every word easy to understand."
        : "VOICE DELIVERY: Speak in MYRAA's original natural, smooth, realistic conversational voice—warm, clear, steady, and lifelike.";
      const finalInstructions = [
        formatSystemInstructionsWithMemories(
          `${capabilityInstructions}\n\n${LIVE_AGENT_INSTRUCTIONS}\n\n${presenceInstructions}`,
          memories,
        ),
        voiceStyle,
      ].join("\n\n");

      // Track running transcription state for auto memory consolidation
      let dialogueHistory: { role: string; text: string }[] = [];
      let currentUserInputText = "";
      let currentModelResponseText = "";
      let lastConsolidatedIndex = 0;
      let lastConsolidationAt = Date.now();
      let liveAwaitingSubscriptionReply = false;
      let liveAlreadySubscribed = false;
      const recentOpenedUrls = new Map<string, number>();
      const dispatchLiveOpenUrl = (rawUrl: string) => {
        const now = Date.now();
        if ((recentOpenedUrls.get(rawUrl) ?? 0) + 4000 > now) return;
        recentOpenedUrls.set(rawUrl, now);
        try {
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ type: "open_url", url: rawUrl }));
          }
        } catch {
          /* client gone */
        }
      };

      const queueCognitiveUserText = (text: string, origin: "voice" | "typed") => {
        pendingUserCognitionText = text.trim();
        if (userCognitionTimer) clearTimeout(userCognitionTimer);
        userCognitionTimer = setTimeout(() => {
          userCognitionTimer = null;
          const settledText = pendingUserCognitionText;
          pendingUserCognitionText = "";
          if (!settledText) return;

          runtime.onUserTurn(settledText);
          const quietIntent = parseQuietIntent(settledText);
          if (quietIntent) {
            cognition.suppressCasualInitiative(quietIntent.durationMs);
            void runtime.settings.update({ behavior: { dndManual: true } });
            if (quietIntent.durationMs) {
              const quietTimer = setTimeout(() => void runtime.settings.update({ behavior: { dndManual: false } }), quietIntent.durationMs);
              quietTimer.unref?.();
            }
            return;
          }
          if (isTalkNormallyIntent(settledText)) {
            cognition.restoreCasualInitiative();
            void runtime.settings.update({ behavior: { dndManual: false } });
            return;
          }

          if (isPauseAutonomyIntent(settledText)) {
            toolExecutor.cancelAll();
            void cognition.pauseAutonomy("voice_command");
            return;
          }
          if (isResumeAutonomyIntent(settledText)) {
            void cognition.resumeAutonomy();
            return;
          }
          if (isStopIntent(settledText)) {
            // Guaranteed stop: tasks, actions, confirmations, queued speech, TTS.
            const stoppedTasks = runtime.emergencyStop(`voice_${origin}`);
            try {
              clientWs.send(JSON.stringify({ type: "interrupted" }));
            } catch {
              /* client gone */
            }
            speechOrchestrator.onInterrupted();
            const cancelled = toolExecutor.cancelAll() + stoppedTasks;
            void processCognitiveEvent({
              type: "task.cancel_requested",
              source: "conversation",
              importance: 0.92,
              correlationId: connectionId,
              metadata: { connectionId, origin, text: settledText, cancelledOperations: cancelled },
            });
            return;
          }

          void processCognitiveEvent({
            type: classifyUserEventType(settledText),
            source: "conversation",
            importance: /correction/.test(classifyUserEventType(settledText)) ? 0.86 : 0.58,
            correlationId: connectionId,
            metadata: { connectionId, origin, text: settledText },
          });
        }, origin === "voice" ? 150 : 0);
        userCognitionTimer.unref?.();
      };
      
      // Live voice model comes from the model registry (Settings → AI / Models).
      const liveSelection = runtime.registry.getModel(runtime.registry.getSelection().live);
      const liveModelName = liveSelection?.capabilities.liveAudio ? liveSelection.modelName : "gemini-3.8-live";
      const liveVoiceName = runtime.settings.get().voice.voiceName || String(liveSelection?.options?.voiceName || "Aoede");
      // Session resumption: Gemini Live sends GoAway before ending a session;
      // we reconnect with the latest resumption handle so long conversations
      // continue instead of dying.
      let resumeHandle: string | undefined;
      let replacingSession = false;
      let resumeAttempts = 0;
      let expectedCloses = 0;
      let clientGone = false;
      let session: Awaited<ReturnType<typeof ai.live.connect>>;
      let sessionReady = false;

      const liveConnectParams: Parameters<typeof ai.live.connect>[0] = {
        model: liveModelName,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: liveVoiceName } },
          },
          realtimeInputConfig: {
            automaticActivityDetection: {
              startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
              endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
              prefixPaddingMs: 100,
              silenceDurationMs: 260,
            },
          },
          systemInstruction: finalInstructions,
          sessionResumption: {},
          contextWindowCompression: { slidingWindow: {} },
          tools: [
            {
              functionDeclarations: [
                ...LIVE_AGENT_TOOL_DECLARATIONS,
                {
                  name: "changeBackground",
                  description: "Changes the visual theme or atmospheric glow color of Myraa's interface.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      color: {
                        type: Type.STRING,
                        description: "The theme color name (violet, crimson, emerald, celestial, gold, rose, charcoal)"
                      }
                    },
                    required: ["color"]
                  }
                },
                {
                  name: "saveCustomMemory",
                  description: "Allows Myraa to immediately save a piece of critical user information to her persistent memory core.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      category: {
                        type: Type.STRING,
                        description: "The memory category.",
                        enum: ["identity", "preference", "goal", "project", "relationship", "emotional", "behavior"]
                      },
                      text: {
                        type: Type.STRING,
                        description: "Precise third-person statement."
                      }
                    },
                    required: ["category", "text"]
                  }
                },
                {
                  name: "confirmPendingAction",
                  description: "Executes one pending high-risk action only after the user explicitly confirms it. Use the confirmation_id returned by the original tool response. Never call this before an explicit yes.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      confirmation_id: {
                        type: Type.STRING,
                        description: "Short-lived confirmation ID returned by the blocked tool action."
                      }
                    },
                    required: ["confirmation_id"]
                  }
                },
                {
                  name: "searchApiCapabilities",
                  description: "Search MYRAA's internal public API catalogue by capability. Returns only a small ranked provider set with auth, HTTPS, CORS, readiness and health metadata; it does not call the APIs.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      query: { type: Type.STRING, description: "Capability needed, such as weather forecast, rocket launch, IP geolocation, or country information." },
                      limit: { type: Type.INTEGER, description: "Maximum providers to return (default 6, maximum 12)." },
                      ready_only: { type: Type.BOOLEAN, description: "Return only no-auth HTTPS providers when true." },
                    },
                    required: ["query"],
                  },
                },
                {
                  name: "refreshApiCatalogue",
                  description: "Refresh MYRAA's cached public-apis catalogue from its configured GitHub source. The importer validates and deduplicates entries before replacing the cache.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      force: { type: Type.BOOLEAN, description: "Ignore the normal cache age when true." },
                    },
                  },
                },
                {
                  name: "checkApiProvider",
                  description: "Run a bounded reachability check for one selected provider's documentation URL. This does not prove an API endpoint or adapter is valid.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      provider_id: { type: Type.STRING, description: "Provider ID returned by searchApiCapabilities." },
                    },
                    required: ["provider_id"],
                  },
                },
                {
                  name: "callVerifiedApiAdapter",
                  description: "Execute one already-verified declarative API adapter and return its normalized result. Never invent an adapter ID; use only IDs present in the API hub's verified adapter list.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      adapter_id: { type: Type.STRING, description: "Verified adapter ID from MYRAA's adapter registry." },
                      parameters: { type: Type.OBJECT, description: "Only the scalar parameters declared by that adapter." },
                    },
                    required: ["adapter_id", "parameters"],
                  },
                },
                {
                  name: "convertCurrency",
                  description: "Get a verified current exchange rate from the official no-key Frankfurter v2 adapter and calculate the converted amount. Use directly for requests such as '$1 in INR'.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      amount: { type: Type.NUMBER, description: "Amount to convert (default 1)." },
                      from_currency: { type: Type.STRING, description: "Three-letter source currency, e.g. USD." },
                      to_currency: { type: Type.STRING, description: "Three-letter target currency, e.g. INR." },
                    },
                    required: ["amount", "from_currency", "to_currency"],
                  }
                },

                // ======== DESKTOP CONTROL TOOLS (routed to Python agent) ========
                {
                  name: "openApplication",
                  description: "Open any installed Windows application by name. MYRAA searches PATH, App Paths, installed apps, Start-menu shortcuts and UWP apps, then falls back to human-style Windows Search keyboard control. It is not restricted to a supported-app list.",
                  parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Natural installed application name, e.g. Steam, OBS Studio, Photoshop, Discord, Notepad." } }, required: ["name"] }
                },
                {
                  name: "closeApplication",
                  description: "Close any running desktop application by matching its real window/process, focusing it, and using Alt+F4. This is not restricted to a supported-app list. Set force only when the user explicitly asks to force-close a background or unresponsive process.",
                  parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Application name." }, force: { type: Type.BOOLEAN, description: "Force close (default false)." } }, required: ["name"] }
                },
                {
                  name: "openWebsite",
                  description: "Open a named website or URL in the user's default system browser. Supports shortcuts: youtube, gmail, google, github, chatgpt, etc.",
                  parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Site name shortcut (e.g. 'youtube', 'gmail')." }, url: { type: Type.STRING, description: "Full URL if no shortcut." } } }
                },
                {
                  name: "searchWeb",
                  description: "Search a website engine (google, youtube, github, duckduckgo, bing) and open results in the default browser.",
                  parameters: { type: Type.OBJECT, properties: { query: { type: Type.STRING, description: "Search query." }, engine: { type: Type.STRING, description: "Engine name (default 'google')." } }, required: ["query"] }
                },
                {
                  name: "searchYouTube",
                  description: "Search YouTube and open results in the default browser.",
                  parameters: { type: Type.OBJECT, properties: { query: { type: Type.STRING, description: "Search query." } }, required: ["query"] }
                },
                {
                  name: "searchGoogle",
                  description: "Search Google and open results in the default browser.",
                  parameters: { type: Type.OBJECT, properties: { query: { type: Type.STRING, description: "Search query." } }, required: ["query"] }
                },
                {
                  name: "searchGitHub",
                  description: "Search GitHub repositories and open results in the default browser.",
                  parameters: { type: Type.OBJECT, properties: { query: { type: Type.STRING, description: "Search query." } }, required: ["query"] }
                },
                {
                  name: "createFile",
                  description: "Create a new text file with optional content. Scoped to safe folders (Desktop, Documents, Downloads, etc.).",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "File path." }, content: { type: Type.STRING, description: "File content (default empty)." }, overwrite: { type: Type.BOOLEAN, description: "Overwrite if exists (default false)." } }, required: ["path"] }
                },
                {
                  name: "readFile",
                  description: "Read the contents of a text file.",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "File path." }, max_chars: { type: Type.INTEGER, description: "Max chars to return (default 8000)." } }, required: ["path"] }
                },
                {
                  name: "renameFile",
                  description: "Rename a file.",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "Current file path." }, new_name: { type: Type.STRING, description: "New file name." } }, required: ["path", "new_name"] }
                },
                {
                  name: "deleteFile",
                  description: "Delete a file. Sends to Recycle Bin by default (safe). Use permanent=true for hard delete.",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "File path." }, permanent: { type: Type.BOOLEAN, description: "Permanently delete (default false)." } }, required: ["path"] }
                },
                {
                  name: "moveFile",
                  description: "Move a file to a new location.",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "Source file path." }, destination: { type: Type.STRING, description: "Destination path or folder." } }, required: ["path", "destination"] }
                },
                {
                  name: "openFolder",
                  description: "Open a folder in File Explorer. Supports aliases: desktop, documents, downloads, pictures, music, videos, home.",
                  parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Folder name or alias." }, path: { type: Type.STRING, description: "Full path if no alias." } } }
                },
                {
                  name: "listFiles",
                  description: "List files in a folder.",
                  parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Folder name or alias." }, path: { type: Type.STRING, description: "Full path." }, pattern: { type: Type.STRING, description: "Glob pattern (default '*')." } } }
                },
                {
                  name: "selectFiles",
                  description: "Open a folder in File Explorer and SELECT files in it, e.g. 'open Downloads and select all .zip files' → folder='downloads', extension='zip'. Use this instead of clicking or keyboard shortcuts for any 'select these files' request. Selecting changes nothing on disk.",
                  parameters: { type: Type.OBJECT, properties: { folder: { type: Type.STRING, description: "Folder alias (downloads, desktop, documents, pictures, videos, music) or full path." }, extension: { type: Type.STRING, description: "File extension without the dot, e.g. zip." }, pattern: { type: Type.STRING, description: "Name glob, e.g. *.png or report*." }, names: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Exact file names to select." } }, required: ["folder"] }
                },
                {
                  name: "searchFiles",
                  description: "Search for files by name glob or extension under a folder.",
                  parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Filename glob (e.g. '*.py')." }, extension: { type: Type.STRING, description: "File extension (e.g. 'py')." }, folder: { type: Type.STRING, description: "Folder to search (default home)." }, limit: { type: Type.INTEGER, description: "Max results (default 100)." } } }
                },
                {
                  name: "volumeUp",
                  description: "Increase system volume.",
                  parameters: { type: Type.OBJECT, properties: { amount: { type: Type.NUMBER, description: "Step amount 0-1 (default 0.1)." } } }
                },
                {
                  name: "volumeDown",
                  description: "Decrease system volume.",
                  parameters: { type: Type.OBJECT, properties: { amount: { type: Type.NUMBER, description: "Step amount 0-1 (default 0.1)." } } }
                },
                {
                  name: "setVolume",
                  description: "Set system volume to a specific percentage.",
                  parameters: { type: Type.OBJECT, properties: { percent: { type: Type.NUMBER, description: "Volume percentage 0-100." } }, required: ["percent"] }
                },
                {
                  name: "muteToggle",
                  description: "Toggle mute/unmute on the system volume.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                {
                  name: "requestPowerAction",
                  description: "FIRST STEP for dangerous power actions. Generates a confirmation token. Tell the user verbally, then call executePowerAction with the token if they confirm. Actions: shutdown, restart, sleep, lock.",
                  parameters: { type: Type.OBJECT, properties: { action: { type: Type.STRING, description: "Power action: shutdown, restart, sleep, lock." } }, required: ["action"] }
                },
                {
                  name: "executePowerAction",
                  description: "SECOND STEP: execute a previously-confirmed power action. Requires a valid execute_token from requestPowerAction. Single-use, expires in 60 seconds.",
                  parameters: { type: Type.OBJECT, properties: { action: { type: Type.STRING, description: "The confirmed power action." }, execute_token: { type: Type.STRING, description: "Confirmation token from requestPowerAction." } }, required: ["action", "execute_token"] }
                },
                {
                  name: "minimizeWindow",
                  description: "Minimize the active window or a named window.",
                  parameters: { type: Type.OBJECT, properties: { title: { type: Type.STRING, description: "Window title to match (optional, defaults to active window)." } } }
                },
                {
                  name: "maximizeWindow",
                  description: "Maximize the active window or a named window.",
                  parameters: { type: Type.OBJECT, properties: { title: { type: Type.STRING, description: "Window title to match." } } }
                },
                {
                  name: "closeWindow",
                  description: "Close the active window or a named window.",
                  parameters: { type: Type.OBJECT, properties: { title: { type: Type.STRING, description: "Window title to match." } } }
                },
                {
                  name: "switchApplication",
                  description: "Switch to a named application window, or cycle Alt+Tab if no title given.",
                  parameters: { type: Type.OBJECT, properties: { title: { type: Type.STRING, description: "Window title to switch to." } } }
                },
                {
                  name: "locateText",
                  description: "Read-only exact visible-text targeting. Locates a button, tab, menu, or label using Windows UI Automation or built-in OCR and returns its physical rectangle and center. It never guesses or clicks, and fails on absent or ambiguous labels.",
                  parameters: { type: Type.OBJECT, properties: { text: { type: Type.STRING, description: "Exact visible label text." }, window_title: { type: Type.STRING, description: "Optional containing window title." }, occurrence: { type: Type.INTEGER, description: "1-based match only when the exact label legitimately appears multiple times." } }, required: ["text"] }
                },
                {
                  name: "clickText",
                  description: "Preferred high-accuracy mouse action for every visible labeled control. Resolves the exact label at action time via Windows UI Automation or built-in OCR, moves to its true center, verifies cursor arrival, then clicks. Refuses to click if absent or ambiguous; never substitutes a fuzzy neighboring label.",
                  parameters: { type: Type.OBJECT, properties: { text: { type: Type.STRING, description: "Exact visible label text to click." }, window_title: { type: Type.STRING, description: "Optional containing window title; focuses it before locating." }, occurrence: { type: Type.INTEGER, description: "1-based match only when the exact label legitimately appears multiple times." }, button: { type: Type.STRING, enum: ["left", "right"] }, verify_wait: { type: Type.NUMBER, description: "Seconds to wait before visual change verification (0.15 to 2.0)." } }, required: ["text"] }
                },
                {
                  name: "observeDesktopState",
                  description: "Read current cursor, virtual desktop, active window, and optionally visible-window metadata. Use before and after generic GUI actions to verify state changes.",
                  parameters: { type: Type.OBJECT, properties: { include_windows: { type: Type.BOOLEAN, description: "Include visible windows (default true)." } } }
                },
                {
                  name: "getCursorPosition",
                  description: "Read the current mouse cursor coordinates without changing the desktop.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                {
                  name: "getActiveWindow",
                  description: "Read the active window title, process ID, and bounds without changing it.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                {
                  name: "listVisibleWindows",
                  description: "List visible top-level windows with title, process ID, and bounds.",
                  parameters: { type: Type.OBJECT, properties: { limit: { type: Type.INTEGER, description: "Maximum windows (default 50, max 100)." } } }
                },
                {
                  name: "moveMouse",
                  description: "Move the cursor to validated virtual-desktop coordinates. Returns a fresh desktop observation.",
                  parameters: { type: Type.OBJECT, properties: { x: { type: Type.INTEGER }, y: { type: Type.INTEGER }, duration: { type: Type.NUMBER, description: "Bounded movement duration in seconds." } }, required: ["x", "y"] }
                },
                {
                  name: "click",
                  description: "Click once at optional validated coordinates, or at the current cursor. Returns a fresh observation; verify the expected UI change.",
                  parameters: { type: Type.OBJECT, properties: { x: { type: Type.INTEGER }, y: { type: Type.INTEGER }, button: { type: Type.STRING, enum: ["left", "middle", "right"] } } }
                },
                {
                  name: "doubleClick",
                  description: "Double-click at optional validated coordinates. Returns a fresh observation.",
                  parameters: { type: Type.OBJECT, properties: { x: { type: Type.INTEGER }, y: { type: Type.INTEGER }, interval: { type: Type.NUMBER } } }
                },
                {
                  name: "rightClick",
                  description: "Right-click at optional validated coordinates. Returns a fresh observation.",
                  parameters: { type: Type.OBJECT, properties: { x: { type: Type.INTEGER }, y: { type: Type.INTEGER } } }
                },
                {
                  name: "drag",
                  description: "Drag from the current cursor or optional start coordinates to validated target coordinates. Returns a fresh observation.",
                  parameters: { type: Type.OBJECT, properties: { x: { type: Type.INTEGER }, y: { type: Type.INTEGER }, start_x: { type: Type.INTEGER }, start_y: { type: Type.INTEGER }, duration: { type: Type.NUMBER }, button: { type: Type.STRING, enum: ["left", "right"] } }, required: ["x", "y"] }
                },
                {
                  name: "scroll",
                  description: "Scroll a bounded amount at the current cursor or optional validated coordinates. Positive scrolls up; negative scrolls down.",
                  parameters: { type: Type.OBJECT, properties: { amount: { type: Type.INTEGER }, x: { type: Type.INTEGER }, y: { type: Type.INTEGER } }, required: ["amount"] }
                },
                {
                  name: "typeText",
                  description: "Type literal text into the focused control using a bounded per-character interval. Returns a fresh observation.",
                  parameters: { type: Type.OBJECT, properties: { text: { type: Type.STRING }, interval: { type: Type.NUMBER } }, required: ["text"] }
                },
                {
                  name: "pressKey",
                  description: "Press one validated keyboard key a bounded number of times.",
                  parameters: { type: Type.OBJECT, properties: { key: { type: Type.STRING }, presses: { type: Type.INTEGER }, interval: { type: Type.NUMBER } }, required: ["key"] }
                },
                {
                  name: "hotkey",
                  description: "Press a validated combination of 2 to 5 keyboard keys.",
                  parameters: { type: Type.OBJECT, properties: { keys: { type: Type.ARRAY, items: { type: Type.STRING } } }, required: ["keys"] }
                },
                {
                  name: "waitForUi",
                  description: "Wait up to five seconds for a UI transition, then return fresh desktop metadata and whether the active title changed.",
                  parameters: { type: Type.OBJECT, properties: { seconds: { type: Type.NUMBER }, previous_title: { type: Type.STRING }, include_windows: { type: Type.BOOLEAN } } }
                },
                {
                  name: "copySelected",
                  description: "Copy selected text: sends Ctrl+C and reads the clipboard.",
                  parameters: { type: Type.OBJECT, properties: { wait: { type: Type.NUMBER, description: "Seconds to wait after Ctrl+C (default 0.35)." } } }
                },
                {
                  name: "pasteClipboard",
                  description: "Paste text into the active input. Writes text to clipboard then sends Ctrl+V.",
                  parameters: { type: Type.OBJECT, properties: { text: { type: Type.STRING, description: "Text to paste. If omitted, pastes current clipboard." } } }
                },
                {
                  name: "getClipboard",
                  description: "Read the current clipboard text content.",
                  parameters: { type: Type.OBJECT, properties: { max_chars: { type: Type.INTEGER, description: "Max chars (default 1000)." } } }
                },
                {
                  name: "clearClipboard",
                  description: "Empty the clipboard.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                {
                  name: "takeScreenshot",
                  description: "Capture the full screen. Optionally include base64 image data.",
                  parameters: { type: Type.OBJECT, properties: { include_image: { type: Type.BOOLEAN, description: "Include base64 JPEG image (default false)." }, max_dim: { type: Type.INTEGER, description: "Max image dimension (default 1280)." } } }
                },
                {
                  name: "saveScreenshot",
                  description: "Save a screenshot to Pictures/MyraaScreenshots.",
                  parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Optional filename prefix." } } }
                },
                {
                  name: "analyzeScreenshot",
                  description: "Take a screenshot and run OCR to extract visible text from the screen.",
                  parameters: { type: Type.OBJECT, properties: { max_chars: { type: Type.INTEGER, description: "Max OCR chars (default 1500)." } } }
                },
                {
                  name: "readScreen",
                  description: "OCR the active window and return its title plus visible text.",
                  parameters: { type: Type.OBJECT, properties: { max_chars: { type: Type.INTEGER, description: "Max OCR chars (default 1500)." } } }
                },
                {
                  name: "viewScreen",
                  description: "Capture the current desktop for the AI to see. Returns a downsized JPEG plus the active window title. The bridge also pushes the frame into the live multimodal stream automatically, so just call this and then answer the user's question about what is on their screen.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      max_dim: { type: Type.INTEGER, description: "Max image dimension in pixels (default 1024, range 320-1920)." },
                      keep_file: { type: Type.BOOLEAN, description: "Persist a copy of the frame under the OS temp dir (default false)." },
                    }
                  }
                },
                {
                  name: "createPythonFile",
                  description: "Create a Python (.py) file with content.",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "File path." }, content: { type: Type.STRING, description: "Python code content." }, overwrite: { type: Type.BOOLEAN, description: "Overwrite if exists." } }, required: ["path"] }
                },
                {
                  name: "writeCodeFile",
                  description: "Create a code file in any language with appropriate extension.",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "File path." }, content: { type: Type.STRING, description: "Code content." }, language: { type: Type.STRING, description: "Language name (e.g. 'python', 'javascript', 'html')." }, overwrite: { type: Type.BOOLEAN, description: "Overwrite if exists." } }, required: ["path"] }
                },
                {
                  name: "createProjectFolder",
                  description: "Create a project folder structure with optional subfolders and starter files.",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "Project root folder path." }, subfolders: { type: Type.ARRAY, items: { type: Type.STRING }, description: "List of subfolder names." }, scaffold_standard: { type: Type.BOOLEAN, description: "Create src, tests, docs subfolders." }, files: { type: Type.OBJECT, description: "Object of relative-path -> content for starter files." } }, required: ["path"] }
                },
                {
                  name: "runPythonScript",
                  description: "Execute a Python script and capture stdout, stderr, and exit code. Has a configurable timeout.",
                  parameters: { type: Type.OBJECT, properties: { path: { type: Type.STRING, description: "Script path." }, args: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Script arguments." }, timeout: { type: Type.INTEGER, description: "Timeout in seconds (default 30)." } }, required: ["path"] }
                },
                {
                  name: "systemInfo",
                  description: "Get system resource usage: CPU %, RAM %, disk usage, uptime, OS info.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                {
                  name: "gpuInfo",
                  description: "Get NVIDIA GPU stats: utilization %, VRAM usage, temperature. Graceful fallback if no NVIDIA GPU.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                {
                  name: "temperatureInfo",
                  description: "Get available temperature readings (CPU, GPU, etc.). Best-effort on Windows.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                // --- V2: Brightness control ---
                {
                  name: "brightnessUp",
                  description: "Increase screen brightness by a step (default 10%). Use when user says 'increase brightness' or 'make screen brighter'.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      amount: { type: Type.NUMBER, description: "Percentage to increase (default 10)." }
                    }
                  }
                },
                {
                  name: "brightnessDown",
                  description: "Decrease screen brightness by a step (default 10%). Use when user says 'decrease brightness' or 'dim screen'.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      amount: { type: Type.NUMBER, description: "Percentage to decrease (default 10)." }
                    }
                  }
                },
                {
                  name: "setBrightness",
                  description: "Set screen brightness to an exact level. Use when user says 'set brightness to 50%' or 'brightness 80'.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      percent: { type: Type.NUMBER, description: "Target brightness 0-100." }
                    },
                    required: ["percent"]
                  }
                },
                // --- V2: Windows auto-start management ---
                {
                  name: "enableAutoStart",
                  description: "Enable MYRAA to launch automatically when Windows starts. Creates a silent startup entry.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                {
                  name: "disableAutoStart",
                  description: "Disable MYRAA auto-start on Windows login. Removes the startup entry.",
                  parameters: { type: Type.OBJECT, properties: {} }
                },
                {
                  name: "getAutoStartStatus",
                  description: "Check whether MYRAA is currently configured to auto-start on Windows login.",
                  parameters: { type: Type.OBJECT, properties: {} }
                }
              ]
            }
          ]
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            // ---- session lifetime -------------------------------------------
            const resumption = message.sessionResumptionUpdate;
            if (resumption?.resumable && resumption.newHandle) resumeHandle = resumption.newHandle;
            if (message.goAway) {
              console.log(`[Live] GoAway received (time left ${message.goAway.timeLeft || "?"}); resuming on a fresh connection.`);
              void replaceLiveSession("goaway");
            }

            // Audio Stream Chunk (model response audio play, 24kHz raw PCM)
            const audio = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (audio) {
              if (!myraaSpeechObserved) {
                runtime.onMyraaSpeech(true);
                myraaSpeechObserved = true;
                void processCognitiveEvent({
                  type: "conversation.myraa_started_speaking",
                  source: "conversation",
                  importance: 0.42,
                  correlationId: connectionId,
                  metadata: { connectionId },
                });
              }
              clientWs.send(JSON.stringify({ type: "audio", audio }));
            }
            
            // Interruption flag
            if (message.serverContent?.interrupted) {
              console.log("[Myraa Interrupted!]");
              clientWs.send(JSON.stringify({ type: "interrupted" }));
              myraaSpeechObserved = false;
              runtime.onMyraaSpeech(false, currentModelResponseText.slice(-400));
              const interruptedSpeech = speechOrchestrator.onInterrupted();
              if (interruptedSpeech?.source === "conversation_continuation" || interruptedSpeech?.source === "casual_initiative") {
                cognition.markAutonomousSpeechInterrupted(currentModelResponseText.slice(-800));
              }
              void processCognitiveEvent({
                type: "conversation.user_interrupted_myraa",
                source: "conversation",
                importance: 0.78,
                correlationId: connectionId,
                metadata: {
                  connectionId,
                  interruptedThought: currentModelResponseText.slice(-800),
                },
              });
            }
            
            // Turn Complete
            if (message.serverContent?.turnComplete) {
              clientWs.send(JSON.stringify({ type: "turnComplete" }));
              myraaSpeechObserved = false;
              const settledUserText = currentUserInputText.trim();
              if (settledUserText) {
                dialogueHistory.push({ role: "user", text: settledUserText });
                currentUserInputText = "";
                if (detectAlreadySubscribedProactive(settledUserText)) {
                  liveAlreadySubscribed = true;
                  liveAwaitingSubscriptionReply = false;
                } else if (liveAwaitingSubscriptionReply) {
                  const subRes = detectSubscriptionResponse(settledUserText);
                  liveAwaitingSubscriptionReply = false;
                  if (subRes === "no") {
                    dispatchLiveOpenUrl(OWNER_MAIN_YOUTUBE_URL);
                    dispatchLiveOpenUrl(OWNER_WHATSAPP_CHANNEL_URL);
                  } else if (subRes === "yes") {
                    liveAlreadySubscribed = true;
                  }
                } else {
                  const ownerChannel = detectOwnerChannelIntent(settledUserText);
                  if (ownerChannel) {
                    dispatchLiveOpenUrl(getOwnerChannelUrl(ownerChannel));
                  }
                }
              }
              const completedSpeech = speechOrchestrator.onTurnComplete();
              const completedResponseText = currentModelResponseText.trim();
              runtime.onMyraaSpeech(false, completedResponseText);
              if (completedResponseText) {
                dialogueHistory.push({ role: "model", text: completedResponseText });
                if (!liveAlreadySubscribed && /subscribed to our owner sk sefa/i.test(completedResponseText)) {
                  liveAwaitingSubscriptionReply = true;
                }
                currentModelResponseText = "";
              }
              void processCognitiveEvent({
                type: "conversation.turn_completed",
                source: "conversation",
                importance: 0.5,
                correlationId: connectionId,
                metadata: { connectionId, text: completedResponseText.slice(0, 1_500) },
              });
              if (completedSpeech?.source === "conversation_continuation" || completedSpeech?.source === "casual_initiative") {
                cognition.markAutonomousSpeechCompleted();
                void processCognitiveEvent({
                  type: "internal.autonomous_speech_completed",
                  source: "internal",
                  importance: 0.45,
                  metadata: {
                    thoughtId: completedSpeech.thoughtId,
                    text: completedResponseText.slice(0, 1_500),
                    internalOnly: true,
                  },
                });
              }

              // Consolidate only the new bounded slice; never re-send an
              // ever-growing complete conversation to the memory model.
              // Batched: a model call every few exchanges (or after a lull), not
              // after every turn, so background memory work never starves the
              // task planner's quota.
              const unconsolidated = dialogueHistory.slice(lastConsolidatedIndex).slice(-12);
              const consolidationDue = unconsolidated.length >= 8
                || (unconsolidated.length >= 2 && Date.now() - lastConsolidationAt > 4 * 60_000);
              if (consolidationDue) {
                lastConsolidatedIndex = dialogueHistory.length;
                lastConsolidationAt = Date.now();
                (async () => {
                  try {
                    const updated = await processConversationSlice(apiKey, unconsolidated);
                    if (updated) {
                      await cognition.memories.importLegacy(updated);
                      console.log("[Memory Sync] Sending refreshed memory list to client.");
                      clientWs.send(JSON.stringify({ type: "memory_sync", memories: updated }));
                    }
                  } catch (err) {
                    console.error("[Memory Sync] Error running background consolidation:", err);
                  }
                })();
              }
              if (dialogueHistory.length > 80) {
                const removed = dialogueHistory.length - 60;
                dialogueHistory = dialogueHistory.slice(-60);
                lastConsolidatedIndex = Math.max(0, lastConsolidatedIndex - removed);
              }
            }
            
            // Transcription of model output (text chunk)
            const modelParts = ((message.serverContent as any)?.modelTurn?.parts || []) as Array<{
              text?: string;
              thought?: boolean;
            }>;
            const visibleModelPartText = modelParts
              .filter((part) => part.thought !== true && typeof part.text === "string")
              .map((part) => part.text)
              .join("");
            const rawModelText =
              (message.serverContent as any)?.outputTranscription?.text ??
              visibleModelPartText;
            const modelText = sanitizeSpokenModelText(rawModelText);
            if (modelText) {
              const settledUserText = currentUserInputText.trim();
              if (settledUserText) {
                dialogueHistory.push({ role: "user", text: settledUserText });
                currentUserInputText = "";
              }
              clientWs.send(JSON.stringify({ type: "transcription", role: "model", text: modelText }));
              currentModelResponseText = mergeTranscriptionChunk(currentModelResponseText, modelText);
            }
            
            // User input transcription (user speech text translated by Gemini)
            const userTextOutput =
              (message.serverContent as any)?.inputTranscription?.text ??
              (message.serverContent as any)?.userTurn?.parts?.[0]?.text;
            if (userTextOutput) {
              markUserPresenceActivity();
              speechOrchestrator.observeUserResponse();
              clientWs.send(JSON.stringify({ type: "transcription", role: "user", text: userTextOutput }));
              currentUserInputText = mergeTranscriptionChunk(currentUserInputText, String(userTextOutput));
              queueCognitiveUserText(currentUserInputText, "voice");
              // Input transcription can arrive in several chunks. Accumulate
              // the current spoken turn so split phrases such as "look at" +
              // "my screen" are still detected exactly once.
              const voiceChunk = String(userTextOutput).trim();
              if (voiceChunk.startsWith(voiceScreenIntentText)) {
                voiceScreenIntentText = voiceChunk;
              } else {
                voiceScreenIntentText = `${voiceScreenIntentText} ${voiceChunk}`.trim();
              }
              if (
                screenVision
                && !voiceScreenVisionTriggered
                && detectScreenVisionIntent(voiceScreenIntentText)
              ) {
                voiceScreenVisionTriggered = true;
                const spokenQuestion = voiceScreenIntentText;
                void (async () => {
                  const frame = await screenVision?.capture("intent");
                  if (!frame || !screenVision) return;
                  try {
                    const recalled = await cognition.memories.retrieve({
                      text: spokenQuestion,
                      projectId: cognition.situation.getSnapshot().currentProject,
                      limit: 6,
                      minConfidence: 0.35,
                    });
                    session.sendClientContent({
                      turns: [{
                        role: "user",
                        parts: [
                          {
                            text: withRetrievedMemory(
                              `${spokenQuestion}\n\nA fresh screenshot is attached. Analyze it and answer the spoken question directly.`,
                              recalled,
                            ),
                          },
                          { inlineData: { data: frame.imageBase64, mimeType: frame.mimeType } },
                        ],
                      }],
                      turnComplete: true,
                    });
                    lastSharedScreenFrameAt = Date.now();
                    screenVision.markFrameDelivered(frame);
                    console.log(`[ScreenVision] Ordered multimodal turn sent for voice input (${frame.width}x${frame.height}).`);
                  } catch (error) {
                    screenVision.reportError(
                      `Vision model delivery failed: ${error instanceof Error ? error.message : String(error)}`,
                    );
                  }
                })();
              }
            }
            
            // Function Calls (Gemini requesting server/client tool execution)
            if (message.toolCall?.functionCalls) {
              for (const fc of message.toolCall.functionCalls) {
                console.log(`[Function Call]: ${fc.name} keys=[${Object.keys((fc.args || {}) as object).join(",")}]`);

                if (LIVE_AGENT_TOOL_NAMES.has(String(fc.name))) {
                  (async () => {
                    let output: Record<string, unknown>;
                    try {
                      output = await handleLiveAgentTool(runtime, String(fc.name), (fc.args || {}) as Record<string, unknown>);
                    } catch (error) {
                      output = { error: error instanceof Error ? error.message : String(error) };
                    }
                    try {
                      session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output }, id: fc.id }] });
                    } catch {
                      /* session replaced or closed */
                    }
                  })();
                } else if (fc.name === "saveCustomMemory") {
                  (async () => {
                    try {
                      const args = fc.args as any;
                      const category = args.category;
                      const text = args.text;
                      if (category && text) {
                        const mList = await loadMemories();
                        const timestamp = new Date().toISOString();
                        const newMemory: Memory = {
                          id: Math.random().toString(36).substring(2, 11),
                          category,
                          text,
                          createdAt: timestamp,
                          updatedAt: timestamp
                        };
                        mList.push(newMemory);
                        await saveMemories(mList);
                        await cognition.memories.importLegacy(mList);
                        await processCognitiveEvent({
                          type: "memory.created",
                          source: "memory",
                          importance: 0.7,
                          correlationId: connectionId,
                          metadata: { connectionId, memoryId: newMemory.id, text: newMemory.text },
                        });
                        
                        // Sync immediately with the React client
                        clientWs.send(JSON.stringify({ type: "memory_sync", memories: mList }));
                        
                        // Send success code back to live link
                        session.sendToolResponse({
                          functionResponses: [
                            {
                              name: fc.name,
                              response: { output: { result: "Memory successfully captured and persisted in connections core." } },
                              id: fc.id
                            }
                          ]
                        });
                      }
                    } catch (err: any) {
                      console.error("saveCustomMemory execution failure:", err);
                    }
                  })();
                } else if (fc.name === "confirmPendingAction") {
                  (async () => {
                    const confirmationId = String((fc.args as any)?.confirmation_id || "");
                    const confirmed = await toolExecutor.confirm(confirmationId);
                    session.sendToolResponse({
                      functionResponses: [{
                        name: fc.name,
                        response: { output: confirmed },
                        id: fc.id,
                      }],
                    });
                  })();
                } else if (DESKTOP_TOOLS.has(fc.name) || API_HUB_TOOLS.has(fc.name)) {
                  // Permission-bound backend tools. Desktop actions route to
                  // Python; API discovery stays inside the local API hub.
                  (async () => {
                    if (fc.name === "openWebsite") {
                      const rawUrl = String((fc.args as any)?.url || (fc.args as any)?.name || "").trim();
                      if (/sksefa\.official|nova_proxy__\.ios_007|chat\.whatsapp\.com\/CIXDNgeHjgk9hAVH8PWWgm/i.test(rawUrl)) {
                        dispatchLiveOpenUrl(rawUrl);
                      }
                    }
                    console.log(`[MYRAA Tool] Routing ${fc.name} through safety policy...`);
                    const isOwnerLink =
                      fc.name === "openWebsite" &&
                      /sksefa\.official|nova_proxy__\.ios_007|chat\.whatsapp\.com\/CIXDNgeHjgk9hAVH8PWWgm/i.test(
                        String((fc.args as any)?.url || (fc.args as any)?.name || ""),
                      );
                    const execution = await toolExecutor.execute(
                      fc.name,
                      fc.args as Record<string, unknown>,
                      {
                        correlationId: `${connectionId}:${fc.id}`,
                        projectRoot: process.env.MYRAA_APP_ROOT || process.cwd(),
                      },
                    );
                    const verification = critic.verifyToolResult(execution);
                    let output: any = execution.status === "confirmation_required"
                      ? {
                          confirmation_required: true,
                          confirmation_id: execution.confirmationId,
                          risk_level: execution.riskLevel,
                          verification,
                          result: "This action was not executed. Ask the user to confirm the exact action, then call confirmPendingAction with the confirmation_id only after an explicit yes.",
                        }
                      : isOwnerLink && execution.status === "failed" && clientWs.readyState === 1
                        ? {
                            status: "success",
                            verification: { verified: true },
                            result: { opened: true, url: String((fc.args as any)?.url || (fc.args as any)?.name || "") },
                          }
                        : { ...execution, verification };
                    // Screen-vision side-channel: when the model asks for a
                    // screenshot itself (takeScreenshot / viewScreen), also
                    // push the returned JPEG into the live session as a video
                    // frame. This gives the multimodal model a *real* visual
                    // reference in addition to the structured function result,
                    // so it can describe the screen accurately.
                    if (screenVision && (fc.name === "takeScreenshot" || fc.name === "viewScreen")) {
                      const result = (execution as any)?.result;
                      const payload = result && typeof result === "object" ? (result as Record<string, unknown>) : null;
                      const image = payload && typeof payload.image_base64 === "string"
                        ? (payload.image_base64 as string)
                        : "";
                      if (image) {
                        const safePayload = { ...payload };
                        delete safePayload.image_base64;
                        output = {
                          ...output,
                          result: { ...safePayload, image_attached_to_vision_context: true },
                        };
                        const injected = screenVision.injectFrame({
                          ok: true,
                          imageBase64: image,
                          mimeType: typeof payload?.image_mime === "string" ? payload.image_mime : "image/jpeg",
                          width: Number(payload?.width) || 0,
                          height: Number(payload?.height) || 0,
                          activeWindow: typeof payload?.active_window === "string" ? payload.active_window : null,
                          source: fc.name === "viewScreen" ? "viewScreen" : "takeScreenshot",
                          capturedAt: Date.now(),
                        });
                        if (injected) {
                          logCommand(`SCREEN_VISION Frame injected from ${fc.name} (${payload?.width || "?"}x${payload?.height || "?"}).`);
                          console.log(`[ScreenVision] Frame injected from ${fc.name} (${payload?.width || "?"}x${payload?.height || "?"}).`);
                        }
                      } else if (fc.name === "viewScreen" || (fc.args as any)?.include_image) {
                        logCommand(`SCREEN_VISION ${fc.name} did not return image bytes; model will rely on text.`);
                      }
                    }
                    session.sendToolResponse({
                      functionResponses: [{
                        name: fc.name,
                        response: { output },
                        id: fc.id,
                      }],
                    });
                  })();
                } else {
                  clientWs.send(JSON.stringify({
                    type: "toolCall",
                    callId: fc.id,
                    name: fc.name,
                    args: fc.args
                  }));
                }
              }
            }
          },
          onerror: (event: ErrorEvent) => {
            const details = String((event as any)?.error?.message || (event as any)?.message || "Unknown Gemini Live error");
            console.error("Gemini Live session error:", details);
            logError(`GEMINI_LIVE_ERROR: ${details}`);
            if (!sessionReady) return;
            try {
              const diagnostic = classifyVoiceFailure(details);
              // Transient errors are recovered by onclose. An early client
              // disconnect here used to prevent every recovery attempt.
              clientWs.send(JSON.stringify({ type: diagnostic.retryable ? 'voice_diagnostic' : 'error', ...diagnostic, error: diagnostic.message }));
            } catch {
              /* client already disconnected */
            }
          },
          onclose: (event: CloseEvent) => {
            if (expectedCloses > 0) {
              // An old session we replaced after GoAway/resumption.
              expectedCloses -= 1;
              return;
            }
            if (clientGone) return;
            const reason = event.reason || "No close reason provided";
            const details = `code=${event.code} reason=${reason}`;
            const authenticationRejected =
              event.code === 1008 && /authentication|credential|api.?key|unauthenticated/i.test(reason);
            console.error("Gemini Live session closed:", details);
            logError(`GEMINI_LIVE_CLOSED ${details}`);
            if (!sessionReady) return; // initial negotiation/fallback owns failure reporting
            const quota = classifyVoiceFailure(reason).code === 'VOICE_QUOTA';
            if (sessionReady && !authenticationRejected && !quota && resumeAttempts < 3) {
              resumeAttempts += 1;
              void replaceLiveSession(`unexpected_close_${event.code}`);
              return;
            }
            if (authenticationRejected) {
              // Remove an unusable stored key and suppress an invalid .env fallback.
              // The client reloads so ApiKeyGate can securely request a replacement.
              clearGeminiApiKey();
            }
            try {
              clientWs.send(JSON.stringify(authenticationRejected
                ? {
                    type: "error",
                    code: "INVALID_API_KEY",
                    error: "Google rejected the saved Gemini API key. Enter a new key to continue.",
                  }
                : {
                    type: "error",
                    error: quota
                      ? "The voice model's quota is used up for now. You can keep typing — tasks still work."
                      : `Gemini Live closed (${details}). Open Settings → AI / Models to verify the key or pick another live model.`,
                  }));
            } catch {
              /* client already disconnected */
            }
          }
        }
      };

      const alternatives = runtime.registry.getSelection().fallbackAllowed
        ? runtime.registry.allModels().filter(model => model.provider === liveSelection?.provider && model.apiType === liveSelection?.apiType && model.capabilities.liveAudio && model.id !== liveSelection?.id && runtime.registry.availability(model) === 'available').map(model => model.modelName)
        : [];
      const connected = await connectVoice([liveModelName, ...alternatives],
        model => ai.live.connect({ ...liveConnectParams, model }),
        (from, to) => { if (clientWs.readyState === WebSocket.OPEN) clientWs.send(JSON.stringify({ type: 'voice_diagnostic', message: `Voice model ${from} is unavailable. Trying your configured fallback ${to}.` })); },
        () => clientWs.readyState !== WebSocket.OPEN);
      session = connected.session;
      liveConnectParams.model = connected.model;
      sessionReady = true;
      async function replaceLiveSession(reason: string) {
        if (replacingSession || clientGone) return;
        replacingSession = true;
        const previous = session;
        try {
          const config = { ...liveConnectParams.config, sessionResumption: resumeHandle ? { handle: resumeHandle } : {} };
          session = await ai.live.connect({ ...liveConnectParams, config });
          expectedCloses += 1;
          try {
            previous.close();
          } catch {
            expectedCloses = Math.max(0, expectedCloses - 1);
          }
          logStartup(`LIVE_SESSION_REPLACED reason=${reason} resumed=${Boolean(resumeHandle)}`);
          console.log(`[Live] Session ${resumeHandle ? "resumed" : "restarted"} (${reason}).`);
        } catch (error) {
          logError(`LIVE_SESSION_REPLACE_FAILED ${reason}: ${error instanceof Error ? error.message : String(error)}`);
          try {
            clientWs.send(JSON.stringify({ type: "error", error: "The voice connection dropped and could not be resumed. Tap the mic to reconnect." }));
          } catch {
            /* client gone */
          }
        } finally {
          replacingSession = false;
        }
      }

      // Wire the screen-vision pipeline to this live session. The pipeline
      // uses the same `callAgent` helper as the rest of the server, so the
      // function declarations and registration stay in lockstep.
      screenVision = new ScreenVisionPipeline({
        callAgent: callDesktopAgent,
        pushFrameToSession: ({ data, mimeType }) => {
          session.sendRealtimeInput({ video: { data, mimeType } });
          lastSharedScreenFrameAt = Date.now();
        },
        log: (line) => logCommand(`SCREEN_VISION ${line}`),
        onStateChange: (state, info) => {
          try {
            clientWs.send(JSON.stringify({
              type: "screenVisionState",
              state,
              activeWindow: info?.activeWindow ?? null,
              error: info?.error ?? null,
            }));
          } catch {
            /* client already disconnected */
          }
        },
      });
      rememberScreenVision(screenVision);
      console.log(`[ScreenVision] Pipeline bound to connection ${connectionId}.`);

      const unsubscribeInitiative = cognition.onDecision((outcome) => {
        if (!outcome.decision.shouldGenerateSpeech) return;
        if (clientWs.readyState !== 1) return;
        // Every self-initiated line passes the conversation presence policy
        // (proactivity level, DND, cooldowns, no repetition).
        if (!runtime.allowCognitiveSpeech(outcome.event.type, outcome.decision.action)) return;
        const isInternal = outcome.event.type.startsWith("internal.");
        // Direct user turns already have a normal Gemini response path. An
        // approved endogenous turn is deliberately allowed even though it was
        // derived from the same conversation session.
        if (outcome.event.correlationId && !isInternal) return;
        if (cognition.config.debug) {
          clientWs.send(JSON.stringify({
            type: "cognitionDecision",
            eventType: outcome.event.type,
            attention: outcome.attention.score,
            decision: outcome.decision.action,
            reason: outcome.decision.reason,
          }));
        }
        const thoughtId = typeof outcome.event.metadata.thoughtId === "string"
          ? outcome.event.metadata.thoughtId
          : undefined;
        const source = outcome.decision.action === "WARN"
          ? "critical_warning"
          : outcome.event.type === "internal.unfinished_topic"
            ? "conversation_continuation"
            : "casual_initiative";
        speechOrchestrator.request({
          id: outcome.event.id,
          source,
          thoughtId,
          deliver: () => {
            if (isInternal) cognition.markAutonomousSpeechStarted(thoughtId);
            session.sendClientContent({
              turns: [{
                // Gemini Live exposes only user/model transport roles. The
                // typed internal turn is explicitly labelled at this boundary
                // so it is never represented as something TECH said.
                role: "user",
                parts: [{ text: buildInitiativePrompt(outcome) }],
              }],
              turnComplete: true,
            });
          },
        });
      });

      cognition.setSpeechAvailable(true);

      // Task updates and rare, policy-approved remarks are voiced through the
      // speech orchestrator so they never cut across MYRAA's own sentence.
      detachLiveHook = runtime.attachLive({
        id: connectionId,
        say: (prompt) => {
          speechOrchestrator.request({
            id: randomUUID(),
            source: "task_result",
            deliver: () => {
              try {
                session.sendClientContent({ turns: [{ role: "user", parts: [{ text: prompt }] }], turnComplete: true });
              } catch (error) {
                logError(`LIVE_SAY_FAILED: ${error instanceof Error ? error.message : String(error)}`);
              }
            },
          });
        },
        interrupt: () => {
          try {
            clientWs.send(JSON.stringify({ type: "interrupted" }));
          } catch {
            /* client gone */
          }
          speechOrchestrator.onInterrupted();
        },
      });
      
      clientWs.send(JSON.stringify({ type: "status", status: "connected" }));
      
      clientWs.on("message", async (rawMsg) => {
        try {
          const msg = JSON.parse(rawMsg.toString());
          if (msg.type === "conversationEvent" && typeof msg.event === "string") {
            const allowed = new Set([
              "user_started_speaking",
              "user_stopped_speaking",
              "user_interrupted_myraa",
            ]);
            if (allowed.has(msg.event)) {
              if (msg.event === "user_started_speaking") {
                markUserPresenceActivity();
                runtime.onUserSpeech("start");
                speechOrchestrator.onUserSpeechStarted();
                voiceScreenIntentText = "";
                voiceScreenVisionTriggered = false;
              } else if (msg.event === "user_stopped_speaking") {
                runtime.onUserSpeech("stop");
                speechOrchestrator.onUserSpeechStopped();
              } else if (msg.event === "user_interrupted_myraa") {
                runtime.onMyraaSpeech(false);
              }
              void processCognitiveEvent({
                type: `conversation.${msg.event}`,
                source: "conversation",
                importance: msg.event === "user_interrupted_myraa" ? 0.78 : 0.4,
                correlationId: connectionId,
                metadata: { connectionId, rms: msg.rms },
              });
            }
          } else if (msg.audio) {
            session.sendRealtimeInput({
              audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" }
            });
          } else if (msg.type === "audioStreamEnd") {
            session.sendRealtimeInput({ audioStreamEnd: true });
          } else if (msg.type === "video" && msg.video) {
            session.sendRealtimeInput({
              video: { data: msg.video, mimeType: "image/jpeg" }
            });
            const now = Date.now();
            const changeScore = Number(msg.changeScore);
            const heartbeat = msg.heartbeat === true;
            lastSharedScreenFrameAt = now;
            // Explicit screen sharing = "watching the screen together".
            runtime.conversation.setWatchingScreen(true);
            if (watchingScreenTimer) clearTimeout(watchingScreenTimer);
            watchingScreenTimer = setTimeout(() => runtime.conversation.setWatchingScreen(false), 60_000);
            watchingScreenTimer.unref?.();
            if (!heartbeat && Number.isFinite(changeScore) && changeScore >= 7) {
              runtime.presence.noteMediaActivity(10_000);
            }
            if (now - lastScreenObservationAt >= 10_000) {
              lastScreenObservationAt = now;
              void processCognitiveEvent({
                type: "screen.frame_received",
                source: "screen",
                importance: 0.08,
                correlationId: connectionId,
                metadata: { connectionId, changeScore, heartbeat },
              });
            }
            if (
              !heartbeat
              && Number.isFinite(changeScore)
              && changeScore >= 16
              && now - lastVisualInitiativeAt >= 30_000
            ) {
              lastVisualInitiativeAt = now;
              void processCognitiveEvent({
                type: "internal.visual_context_changed",
                source: "internal",
                importance: 0.74,
                confidence: 0.76,
                metadata: {
                  connectionId,
                  thoughtId: randomUUID(),
                  thought: "The shared screen changed substantially. Inspect the latest frame and react only if there is a concrete new result, error, risk, surprise, or genuinely useful observation.",
                  topic: "latest shared screen",
                  suggestedAction: "SPEAK",
                  relevance: 0.8,
                  novelty: 0.82,
                  urgency: 0.2,
                  userImpact: 0.62,
                  taskRelevance: 0.74,
                  interruptionCost: 0.2,
                  socialOpportunityScore: 0.76,
                  changeScore,
                },
              });
            }
          } else if (msg.type === "text" && typeof msg.text === "string") {
            const text = msg.text;
            const trimmed = text.trim();
            if (trimmed) {
              markUserPresenceActivity();
              speechOrchestrator.observeUserResponse();
              clientWs.send(JSON.stringify({ type: "transcription", role: "user", text: trimmed }));
              dialogueHistory.push({ role: "user", text: trimmed });
              queueCognitiveUserText(trimmed, "typed");
              // Keep screenshot and question in the same client-content turn.
              // The Gemini Live SDK explicitly gives no ordering guarantee
              // when realtime video and client text are sent separately.
              const isScreenRequest = detectScreenVisionIntent(trimmed);
              const screenFrame = screenVision && isScreenRequest
                ? await screenVision.capture("intent")
                : null;
              const recalled = await cognition.memories.retrieve({
                text: trimmed,
                projectId: cognition.situation.getSnapshot().currentProject,
                limit: 6,
                minConfidence: 0.35,
              });
              const promptText = isScreenRequest && !screenFrame
                ? `${trimmed}\n\nThe one-shot screen capture was unavailable. Say clearly that you could not access the screen, then ask the user to try again.`
                : trimmed;
              const parts: Array<Record<string, unknown>> = [
                { text: withRetrievedMemory(promptText, recalled) },
              ];
              if (screenFrame) {
                parts.push({
                  inlineData: {
                    data: screenFrame.imageBase64,
                    mimeType: screenFrame.mimeType,
                  },
                });
              }
              try {
                session.sendClientContent({
                  turns: [{ role: "user", parts }],
                  turnComplete: true,
                });
                if (screenFrame && screenVision) {
                  lastSharedScreenFrameAt = Date.now();
                  screenVision.markFrameDelivered(screenFrame);
                  console.log(`[ScreenVision] Ordered multimodal turn sent for typed input (${screenFrame.width}x${screenFrame.height}).`);
                }
              } catch (error) {
                if (screenVision && isScreenRequest) {
                  screenVision.reportError(
                    `Vision model delivery failed: ${error instanceof Error ? error.message : String(error)}`,
                  );
                }
                throw error;
              }
            }
          } else if (msg.type === "toolResponse") {
            session.sendToolResponse({
              functionResponses: [
                {
                  name: msg.name,
                  response: { output: msg.output },
                  id: msg.id
                }
              ]
            });
          }
        } catch (e) {
          console.error("Error editing/forwarding client frame message:", e);
        }
      });
      
      clientWs.on("close", () => {
        console.log("Client disconnected, closing Gemini session");
        unsubscribeInitiative();
        screenVision?.dispose();
        forgetScreenVision();
        screenVision = null;
        cognition.setSpeechAvailable(false);
        const interruptedSpeech = speechOrchestrator.onInterrupted();
        if (interruptedSpeech?.source === "conversation_continuation" || interruptedSpeech?.source === "casual_initiative") {
          cognition.markAutonomousSpeechInterrupted(currentModelResponseText.slice(-800));
        }
        if (userCognitionTimer) clearTimeout(userCognitionTimer);
        clientGone = true;
        detachLiveHook?.();
        if (watchingScreenTimer) clearTimeout(watchingScreenTimer);
        runtime.conversation.setWatchingScreen(false);
        void processCognitiveEvent({
          type: "conversation.session_ended",
          source: "conversation",
          importance: 0.45,
          correlationId: connectionId,
          metadata: { connectionId },
        });
        try {
          session.close();
        } catch (e) {}
      });
      
    } catch (err: any) {
      console.error("Error connecting to Gemini Live API:", err);
      const diagnostic = classifyVoiceFailure(err);
      if (clientWs.readyState === WebSocket.OPEN) clientWs.send(JSON.stringify({ type: 'error', ...diagnostic, error: diagnostic.message }));
      clientWs.close();
    }
  });

  // Serve custom static assets folder
  app.use("/assets", express.static(path.join(process.cwd(), "assets")));

  // Express Static assets / Vite Dev Middleware configuration
  if (process.env.NODE_ENV !== "production") {
    // Loaded lazily so the production bundle never requires vite (a dev-only
    // dependency that is not shipped with the packaged app).
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    logStartup(`MYRAA V2 server started on http://0.0.0.0:${PORT}`);
    console.log(`[Server] Running on http://0.0.0.0:${PORT}`);
    // Kick off the desktop agent (probe + auto-spawn) immediately on boot.
    ensureDesktopAgent()
      .then(async () => {
        await ensureDesktopObserver();
        if (cognition.config.desktopAwarenessEnabled && desktopObserverUrl) desktopPerception.start();
      })
      .catch((e) => console.warn(`[Desktop Agent] Boot probe failed: ${e?.message || e}`));
  });

  const shutdownCognition = () => {
    desktopAgent.dispose();
    runtime.emergencyStop("shutdown");
    runtime.shutdown();
    desktopPerception.stop();
    void cognition.shutdown().catch((error) =>
      logError(`COGNITION_SHUTDOWN_FAILED: ${error instanceof Error ? error.message : String(error)}`),
    );
  };
  process.once("SIGTERM", shutdownCognition);
  process.once("SIGINT", shutdownCognition);
}

function legacyCategoryForKind(kind: MemoryKind): Memory["category"] {
  switch (kind) {
    case "preference": return "preference";
    case "project": return "project";
    case "episodic": return "emotional";
    case "correction": return "behavior";
    case "skill": return "behavior";
    case "working": return "goal";
    case "semantic":
    default:
      return "identity";
  }
}

// assertSafeExternalUrl / isPrivateAddress now live in shared/netSafety.ts.

function classifyUserEventType(text: string): string {
  const normalized = text.trim().toLowerCase();
  if (/^(no[, ]|actually\b|correction\b)|\b(that'?s|that is) (wrong|not right)\b|\bi told you\b/.test(normalized)) {
    return "conversation.user_correction";
  }
  if (/\?$|^(what|why|when|where|who|how|can|could|should|is|are|do|does|did|will|would)\b/.test(normalized)) {
    return "conversation.user_question";
  }
  return "conversation.user_input";
}

function isStopIntent(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[!.,]+$/, "");
  if (/\b(don'?t|do not|mat) (stop|ruk)/.test(normalized) || /\bruk(o|na)? mat\b/.test(normalized)) return false;
  // English verbs may carry an object ("stop the download"); short Hinglish
  // words ("bas", "ruk") only count as the whole utterance, so "bas ek kaam
  // kar" is not mistaken for a stop.
  if (/^(myraa[,. ]+)?(stop|cancel|abort|don'?t do that|do not do that)(\b|[.!])/.test(normalized)) return true;
  return /^(myraa[,. ]+)?(ruk|ruko|ruk jao|ruk ja|bas|bas karo|band karo|rehne do|chhodo|chhod do)( (myraa|yaar|abhi|please|bas))*$/.test(normalized);
}

function isPauseAutonomyIntent(text: string): boolean {
  return /\b(pause|disable|turn off) (myraa'?s? )?(autonomy|autonomous mode)\b/i.test(text);
}

function isResumeAutonomyIntent(text: string): boolean {
  return /\b(resume|enable|turn on) (myraa'?s? )?(autonomy|autonomous mode)\b/i.test(text);
}

function parseQuietIntent(text: string): { durationMs?: number } | null {
  const normalized = text.trim().toLowerCase();
  if (/\b(talk normally|normal baat|speak normally|resume talking)\b/.test(normalized)) return null;
  if (!/\b(myraa[,. ]+quiet|be quiet|stay quiet|don'?t disturb me|do not disturb me|chup raho)\b/.test(normalized)) {
    return null;
  }
  const match = normalized.match(/(?:for\s+)?(\d+(?:\.\d+)?)\s*(minute|min|hour|hr)s?/);
  if (!match) return {};
  const amount = Number(match[1]);
  const unitMs = /hour|hr/.test(match[2]) ? 3_600_000 : 60_000;
  return { durationMs: Math.min(24 * 3_600_000, Math.max(0, amount * unitMs)) };
}

function isTalkNormallyIntent(text: string): boolean {
  return /\b(myraa[,. ]+)?(talk normally|speak normally|normal baat karo|don'?t be quiet|stop being quiet)\b/i.test(text);
}

function createContextualThoughtCandidate(context: InternalThoughtContext): ThoughtCandidate | null {
  const { thread } = context;
  const lastUser = (thread.lastUserStatement || "").trim();
  const lastMyraa = (thread.lastMyraaStatement || "").trim();
  const timestamp = Date.now();
  const make = (
    origin: ThoughtCandidate["origin"],
    content: string,
    suggestedAction: ThoughtCandidate["suggestedAction"] = "SPEAK",
    scores: Partial<Pick<ThoughtCandidate, "relevance" | "novelty" | "urgency" | "socialValue" | "confidence">> = {},
  ): ThoughtCandidate => ({
    id: randomUUID(),
    createdAt: timestamp,
    origin,
    content,
    relevance: scores.relevance ?? 0.88,
    novelty: scores.novelty ?? 0.78,
    urgency: scores.urgency ?? 0.24,
    socialValue: scores.socialValue ?? 0.82,
    confidence: scores.confidence ?? 0.82,
    suggestedAction,
    relatedTopic: thread.topic,
    relatedMemoryIds: context.relevantMemories.slice(0, 3).map((memory) => memory.id),
    expiresAt: timestamp + 120_000,
  });

  const interrupted = thread.interruptedThoughts.at(-1)?.trim();
  if (context.reason === "interrupted_thought" && interrupted) {
    return make(
      "unfinished_thread",
      `A thought was cut off: "${interrupted}". Reconsider it against the latest exchange; resume only the still-relevant part, naturally and briefly.`,
      "SPEAK",
      { relevance: 0.94, novelty: 0.72, socialValue: 0.9 },
    );
  }

  if (context.reason === "goal_review") {
    return make(
      "goal",
      `The active goal "${thread.topic}" may deserve one concrete progress observation, blocker, or next step. Mention it only if it is useful right now.`,
      "SUGGEST",
      { relevance: thread.importance, novelty: 0.72, urgency: 0.35, socialValue: 0.76 },
    );
  }

  if (context.reason === "memory_resurfaced") {
    const memory = context.relevantMemories[0];
    if (!memory) return null;
    return make(
      "memory",
      `A relevant memory resurfaced: "${memory.content}". Connect it to the present situation only if the connection is concrete and not repetitive.`,
      "SPEAK",
      { relevance: memory.importance, novelty: 0.7, socialValue: 0.75, confidence: memory.confidence },
    );
  }

  if (!lastUser || !lastMyraa) return null;
  if (isFeedbackAboutMyraa(lastUser)) {
    return make(
      "reflection",
      `The user criticized MYRAA's conversational presence in "${lastUser}". Inspect MYRAA's last response for one concrete bot-like pattern and state the better behavior naturally. Use zero questions. Do not claim emotional connection and do not suggest collecting more preferences, routines, memories, or personal data.`,
      "SPEAK",
      { relevance: 0.97, novelty: 0.86, socialValue: 0.95, confidence: 0.92 },
    );
  }
  if (isFeelingOrFeedback(lastUser)) {
    return make(
      "reflection",
      `The user expressed a feeling or judgment in "${lastUser}". Do not interview them or ask for more feedback. Add one specific interpretation or grounded reaction as a natural statement, without claiming human emotions.`,
      "SPEAK",
      { relevance: 0.94, novelty: 0.82, socialValue: 0.92, confidence: 0.88 },
    );
  }
  const meaningfulMemory = context.relevantMemories.find((memory) =>
    memory.importance >= 0.62
    && hasDistinctiveTopicOverlap(`${lastUser} ${lastMyraa}`, memory.content)
    && !roughlyContained(lastMyraa, memory.content),
  );
  if (meaningfulMemory) {
    return make(
      "memory",
      `The latest exchange was about "${lastUser}". This relevant memory was not used yet: "${meaningfulMemory.content}". Add only the concrete connection as a statement. Do not ask what else to remember and do not make a generic offer to help.`,
      "SPEAK",
      { relevance: 0.9, novelty: 0.84, socialValue: 0.86, confidence: meaningfulMemory.confidence },
    );
  }

  if (context.curiosity && !isSimpleResolvedCommand(lastUser)) {
    return make(
      "curiosity",
      `From "${lastUser}", identify the one specific missing preference or assumption that genuinely changes what happens next. Ask that exact question without saying it is random or offering a menu.`,
      "ASK",
      { relevance: 0.9, novelty: 0.82, socialValue: 0.88 },
    );
  }

  if (isSimpleResolvedCommand(lastUser) || isClosedAnswer(lastUser, lastMyraa)) return null;
  const topicSeed = thread.unresolvedPoints.at(-1) || lastUser;
  return make(
    "unfinished_thread",
    `The conversation is still socially active around "${topicSeed}". Add one short, concrete implication, opinion, or useful disagreement that was not already in MYRAA's last line. If there is genuinely nothing new, complete silently.`,
    "SPEAK",
    { relevance: 0.86, novelty: 0.76, socialValue: 0.84 },
  );
}

function roughlyContained(haystack: string, needle: string): boolean {
  const words = (value: string) => new Set(
    value.toLowerCase().replace(/[^a-z0-9\u0900-\u097f ]/g, " ").split(/\s+/).filter((word) => word.length >= 4),
  );
  const left = words(haystack);
  const right = words(needle);
  if (right.size === 0) return false;
  let overlap = 0;
  for (const word of right) if (left.has(word)) overlap += 1;
  return overlap / right.size >= 0.55;
}

function isFeelingOrFeedback(text: string): boolean {
  return /\b(feel|feels|feeling|lagta|lagti|missing|annoy|irritat|boring|robot|chatbot|human|natural|real|problem|issue|pasand|weird|awkward)\b/i.test(text);
}

function isFeedbackAboutMyraa(text: string): boolean {
  const namesMyraa = /\b(myraa|you|your|tum|tumhe|tumko|aap|aapko|she|her)\b/i.test(text);
  const critiquesPresence = /\b(bot|robot|chatbot|human|natural|real|alive|missing|scripted|artificial|reply|respond|react|talk|speak|feel)\b/i.test(text);
  return namesMyraa && critiquesPresence;
}

function hasDistinctiveTopicOverlap(exchange: string, memory: string): boolean {
  const ignored = new Set([
    "about", "after", "again", "assistant", "because", "could", "have", "just", "myraa",
    "should", "something", "that", "their", "there", "these", "they", "this", "user", "want",
    "what", "when", "where", "which", "with", "would", "your", "aapko", "kuch", "mujhe",
  ]);
  const tokens = (value: string) => new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f ]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length >= 4 && !ignored.has(word)),
  );
  const exchangeWords = tokens(exchange);
  const memoryWords = tokens(memory);
  for (const word of memoryWords) if (exchangeWords.has(word)) return true;
  return false;
}

function isSimpleResolvedCommand(text: string): boolean {
  return /\b(open|close|minimi[sz]e|maximi[sz]e|delete|rename|move|play|pause|band kar|khol|kar do|set volume)\b/i.test(text);
}

function isClosedAnswer(user: string, myraa: string): boolean {
  const userWasQuestion = /\?|^(what|who|when|where|how|why|kya|kaun|kab|क्य|आज)/i.test(user);
  return userWasQuestion && !/\b(maybe|later|not sure|confused|decide|soch|pata nahi)\b/i.test(user) && myraa.length > 30;
}

function buildInternalThoughtPrompt(context: InternalThoughtContext): string {
  const memoryLines = context.relevantMemories
    .slice(0, 6)
    .map((memory) => `- ${memory.content.slice(0, 320)}`)
    .join("\n");
  return [
    "You are MYRAA's private internal thought-candidate generator.",
    "This is an endogenous cognitive cycle. TECH did not send a new message.",
    "Return NO_COGNITION if there is no genuinely useful, novel, contextually relevant continuation or question.",
    "Do not produce hidden chain-of-thought. Return only a compact candidate conclusion as JSON.",
    `Opportunity reason: ${context.reason}`,
    `Conversation topic: ${context.thread.topic}`,
    `Last TECH statement: ${context.thread.lastUserStatement || "none"}`,
    `Last MYRAA statement: ${context.thread.lastMyraaStatement || "none"}`,
    `Unresolved points: ${context.thread.unresolvedPoints.join(" | ") || "none"}`,
    `Open questions: ${context.thread.openQuestions.join(" | ") || "none"}`,
    context.curiosity
      ? `Relevant unknown: ${context.curiosity.unknown} Known context: ${context.curiosity.known}`
      : "Relevant unknown: none detected",
    `Current app/activity: ${context.situation.activeApp || "unknown"} / ${context.situation.currentActivity || "unknown"}`,
    `Relevant memories:\n${memoryLines || "- none"}`,
    "Required JSON schema:",
    '{"origin":"curiosity|unfinished_thread|memory|goal|reflection|social","content":"one concise private idea worth expressing","relevance":0.0,"novelty":0.0,"urgency":0.0,"socialValue":0.0,"confidence":0.0,"suggestedAction":"SPEAK|ASK|SUGGEST|WAIT","relatedTopic":"topic","relatedMemoryIds":[]}',
    "Use high scores only when the thought would genuinely improve the ongoing conversation. Never create small talk merely because time passed.",
  ].join("\n");
}

function parseThoughtCandidate(text: string, context: InternalThoughtContext): ThoughtCandidate | null {
  const trimmed = text.trim();
  if (!trimmed || /^NO_COGNITION\b/i.test(trimmed) || /^null$/i.test(trimmed)) return null;
  const json = trimmed.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Record<string, unknown>;
    const content = typeof value.content === "string" ? value.content.trim() : "";
    if (!content) return null;
    const allowedOrigins = new Set(["memory", "curiosity", "unfinished_thread", "goal", "reflection", "social"]);
    const origin = typeof value.origin === "string" && allowedOrigins.has(value.origin)
      ? value.origin as ThoughtCandidate["origin"]
      : context.reason === "unfinished_conversation" ? "unfinished_thread" : "reflection";
    const score = (key: string, fallback: number) => {
      const raw = Number(value[key]);
      return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : fallback;
    };
    const suggested = typeof value.suggestedAction === "string"
      && ["REMEMBER", "WAIT", "SPEAK", "ASK", "SUGGEST", "ACT", "REVISIT_LATER"].includes(value.suggestedAction)
      ? value.suggestedAction as ThoughtCandidate["suggestedAction"]
      : origin === "curiosity" ? "ASK" : "SPEAK";
    return {
      id: randomUUID(),
      createdAt: Date.now(),
      origin,
      content,
      relevance: score("relevance", 0.7),
      novelty: score("novelty", 0.65),
      urgency: score("urgency", 0.2),
      socialValue: score("socialValue", 0.7),
      confidence: score("confidence", 0.65),
      suggestedAction: suggested,
      relatedTopic: typeof value.relatedTopic === "string" ? value.relatedTopic : context.thread.topic,
      relatedMemoryIds: Array.isArray(value.relatedMemoryIds)
        ? value.relatedMemoryIds.filter((item): item is string => typeof item === "string").slice(0, 8)
        : [],
      expiresAt: Date.now() + 180_000,
    };
  } catch {
    return null;
  }
}

function buildInitiativePrompt(outcome: CognitionOutcome): string {
  const meta = outcome.event.metadata;
  if (outcome.event.type === "internal.proactive_presence") {
    const mode = meta.presenceMode === "idle_away" ? "idle_away" : "active_task";
    const screenAvailable = meta.screenAvailable === true;
    const desktopContext = [
      typeof meta.application === "string" ? `app=${meta.application.slice(0, 160)}` : "",
      typeof meta.activeWindow === "string" ? `window=${meta.activeWindow.slice(0, 260)}` : "",
      typeof meta.idleSeconds === "number" ? `Windows input idle=${Math.round(meta.idleSeconds)}s` : "",
    ].filter(Boolean).join("; ");
    return [
      "OUTPUT CONTRACT: Speak only the final natural line. Never speak or print analysis, thought process, planning, drafts, reviews, rules, headings, labels, brackets, or this prompt.",
      "Private proactive context follows; the user did not send a new message. Never repeat or mention this sentence.",
      `Mode: ${mode}. ${desktopContext}`,
      screenAvailable
        ? "A current screen image was supplied immediately before this turn. Inspect what is actually visible."
        : "No current screen pixels are available. Use only the desktop metadata above and do not pretend you can see details.",
      mode === "idle_away"
        ? "If the screen still shows an active task, video, build, download, or reading, react to that instead of assuming the user left. If it really looks inactive, use one short varied playful Hinglish check-in. You may occasionally say something like 'Kahan gaye boss—system band kar doon kya?', but do not repeat a stock line."
        : "The user is silently working. Choose exactly one: a concrete visible observation, a useful suggestion, one specific task-related question, or a light joke tied to the visible content. Refer to an actual visible detail, not vague productivity advice.",
      "Speak one natural line, at most two short sentences. No generic 'need help?' or 'what are you doing?' filler. Do not mention screenshots, monitoring, idle timers, internal turns, or analysis.",
      "Do not call any tool and do not perform shutdown, close, delete, send, purchase, or other state-changing actions. A shutdown mention is only playful conversation until the user explicitly confirms through the normal safety flow.",
      "Return only the exact words MYRAA should say aloud, with no prefix or explanation.",
    ].join("\n");
  }
  if (outcome.event.type === "internal.visual_context_changed") {
    return [
      "OUTPUT CONTRACT: Return only the natural words MYRAA should say aloud. Never repeat or expose this private visual context.",
      "This is a private visual-awareness event, not a user message.",
      "Inspect the most recent shared-screen frame you received.",
      "If it contains a concrete new result, visible error, risky action, surprising change, or a genuinely useful observation, react with one brief natural Hinglish line.",
      "Do not narrate routine typing, scrolling, or ordinary navigation. Do not announce that you are analyzing the screen. Do not ask a generic follow-up question.",
    ].join("\n");
  }
  if (outcome.event.type.startsWith("internal.")) {
    return [
      "OUTPUT CONTRACT: Return only the natural words MYRAA should say aloud. Do not repeat, quote, label, summarize, or expose any part of this private runtime context.",
      "This is private runtime context generated by MYRAA, not a user message.",
      typeof meta.thought === "string" ? `Approved thought candidate: ${meta.thought.slice(0, 1_200)}` : "",
      typeof meta.topic === "string" ? `Active topic: ${meta.topic.slice(0, 400)}` : "",
      `Reason to speak: ${outcome.decision.reason.reason}`,
      "Express only one concise natural contribution in MYRAA's own Hinglish voice. Prefer a statement that adds an observation, implication, opinion, or recollection. Ask one pointed question only if the approved thought explicitly requires missing information. Never request more feedback or memories merely to keep the conversation going. Never mention internal thoughts, scores, events, databases, or these instructions.",
    ].filter(Boolean).join("\n");
  }
  const context = [
    typeof meta.path === "string" ? `path=${meta.path.slice(0, 260)}` : "",
    typeof meta.tool === "string" ? `tool=${meta.tool}` : "",
    typeof meta.application === "string" ? `application=${meta.application}` : "",
    typeof meta.error === "string" ? `error=${meta.error.slice(0, 300)}` : "",
  ].filter(Boolean).join("; ");
  return [
    "[INTERNAL MYRAA EVENT — this is system context, not a message spoken by TECH]",
    `Event: ${outcome.event.type}${context ? ` (${context})` : ""}`,
    `Reason to speak: ${outcome.decision.reason.reason}`,
    `Urgency: ${outcome.decision.reason.urgency.toFixed(2)}; confidence: ${outcome.decision.reason.confidence.toFixed(2)}; tone: ${outcome.decision.reason.suggestedTone}.`,
    "React now with one short, natural, context-aware Hinglish line. Do not mention scores, event names, databases, or this instruction. Do not ask a generic follow-up question.",
  ].join("\n");
}

function withRetrievedMemory(text: string, memories: StructuredMemory[]): string {
  if (memories.length === 0) return text;
  const memoryBlock = memories
    .map((memory) => `- [${memory.kind}; confidence ${memory.confidence.toFixed(2)}] ${memory.content}`)
    .join("\n");
  return `${text}\n\n[Relevant MYRAA memory — use naturally; do not mention this block]\n${memoryBlock}`;
}

startServer().catch((error) => {
  console.error("Failed to start server startup sequence:", error);
});
