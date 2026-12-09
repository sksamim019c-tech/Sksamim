import React, { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  BatteryCharging,
  BellOff,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  FileText,
  HardDrive,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  MoreHorizontal,
  Power,
  RotateCw,
  Search,
  Send,
  Settings as SettingsIcon,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import darkMaskLogo from '../assets/images/dark_mask_logo_1795772669254.jpg';
import type { MyraaAudioSession, LiveState } from '../lib/audio';
import { detectAutoReplyLanguage, getLanguageBadgeCode } from '../../shared/autoReplyPolicy';
import {
  MOBILE_MODELS,
  type DeviceSnapshot,
  type NativeState,
  type WhatsAppAutoReplyLogItem,
  type WhatsAppAutoReplyState,
} from './mobileTypes';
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

type ActivityFilterStatus = 'all' | 'sent' | 'prepared' | 'skipped' | 'failed';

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

function formatDayGroupLabel(ts: number): string {
  const target = new Date(ts);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return target.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function countWords(text: string): number {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function formatAvgLatency(ms: number): string {
  if (!ms || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function statusPillMeta(status: WhatsAppAutoReplyLogItem['status'], note: string): {
  label: string;
  badgeClass: string;
} {
  if (status === 'sent') {
    return {
      label: 'Replied',
      badgeClass: 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/30',
    };
  }
  if (status === 'prepared') {
    return {
      label: /cc draft/i.test(note || '') ? 'CC Draft' : 'Draft',
      badgeClass: 'bg-cyan-400/15 text-cyan-200 border border-cyan-400/35',
    };
  }
  if (status === 'failed') {
    return {
      label: 'Failed',
      badgeClass: 'bg-rose-400/15 text-rose-300 border border-rose-400/30',
    };
  }
  return {
    label: 'Skipped',
    badgeClass: 'bg-amber-400/15 text-amber-200 border border-amber-400/30',
  };
}

function orbWaveBarColor(state: HudOrbState): {
  dotClass: string;
  pillClass: string;
  barRgb: string;
} {
  switch (state) {
    case 'listening':
      return {
        dotClass: 'bg-amber-400',
        pillClass: 'border-amber-400/35 bg-amber-400/12 text-amber-200',
        barRgb: 'rgba(250, 204, 21, 0.9)',
      };
    case 'thinking':
      return {
        dotClass: 'bg-fuchsia-400',
        pillClass: 'border-fuchsia-400/35 bg-fuchsia-400/12 text-fuchsia-200',
        barRgb: 'rgba(232, 121, 249, 0.9)',
      };
    case 'done':
      return {
        dotClass: 'bg-emerald-400',
        pillClass: 'border-emerald-400/35 bg-emerald-400/12 text-emerald-200',
        barRgb: 'rgba(52, 211, 153, 0.9)',
      };
    case 'idle':
    default:
      return {
        dotClass: 'bg-[#22D3EE]',
        pillClass: 'border-[#22D3EE]/35 bg-[#22D3EE]/12 text-cyan-100',
        barRgb: 'rgba(34, 211, 238, 0.9)',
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
  onDeleteLogEntry?: (id: string) => void;
  onResendLogEntry?: (entry: WhatsAppAutoReplyLogItem) => void;
  onMuteContact?: (sender: string, muted: boolean) => void;
  onClearAutoReplyLog?: () => void;
  onExportBackup?: () => void;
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
  onDeleteLogEntry,
  onResendLogEntry,
  onMuteContact,
  onClearAutoReplyLog,
  onExportBackup,
}) => {
  // Live clock (HH:MM:SS)
  const [clockText, setClockText] = useState<string>(() => formatClockTime());
  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatClockTime()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Brief initial skeleton hydration state for smooth perceived loading
  const [isHydratingLogs, setIsHydratingLogs] = useState<boolean>(true);
  useEffect(() => {
    const id = window.setTimeout(() => setIsHydratingLogs(false), 260);
    return () => window.clearTimeout(id);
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

    let batteryObj: {
      level: number;
      charging: boolean;
      addEventListener?: (t: string, cb: () => void) => void;
      removeEventListener?: (t: string, cb: () => void) => void;
    } | null = null;
    const syncBattery = () => {
      if (!batteryObj) return;
      setBrowserBattery({ pct: Math.round(batteryObj.level * 100), charging: Boolean(batteryObj.charging) });
    };
    const navAny = navigator as unknown as { getBattery?: () => Promise<typeof batteryObj> };
    if (navAny?.getBattery) {
      void navAny
        .getBattery()
        .then((b) => {
          if (!b) return;
          batteryObj = b;
          syncBattery();
          b.addEventListener?.('levelchange', syncBattery);
          b.addEventListener?.('chargingchange', syncBattery);
        })
        .catch(() => {});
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
    if (!isConnected) return 'Offline';
    if (deviceSnapshot?.networkType) return deviceSnapshot.networkType.toUpperCase();
    const conn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection;
    if (conn?.effectiveType) return conn.effectiveType.toUpperCase();
    return 'Online';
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
  const [openConsole, setOpenConsole] = useState(true);
  const [openActivityLog, setOpenActivityLog] = useState(true);
  const [openDeviceStatus, setOpenDeviceStatus] = useState(false);

  // Activity Log Filters & Expanded Row
  const [activitySearch, setActivitySearch] = useState('');
  const [activityStatusFilter, setActivityStatusFilter] = useState<ActivityFilterStatus>('all');
  const [activityContactFilter, setActivityContactFilter] = useState<string>('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [copiedLogId, setCopiedLogId] = useState<string | null>(null);

  // Custom imperative logs & console entries merged with real WhatsApp & Chat feeds
  const [customLogs, setCustomLogs] = useState<HudEventLogItem[]>([]);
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
    setCustomLogs((prev) =>
      [
        {
          id: `custom-${now}-${Math.random().toString(36).slice(2, 6)}`,
          time: formatShortTime(now),
          at: now,
          type: normalizedType,
          text: clean,
        },
        ...prev,
      ].slice(0, 28),
    );
  }, []);

  const addConsole = useCallback((text: string) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    const now = Date.now();
    setCustomConsole((prev) => [
      ...prev.slice(-18),
      {
        id: `con-${now}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'system' as const,
        text: clean,
        time: formatShortTime(now),
      },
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

  // Derived Device Status metrics
  const [cpuSimPct, setCpuSimPct] = useState<number>(24);
  useEffect(() => {
    const updateCpu = () => {
      const base =
        derivedOrbState === 'thinking' ? 68 : derivedOrbState === 'listening' ? 46 : derivedOrbState === 'done' ? 38 : 18;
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
        readout: `${(used / 1024).toFixed(1)}/${(deviceSnapshot.ramTotalMb / 1024).toFixed(1)} GB`,
      };
    }
    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    if (perfMem && perfMem.jsHeapSizeLimit > 0) {
      const pct = Math.max(12, Math.min(92, Math.round((perfMem.usedJSHeapSize / perfMem.jsHeapSizeLimit) * 100)));
      return {
        pct,
        readout: `${Math.round(perfMem.usedJSHeapSize / 1048576)} MB`,
      };
    }
    const devMem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
    return {
      pct: 42,
      readout: devMem ? `~${devMem} GB` : '42%',
    };
  }, [deviceSnapshot]);

  const netPct = useMemo(() => {
    if (!isConnected) return 0;
    const conn = (navigator as unknown as { connection?: { downlink?: number } }).connection;
    if (conn?.downlink) return Math.max(25, Math.min(100, Math.round((conn.downlink / 20) * 100)));
    return networkLabel.includes('WIFI') || networkLabel.includes('5G') ? 92 : 78;
  }, [isConnected, networkLabel]);

  // Enriched WhatsApp Activity Logs + Imperative custom events normalized
  const enrichedLogs = useMemo(() => {
    const baseLogs = (autoReplyState.logs || []).map((item, idx) => {
      const lang = item.detectedLang || detectAutoReplyLanguage(item.incoming || item.reply || '');
      const wordCount = typeof item.wordCount === 'number' && item.wordCount > 0 ? item.wordCount : countWords(item.reply || '');
      return {
        ...item,
        id: item.id || `log-${item.at || idx}-${idx}`,
        at: item.at || Date.now(),
        detectedLang: lang,
        langCode: getLanguageBadgeCode(lang),
        wordCount,
      };
    });
    return baseLogs.sort((a, b) => b.at - a.at);
  }, [autoReplyState.logs]);

  const uniqueSenders = useMemo(() => {
    const seen = new Set<string>();
    for (const item of enrichedLogs) {
      if (item.sender && item.sender.trim()) seen.add(item.sender.trim());
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [enrichedLogs]);

  const filteredLogs = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return enrichedLogs.filter((item) => {
      if (activityStatusFilter !== 'all' && item.status !== activityStatusFilter) return false;
      if (activityContactFilter !== 'all' && item.sender !== activityContactFilter) return false;
      if (!q) return true;
      return (
        item.sender.toLowerCase().includes(q) ||
        item.incoming.toLowerCase().includes(q) ||
        item.reply.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q)
      );
    });
  }, [activityContactFilter, activitySearch, activityStatusFilter, enrichedLogs]);

  // Day-grouped Activity Timeline
  const groupedLogs = useMemo(() => {
    const groups: Array<{ label: string; items: typeof filteredLogs }> = [];
    const byDay = new Map<string, typeof filteredLogs>();
    for (const item of filteredLogs) {
      const label = formatDayGroupLabel(item.at);
      const bucket = byDay.get(label);
      if (bucket) {
        bucket.push(item);
      } else {
        const arr = [item];
        byDay.set(label, arr);
        groups.push({ label, items: arr });
      }
    }
    return groups;
  }, [filteredLogs]);

  // Live Activity Stats
  const analytics = autoReplyState.analytics;
  const todayRepliedCount = useMemo(() => {
    if (typeof analytics?.todayReplied === 'number' && analytics.todayReplied > 0) {
      return analytics.todayReplied;
    }
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return enrichedLogs.filter((l) => l.status === 'sent' && l.at >= startToday).length;
  }, [analytics?.todayReplied, enrichedLogs]);

  const skippedCount = useMemo(() => {
    if (typeof analytics?.skippedCount === 'number' && analytics.skippedCount > 0) {
      return analytics.skippedCount;
    }
    return enrichedLogs.filter((l) => l.status === 'skipped').length;
  }, [analytics?.skippedCount, enrichedLogs]);

  const avgReplyTimeMs = useMemo(() => {
    if (typeof analytics?.avgLatencyMs === 'number' && analytics.avgLatencyMs > 0) {
      return analytics.avgLatencyMs;
    }
    const samples = enrichedLogs.map((l) => l.responseTimeMs || 0).filter((ms) => ms > 0);
    if (samples.length === 0) return 0;
    return Math.round(samples.reduce((sum, n) => sum + n, 0) / samples.length);
  }, [analytics?.avgLatencyMs, enrichedLogs]);

  const languageStatsSummary = useMemo(() => {
    const counts = new Map<string, number>();
    const fromAnalytics = analytics?.languageCounts || {};
    for (const [k, v] of Object.entries(fromAnalytics)) {
      const count = Number(v);
      if (count > 0) counts.set(getLanguageBadgeCode(k), (counts.get(getLanguageBadgeCode(k)) || 0) + count);
    }
    if (counts.size === 0) {
      for (const item of enrichedLogs) {
        counts.set(item.langCode, (counts.get(item.langCode) || 0) + 1);
      }
    }
    if (counts.size === 0) return 'Auto';
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([code]) => code)
      .join(' · ');
  }, [analytics?.languageCounts, enrichedLogs]);

  // Export Text helper
  const handleExportActivityText = useCallback(() => {
    const lines = filteredLogs.map((item) => {
      const ts = new Date(item.at).toLocaleString();
      const statusMeta = statusPillMeta(item.status, item.note);
      return `[${ts}] (${statusMeta.label} · ${item.langCode} · ${item.wordCount} words) ${item.sender}\n  In: ${item.incoming}\n  Reply: ${item.reply || '-'}`;
    });
    const textBody = `DARK MASK AI — Activity Log (${new Date().toLocaleDateString()})\n\n${lines.join('\n\n') || 'No activity entries.'}\n`;
    try {
      const blob = new Blob([textBody], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dark-mask-activity-${new Date().toISOString().slice(0, 10)}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      /* ignore in constrained preview */
    }
  }, [filteredLogs]);

  // Merged Console turns (real chat bubbles)
  const consoleFeed: HudConsoleItem[] = useMemo(() => {
    const nowTime = formatShortTime(Date.now());
    const base: HudConsoleItem[] = messagesLog.slice(-6).map((m, idx) => ({
      id: `msg-${idx}-${m.role}`,
      role: m.role === 'user' ? 'user' : 'model',
      text: m.text,
      time: nowTime,
    }));
    const combined = [...base, ...customConsole];
    return combined.slice(-8);
  }, [customConsole, messagesLog]);

  const orbMeta = orbWaveBarColor(derivedOrbState);
  const autoReplyActive = Boolean(autoReplyState.ccDraftModeEnabled || (autoReplyState.enabled && !autoReplyPaused));

  const humanHeroStatusLine = useMemo(() => {
    if (voiceInputActive || liveState === 'listening' || derivedOrbState === 'listening') return 'Listening';
    if (textBusy || liveState === 'connecting' || derivedOrbState === 'thinking') return 'Thinking';
    if (localSpeaking || liveState === 'speaking') return 'Speaking';
    if (derivedOrbState === 'done') return 'Reply ready';
    if (autoReplyState.ccDraftModeEnabled) return 'CC draft mode is on';
    if (autoReplyPaused) return 'Auto-reply is paused';
    if (autoReplyState.enabled) return 'Auto-reply is on';
    return 'Ready';
  }, [
    autoReplyPaused,
    autoReplyState.ccDraftModeEnabled,
    autoReplyState.enabled,
    derivedOrbState,
    liveState,
    localSpeaking,
    textBusy,
    voiceInputActive,
  ]);

  const autoReplyChipLabel = autoReplyState.ccDraftModeEnabled
    ? 'Draft'
    : !autoReplyState.enabled
      ? 'Off'
      : autoReplyPaused
        ? 'Paused'
        : 'On';

  const handleCopyReply = useCallback((id: string, replyText: string) => {
    if (!replyText) return;
    navigator.clipboard?.writeText(replyText).catch(() => {});
    setCopiedLogId(id);
    window.setTimeout(() => {
      setCopiedLogId((cur) => (cur === id ? null : cur));
    }, 1500);
  }, []);

  return (
    <div
      data-testid="neural-hud-home"
      className="relative flex-1 min-h-0 flex flex-col gap-3 w-full max-w-2xl mx-auto text-slate-100 font-sans select-none"
    >
      {/* CLEAN GLASS HEADER */}
      <header className="relative z-30 shrink-0 rounded-[20px] border border-white/[0.08] bg-[#111A24]/92 backdrop-blur-xl p-4 shadow-[0_12px_32px_rgba(0,0,0,0.4)]">
        <div className="flex items-center justify-between gap-2">
          {/* Left: Logo + Brand Name + Green Online Dot */}
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={darkMaskLogo}
              alt={brandName}
              className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-white/15 shadow-sm"
            />
            <div className="min-w-0 flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-white truncate">
                {brandName}
              </span>
              <span
                title={isConnected ? 'Online' : 'Offline'}
                aria-label={isConnected ? 'Online' : 'Offline'}
                className={`inline-block h-2 w-2 rounded-full shrink-0 transition-colors ${
                  isConnected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]' : 'bg-rose-400'
                }`}
              />
            </div>
          </div>

          {/* Right: Live clock, model picker & More menu */}
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              data-testid="hud-live-clock"
              className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 font-mono text-[11px] font-medium tabular-nums text-slate-200 transition-all"
            >
              {clockText}
            </span>

            {/* Brain Model Picker */}
            <div ref={modelPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  onOpenModelPicker();
                }}
                aria-expanded={showModelPopover}
                aria-haspopup="dialog"
                aria-label="Choose AI model"
                className="dm-press inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-[#22D3EE]/40 cursor-pointer"
              >
                <Brain size={13} className="text-[#22D3EE]" />
                <span className="max-w-[4.5rem] truncate hidden sm:inline">{brainName}</span>
                <ChevronDown size={12} className="text-slate-400" />
              </button>

              <AnimatePresence>
                {showModelPopover && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    role="dialog"
                    aria-label="AI models"
                    className="fixed right-3 top-20 z-50 w-[min(92vw,20rem)] rounded-[20px] border border-white/[0.1] bg-[#111A24]/98 p-4 shadow-2xl backdrop-blur-2xl"
                  >
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">AI Model</span>
                      <button
                        type="button"
                        onClick={onOpenAiSettings}
                        className="text-xs font-medium text-[#22D3EE] hover:underline cursor-pointer"
                      >
                        All settings
                      </button>
                    </div>
                    <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                      <button
                        type="button"
                        onClick={() => onSelectModel('auto')}
                        className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-left cursor-pointer ${
                          nativeState.model === 'auto'
                            ? 'border-[#22D3EE]/50 bg-[#22D3EE]/12 text-white'
                            : 'border-white/[0.07] bg-white/[0.03] text-slate-300'
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold">Auto (recommended)</span>
                          <span className="block text-[11px] text-slate-400">Switches automatically on quota limits</span>
                        </span>
                      </button>
                      {MOBILE_MODELS.filter((m) => !m.liveAudio).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onSelectModel(m.id)}
                          className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-left cursor-pointer ${
                            nativeState.model === m.id
                              ? 'border-[#22D3EE]/50 bg-[#22D3EE]/12 text-white'
                              : 'border-white/[0.07] bg-white/[0.03] text-slate-300'
                          }`}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold">{m.displayName}</span>
                            <span className="block truncate text-[11px] text-slate-400">{m.description}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenMore();
              }}
              aria-label="More controls"
              title="More controls"
              className="dm-press flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-slate-200 hover:border-[#22D3EE]/40 cursor-pointer"
            >
              <MoreHorizontal size={16} />
            </button>
          </div>
        </div>

        {/* ONE 4-CHIP NON-SCROLLING STATUS ROW (Battery, Network, Auto-reply, ECO) */}
        <div className="mt-3 pt-3 border-t border-white/[0.07] grid grid-cols-4 gap-2">
          {/* Chip 1: Battery */}
          <div
            className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-xs font-medium ${
              batteryPercent < 20
                ? 'border-rose-400/35 bg-rose-400/10 text-rose-200'
                : 'border-white/[0.07] bg-white/[0.03] text-slate-200'
            }`}
          >
            {batteryCharging ? (
              <BatteryCharging size={13} className="text-emerald-400 shrink-0" />
            ) : (
              <Zap size={12} className="text-[#22D3EE] shrink-0" />
            )}
            <span className="font-mono tabular-nums truncate">{batteryPercent}%</span>
          </div>

          {/* Chip 2: Network */}
          <div className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-2 py-1.5 text-xs font-medium text-slate-200">
            {isConnected ? (
              <Wifi size={12} className="text-[#22D3EE] shrink-0" />
            ) : (
              <WifiOff size={12} className="text-rose-400 shrink-0" />
            )}
            <span className="truncate">{networkLabel}</span>
          </div>

          {/* Chip 3: Auto-reply toggle */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              onToggleAutoReply();
            }}
            aria-pressed={autoReplyActive}
            data-testid="hud-autoreply-chip"
            className={`dm-press flex items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              autoReplyState.ccDraftModeEnabled
                ? 'border-[#22D3EE]/45 bg-[#22D3EE]/15 text-cyan-100'
                : autoReplyActive
                  ? 'border-emerald-400/40 bg-emerald-400/12 text-emerald-200'
                  : 'border-white/[0.08] bg-white/[0.03] text-slate-400'
            }`}
          >
            <Power size={12} className="shrink-0" />
            <span className="truncate">{autoReplyChipLabel}</span>
          </button>

          {/* Chip 4: ECO mode toggle */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setManualEcoOverride((prev) => (prev === null ? !ecoMode : !prev));
            }}
            aria-pressed={ecoMode}
            data-testid="hud-eco-chip"
            className={`dm-press flex items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              ecoMode
                ? 'border-amber-400/40 bg-amber-400/12 text-amber-200'
                : 'border-white/[0.07] bg-white/[0.03] text-slate-300'
            }`}
          >
            <Zap size={12} className="shrink-0" />
            <span className="truncate">{ecoMode ? 'Eco on' : 'Eco'}</span>
          </button>
        </div>
      </header>

      {/* SCROLLABLE WORKSPACE */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col gap-3 pb-1">
        {/* HERO CARD: 3D PARTICLE ORB + HUMAN STATUS + WAVEFORM + CONTROLS */}
        <section className="relative rounded-[20px] border border-white/[0.08] bg-[#111A24]/92 backdrop-blur-xl p-4 shadow-[0_14px_38px_rgba(0,0,0,0.45)] flex flex-col items-center gap-3 overflow-hidden">
          {/* Soft radial ambient cyan glow */}
          <div
            className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-60 w-60 rounded-full opacity-25 blur-3xl"
            style={{ background: 'radial-gradient(circle, rgba(34,211,238,0.42) 0%, transparent 72%)' }}
          />

          {/* Human Status Pill & Live Counter */}
          <div className="relative z-10 w-full flex flex-wrap items-center justify-between gap-2">
            <span
              data-testid="hud-orb-state-label"
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${orbMeta.pillClass}`}
            >
              <span className={`h-2 w-2 rounded-full ${orbMeta.dotClass}`} />
              <span>{humanHeroStatusLine}</span>
            </span>
            <span className="text-xs text-slate-300 tabular-nums">
              <span className="font-mono font-semibold text-white">{todayRepliedCount}</span> replies today ·{' '}
              <span className="font-mono font-semibold text-slate-200">{skippedCount}</span> skipped
            </span>
          </div>

          {/* 3D Particle Sphere Stage */}
          <div className="relative z-10 w-full h-[215px] sm:h-[240px] flex items-center justify-center">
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
            className="relative z-10 w-full h-8 flex items-end justify-between gap-[2px] px-1"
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
                  backgroundColor: orbMeta.barRgb,
                  transform: 'scaleY(0.14)',
                  opacity: 0.45,
                }}
              />
            ))}
          </div>

          {/* Control Row (Stop, Live, >=56px Round Mic, Mute, Settings) */}
          <div className="relative z-10 w-full flex items-center justify-center gap-3 pt-1">
            {/* Stop Button */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setManualOrbState(null);
                onStopAll();
              }}
              aria-label="Stop"
              title="Stop active speech or generation"
              className="dm-press flex h-11 w-11 flex-col items-center justify-center rounded-2xl border border-rose-400/25 bg-rose-400/10 text-rose-200 hover:border-rose-400/50 cursor-pointer"
            >
              <Square size={14} />
              <span className="text-[10px] font-medium mt-0.5">Stop</span>
            </button>

            {/* Live Call Button */}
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
              className={`dm-press flex h-11 px-3 flex-col items-center justify-center rounded-2xl border cursor-pointer ${
                liveState !== 'disconnected'
                  ? 'border-amber-400/45 bg-amber-400/15 text-amber-200'
                  : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:border-[#22D3EE]/45'
              }`}
            >
              {liveState === 'connecting' ? (
                <Loader2 size={14} className="animate-spin text-[#22D3EE]" />
              ) : (
                <Activity size={14} className={liveState !== 'disconnected' ? 'text-amber-300' : 'text-[#22D3EE]'} />
              )}
              <span className="text-[10px] font-medium mt-0.5">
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
                  ? 'border-amber-300 bg-amber-400/25 text-amber-100 shadow-[0_0_24px_rgba(250,204,21,0.42)]'
                  : 'border-[#22D3EE]/60 bg-[#22D3EE]/18 text-white shadow-[0_0_24px_rgba(34,211,238,0.28)] hover:bg-[#22D3EE]/26'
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
              className={`dm-press flex h-11 w-11 flex-col items-center justify-center rounded-2xl border cursor-pointer ${
                !nativeState.spokenReplies || nativeState.dndManual
                  ? 'border-amber-400/35 bg-amber-400/12 text-amber-200'
                  : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:border-[#22D3EE]/45'
              }`}
            >
              {!nativeState.spokenReplies || nativeState.dndManual ? <VolumeX size={14} /> : <Volume2 size={14} />}
              <span className="text-[10px] font-medium mt-0.5">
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
              className="dm-press flex h-11 w-11 flex-col items-center justify-center rounded-2xl border border-white/[0.1] bg-white/[0.04] text-slate-200 hover:border-[#22D3EE]/45 cursor-pointer"
            >
              <SettingsIcon size={14} />
              <span className="text-[10px] font-medium mt-0.5">Settings</span>
            </button>
          </div>
        </section>

        {/* CONSOLE CARD: REAL CHAT BUBBLES + COMPOSER */}
        <section className="rounded-[20px] border border-white/[0.08] bg-[#111A24]/92 backdrop-blur-xl overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.38)]">
          <div className="flex items-center justify-between p-4">
            <button
              type="button"
              onClick={() => setOpenConsole((v) => !v)}
              aria-expanded={openConsole}
              className="flex-1 flex items-center justify-between text-left cursor-pointer"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-white">
                <MessageCircle size={16} className="text-[#22D3EE]" />
                <span>Assistant chat</span>
              </span>
              <span className="flex items-center gap-2 text-xs text-slate-400 mr-2">
                <span>{textBusy ? 'Thinking...' : 'Ready'}</span>
                {openConsole ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenChatTab();
              }}
              className="dm-press rounded-xl border border-[#22D3EE]/30 bg-[#22D3EE]/10 px-2.5 py-1 text-xs font-medium text-[#22D3EE] hover:bg-[#22D3EE]/20 cursor-pointer"
            >
              Full chat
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
                <div className="px-4 pb-4 pt-2 border-t border-white/[0.07] space-y-3">
                  {/* Live Status / Caption Banner */}
                  {(errorText || noticeText || userCaption || modelCaption) && (
                    <div
                      className={`rounded-2xl border px-3 py-2 text-xs leading-relaxed ${
                        errorText
                          ? 'border-rose-400/35 bg-rose-400/10 text-rose-200'
                          : 'border-[#22D3EE]/25 bg-[#22D3EE]/[0.06] text-slate-100'
                      }`}
                    >
                      {errorText || modelCaption || userCaption || noticeText}
                    </div>
                  )}

                  {/* Real Chat Bubbles */}
                  <div
                    data-testid="hud-console-feed"
                    className="max-h-40 overflow-y-auto space-y-2 text-xs"
                  >
                    {consoleFeed.length === 0 ? (
                      <p className="text-slate-400 py-1">
                        Ask anything, or tap a quick suggestion below.
                      </p>
                    ) : (
                      consoleFeed.map((item) => {
                        const isUser = item.role === 'user';
                        const isSystem = item.role === 'system';
                        if (isSystem) {
                          return (
                            <div
                              key={item.id}
                              className="mx-auto max-w-[90%] rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-3 py-1.5 text-center text-[11px] text-emerald-200"
                            >
                              {item.text}
                            </div>
                          );
                        }
                        return (
                          <div
                            key={item.id}
                            className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                          >
                            <div
                              className={`max-w-[84%] rounded-2xl px-3.5 py-2 leading-relaxed ${
                                isUser
                                  ? 'bg-[#22D3EE]/18 border border-[#22D3EE]/35 text-white rounded-br-md'
                                  : 'bg-white/[0.05] border border-white/[0.08] text-slate-100 rounded-bl-md'
                              }`}
                            >
                              <p className="break-words">{item.text}</p>
                            </div>
                            <span className="mt-0.5 px-1 font-mono text-[10px] tabular-nums text-slate-500">
                              {item.time}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Suggested Prompts */}
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar" aria-label="Suggested prompts">
                    {[
                      { label: 'Battery status', prompt: 'Check phone battery and network status' },
                      { label: 'Set 7 AM alarm', prompt: 'Set alarm for 7:00 am' },
                      { label: 'Open WhatsApp', prompt: 'Open WhatsApp' },
                      { label: 'Creator info', prompt: 'Who developed you?' },
                    ].map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          triggerHaptic();
                          onSendQuickPrompt(chip.prompt);
                        }}
                        className="dm-press shrink-0 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#22D3EE]/40 cursor-pointer"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  {/* Message Input Composer */}
                  <form
                    onSubmit={onFormSubmit}
                    className="flex items-center gap-2 rounded-2xl border border-white/[0.1] bg-[#0A0F16]/85 p-1.5"
                  >
                    <input
                      id="input"
                      ref={textInputRef}
                      value={textMessage}
                      onChange={(e) => onTextMessageChange(e.target.value)}
                      aria-label={`Message ${brandName}`}
                      placeholder="Ask or give a command..."
                      className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-sm font-sans text-white outline-none placeholder:text-slate-400"
                    />
                    <button
                      id="send"
                      type="submit"
                      aria-label="Send message"
                      disabled={liveState === 'connecting' || textBusy}
                      className="dm-press flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#22D3EE]/40 bg-[#22D3EE]/18 text-white hover:bg-[#22D3EE]/30 disabled:opacity-40 cursor-pointer"
                    >
                      <Send size={15} />
                    </button>
                  </form>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* ADVANCED ACTIVITY LOG CARD */}
        <section
          data-testid="hud-activity-log-card"
          className="rounded-[20px] border border-white/[0.08] bg-[#111A24]/92 backdrop-blur-xl overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.38)]"
        >
          <div className="flex items-center justify-between gap-2 p-4">
            <button
              type="button"
              onClick={() => setOpenActivityLog((v) => !v)}
              aria-expanded={openActivityLog}
              className="flex-1 flex items-center justify-between text-left cursor-pointer"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-white">
                <Activity size={16} className="text-[#22D3EE]" />
                <span>Activity log</span>
              </span>
              <span className="flex items-center gap-2 text-xs text-slate-400 mr-2 tabular-nums">
                <span>{filteredLogs.length} items</span>
                {openActivityLog ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </span>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              {onExportBackup && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    onExportBackup();
                  }}
                  title="Export JSON"
                  aria-label="Export JSON"
                  className="dm-press inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.04] px-2 py-1 text-xs font-medium text-slate-200 hover:border-[#22D3EE]/40 cursor-pointer"
                >
                  <Download size={12} className="text-[#22D3EE]" />
                  <span>JSON</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  handleExportActivityText();
                }}
                title="Export text log"
                aria-label="Export text"
                className="dm-press inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.04] px-2 py-1 text-xs font-medium text-slate-200 hover:border-[#22D3EE]/40 cursor-pointer"
              >
                <FileText size={12} className="text-slate-300" />
                <span>Text</span>
              </button>
              {onClearAutoReplyLog && enrichedLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic();
                    onClearAutoReplyLog();
                  }}
                  title="Clear log"
                  aria-label="Clear activity log"
                  className="dm-press inline-flex items-center gap-1 rounded-xl border border-rose-400/25 bg-rose-400/10 px-2 py-1 text-xs font-medium text-rose-200 hover:border-rose-400/50 cursor-pointer"
                >
                  <Trash2 size={12} />
                  <span className="hidden sm:inline">Clear</span>
                </button>
              )}
            </div>
          </div>

          <AnimatePresence initial={false}>
            {openActivityLog && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: reducedMotion ? 0.01 : 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-4 pb-4 pt-3 border-t border-white/[0.07] space-y-3">
                  {/* Top Live Stats */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-2.5">
                      <div className="text-[11px] text-slate-400">Replies today</div>
                      <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-white transition-all">
                        {todayRepliedCount}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-2.5">
                      <div className="text-[11px] text-slate-400">Avg reply time</div>
                      <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#22D3EE] transition-all">
                        {formatAvgLatency(avgReplyTimeMs)}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-2.5">
                      <div className="text-[11px] text-slate-400">Languages</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-slate-100 truncate pt-1">
                        {languageStatsSummary}
                      </div>
                    </div>
                  </div>

                  {/* Search + Contact Filter */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={activitySearch}
                        onChange={(e) => setActivitySearch(e.target.value)}
                        aria-label="Search activity log"
                        placeholder="Search contact, incoming text, or reply..."
                        className="w-full rounded-xl border border-white/[0.08] bg-[#0A0F16]/80 pl-8 pr-3 py-2 text-xs text-white outline-none placeholder:text-slate-400 focus:border-[#22D3EE]/50"
                      />
                    </div>
                    <select
                      value={activityContactFilter}
                      onChange={(e) => setActivityContactFilter(e.target.value)}
                      aria-label="Filter by contact"
                      className="rounded-xl border border-white/[0.08] bg-[#0A0F16]/80 px-3 py-2 text-xs text-slate-200 outline-none focus:border-[#22D3EE]/50 cursor-pointer"
                    >
                      <option value="all">All contacts</option>
                      {uniqueSenders.map((sender) => (
                        <option key={sender} value={sender}>
                          {sender}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Status Filter Chips */}
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter activity by status">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'sent', label: 'Replied' },
                        { id: 'prepared', label: 'Draft' },
                        { id: 'skipped', label: 'Skipped' },
                        { id: 'failed', label: 'Failed' },
                      ] as { id: ActivityFilterStatus; label: string }[]
                    ).map((chip) => {
                      const active = activityStatusFilter === chip.id;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setActivityStatusFilter(chip.id)}
                          aria-pressed={active}
                          className={`dm-press rounded-xl border px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                            active
                              ? 'border-[#22D3EE]/55 bg-[#22D3EE]/16 text-white'
                              : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/20'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Log List or Skeleton */}
                  <div data-testid="hud-event-log-list" className="max-h-72 overflow-y-auto space-y-3 pr-0.5">
                    {isHydratingLogs ? (
                      <div data-testid="activity-log-skeleton" className="space-y-2 animate-pulse">
                        {[0, 1].map((idx) => (
                          <div key={idx} className="rounded-2xl border border-white/[0.06] bg-white/[0.03] p-3 space-y-2">
                            <div className="flex justify-between">
                              <div className="h-3 w-28 rounded bg-white/10" />
                              <div className="h-3 w-14 rounded bg-white/10" />
                            </div>
                            <div className="h-2.5 w-3/4 rounded bg-white/10" />
                            <div className="h-2.5 w-2/3 rounded bg-white/10" />
                          </div>
                        ))}
                      </div>
                    ) : groupedLogs.length === 0 ? (
                      <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4 text-center text-xs text-slate-400">
                        {customLogs.length > 0
                          ? customLogs[0].text
                          : enrichedLogs.length === 0
                            ? 'No WhatsApp replies logged yet. Incoming messages will appear here live.'
                            : 'No entries match your search or filter.'}
                      </div>
                    ) : (
                      groupedLogs.map((group) => (
                        <div key={group.label} className="space-y-1.5">
                          <div className="px-1 text-[11px] font-semibold text-slate-400">
                            {group.label}
                          </div>
                          <div className="space-y-2">
                            {group.items.map((item) => {
                              const pill = statusPillMeta(item.status, item.note);
                              const expanded = expandedLogId === item.id;
                              const isMutedContact = Boolean(
                                autoReplyState.contactRules?.overrides?.[item.sender]?.paused,
                              );
                              return (
                                <div
                                  key={item.id}
                                  className="rounded-2xl border border-white/[0.08] bg-[#0A0F16]/75 overflow-hidden transition-colors hover:border-white/15"
                                >
                                  <button
                                    type="button"
                                    onClick={() => setExpandedLogId(expanded ? null : item.id)}
                                    aria-expanded={expanded}
                                    className="w-full p-3 text-left space-y-1.5 cursor-pointer"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span className="text-xs font-semibold text-white truncate">
                                          {item.sender}
                                        </span>
                                        <span className="rounded-md border border-white/[0.1] bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#22D3EE] shrink-0">
                                          {item.langCode}
                                        </span>
                                        {item.wordCount > 0 && (
                                          <span className="font-mono text-[10px] tabular-nums text-slate-400 shrink-0">
                                            {item.wordCount}w
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className={`rounded-lg px-2 py-0.5 text-[10px] font-medium ${pill.badgeClass}`}>
                                          {pill.label}
                                        </span>
                                        <span className="font-mono text-[10px] tabular-nums text-slate-400">
                                          {formatShortTime(item.at)}
                                        </span>
                                      </div>
                                    </div>

                                    {item.incoming && (
                                      <p className="text-xs text-slate-400 line-clamp-1">
                                        In: {item.incoming}
                                      </p>
                                    )}
                                    {item.reply && (
                                      <p className="text-xs text-slate-100 line-clamp-1">
                                        Reply: {item.reply}
                                      </p>
                                    )}
                                  </button>

                                  {expanded && (
                                    <div className="px-3 pb-3 pt-2 border-t border-white/[0.07] space-y-2.5 bg-white/[0.02]">
                                      <div className="space-y-1.5 text-xs">
                                        {item.incoming && (
                                          <div>
                                            <span className="text-[11px] font-medium text-slate-400">Incoming message</span>
                                            <p className="mt-0.5 text-slate-200 break-words">{item.incoming}</p>
                                          </div>
                                        )}
                                        {item.reply && (
                                          <div>
                                            <span className="text-[11px] font-medium text-slate-400">Reply</span>
                                            <p className="mt-0.5 text-white break-words">{item.reply}</p>
                                          </div>
                                        )}
                                        {(item.note || (item.responseTimeMs && item.responseTimeMs > 0)) && (
                                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                            {item.note && <span>{item.note}</span>}
                                            {item.responseTimeMs && item.responseTimeMs > 0 && (
                                              <span className="font-mono tabular-nums text-[#22D3EE]">
                                                {formatAvgLatency(item.responseTimeMs)}
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>

                                      {/* Row Actions: Copy reply, Resend, Delete, Mute this contact */}
                                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                        {item.reply && (
                                          <button
                                            type="button"
                                            onClick={() => handleCopyReply(item.id, item.reply)}
                                            className="dm-press inline-flex items-center gap-1 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-[#22D3EE]/45 cursor-pointer"
                                          >
                                            {copiedLogId === item.id ? (
                                              <>
                                                <Check size={12} className="text-emerald-400" />
                                                <span>Copied</span>
                                              </>
                                            ) : (
                                              <>
                                                <Copy size={12} />
                                                <span>Copy reply</span>
                                              </>
                                            )}
                                          </button>
                                        )}

                                        {onResendLogEntry && item.incoming && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              triggerHaptic();
                                              onResendLogEntry(item);
                                            }}
                                            className="dm-press inline-flex items-center gap-1 rounded-xl border border-[#22D3EE]/35 bg-[#22D3EE]/12 px-2.5 py-1.5 text-xs font-medium text-cyan-100 hover:bg-[#22D3EE]/22 cursor-pointer"
                                          >
                                            <RotateCw size={12} />
                                            <span>Resend</span>
                                          </button>
                                        )}

                                        {onMuteContact && item.sender && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              triggerHaptic();
                                              onMuteContact(item.sender, !isMutedContact);
                                            }}
                                            className={`dm-press inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                                              isMutedContact
                                                ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                                                : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:border-amber-400/40'
                                            }`}
                                          >
                                            <BellOff size={12} />
                                            <span>{isMutedContact ? 'Unmute contact' : 'Mute this contact'}</span>
                                          </button>
                                        )}

                                        {onDeleteLogEntry && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              triggerHaptic();
                                              onDeleteLogEntry(item.id);
                                            }}
                                            className="dm-press inline-flex items-center gap-1 rounded-xl border border-rose-400/25 bg-rose-400/10 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:border-rose-400/50 cursor-pointer"
                                          >
                                            <Trash2 size={12} />
                                            <span>Delete</span>
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* DEVICE STATUS CARD (Collapsible) */}
        <section className="rounded-[20px] border border-white/[0.08] bg-[#111A24]/92 backdrop-blur-xl overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.38)]">
          <button
            type="button"
            onClick={() => setOpenDeviceStatus((v) => !v)}
            aria-expanded={openDeviceStatus}
            className="w-full flex items-center justify-between p-4 text-left hover:bg-white/[0.02] cursor-pointer"
          >
            <span className="flex items-center gap-2 text-sm font-semibold text-white">
              <Cpu size={16} className="text-[#22D3EE]" />
              <span>Device status</span>
            </span>
            <span className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span className="font-mono">
                {cpuSimPct}% CPU · {memMetric.pct}% RAM
              </span>
              {openDeviceStatus ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </span>
          </button>

          <AnimatePresence initial={false}>
            {openDeviceStatus && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: reducedMotion ? 0.01 : 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-4 pb-4 pt-3 border-t border-white/[0.07] grid grid-cols-2 gap-3 text-xs">
                  {[
                    {
                      label: 'Processor',
                      pct: cpuSimPct,
                      readout: `${cpuSimPct}%`,
                      barClass: 'bg-[#22D3EE]',
                      icon: <Cpu size={12} className="text-[#22D3EE]" />,
                    },
                    {
                      label: 'Memory',
                      pct: memMetric.pct,
                      readout: memMetric.readout,
                      barClass: 'bg-sky-400',
                      icon: <HardDrive size={12} className="text-sky-400" />,
                    },
                    {
                      label: 'Battery',
                      pct: batteryPercent,
                      readout: `${batteryPercent}%${batteryCharging ? '⚡' : ''}`,
                      barClass: batteryPercent < 20 ? 'bg-rose-400' : 'bg-emerald-400',
                      icon: <BatteryCharging size={12} className="text-emerald-400" />,
                    },
                    {
                      label: 'Network',
                      pct: netPct,
                      readout: networkLabel,
                      barClass: isConnected ? 'bg-[#22D3EE]' : 'bg-rose-400',
                      icon: <Wifi size={12} className="text-[#22D3EE]" />,
                    },
                  ].map((metric) => (
                    <div key={metric.label} className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-300 font-medium">
                          {metric.icon}
                          {metric.label}
                        </span>
                        <span className="font-mono tabular-nums text-white font-semibold">{metric.readout}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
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
      </div>
    </div>
  );
};
