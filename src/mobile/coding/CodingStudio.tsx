import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Code2,
  Download,
  FolderTree,
  Globe,
  Hammer,
  Moon,
  PanelLeft,
  PanelRight,
  Play,
  Save,
  Sparkles,
  SplitSquareHorizontal,
  Square,
  Sun,
  Terminal as TerminalIcon,
  TestTube2,
} from 'lucide-react';
import { getMobileBridge } from '../mobileTypes';
import {
  applyPatchesToProject,
  buildSpokenCodingSummary,
  buildWorkspaceContext,
  extractProposedFilePatches,
  requestCodingAssistant,
} from './aiProtocol';
import { CodeEditorPane } from './CodeEditorPane';
import { CodingAssistantPane } from './CodingAssistantPane';
import { analyzeCodeDiagnostics } from './diagnostics';
import { FileExplorerPane } from './FileExplorerPane';
import { PreviewPane } from './PreviewPane';
import {
  createStarterProject,
  deleteVirtualNode,
  loadCodingStudioState,
  makeNodeId,
  normalizeVirtualPath,
  renameVirtualNode,
  saveCodingStudioState,
  upsertVirtualNode,
} from './storage';
import { createTerminalEntry, runTerminalCommand } from './terminalEngine';
import { TerminalPane } from './TerminalPane';
import type {
  CodeDiagnostic,
  CodingMessage,
  CodingStudioPersistedState,
  LanguageId,
  ProjectTemplateId,
  ProposedFilePatch,
  StudioProject,
  StudioSettings,
  StudioVoiceSettings,
  TerminalEntry,
} from './types';
import {
  evaluateVoiceClarity,
  startBrowserVadMonitor,
  type BrowserMicMonitor,
} from './voiceController';
import {
  exportProjectAsZip,
  exportSingleProjectFile,
  importLocalFilesIntoProject,
  importZipToProject,
} from './zipService';

interface CodingStudioProps {
  onClose: () => void;
}

type MobilePane = 'files' | 'editor' | 'preview' | 'terminal' | 'assistant';
type MaximizedPane = 'none' | 'editor' | 'preview' | 'terminal' | 'assistant';

