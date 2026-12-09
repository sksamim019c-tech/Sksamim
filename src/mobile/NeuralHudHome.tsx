import React, { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  BatteryCharging,
  Brain,
  ChevronDown,
  ChevronRight,
  Cpu,
  HardDrive,
  Loader2,
  Mic,
  MicOff,
  MoreHorizontal,
  Power,
  Send,
  Settings as SettingsIcon,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import darkMaskLogo from '../assets/images/dark_mask_logo_1795772669254.jpg';
import type { MyraaAudioSession, LiveState } from '../lib/audio';
import { MOBILE_MODELS, type DeviceSnapshot, type NativeState, type WhatsAppAutoReplyState } from './mobileTypes';
import { NeuralOrbCanvas, type HudOrbState } from './NeuralOrbCanvas';

export type HudLogType = 'info' | 'idle' | 'listening' | 'thinking' | 'done' | 'sent' | 'warn' | 'error';

export interface HudEventLogItem {
  id: string;
  time: string;
  at: number;
  type: HudLogType;
  text: string;
}

export interface HudConsoleItem {
  id: string;
  role: 'user' | 'model' | 'system';
  text: string;
  time: string;
}

declare global {
  interface Window {
    setState?: (state: HudOrbState) => void;
    setLevel?: (level: number) => void;
    addLog?: (type: string, text: string) => void;
    addConsole?: (text: string) => void;
    darkMaskHud?: {
      setState: (state: HudOrbState) => void;
      setLevel: (level: number) => void;
      addLog: (type: string, text: string) => void;
      addConsole: (text: string) => void;
    };
  }
}

const WAVE_BAR_COUNT = 48;

function formatClockTime(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function logDotClass(type: HudLogType): string {
  switch (type) {
    case 'done':
    case 'sent':
      return 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]';
    case 'listening':
    case 'warn':
      return 'bg-amber-400 shadow-[0_0_8px_rgba(250,204,21,0.8)]';
    case 'thinking':
      return 'bg-fuchsia-400 shadow-[0_0_8px_rgba(232,121,249,0.8)]';
    case 'error':
      return 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]';
    case 'info':
    case 'idle':
    default:
      return 'bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]';
  }
}

function stateBadgeStyle(state: HudOrbState): { label: string; colorClass: string; barRgb: string } {
  switch (state) {
    case 'listening':
      return {
        label: 'LISTENING',
        colorClass: 'border-amber-400/45 bg-amber-400/12 text-amber-300',
        barRgb: 'rgba(250, 204, 21, 0.9)',
      };
    case 'thinking':
      return {
        label: 'THINKING',
        colorClass: 'border-fuchsia-400/45 bg-fuchsia-400/12 text-fuchsia-300',
        barRgb: 'rgba(232, 121, 249, 0.9)',
      };
    case 'done':
      return {
        label: 'REPLY DONE',
        colorClass: 'border-emerald-400/45 bg-emerald-400/12 text-emerald-300',
        barRgb: 'rgba(52, 211, 153, 0.9)',
      };
    case 'idle':
    default:
      return {
        label: 'IDLE',
        colorClass: 'border-cyan-400/35 bg-cyan-400/10 text-cyan-300',
        barRgb: 'rgba(34, 211, 238, 0.88)',
      };
  }
}

export interface NeuralHudHomeProps {
  brandName: string;
  brainName: string;
  nativeState: NativeState;
  liveState: LiveState;
  voiceInputActive: boolean;
  textBusy: boolean;
  localSpeaking: boolean;
  audioSession: MyraaAudioSession | null;
  deviceSnapshot: DeviceSnapshot | null;
  autoReplyState: WhatsAppAutoReplyState;
  autoReplyPaused: boolean;
  userCaption: string;
  modelCaption: string;
  noticeText: string;
  errorText: string | null;
  messagesLog: Array<{ role: string; text: string }>;
  textMessage: string;
  onTextMessageChange: (val: string) => void;
  textInputRef: React.RefObject<HTMLInputElement | null>;
  onFormSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onSendQuickPrompt: (prompt: string) => void;
  onToggleVoiceInput: () => void;
  onToggleLiveCall: () => void;
  onStopAll: () => void;
  onToggleMute: () => void;
  onOpenSettings: () => void;
  onOpenMore: () => void;
  onOpenChatTab: () => void;
  onToggleAutoReply: () => void;
  onOpenModelPicker: () => void;
  showModelPopover: boolean;
  onSelectModel: (modelId: string) => void;
  onOpenAiSettings: () => void;
  modelPopoverRef: React.RefObject<HTMLDivElement | null>;
  reducedMotion: boolean;
  triggerHaptic: () => void;
}