export const CodingStudio: React.FC<CodingStudioProps> = ({ onClose }) => {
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

  // Layout & Pane controls
  const [mobilePane, setMobilePane] = useState<MobilePane>('editor');
  const [maximizedPane, setMaximizedPane] = useState<MaximizedPane>('none');
  const [showExplorerDesktop, setShowExplorerDesktop] = useState(true);
  const [showAssistantDesktop, setShowAssistantDesktop] = useState(true);
  const [showPreviewSplitDesktop, setShowPreviewSplitDesktop] = useState(true);
  const [showTerminalDesktop, setShowTerminalDesktop] = useState(true);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Editor & Terminal runtime state
  const [selectedCode, setSelectedCode] = useState('');
  const [cwd, setCwd] = useState('');
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([
    createTerminalEntry(
      'info',
      'DARK MASK AI Developer Terminal initialized. Type "help" for commands.',
    ),
  ]);
  const [terminalRunning, setTerminalRunning] = useState(false);
  const workerAbortRef = useRef<(() => void) | null>(null);

  // Independent AI Chat & Voice state
  const [aiBusy, setAiBusy] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const activeReqIdRef = useRef<string | null>(null);
  const speakOnReplyRef = useRef(false);

  const [voiceListening, setVoiceListening] = useState(false);
  const [voicePartial, setVoicePartial] = useState('');
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [clarificationPrompt, setClarificationPrompt] = useState<string | null>(null);

  const browserRecRef = useRef<any>(null);
  const browserVadRef = useRef<BrowserMicMonitor | null>(null);
  const continuousLoopRef = useRef(studioState.settings.voice.continuousLoop);
  continuousLoopRef.current = studioState.settings.voice.continuousLoop;

  // Persist changes safely across reloads & APK restarts
  useEffect(() => {
    saveCodingStudioState(studioState);
  }, [studioState]);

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
    setVoiceSpeaking(false);
  }, [bridge]);

  const speakCodingAnswer = useCallback(
    (replyText: string) => {
      const spoken = buildSpokenCodingSummary(replyText);
      if (!spoken) return;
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
          utter.onstart = () => setVoiceSpeaking(true);
          utter.onend = () => {
            setVoiceSpeaking(false);
            if (continuousLoopRef.current) {
              setTimeout(() => toggleCodingMicRef.current(true), 250);
            }
          };
          utter.onerror = () => setVoiceSpeaking(false);
          window.speechSynthesis.speak(utter);
        } catch {
          /* ignore */
        }
      }
    },
    [bridge],
  );

  // Send AI Coding prompt (native bridge OR Express /api/coding-studio/chat)
  const handleSendCodingPrompt = useCallback(
    async (rawText: string, source: 'text' | 'voice' = 'text') => {
      const prompt = rawText.trim();
      if (!prompt || aiBusy) return;

      const project =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];
      const historySnapshot = stateRef.current.chatsByProject[project.id] || [];

      const userMsg: CodingMessage = {
        id: makeNodeId(),
        role: 'user',
        text: prompt,
        at: Date.now(),
        source,
      };
      appendChatMessages(project.id, userMsg);

      const reqId = `code_${makeNodeId()}`;
      activeReqIdRef.current = reqId;
      speakOnReplyRef.current =
        source === 'voice' || stateRef.current.settings.voice.speakReplies;
      setAiBusy(true);
      setStreamingReply('');

      const context = buildWorkspaceContext(
        project,
        selectedCode,
        terminalEntries.slice(-8).map((e) => e.text),
      );

      if (bridge?.codingChat) {
        bridge.codingChat(
          reqId,
          JSON.stringify({
            prompt,
            context,
            model: stateRef.current.settings.aiModel,
            language: stateRef.current.settings.voice.language,
            speakReply: false,
            history: historySnapshot
              .filter((m) => m.role === 'user' || m.role === 'model')
              .slice(-12)
              .map((m) => ({ role: m.role, text: m.text })),
          }),
        );
        return;
      }

      try {
        const res = await requestCodingAssistant({
          id: reqId,
          prompt,
          history: historySnapshot,
          context,
          model: stateRef.current.settings.aiModel,
          language: stateRef.current.settings.voice.language,
          speakReply: speakOnReplyRef.current,
        });
        if (activeReqIdRef.current !== reqId) return;
        activeReqIdRef.current = null;
        setAiBusy(false);
        const patches = extractProposedFilePatches(res.text, project.activePath);
        appendChatMessages(project.id, {
          id: makeNodeId(),
          role: 'model',
          text: res.text,
          at: Date.now(),
          proposedFiles: patches.length ? patches : undefined,
        });
        if (speakOnReplyRef.current) {
          speakCodingAnswer(res.text);
        }
      } catch (err: any) {
        if (activeReqIdRef.current !== reqId) return;
        activeReqIdRef.current = null;
        setAiBusy(false);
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
      aiBusy,
      appendChatMessages,
      bridge,
      selectedCode,
      speakCodingAnswer,
      terminalEntries,
    ],
  );

  const sendPromptRef = useRef(handleSendCodingPrompt);
  sendPromptRef.current = handleSendCodingPrompt;

  // Voice Input Starter (supports both Native Android SpeechRecognizer & Browser AEC+NS+VAD+WebSpeech)
  const stopBrowserMic = useCallback(() => {
    try {
      browserRecRef.current?.stop();
    } catch {
      /* ignore */
    }
    browserRecRef.current = null;
    browserVadRef.current?.stop();
    browserVadRef.current = null;
    setVoiceListening(false);
    setVoicePartial('');
    setVoiceLevel(0);
  }, []);

  const toggleCodingMic = useCallback(
    async (forceStart = false) => {
      if (voiceListening && !forceStart) {
        if (bridge?.stopCodingVoiceInput) {
          bridge.stopCodingVoiceInput();
        }
        stopBrowserMic();
        return;
      }

      // Barge-in: stop speaking when user taps mic
      stopCodingSpeech();
      setVoiceError(null);
      setClarificationPrompt(null);

      if (bridge?.startCodingVoiceInput) {
        setVoiceListening(true);
        bridge.startCodingVoiceInput(stateRef.current.settings.voice.language);
        return;
      }

      // Browser Preview: start real Web Audio AEC/NS/AGC + VAD RMS monitor & SpeechRecognition
      const monitor = await startBrowserVadMonitor(stateRef.current.settings.voice, {
        onLevel: (norm) => setVoiceLevel(norm),
        onPermissionError: (msg) => {
          setVoiceError(msg);
          setVoiceListening(false);
        },
      });
      if (!monitor) return;
      browserVadRef.current = monitor;

      const w = window as unknown as {
        SpeechRecognition?: new () => any;
        webkitSpeechRecognition?: new () => any;
      };
      const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (!Ctor) {
        setVoiceError(
          'Speech-to-text uses native Android SpeechRecognizer in the APK or Chrome/Edge Web Speech API.',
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

        rec.onstart = () => setVoiceListening(true);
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
            const clarity = evaluateVoiceClarity(transcript, confidence);
            if (!clarity.clear) {
              setClarificationPrompt(clarity.clarificationPrompt || 'Please clarify your coding request.');
              if (stateRef.current.settings.voice.speakReplies && clarity.clarificationPrompt) {
                speakCodingAnswer(clarity.clarificationPrompt);
              }
              return;
            }
            void sendPromptRef.current(transcript.trim(), 'voice');
          }
        };
        rec.onerror = (ev: any) => {
          stopBrowserMic();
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
        stopBrowserMic();
        setVoiceError('Could not start speech recognizer.');
      }
    },
    [bridge, speakCodingAnswer, stopBrowserMic, stopCodingSpeech, voiceListening],
  );

  const toggleCodingMicRef = useRef(toggleCodingMic);
  toggleCodingMicRef.current = toggleCodingMic;

  // Listen to isolated native Coding Studio events
  useEffect(() => {
    const onNativeCodingEvent = (event: any) => {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'coding-reply-chunk' && event.id === activeReqIdRef.current) {
        setStreamingReply(String(event.text || ''));
        return;
      }
      if (event.type === 'coding-reply' && event.id === activeReqIdRef.current) {
        activeReqIdRef.current = null;
        setAiBusy(false);
        setStreamingReply('');
        const text = String(event.text || '').trim();
        const project =
          stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
          stateRef.current.projects[0];
        const patches = extractProposedFilePatches(text, project.activePath);
        appendChatMessages(project.id, {
          id: makeNodeId(),
          role: 'model',
          text,
          at: Date.now(),
          proposedFiles: patches.length ? patches : undefined,
        });
        if (speakOnReplyRef.current) {
          speakCodingAnswer(text);
        }
        return;
      }
      if (event.type === 'coding-error' && (!event.id || event.id === activeReqIdRef.current)) {
        activeReqIdRef.current = null;
        setAiBusy(false);
        setStreamingReply('');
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
        setVoiceListening(Boolean(event.active));
        if (!event.active) {
          setVoicePartial('');
          setVoiceLevel(0);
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
        const clarity = evaluateVoiceClarity(text, conf);
        if (!clarity.clear) {
          setClarificationPrompt(clarity.clarificationPrompt || 'Please repeat your coding request clearly.');
          if (stateRef.current.settings.voice.speakReplies && clarity.clarificationPrompt) {
            speakCodingAnswer(clarity.clarificationPrompt);
          }
          return;
        }
        void sendPromptRef.current(text, 'voice');
        return;
      }
      if (event.type === 'coding-voice-input-error') {
        setVoiceListening(false);
        setVoicePartial('');
        setVoiceLevel(0);
        if (event.code === 'NO_MATCH' || event.code === 'EMPTY') {
          setClarificationPrompt(String(event.message || 'Please repeat your coding request clearly.'));
        } else {
          setVoiceError(String(event.message || 'Voice input failed.'));
        }
        return;
      }
      if (event.type === 'coding-speech') {
        const active = Boolean(event.active);
        setVoiceSpeaking(active);
        if (!active && continuousLoopRef.current) {
          setTimeout(() => toggleCodingMicRef.current(true), 280);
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
      bridge?.cancelCodingChat?.();
      bridge?.stopCodingVoiceInput?.();
      workerAbortRef.current?.();
      if ((window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents === wrapped) {
        (window as unknown as { MyraaEvents?: (e: any) => void }).MyraaEvents = prevHandler;
      }
    };
  }, [appendChatMessages, bridge, showToast, speakCodingAnswer, stopBrowserMic, stopCodingSpeech]);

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
    if (!activeFile) return [];
    return analyzeCodeDiagnostics(activeFile.content || '', activeFile.language || 'text');
  }, [activeFile]);

  // Terminal Execution Helper
  const handleRunTerminalCommand = useCallback(
    async (cmd: string) => {
      const project =
        stateRef.current.projects.find((p) => p.id === stateRef.current.activeProjectId) ||
        stateRef.current.projects[0];

      setTerminalEntries((prev) => [...prev, createTerminalEntry('input', cmd, cwd)]);
      setStudioState((prev) => ({
        ...prev,
        terminalHistoryByProject: {
          ...prev.terminalHistoryByProject,
          [project.id]: [...(prev.terminalHistoryByProject[project.id] || []).slice(-49), cmd],
        },
      }));

      setTerminalRunning(true);
      try {
        const res = await runTerminalCommand(
          cmd,
          project,
          cwd,
          stateRef.current.terminalHistoryByProject[project.id] || [],
          (abortFn) => {
            workerAbortRef.current = abortFn;
          },
        );
        setCwd(res.nextCwd);
        if (res.clearTerminal) {
          setTerminalEntries([]);
        } else if (res.entries.length) {
          setTerminalEntries((prev) => [
            ...prev,
            ...res.entries.map((e) => createTerminalEntry(e.kind, e.text)),
          ]);
        }
        if (res.nextProject) {
          updateProject(project.id, () => res.nextProject!);
        }
      } finally {
        workerAbortRef.current = null;
        setTerminalRunning(false);
      }
    },
    [cwd, updateProject],
  );

  // Project Controls
  const handleSaveProject = () => {
    saveCodingStudioState(stateRef.current);
    showToast(`Saved "${activeProject.name}" locally.`);
  };

  const handleExportZip = async () => {
    const res = await exportProjectAsZip(activeProject);
    showToast(res.message);
  };

  const handleImportZip = async (file: File) => {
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
      setMobilePane('editor');
    } catch (err: any) {
      showToast(err?.message || 'Could not read ZIP archive.');
    }
  };

  const handleImportFiles = async (files: FileList) => {
    try {
      const nextProj = await importLocalFilesIntoProject(activeProject, files);
      updateProject(activeProject.id, () => nextProj);
      showToast(`Imported ${files.length} file(s) into "${activeProject.name}".`);
    } catch (err: any) {
      showToast(err?.message || 'Could not import files.');
    }
  };

  const handleApplyPatches = (patches: ProposedFilePatch[]) => {
    updateProject(activeProject.id, (prev) => applyPatchesToProject(prev, patches));
    showToast(`Applied ${patches.length} file update(s).`);
  };

  const handleAskAiFix = (diags: CodeDiagnostic[]) => {
    const summary = diags
      .slice(0, 8)
      .map((d) => `Line ${d.line}: ${d.message}`)
      .join('; ');
    setShowAssistantDesktop(true);
    setMobilePane('assistant');
    void handleSendCodingPrompt(
      `Automatically fix all errors and warnings in ${activeFile?.path || 'active file'}: ${summary}`,
      'text',
    );
  };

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
        setCwd('');
      }}
      onCreateProject={(name, template: ProjectTemplateId) => {
        const proj = createStarterProject(template, name);
        setStudioState((prev) => ({
          ...prev,
          projects: [proj, ...prev.projects],
          activeProjectId: proj.id,
          recentProjectIds: [proj.id, ...prev.recentProjectIds].slice(0, 8),
          chatsByProject: { ...prev.chatsByProject, [proj.id]: [] },
        }));
        setCwd('');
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
      onDeleteNode={(path) => {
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
      onImportZip={handleImportZip}
      onImportFiles={handleImportFiles}
      onExportZip={handleExportZip}
    />
  );

  const editorNode = (
    <CodeEditorPane
      openTabs={openTabs}
      activeFile={activeFile}
      settings={studioState.settings}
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
      onAskAiFix={handleAskAiFix}
    />
  );

  const previewNode = (
    <PreviewPane
      project={activeProject}
      isMaximized={maximizedPane === 'preview'}
      onToggleMaximize={() =>
        setMaximizedPane((m) => (m === 'preview' ? 'none' : 'preview'))
      }
    />
  );

  const terminalNode = (
    <TerminalPane
      projectName={activeProject.name}
      cwd={cwd}
      entries={terminalEntries}
      commandHistory={activeTerminalCmdHistory}
      running={terminalRunning}
      isMaximized={maximizedPane === 'terminal'}
      onToggleMaximize={() =>
        setMaximizedPane((m) => (m === 'terminal' ? 'none' : 'terminal'))
      }
      onMinimize={() => {
        setMaximizedPane('none');
        setShowTerminalDesktop(false);
      }}
      onRunCommand={handleRunTerminalCommand}
      onStopExecution={() => workerAbortRef.current?.()}
      onClearTerminal={() => setTerminalEntries([])}
    />
  );

  const assistantNode = (
    <CodingAssistantPane
      messages={activeChat}
      streamingText={streamingReply}
      busy={aiBusy}
      voiceListening={voiceListening}
      voicePartial={voicePartial}
      voiceLevel={voiceLevel}
      voiceSpeaking={voiceSpeaking}
      voiceError={voiceError}
      clarificationPrompt={clarificationPrompt}
      voiceSettings={studioState.settings.voice}
      selectedModel={studioState.settings.aiModel}
      hasSelection={Boolean(selectedCode.trim())}
      hasDiagnostics={activeDiagnostics.length > 0}
      isMaximized={maximizedPane === 'assistant'}
      onToggleMaximize={() =>
        setMaximizedPane((m) => (m === 'assistant' ? 'none' : 'assistant'))
      }
      onSendPrompt={handleSendCodingPrompt}
      onStopGeneration={() => {
        activeReqIdRef.current = null;
        bridge?.cancelCodingChat?.();
        setAiBusy(false);
        setStreamingReply('');
      }}
      onToggleMic={() => void toggleCodingMic(false)}
      onStopSpeaking={stopCodingSpeech}
      onClearChat={() =>
        setStudioState((prev) => ({
          ...prev,
          chatsByProject: { ...prev.chatsByProject, [activeProject.id]: [] },
        }))
      }
      onApplyPatches={handleApplyPatches}
      onUpdateVoiceSettings={(patch: Partial<StudioVoiceSettings>) =>
        setStudioState((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            voice: { ...prev.settings.voice, ...patch },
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
    />
  );

  return (
    <section
      id="ai-coding-studio"
      aria-label="DARK MASK AI Coding Studio"
      className={`${isDark ? 'dark' : ''} fixed inset-0 z-[75] flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-100 dark:bg-[#050811] text-slate-900 dark:text-slate-100`}
    >
      {/* Top Developer Command Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#060913] px-2.5 sm:px-4 py-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to AI Chat"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-2.5 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 cursor-pointer shrink-0"
          >
            <ArrowLeft size={14} />
            <span className="hidden sm:inline">AI Chat</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 shrink-0">
              <Code2 size={16} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="font-display text-xs sm:text-sm font-bold tracking-wide truncate">
                  AI CODING STUDIO
                </h1>
                <span className="hidden md:inline-block text-[10px] font-mono text-cyan-600 dark:text-cyan-400">
                  by SK Sefa Official
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {activeProject.name} {activeFile ? `· ${activeFile.path}` : ''}
              </div>
            </div>
          </div>
        </div>

        {/* Workspace Controls */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleSaveProject}
            title="Save Project"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-2.5 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 cursor-pointer"
          >
            <Save size={13} />
            <span className="hidden md:inline">Save</span>
          </button>

          {terminalRunning ? (
            <button
              type="button"
              onClick={() => workerAbortRef.current?.()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/50 bg-rose-500/15 px-2.5 text-[11px] font-mono font-semibold text-rose-700 dark:text-rose-200 cursor-pointer"
            >
              <Square size={12} />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setShowTerminalDesktop(true);
                if (activeFile?.language === 'html') {
                  setMobilePane('preview');
                  setShowPreviewSplitDesktop(true);
                  void handleRunTerminalCommand(`check ${activeFile.path}`);
                } else {
                  setMobilePane('terminal');
                  void handleRunTerminalCommand('run');
                }
              }}
              title="Run Active File"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-2.5 text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
            >
              <Play size={12} />
              <span>Run</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setShowTerminalDesktop(true);
              setMobilePane('terminal');
              void handleRunTerminalCommand('build');
            }}
            title="Build Project"
            className="hidden sm:inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-2 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 cursor-pointer"
          >
            <Hammer size={12} />
            <span>Build</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowTerminalDesktop(true);
              setMobilePane('terminal');
              void handleRunTerminalCommand('test');
            }}
            title="Run Tests"
            className="hidden sm:inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 px-2 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 cursor-pointer"
          >
            <TestTube2 size={12} />
            <span>Test</span>
          </button>

          <button
            type="button"
            onClick={handleExportZip}
            title="Download Complete Project ZIP"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-2.5 text-[11px] font-mono font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/25 cursor-pointer"
          >
            <Download size={12} />
            <span className="hidden sm:inline">ZIP</span>
          </button>

          {/* Desktop Pane Toggles */}
          <div className="hidden lg:flex items-center gap-1 border-l border-slate-200 dark:border-white/10 pl-1.5 ml-0.5">
            <button
              type="button"
              onClick={() => {
                setMaximizedPane('none');
                setShowExplorerDesktop((v) => !v);
              }}
              title="Toggle File Explorer"
              aria-pressed={showExplorerDesktop}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
                showExplorerDesktop
                  ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-white/10 text-slate-500'
              }`}
            >
              <PanelLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setMaximizedPane('none');
                setShowPreviewSplitDesktop((v) => !v);
              }}
              title="Toggle Website Preview Split"
              aria-pressed={showPreviewSplitDesktop}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
                showPreviewSplitDesktop
                  ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-white/10 text-slate-500'
              }`}
            >
              <SplitSquareHorizontal size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setMaximizedPane('none');
                setShowTerminalDesktop((v) => !v);
              }}
              title="Toggle Terminal"
              aria-pressed={showTerminalDesktop}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
                showTerminalDesktop
                  ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-white/10 text-slate-500'
              }`}
            >
              <TerminalIcon size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setMaximizedPane('none');
                setShowAssistantDesktop((v) => !v);
              }}
              title="Toggle AI Coding Assistant"
              aria-pressed={showAssistantDesktop}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
                showAssistantDesktop
                  ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-white/10 text-slate-500'
              }`}
            >
              <PanelRight size={14} />
            </button>
          </div>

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
            aria-label="Toggle Coding Studio Dark/Light theme"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-700 dark:text-amber-300 cursor-pointer"
          >
            {isDark ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </header>

      {statusBanner && (
        <div
          role="status"
          className="border-b border-cyan-500/30 bg-cyan-500/12 px-4 py-1 text-center text-[11px] font-mono text-cyan-800 dark:text-cyan-200 shrink-0"
        >
          {statusBanner}
        </div>
      )}

      {/* Desktop / Large Tablet Multi-Pane IDE Workspace */}
      <div className="hidden lg:flex flex-1 min-h-0 overflow-hidden">
        {maximizedPane !== 'none' ? (
          <div className="flex-1 min-h-0 min-w-0">
            {maximizedPane === 'editor' && editorNode}
            {maximizedPane === 'preview' && previewNode}
            {maximizedPane === 'terminal' && terminalNode}
            {maximizedPane === 'assistant' && assistantNode}
          </div>
        ) : (
          <>
            {showExplorerDesktop && (
              <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-white/10 min-h-0 overflow-hidden">
                {explorerNode}
              </aside>
            )}

            <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
              <div className="flex flex-1 min-h-0 overflow-hidden">
                <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
                  {editorNode}
                </div>
                {showPreviewSplitDesktop && (
                  <div className="w-[40%] max-w-[540px] min-w-[280px] border-l border-slate-200 dark:border-white/10 min-h-0 overflow-hidden">
                    {previewNode}
                  </div>
                )}
              </div>

              {showTerminalDesktop && (
                <div className="h-52 shrink-0 border-t border-slate-200 dark:border-white/10 min-h-0 overflow-hidden">
                  {terminalNode}
                </div>
              )}
            </div>

            {showAssistantDesktop && (
              <aside className="w-[340px] xl:w-[390px] shrink-0 border-l border-slate-200 dark:border-white/10 min-h-0 overflow-hidden">
                {assistantNode}
              </aside>
            )}
          </>
        )}
      </div>

      {/* Android Mobile & Compact Tablet Full-Screen Pane Switcher */}
      <div className="flex lg:hidden flex-1 min-h-0 flex-col overflow-hidden">
        <div className="flex-1 min-h-0 overflow-hidden">
          {mobilePane === 'files' && explorerNode}
          {mobilePane === 'editor' && editorNode}
          {mobilePane === 'preview' && previewNode}
          {mobilePane === 'terminal' && terminalNode}
          {mobilePane === 'assistant' && assistantNode}
        </div>

        {/* 5-Tab Mobile IDE Bottom Navigation (44px+ hitboxes) */}
        <nav
          aria-label="Coding Studio panes"
          className="grid grid-cols-5 border-t border-slate-200 dark:border-white/10 bg-white dark:bg-[#060913] shrink-0"
        >
          {(
            [
              { id: 'files', label: 'Files', icon: FolderTree },
              { id: 'editor', label: 'Code', icon: Code2 },
              { id: 'preview', label: 'Preview', icon: Globe },
              { id: 'terminal', label: 'Terminal', icon: TerminalIcon },
              { id: 'assistant', label: 'AI & Mic', icon: Bot },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = mobilePane === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMobilePane(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[50px] flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-mono font-semibold transition cursor-pointer ${
                  active
                    ? 'text-cyan-600 dark:text-cyan-300 bg-cyan-500/10'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
                {tab.id === 'assistant' && voiceListening && (
                  <span className="absolute right-3 top-2 h-2 w-2 rounded-full bg-rose-500 animate-pulse" />
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </section>
  );
};