export const NeuralHudHome: React.FC<NeuralHudHomeProps> = ({
  brandName,
  brainName,
  nativeState,
  liveState,
  voiceInputActive,
  textBusy,
  localSpeaking,
  audioSession,
  deviceSnapshot,
  autoReplyState,
  autoReplyPaused,
  userCaption,
  modelCaption,
  noticeText,
  errorText,
  messagesLog,
  textMessage,
  onTextMessageChange,
  textInputRef,
  onFormSubmit,
  onSendQuickPrompt,
  onToggleVoiceInput,
  onToggleLiveCall,
  onStopAll,
  onToggleMute,
  onOpenSettings,
  onOpenMore,
  onOpenChatTab,
  onToggleAutoReply,
  onOpenModelPicker,
  showModelPopover,
  onSelectModel,
  onOpenAiSettings,
  modelPopoverRef,
  reducedMotion,
  triggerHaptic,
}) => {
  // Live clock (HH:MM:SS)
  const [clockText, setClockText] = useState<string>(() => formatClockTime());
  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatClockTime()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Browser fallback battery & network telemetry when running in WebView/Preview
  const [browserBattery, setBrowserBattery] = useState<{ pct: number; charging: boolean } | null>(null);
  const [onlineState, setOnlineState] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  useEffect(() => {
    const onOnline = () => setOnlineState(true);
    const onOffline = () => setOnlineState(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    let batteryObj: { level: number; charging: boolean; addEventListener?: (t: string, cb: () => void) => void; removeEventListener?: (t: string, cb: () => void) => void } | null = null;
    const syncBattery = () => {
      if (!batteryObj) return;
      setBrowserBattery({ pct: Math.round(batteryObj.level * 100), charging: Boolean(batteryObj.charging) });
    };
    const navAny = navigator as unknown as { getBattery?: () => Promise<typeof batteryObj> };
    if (navAny?.getBattery) {
      void navAny.getBattery().then((b) => {
        if (!b) return;
        batteryObj = b;
        syncBattery();
        b.addEventListener?.('levelchange', syncBattery);
        b.addEventListener?.('chargingchange', syncBattery);
      }).catch(() => {});
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      batteryObj?.removeEventListener?.('levelchange', syncBattery);
      batteryObj?.removeEventListener?.('chargingchange', syncBattery);
    };
  }, []);

  const batteryPercent =
    deviceSnapshot && deviceSnapshot.batteryPercent >= 0
      ? deviceSnapshot.batteryPercent
      : browserBattery?.pct ?? 85;
  const batteryCharging =
    deviceSnapshot && deviceSnapshot.batteryPercent >= 0
      ? deviceSnapshot.charging
      : browserBattery?.charging ?? false;
  const isConnected = deviceSnapshot ? deviceSnapshot.connected : onlineState;
  const networkLabel = useMemo(() => {
    if (!isConnected) return 'OFFLINE';
    if (deviceSnapshot?.networkType) return deviceSnapshot.networkType.toUpperCase();
    const conn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection;
    if (conn?.effectiveType) return conn.effectiveType.toUpperCase();
    return 'ONLINE';
  }, [deviceSnapshot?.networkType, isConnected]);

  // ECO mode: auto-enables when battery < 20%, user can manually toggle too
  const [manualEcoOverride, setManualEcoOverride] = useState<boolean | null>(null);
  const autoLowBatteryEco = batteryPercent > 0 && batteryPercent < 20;
  const ecoMode = manualEcoOverride !== null ? manualEcoOverride : autoLowBatteryEco;

  // Imperative HUD state override + automatic transition to 'done' when a reply completes
  const [manualOrbState, setManualOrbState] = useState<HudOrbState | null>(null);
  const [doneFlash, setDoneFlash] = useState(false);
  const prevBusyOrLiveRef = useRef(false);
  const doneTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const activeNow = textBusy || liveState === 'connecting' || liveState === 'speaking' || localSpeaking;
    if (prevBusyOrLiveRef.current && !activeNow && (modelCaption || messagesLog.length > 0)) {
      setDoneFlash(true);
      if (doneTimerRef.current) window.clearTimeout(doneTimerRef.current);
      doneTimerRef.current = window.setTimeout(() => setDoneFlash(false), 2400);
    }
    prevBusyOrLiveRef.current = activeNow;
  }, [textBusy, liveState, localSpeaking, modelCaption, messagesLog.length]);

  useEffect(() => {
    return () => {
      if (doneTimerRef.current) window.clearTimeout(doneTimerRef.current);
    };
  }, []);

  const derivedOrbState: HudOrbState = useMemo(() => {
    if (manualOrbState) return manualOrbState;
    if (textBusy || liveState === 'connecting') return 'thinking';
    if (voiceInputActive || liveState === 'listening') return 'listening';
    if (liveState === 'speaking' || localSpeaking) return 'done';
    if (doneFlash) return 'done';
    return 'idle';
  }, [doneFlash, liveState, localSpeaking, manualOrbState, textBusy, voiceInputActive]);

  // Collapsible sections
  const [openCoreState, setOpenCoreState] = useState(true);
  const [openEventLog, setOpenEventLog] = useState(true);
  const [openConsole, setOpenConsole] = useState(true);

  // Custom imperative logs & console entries merged with real WhatsApp & Chat feeds
  const [customLogs, setCustomLogs] = useState<HudEventLogItem[]>(() => [
    {
      id: 'init-core',
      time: formatShortTime(Date.now()),
      at: Date.now(),
      type: 'info',
      text: 'neural core initialized',
    },
  ]);
  const [customConsole, setCustomConsole] = useState<HudConsoleItem[]>([]);

  const addLog = useCallback((rawType: string, text: string) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    const normalizedType: HudLogType =
      rawType === 'done' ||
      rawType === 'sent' ||
      rawType === 'listening' ||
      rawType === 'thinking' ||
      rawType === 'warn' ||
      rawType === 'error' ||
      rawType === 'idle' ||
      rawType === 'info'
        ? rawType
        : 'info';
    const now = Date.now();
    setCustomLogs((prev) => [
      { id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`, time: formatShortTime(now), at: now, type: normalizedType, text: clean },
      ...prev,
    ].slice(0, 28));
  }, []);

  const addConsole = useCallback((text: string) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    const now = Date.now();
    setCustomConsole((prev) => [
      ...prev.slice(-18),
      { id: `con-${now}-${Math.random().toString(36).slice(2, 6)}`, role: 'system' as const, text: clean, time: formatShortTime(now) },
    ]);
  }, []);

  // Audio / Waveform energy management (shared with 48 bars + NeuralOrbCanvas)
  const levelRef = useRef<number>(0);
  const externalLevelUntilRef = useRef<number>(0);
  const waveBarRefs = useRef<Array<HTMLDivElement | null>>([]);
  const freqBinsRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  const setLevel = useCallback((raw: number) => {
    levelRef.current = clamp01(raw);
    externalLevelUntilRef.current = performance.now() + 900;
  }, []);

  // Register imperative controls on window + window.darkMaskHud
  useEffect(() => {
    const api = {
      setState: (next: HudOrbState) => {
        if (next === 'idle' || next === 'listening' || next === 'thinking' || next === 'done') {
          setManualOrbState(next);
          if (next === 'idle') {
            setDoneFlash(false);
          }
        }
      },
      setLevel,
      addLog,
      addConsole,
    };
    window.setState = api.setState;
    window.setLevel = api.setLevel;
    window.addLog = api.addLog;
    window.addConsole = api.addConsole;
    window.darkMaskHud = api;

    return () => {
      if (window.setState === api.setState) delete window.setState;
      if (window.setLevel === api.setLevel) delete window.setLevel;
      if (window.addLog === api.addLog) delete window.addLog;
      if (window.addConsole === api.addConsole) delete window.addConsole;
      if (window.darkMaskHud === api) delete window.darkMaskHud;
    };
  }, [addConsole, addLog, setLevel]);

  // Real-time 48-bar waveform + live analyser sampler (pauses when document.hidden, throttles in ECO mode)
  useEffect(() => {
    let rafId = 0;
    let running = !document.hidden;
    let lastTs = 0;
    let phase = 0;

    const updateBars = (now: number) => {
      if (!running) return;
      const minInterval = ecoMode ? 1000 / 30 : 1000 / 60;
      if (now - lastTs >= minInterval * 0.9) {
        const dt = Math.min(0.08, Math.max(0.008, (now - lastTs) / 1000));
        lastTs = now;
        phase += dt * 7.2;

        // Determine active energy level
        let activeLevel = levelRef.current;
        const analyser =
          liveState === 'speaking'
            ? audioSession?.outputAnalyser
            : liveState === 'listening'
              ? audioSession?.inputAnalyser
              : null;

        let bins: Uint8Array<ArrayBuffer> | null = null;
        if (analyser) {
          if (!freqBinsRef.current || freqBinsRef.current.length !== analyser.frequencyBinCount) {
            freqBinsRef.current = new Uint8Array(analyser.frequencyBinCount);
          }
          analyser.getByteFrequencyData(freqBinsRef.current);
          bins = freqBinsRef.current;
          let sum = 0;
          const sampleLen = Math.min(bins.length, 48);
          for (let i = 0; i < sampleLen; i++) sum += bins[i];
          const avg = sum / Math.max(1, sampleLen * 255);
          activeLevel = clamp01(avg * 2.1);
          if (now > externalLevelUntilRef.current) {
            levelRef.current = activeLevel;
          }
        } else if (now > externalLevelUntilRef.current) {
          // Synthetic envelope when native SpeechRecognizer / TTS / Gemini thinking is active without WebAudio node
          if (voiceInputActive || liveState === 'listening') {
            activeLevel = 0.34 + 0.24 * Math.abs(Math.sin(phase * 1.4)) + 0.14 * Math.abs(Math.cos(phase * 2.3));
          } else if (localSpeaking || liveState === 'speaking') {
            activeLevel = 0.42 + 0.3 * Math.abs(Math.sin(phase * 1.7)) + 0.16 * Math.abs(Math.sin(phase * 3.1));
          } else if (textBusy || liveState === 'connecting') {
            activeLevel = 0.18 + 0.1 * Math.abs(Math.sin(phase * 0.9));
          } else {
            activeLevel = activeLevel * 0.85;
          }
          levelRef.current = clamp01(activeLevel);
        } else {
          activeLevel = levelRef.current;
        }

        // Update 48 GPU-composited waveform bars directly
        for (let i = 0; i < WAVE_BAR_COUNT; i++) {
          const el = waveBarRefs.current[i];
          if (!el) continue;
          const centerDist = Math.abs(i - (WAVE_BAR_COUNT - 1) / 2) / ((WAVE_BAR_COUNT - 1) / 2);
          const bell = 1 - centerDist * 0.58;
          let scale = 0.12;
          if (bins && bins.length > 0) {
            const idx = Math.min(bins.length - 1, Math.floor((i / WAVE_BAR_COUNT) * Math.min(bins.length, 64)));
            scale = Math.max(0.12, Math.min(1, (bins[idx] / 255) * 1.15 * bell + activeLevel * 0.22));
          } else if (reducedMotion) {
            scale = Math.max(0.14, Math.min(1, 0.16 + activeLevel * 0.72 * bell));
          } else {
            const wave1 = Math.sin(phase + i * 0.42) * 0.5 + 0.5;
            const wave2 = Math.cos(phase * 1.6 - i * 0.27) * 0.5 + 0.5;
            const mod = wave1 * 0.62 + wave2 * 0.38;
            scale = Math.max(0.12, Math.min(1, 0.12 + activeLevel * (0.28 + mod * 0.72) * bell));
          }
          el.style.transform = `scaleY(${scale.toFixed(3)})`;
          el.style.opacity = String((0.36 + scale * 0.64).toFixed(2));
        }
      }
      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(updateBars);
      }
    };

    const handleVis = () => {
      running = !document.hidden;
      if (running) {
        lastTs = performance.now();
        updateBars(lastTs);
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    document.addEventListener('visibilitychange', handleVis);
    if (running) {
      lastTs = performance.now();
      updateBars(lastTs);
    }

    return () => {
      running = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVis);
    };
  }, [audioSession, ecoMode, liveState, localSpeaking, reducedMotion, textBusy, voiceInputActive]);

  // Derived Core State telemetry values
  const [cpuSimPct, setCpuSimPct] = useState<number>(24);
  useEffect(() => {
    const updateCpu = () => {
      const base = derivedOrbState === 'thinking' ? 68 : derivedOrbState === 'listening' ? 46 : derivedOrbState === 'done' ? 38 : 18;
      const jitter = ecoMode ? 3 : Math.round(Math.sin(Date.now() / 1700) * 6 + 4);
      setCpuSimPct(Math.max(8, Math.min(96, base + jitter)));
    };
    updateCpu();
    const id = window.setInterval(updateCpu, ecoMode ? 3000 : 1800);
    return () => window.clearInterval(id);
  }, [derivedOrbState, ecoMode]);

  const memMetric = useMemo(() => {
    if (deviceSnapshot && deviceSnapshot.ramTotalMb > 0) {
      const used = Math.max(0, deviceSnapshot.ramTotalMb - Math.max(0, deviceSnapshot.ramFreeMb));
      const pct = Math.max(8, Math.min(98, Math.round((used / deviceSnapshot.ramTotalMb) * 100)));
      return {
        pct,
        readout: `${(used / 1024).toFixed(1)}/${(deviceSnapshot.ramTotalMb / 1024).toFixed(1)}GB`,
      };
    }
    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    if (perfMem && perfMem.jsHeapSizeLimit > 0) {
      const pct = Math.max(12, Math.min(92, Math.round((perfMem.usedJSHeapSize / perfMem.jsHeapSizeLimit) * 100)));
      return {
        pct,
        readout: `${Math.round(perfMem.usedJSHeapSize / 1048576)}MB`,
      };
    }
    const devMem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
    return {
      pct: 42,
      readout: devMem ? `~${devMem}GB RAM` : '42% NOMINAL',
    };
  }, [deviceSnapshot]);

  const netPct = useMemo(() => {
    if (!isConnected) return 0;
    const conn = (navigator as unknown as { connection?: { downlink?: number } }).connection;
    if (conn?.downlink) return Math.max(25, Math.min(100, Math.round((conn.downlink / 20) * 100)));
    return networkLabel.includes('WIFI') || networkLabel.includes('5G') ? 92 : 78;
  }, [isConnected, networkLabel]);

  // Merged newest-on-top Event Log (WhatsApp AI Max + CC + manual addLog)
  const mergedEvents: HudEventLogItem[] = useMemo(() => {
    const waItems: HudEventLogItem[] = (autoReplyState.logs || []).slice(0, 14).map((entry) => {
      const isCc = /cc draft/i.test(entry.note || '');
      const label =
        entry.status === 'sent'
          ? `replied → ${entry.sender}`
          : entry.status === 'prepared'
            ? isCc
              ? `reply drafted → ${entry.sender}`
              : `draft ready → ${entry.sender}`
            : entry.status === 'failed'
              ? `failed → ${entry.sender}`
              : `skipped → ${entry.sender}`;
      const type: HudLogType =
        entry.status === 'sent'
          ? 'sent'
          : entry.status === 'prepared'
            ? 'done'
            : entry.status === 'failed'
              ? 'error'
              : 'warn';
      return {
        id: `wa-${entry.id || entry.at}`,
        time: formatShortTime(entry.at || Date.now()),
        at: entry.at || Date.now(),
        type,
        text: label,
      };
    });
    return [...customLogs, ...waItems]
      .sort((a, b) => b.at - a.at)
      .slice(0, 16);
  }, [autoReplyState.logs, customLogs]);

  // Merged Console turns
  const consoleFeed: HudConsoleItem[] = useMemo(() => {
    const base: HudConsoleItem[] = messagesLog.slice(-6).map((m, idx) => ({
      id: `msg-${idx}-${m.role}`,
      role: m.role === 'user' ? 'user' : 'model',
      text: m.text,
      time: '--:--',
    }));
    const combined = [...base, ...customConsole];
    return combined.slice(-8);
  }, [customConsole, messagesLog]);

  const badgeMeta = stateBadgeStyle(derivedOrbState);
  const autoReplyStatusText = autoReplyState.ccDraftModeEnabled
    ? 'CC DRAFT'
    : !autoReplyState.enabled
      ? 'OFF'
      : autoReplyPaused
        ? 'PAUSED'
        : 'ON';

  const autoReplyChipActive = Boolean(autoReplyState.ccDraftModeEnabled || (autoReplyState.enabled && !autoReplyPaused));

  const tickerSegments = useMemo(() => {
    const latestEvt = mergedEvents[0]?.text || 'neural core standby';
    return [
      `CORE: ${badgeMeta.label}`,
      `BRAIN: ${brainName.toUpperCase()}`,
      `WA AUTO-REPLY: ${autoReplyStatusText}`,
      `NET: ${networkLabel}`,
      `BATT: ${batteryPercent}%${batteryCharging ? '⚡' : ''}`,
      `MODE: ${ecoMode ? 'ECO 30FPS' : 'HYPER 60FPS'}`,
      `LAST: ${latestEvt.toUpperCase()}`,
    ].join('   ///   ');
  }, [autoReplyStatusText, badgeMeta.label, batteryCharging, batteryPercent, brainName, ecoMode, mergedEvents, networkLabel]);

  return (
    <div
      data-testid="neural-hud-home"
      className="relative flex-1 min-h-0 flex flex-col gap-3 w-full max-w-2xl mx-auto text-slate-100 font-mono select-none"
    >
      {/* TOP BAR */}
      <header className="relative z-30 shrink-0 rounded-[14px] border border-cyan-400/20 bg-[#08101c]/80 backdrop-blur-md p-3 shadow-[0_12px_32px_rgba(0,0,0,0.55)]">
        <div className="flex items-center justify-between gap-2">
          {/* Left: Logo + App Name + ONLINE badge */}
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={darkMaskLogo}
              alt={brandName}
              className="h-8 w-8 shrink-0 rounded-[10px] object-cover ring-1 ring-cyan-400/50"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold tracking-[0.12em] text-cyan-50 truncate font-display">
                  {brandName}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 text-[9px] font-bold tracking-[0.12em] shrink-0 ${
                    isConnected
                      ? 'border-emerald-400/40 bg-emerald-400/12 text-emerald-300'
                      : 'border-rose-400/40 bg-rose-400/12 text-rose-300'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                  {isConnected ? 'ONLINE' : 'OFFLINE'}
                </span>
              </div>
              <div className="text-[9px] uppercase tracking-[0.18em] text-cyan-300/75 truncate">
                NEURAL CORE // V1.0
              </div>
            </div>
          </div>

          {/* Right: Live clock + More controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              data-testid="hud-live-clock"
              className="rounded-[8px] border border-cyan-400/20 bg-cyan-400/[0.06] px-2 py-1 text-[11px] font-semibold tabular-nums tracking-[0.08em] text-cyan-200"
            >
              {clockText}
            </span>
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenMore();
              }}
              aria-label="More controls"
              title="More controls"
              className="dm-press flex h-8 w-8 items-center justify-center rounded-[10px] border border-cyan-400/20 bg-cyan-400/[0.06] text-cyan-200 hover:border-cyan-400/50 cursor-pointer"
            >
              <MoreHorizontal size={15} />
            </button>
          </div>
        </div>

        {/* Telemetry Status Chips Row */}
        <div className="mt-2.5 pt-2 border-t border-cyan-400/12 flex items-center justify-between gap-1.5 overflow-x-auto no-scrollbar">
          {/* Battery % */}
          <span
            className={`inline-flex items-center gap-1 rounded-[8px] border px-2 py-1 text-[10px] tracking-[0.08em] shrink-0 ${
              batteryPercent < 20
                ? 'border-rose-400/40 bg-rose-400/12 text-rose-300'
                : 'border-cyan-400/20 bg-cyan-400/[0.05] text-cyan-200'
            }`}
          >
            {batteryCharging && <Zap size={10} className="text-emerald-300 shrink-0" />}
            <span>BATT {batteryPercent}%</span>
          </span>

          {/* Network */}
          <span className="inline-flex items-center gap-1 rounded-[8px] border border-cyan-400/20 bg-cyan-400/[0.05] px-2 py-1 text-[10px] tracking-[0.08em] text-cyan-200 shrink-0">
            {isConnected ? <Wifi size={10} className="text-cyan-300" /> : <WifiOff size={10} className="text-rose-300" />}
            <span>{networkLabel}</span>
          </span>

          {/* Auto-Reply ON/OFF Tap-to-Toggle */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              onToggleAutoReply();
            }}
            aria-pressed={autoReplyChipActive}
            data-testid="hud-autoreply-chip"
            className={`dm-press inline-flex items-center gap-1 rounded-[8px] border px-2 py-1 text-[10px] font-semibold tracking-[0.08em] shrink-0 cursor-pointer ${
              autoReplyState.ccDraftModeEnabled
                ? 'border-cyan-400/45 bg-cyan-400/15 text-cyan-200'
                : autoReplyChipActive
                  ? 'border-emerald-400/45 bg-emerald-400/15 text-emerald-200'
                  : 'border-rose-400/35 bg-rose-400/10 text-rose-200'
            }`}
          >
            <Power size={10} />
            <span>WA {autoReplyStatusText}</span>
          </button>

          {/* ECO Mode Toggle */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setManualEcoOverride((prev) => (prev === null ? !ecoMode : !prev));
            }}
            aria-pressed={ecoMode}
            data-testid="hud-eco-chip"
            className={`dm-press inline-flex items-center gap-1 rounded-[8px] border px-2 py-1 text-[10px] font-semibold tracking-[0.08em] shrink-0 cursor-pointer ${
              ecoMode
                ? 'border-amber-400/45 bg-amber-400/15 text-amber-200'
                : 'border-cyan-400/20 bg-cyan-400/[0.05] text-cyan-300/80'
            }`}
          >
            <Zap size={10} />
            <span>{ecoMode ? 'ECO ON' : 'ECO'}</span>
          </button>

          {/* Brain Model Picker */}
          <div ref={modelPopoverRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenModelPicker();
              }}
              aria-expanded={showModelPopover}
              aria-haspopup="dialog"
              aria-label="Choose AI model"
              className="dm-press inline-flex items-center gap-1 rounded-[8px] border border-cyan-400/20 bg-cyan-400/[0.05] px-2 py-1 text-[10px] tracking-[0.06em] text-cyan-200 hover:border-cyan-400/50 cursor-pointer"
            >
              <Brain size={10} className="text-cyan-300" />
              <span className="max-w-[5.2rem] truncate">{brainName}</span>
              <ChevronDown size={10} />
            </button>

            <AnimatePresence>
              {showModelPopover && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  role="dialog"
                  aria-label="AI models"
                  className="fixed right-3 top-24 z-50 w-[min(92vw,20rem)] rounded-[14px] border border-cyan-400/25 bg-[#05080d]/95 p-3.5 shadow-2xl backdrop-blur-2xl"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-300">
                      Brain AI Model
                    </span>
                    <button
                      type="button"
                      onClick={onOpenAiSettings}
                      className="text-[10px] uppercase tracking-[0.1em] text-cyan-300 hover:underline cursor-pointer"
                    >
                      All settings →
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                    <button
                      type="button"
                      onClick={() => onSelectModel('auto')}
                      className={`flex w-full items-start gap-2 rounded-[10px] border px-2.5 py-2 text-left cursor-pointer ${
                        nativeState.model === 'auto'
                          ? 'border-cyan-400/55 bg-cyan-400/12 text-cyan-100'
                          : 'border-cyan-400/15 bg-white/[0.02] text-slate-300'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold">Auto (recommended)</span>
                        <span className="block text-[10px] text-slate-400">Switches automatically on quota limits</span>
                      </span>
                    </button>
                    {MOBILE_MODELS.filter((m) => !m.liveAudio).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onSelectModel(m.id)}
                        className={`flex w-full items-start gap-2 rounded-[10px] border px-2.5 py-2 text-left cursor-pointer ${
                          nativeState.model === m.id
                            ? 'border-cyan-400/55 bg-cyan-400/12 text-cyan-100'
                            : 'border-cyan-400/15 bg-white/[0.02] text-slate-300'
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold">{m.displayName}</span>
                          <span className="block truncate text-[10px] text-slate-400">{m.description}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>

      {/* SCROLLABLE PORTRAIT HUD WORKSPACE */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col gap-3 pb-1">
        {/* CENTER HERO: 3D PARTICLE ORB + 48-BAR WAVEFORM + CONTROL ROW */}
        <section className="relative rounded-[14px] border border-cyan-400/20 bg-[#08101c]/65 backdrop-blur-md p-3 flex flex-col items-center gap-3 overflow-hidden">
          {/* Corner HUD reticles */}
          <span className="pointer-events-none absolute top-2 left-2 h-3 w-3 border-t border-l border-cyan-400/40 rounded-tl-[4px]" />
          <span className="pointer-events-none absolute top-2 right-2 h-3 w-3 border-t border-r border-cyan-400/40 rounded-tr-[4px]" />
          <span className="pointer-events-none absolute bottom-2 left-2 h-3 w-3 border-b border-l border-cyan-400/40 rounded-bl-[4px]" />
          <span className="pointer-events-none absolute bottom-2 right-2 h-3 w-3 border-b border-r border-cyan-400/40 rounded-br-[4px]" />

          {/* Hero Orb Status Header */}
          <div className="w-full flex items-center justify-between text-[10px] uppercase tracking-[0.16em]">
            <span className="text-cyan-300/75">MATRIX // {ecoMode ? '420 PTS' : '1200 PTS'}</span>
            <span
              data-testid="hud-orb-state-label"
              className={`rounded-[6px] border px-2 py-0.5 font-semibold ${badgeMeta.colorClass}`}
            >
              {badgeMeta.label}
            </span>
          </div>

          {/* 3D Particle Sphere Stage */}
          <div className="relative w-full h-[215px] sm:h-[245px] flex items-center justify-center">
            <NeuralOrbCanvas
              state={derivedOrbState}
              levelRef={levelRef}
              ecoMode={ecoMode}
              reducedMotion={reducedMotion}
              onTap={() => {
                triggerHaptic();
                setManualOrbState(null);
                onToggleLiveCall();
              }}
            />
          </div>

          {/* 48-Bar Live Audio Waveform */}
          <div
            data-testid="hud-waveform"
            aria-label="Live audio waveform"
            className="w-full h-8 flex items-end justify-between gap-[2px] px-1"
          >
            {Array.from({ length: WAVE_BAR_COUNT }).map((_, i) => (
              <div
                key={i}
                ref={(el) => {
                  waveBarRefs.current[i] = el;
                }}
                data-testid="hud-waveform-bar"
                className="flex-1 h-full rounded-[2px] origin-bottom transition-colors duration-300"
                style={{
                  backgroundColor: badgeMeta.barRgb,
                  transform: 'scaleY(0.14)',
                  opacity: 0.45,
                }}
              />
            ))}
          </div>

          {/* Command Control Row (Stop, Live, Center Big Mic >= 56px, Mute, Settings) */}
          <div className="w-full flex items-center justify-center gap-3 pt-1">
            {/* Stop Button */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setManualOrbState(null);
                onStopAll();
              }}
              aria-label="Stop"
              title="Stop active speech / generation"
              className="dm-press flex h-11 w-11 flex-col items-center justify-center rounded-[14px] border border-rose-400/30 bg-rose-400/10 text-rose-200 hover:border-rose-400/60 cursor-pointer"
            >
              <Square size={14} />
              <span className="text-[8px] uppercase tracking-[0.12em] mt-0.5">Stop</span>
            </button>

            {/* Live Call Quick Button */}
            <button
              id="voice"
              type="button"
              onClick={() => {
                triggerHaptic();
                setManualOrbState(null);
                onToggleLiveCall();
              }}
              aria-pressed={liveState !== 'disconnected'}
              aria-label={liveState === 'disconnected' ? 'Start Live Call' : 'Stop Live Call'}
              title="Gemini Live Call"
              className={`dm-press flex h-11 px-2.5 flex-col items-center justify-center rounded-[14px] border cursor-pointer ${
                liveState !== 'disconnected'
                  ? 'border-amber-400/55 bg-amber-400/18 text-amber-200'
                  : 'border-cyan-400/25 bg-cyan-400/[0.06] text-cyan-200 hover:border-cyan-400/55'
              }`}
            >
              {liveState === 'connecting' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Activity size={14} />
              )}
              <span className="text-[8px] uppercase tracking-[0.12em] mt-0.5">
                {liveState === 'disconnected' ? 'Live' : 'End'}
              </span>
            </button>

            {/* Center Big Round Mic Button (>= 56px) */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setManualOrbState(null);
                onToggleVoiceInput();
              }}
              aria-pressed={voiceInputActive}
              aria-label={voiceInputActive ? 'Stop voice input' : 'Speak prompt'}
              data-testid="hud-mic-button"
              className={`dm-press flex h-14 w-14 min-h-[56px] min-w-[56px] items-center justify-center rounded-full border transition cursor-pointer ${
                voiceInputActive
                  ? 'border-amber-300 bg-amber-400/25 text-amber-100 shadow-[0_0_24px_rgba(250,204,21,0.45)]'
                  : 'border-cyan-300/60 bg-cyan-400/18 text-cyan-50 shadow-[0_0_22px_rgba(34,211,238,0.3)] hover:bg-cyan-400/25'
              }`}
            >
              {voiceInputActive ? <MicOff size={22} /> : <Mic size={22} />}
            </button>

            {/* Mute Button */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onToggleMute();
              }}
              aria-pressed={!nativeState.spokenReplies || Boolean(nativeState.dndManual)}
              aria-label={nativeState.spokenReplies && !nativeState.dndManual ? 'Mute AI voice' : 'Unmute AI voice'}
              data-testid="hud-mute-button"
              className={`dm-press flex h-11 w-11 flex-col items-center justify-center rounded-[14px] border cursor-pointer ${
                !nativeState.spokenReplies || nativeState.dndManual
                  ? 'border-amber-400/40 bg-amber-400/12 text-amber-200'
                  : 'border-cyan-400/25 bg-cyan-400/[0.06] text-cyan-200 hover:border-cyan-400/55'
              }`}
            >
              {!nativeState.spokenReplies || nativeState.dndManual ? <VolumeX size={14} /> : <Volume2 size={14} />}
              <span className="text-[8px] uppercase tracking-[0.12em] mt-0.5">
                {!nativeState.spokenReplies || nativeState.dndManual ? 'Muted' : 'Sound'}
              </span>
            </button>

            {/* Settings Button */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenSettings();
              }}
              aria-label="Open Settings"
              className="dm-press flex h-11 w-11 flex-col items-center justify-center rounded-[14px] border border-cyan-400/25 bg-cyan-400/[0.06] text-cyan-200 hover:border-cyan-400/55 cursor-pointer"
            >
              <SettingsIcon size={14} />
              <span className="text-[8px] uppercase tracking-[0.12em] mt-0.5">Config</span>
            </button>
          </div>
        </section>

        {/* COLLAPSIBLE PANEL 1: CORE STATE */}
        <section className="rounded-[14px] border border-cyan-400/20 bg-[#08101c]/75 backdrop-blur-md overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenCoreState((v) => !v)}
            aria-expanded={openCoreState}
            className="w-full flex items-center justify-between p-3 text-left hover:bg-cyan-400/[0.04] cursor-pointer"
          >
            <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-cyan-200">
              <Cpu size={13} className="text-cyan-400" />
              <span>CORE STATE</span>
            </span>
            <span className="flex items-center gap-2 text-[10px] text-cyan-300/75">
              <span>CPU {cpuSimPct}% · MEM {memMetric.pct}%</span>
              {openCoreState ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
          </button>

          <AnimatePresence initial={false}>
            {openCoreState && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: reducedMotion ? 0.01 : 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-3 pb-3 pt-1 border-t border-cyan-400/10 grid grid-cols-2 gap-3 text-[11px]">
                  {[
                    {
                      label: 'CPU',
                      pct: cpuSimPct,
                      readout: `${cpuSimPct}%`,
                      barClass: 'bg-cyan-400',
                      icon: <Cpu size={11} className="text-cyan-300" />,
                    },
                    {
                      label: 'MEMORY',
                      pct: memMetric.pct,
                      readout: memMetric.readout,
                      barClass: 'bg-sky-400',
                      icon: <HardDrive size={11} className="text-sky-300" />,
                    },
                    {
                      label: 'BATTERY',
                      pct: batteryPercent,
                      readout: `${batteryPercent}%${batteryCharging ? ' ⚡' : ''}`,
                      barClass: batteryPercent < 20 ? 'bg-rose-400' : 'bg-emerald-400',
                      icon: <BatteryCharging size={11} className="text-emerald-300" />,
                    },
                    {
                      label: 'NETWORK',
                      pct: netPct,
                      readout: networkLabel,
                      barClass: isConnected ? 'bg-cyan-300' : 'bg-rose-400',
                      icon: <Wifi size={11} className="text-cyan-300" />,
                    },
                  ].map((metric) => (
                    <div key={metric.label} className="space-y-1">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="flex items-center gap-1 uppercase tracking-[0.12em] text-slate-300">
                          {metric.icon}
                          {metric.label}
                        </span>
                        <span className="tabular-nums text-cyan-200 font-semibold">{metric.readout}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-cyan-950/75 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${metric.barClass}`}
                          style={{ width: `${Math.max(4, Math.min(100, metric.pct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* COLLAPSIBLE PANEL 2: EVENT LOG */}
        <section className="rounded-[14px] border border-cyan-400/20 bg-[#08101c]/75 backdrop-blur-md overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenEventLog((v) => !v)}
            aria-expanded={openEventLog}
            className="w-full flex items-center justify-between p-3 text-left hover:bg-cyan-400/[0.04] cursor-pointer"
          >
            <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-cyan-200">
              <Activity size={13} className="text-cyan-400" />
              <span>EVENT LOG</span>
            </span>
            <span className="flex items-center gap-2 text-[10px] text-cyan-300/75">
              <span>{mergedEvents.length} EVENTS</span>
              {openEventLog ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
          </button>

          <AnimatePresence initial={false}>
            {openEventLog && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: reducedMotion ? 0.01 : 0.2 }}
                className="overflow-hidden"
              >
                <div
                  data-testid="hud-event-log-list"
                  className="px-3 pb-3 pt-1.5 border-t border-cyan-400/10 max-h-36 overflow-y-auto space-y-1.5 text-[11px]"
                >
                  {mergedEvents.map((ev) => (
                    <div key={ev.id} className="flex items-center gap-2 min-w-0">
                      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${logDotClass(ev.type)}`} />
                      <span className="text-cyan-300/70 tabular-nums shrink-0">{ev.time}</span>
                      <span className="text-slate-200 truncate">{ev.text}</span>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* COLLAPSIBLE PANEL 3: CONSOLE (Chat & Live AI Status + Quick Command Composer) */}
        <section className="rounded-[14px] border border-cyan-400/20 bg-[#08101c]/75 backdrop-blur-md overflow-hidden">
          <div className="flex items-center justify-between p-3">
            <button
              type="button"
              onClick={() => setOpenConsole((v) => !v)}
              aria-expanded={openConsole}
              className="flex-1 flex items-center justify-between text-left cursor-pointer"
            >
              <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-cyan-200">
                <Terminal size={13} className="text-cyan-400" />
                <span>CONSOLE</span>
              </span>
              <span className="flex items-center gap-2 text-[10px] text-cyan-300/75 mr-2">
                <span>{textBusy ? 'PROCESSING' : 'READY'}</span>
                {openConsole ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenChatTab();
              }}
              className="rounded-[8px] border border-cyan-400/25 bg-cyan-400/[0.07] px-2 py-0.5 text-[10px] uppercase tracking-[0.1em] text-cyan-200 hover:border-cyan-400/55 cursor-pointer"
            >
              Full Chat
            </button>
          </div>

          <AnimatePresence initial={false}>
            {openConsole && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: reducedMotion ? 0.01 : 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-3 pb-3 pt-2 border-t border-cyan-400/10 space-y-2.5">
                  {/* Live Status Banner */}
                  {(errorText || noticeText || userCaption || modelCaption) && (
                    <div
                      className={`rounded-[10px] border px-2.5 py-2 text-[11px] leading-relaxed ${
                        errorText
                          ? 'border-rose-400/35 bg-rose-400/10 text-rose-200'
                          : 'border-cyan-400/20 bg-cyan-400/[0.05] text-cyan-100'
                      }`}
                    >
                      {errorText ? (
                        <span>ERR // {errorText}</span>
                      ) : modelCaption ? (
                        <span>AI // {modelCaption}</span>
                      ) : userCaption ? (
                        <span>YOU // &ldquo;{userCaption}&rdquo;</span>
                      ) : (
                        <span>SYS // {noticeText}</span>
                      )}
                    </div>
                  )}

                  {/* Chat Transcript Feed */}
                  <div
                    data-testid="hud-console-feed"
                    className="max-h-32 overflow-y-auto space-y-1.5 text-[11px] font-sans"
                  >
                    {consoleFeed.length === 0 ? (
                      <p className="font-mono text-[11px] text-slate-400">
                        &gt; Awaiting voice or text command...
                      </p>
                    ) : (
                      consoleFeed.map((item) => (
                        <div
                          key={item.id}
                          className={`rounded-[10px] px-2.5 py-1.5 border ${
                            item.role === 'user'
                              ? 'border-cyan-400/25 bg-cyan-400/10 text-cyan-50 ml-4'
                              : item.role === 'system'
                                ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-100 font-mono text-[10px]'
                                : 'border-white/10 bg-white/[0.04] text-slate-100 mr-4'
                          }`}
                        >
                          <span className="font-mono text-[9px] uppercase tracking-[0.12em] opacity-65 mr-1.5">
                            {item.role === 'user' ? 'USR>' : item.role === 'system' ? 'SYS>' : 'AI>'}
                          </span>
                          <span className="break-words">{item.text}</span>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Suggested Prompts */}
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar" aria-label="Suggested prompts">
                    {[
                      { label: 'Battery Status', prompt: 'Check phone battery and network status' },
                      { label: 'Set 7 AM Alarm', prompt: 'Set alarm for 7:00 am' },
                      { label: 'Open WhatsApp', prompt: 'Open WhatsApp' },
                      { label: 'Creator Info', prompt: 'Who developed you?' },
                    ].map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          triggerHaptic();
                          onSendQuickPrompt(chip.prompt);
                        }}
                        className="dm-press shrink-0 rounded-[8px] border border-cyan-400/20 bg-cyan-400/[0.05] px-2 py-1 text-[10px] uppercase tracking-[0.08em] text-cyan-200 hover:border-cyan-400/50 cursor-pointer"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  {/* Direct Command Input */}
                  <form
                    onSubmit={onFormSubmit}
                    className="flex items-center gap-1.5 rounded-[12px] border border-cyan-400/25 bg-[#05080d]/90 p-1"
                  >
                    <input
                      id="input"
                      ref={textInputRef}
                      value={textMessage}
                      onChange={(e) => onTextMessageChange(e.target.value)}
                      aria-label={`Message ${brandName}`}
                      placeholder="Execute command or ask AI..."
                      className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-xs font-sans text-cyan-50 outline-none placeholder:font-mono placeholder:text-[11px] placeholder:text-slate-400"
                    />
                    <button
                      id="send"
                      type="submit"
                      aria-label="Send message"
                      disabled={liveState === 'connecting' || textBusy}
                      className="dm-press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-cyan-400/40 bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25 disabled:opacity-40 cursor-pointer"
                    >
                      <Send size={14} />
                    </button>
                  </form>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>

      {/* BOTTOM SCROLLING TERMINAL TICKER STRIP */}
      <div
        data-testid="hud-bottom-ticker"
        className="shrink-0 overflow-hidden rounded-[10px] border border-cyan-400/20 bg-[#05080d]/90 py-1.5 px-2 text-[10px] uppercase tracking-[0.14em] text-cyan-300/85"
      >
        <div className="dm-hud-marquee-track whitespace-nowrap">
          <span className="pr-10">{tickerSegments}</span>
          <span aria-hidden="true" className="pr-10">
            {tickerSegments}
          </span>
        </div>
      </div>
    </div>
  );
};
