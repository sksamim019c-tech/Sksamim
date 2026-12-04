import React, { useState } from 'react';
import { Check, Layers, Palette, RotateCcw, Sliders } from 'lucide-react';
import {
  AVAILABLE_LIVE_MODELS,
  AVAILABLE_MODELS,
  AVAILABLE_VOICES,
  THEME_PRESETS,
} from '../../data/initialAdminState';
import type {
  AdminDashboardState,
  DarkMaskThemePreset,
  OtaBundleRelease,
} from '../../types/admin';
import { PanelBlock, SectionHeader, StatusText, ToggleSwitch, formatShortDate } from '../DashboardUi';

interface ConfigProps {
  state: AdminDashboardState;
  onUpdate: (
    updater: (prev: AdminDashboardState) => AdminDashboardState,
    auditAction?: { action: string; target: string },
  ) => void;
}

export const ThemesSection: React.FC<ConfigProps> = ({ state, onUpdate }) => {
  const t = state.theme;

  const patchTheme = (patch: Partial<typeof t>, label: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        theme: { ...prev.theme, ...patch, updatedAt: new Date().toISOString() },
      }),
      { action: label, target: 'Remote Theme Studio' },
    );
  };

  const applyPreset = (presetId: DarkMaskThemePreset) => {
    const p = THEME_PRESETS[presetId];
    patchTheme(
      {
        preset: presetId,
        useCustomPalette: false,
        accentHex: p.accent,
        backgroundHex: p.background,
        surfaceHex: p.surface,
        coreGlowHex: p.glow,
      },
      `Selected ${p.label} theme preset`,
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Live Theme & Appearance Control"
        description="Remotely control DARK MASK AI's color palette, 3D holographic core accent, dark/light mode, and Android system bars."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <PanelBlock title="Theme Policy & Presets">
            <div className="space-y-4">
              <ToggleSwitch
                checked={t.forceRemoteTheme}
                onChange={(forceRemoteTheme) =>
                  patchTheme({ forceRemoteTheme }, 'Toggled remote theme enforcement')
                }
                label="Enforce Remote Theme Across All APKs"
                description="When enabled, users receive your configured theme automatically on launch instead of local defaults."
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-white/10">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Base Mode</label>
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/10 bg-[#060911] p-1">
                    {(['dark', 'light'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => patchTheme({ themeMode: mode }, `Switched remote mode to ${mode}`)}
                        className={`min-h-[38px] rounded-md text-xs font-medium capitalize cursor-pointer ${
                          t.themeMode === mode
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {mode} Mode
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Background Style</label>
                  <select
                    value={t.backgroundStyle}
                    onChange={(e) =>
                      patchTheme(
                        { backgroundStyle: e.target.value as typeof t.backgroundStyle },
                        'Updated remote background style',
                      )
                    }
                    className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
                  >
                    <option value="solid">Deep Obsidian Solid</option>
                    <option value="subtle_radial">Subtle Holographic Radial</option>
                    <option value="grid_mesh">Technical Grid Mesh</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 border-t border-white/10">
                <div className="text-xs font-medium text-slate-300 mb-2.5">DARK MASK AI Built-in Presets</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {(Object.keys(THEME_PRESETS) as DarkMaskThemePreset[]).map((id) => {
                    const item = THEME_PRESETS[id];
                    const selected = t.preset === id && !t.useCustomPalette;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => applyPreset(id)}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-amber-400 bg-white/[0.06]'
                            : 'border-white/10 bg-[#060911] hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-4 w-4 rounded-full shrink-0 border border-white/20"
                            style={{ backgroundColor: item.accent }}
                          />
                          <span className="text-xs text-slate-200 truncate">{item.label}</span>
                        </div>
                        {selected && <Check size={13} className="text-amber-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-white/10 space-y-3">
                <ToggleSwitch
                  checked={t.useCustomPalette}
                  onChange={(useCustomPalette) =>
                    patchTheme({ useCustomPalette }, 'Toggled custom hex color palette')
                  }
                  label="Custom Hex Color Overrides"
                  description="Override preset colors with exact hex codes for UI surfaces, 3D core, and Android navigation bars."
                />

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {(
                    [
                      ['backgroundHex', 'App Background'],
                      ['surfaceHex', 'Card / Dock Surface'],
                      ['accentHex', 'Primary Accent'],
                      ['coreGlowHex', '3D Core Glow'],
                      ['statusBarHex', 'Android Status Bar'],
                      ['navigationBarHex', 'Android Nav Bar'],
                    ] as const
                  ).map(([field, label]) => (
                    <label key={field} className="block">
                      <span className="block text-xs text-slate-400 mb-1">{label}</span>
                      <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#060911] px-2.5 py-1.5">
                        <input
                          type="color"
                          value={t[field]}
                          onChange={(e) =>
                            patchTheme(
                              { [field]: e.target.value, useCustomPalette: true },
                              `Adjusted ${label}`,
                            )
                          }
                          className="h-6 w-7 rounded bg-transparent border-0 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={t[field]}
                          onChange={(e) =>
                            patchTheme(
                              { [field]: e.target.value, useCustomPalette: true },
                              `Adjusted ${label}`,
                            )
                          }
                          className="w-full bg-transparent text-xs font-mono text-slate-200 focus:outline-none"
                        />
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </PanelBlock>
        </div>

        <PanelBlock title="Live Mobile Preview" subtitle="Instant simulation of APK surface colors">
          <div
            className="mx-auto max-w-[260px] rounded-2xl border border-white/15 overflow-hidden"
            style={{ backgroundColor: t.backgroundHex }}
          >
            <div
              className="px-4 py-2 flex items-center justify-between text-[11px] font-mono text-slate-300"
              style={{ backgroundColor: t.statusBarHex }}
            >
              <span>DARK MASK AI</span>
              <span>SK Sefa</span>
            </div>
            <div className="p-5 flex flex-col items-center text-center space-y-4">
              <div
                className="h-24 w-24 rounded-full border-2 flex items-center justify-center"
                style={{
                  borderColor: t.accentHex,
                  boxShadow: `0 0 28px ${t.coreGlowHex}40`,
                  backgroundColor: t.surfaceHex,
                }}
              >
                <Palette size={24} style={{ color: t.accentHex }} />
              </div>
              <div
                className="w-full rounded-xl p-3 border border-white/10 text-left space-y-2"
                style={{ backgroundColor: t.surfaceHex }}
              >
                <div className="text-xs font-medium text-white">Remote Theme Active</div>
                <div className="text-[11px] text-slate-400">
                  Preset: {t.useCustomPalette ? 'Custom Hex' : THEME_PRESETS[t.preset].label}
                </div>
                <div
                  className="w-full py-1.5 rounded-lg text-center text-xs font-semibold text-slate-950"
                  style={{ backgroundColor: t.accentHex }}
                >
                  Live Voice Ready
                </div>
              </div>
            </div>
            <div className="h-4" style={{ backgroundColor: t.navigationBarHex }} />
          </div>
        </PanelBlock>
      </div>
    </div>
  );
};

export const RemoteSettingsSection: React.FC<ConfigProps> = ({ state, onUpdate }) => {
  const s = state.remoteSettings;

  const patchSettings = (patch: Partial<typeof s>, label: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        remoteSettings: { ...prev.remoteSettings, ...patch, updatedAt: new Date().toISOString() },
      }),
      { action: label, target: 'Remote App Settings' },
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Remote App Configuration"
        description="Adjust default Gemini models, voice settings, feature flags, official channel URLs, and offline license policy without rebuilding the APK."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <PanelBlock title="AI Models, Voice & Licensing Policy">
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Default Text Model</label>
                <select
                  value={s.defaultTextModel}
                  onChange={(e) => patchSettings({ defaultTextModel: e.target.value }, 'Updated default text model')}
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  {AVAILABLE_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Default Live Voice Model</label>
                <select
                  value={s.defaultLiveModel}
                  onChange={(e) => patchSettings({ defaultLiveModel: e.target.value }, 'Updated default Live model')}
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  {AVAILABLE_LIVE_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Default Voice</label>
                <select
                  value={s.defaultVoiceName}
                  onChange={(e) => patchSettings({ defaultVoiceName: e.target.value }, 'Updated default AI voice')}
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  {AVAILABLE_VOICES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Speaking Style</label>
                <select
                  value={s.defaultSpeakingStyle}
                  onChange={(e) =>
                    patchSettings(
                      { defaultSpeakingStyle: e.target.value as 'natural' | 'anime' },
                      'Updated speaking style',
                    )
                  }
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  <option value="natural">Natural</option>
                  <option value="anime">Expressive</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Offline Grace (Hours)</label>
                <input
                  type="number"
                  min={0}
                  max={168}
                  value={s.offlineGraceHours}
                  onChange={(e) =>
                    patchSettings(
                      { offlineGraceHours: Math.max(0, Math.min(168, Number(e.target.value) || 0)) },
                      'Updated offline license grace hours',
                    )
                  }
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-white/10 divide-y divide-white/10">
              <ToggleSwitch
                checked={s.enableWhatsAppAutoReply}
                onChange={(enableWhatsAppAutoReply) =>
                  patchSettings({ enableWhatsAppAutoReply }, 'Toggled remote WhatsApp Auto-Reply flag')
                }
                label="WhatsApp AI Auto-Reply"
              />
              <ToggleSwitch
                checked={s.enableLiveVoice}
                onChange={(enableLiveVoice) => patchSettings({ enableLiveVoice }, 'Toggled remote Live Voice flag')}
                label="Realtime Gemini Live Voice"
              />
              <ToggleSwitch
                checked={s.enableFaceScanner}
                onChange={(enableFaceScanner) => patchSettings({ enableFaceScanner }, 'Toggled Face Scanner flag')}
                label="Face Scanner Feature"
              />
              <ToggleSwitch
                checked={s.enableMyraaVision}
                onChange={(enableMyraaVision) => patchSettings({ enableMyraaVision }, 'Toggled Myraa Vision flag')}
                label="Myraa Camera Vision"
              />
              <ToggleSwitch
                checked={s.enableSubscriptionPrompt}
                onChange={(enableSubscriptionPrompt) =>
                  patchSettings({ enableSubscriptionPrompt }, 'Toggled channel subscription prompt')
                }
                label="SK Sefa Official Subscription Check-In"
              />
            </div>
          </div>
        </PanelBlock>

        <PanelBlock title="Official Links & System Prompt Add-on" subtitle="Updates links inside DARK MASK AI immediately">
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Main YouTube Channel URL</label>
              <input
                type="url"
                value={s.mainYoutubeUrl}
                onChange={(e) => patchSettings({ mainYoutubeUrl: e.target.value }, 'Updated Main YouTube URL')}
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Gaming YouTube Channel URL</label>
              <input
                type="url"
                value={s.gamingYoutubeUrl}
                onChange={(e) => patchSettings({ gamingYoutubeUrl: e.target.value }, 'Updated Gaming YouTube URL')}
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Official WhatsApp Channel / Group URL</label>
              <input
                type="url"
                value={s.whatsappChannelUrl}
                onChange={(e) => patchSettings({ whatsappChannelUrl: e.target.value }, 'Updated WhatsApp Channel URL')}
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Remote AI Instruction Add-on (Optional)
              </label>
              <textarea
                rows={4}
                value={s.customSystemPromptSuffix}
                onChange={(e) =>
                  patchSettings({ customSystemPromptSuffix: e.target.value }, 'Updated remote AI prompt add-on')
                }
                placeholder="Optional remote guidance appended to DARK MASK AI prompts without rebuilding the APK..."
                className="w-full rounded-lg border border-white/10 bg-[#060911] p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Sliders size={14} className="text-amber-400" />
              <span>User personal Gemini keys (KeyVault) stay strictly private on each phone.</span>
            </div>
          </div>
        </PanelBlock>
      </div>
    </div>
  );
};

export const OtaUpdatesSection: React.FC<ConfigProps> = ({ state, onUpdate }) => {
  const [bundleVersion, setBundleVersion] = useState('1.0.5-ui.2');
  const [minNativeCode, setMinNativeCode] = useState(5);
  const [rolloutPercent, setRolloutPercent] = useState(100);
  const [downloadUrl, setDownloadUrl] = useState('https://releases.darkmaskai.example/ota/bundle-1.0.5-ui.2.zip');
  const [sha256, setSha256] = useState('');
  const [summary, setSummary] = useState('');

  const handlePublishOta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundleVersion.trim() || !downloadUrl.trim()) return;
    const next: OtaBundleRelease = {
      id: `ota-${Date.now()}`,
      bundleVersion: bundleVersion.trim(),
      minNativeVersionCode: minNativeCode,
      sha256: sha256.trim() || 'sha256-computed-by-release-pipeline',
      bundleSizeKb: 1480,
      rolloutPercent,
      status: 'active',
      summary: summary.trim() || 'UI, theme, and conversation flow update',
      downloadUrl: downloadUrl.trim(),
      publishedAt: new Date().toISOString(),
    };
    onUpdate(
      (prev) => ({
        ...prev,
        otaBundles: [
          next,
          ...prev.otaBundles.map((b) => (b.status === 'active' ? { ...b, status: 'staged' as const } : b)),
        ],
      }),
      { action: `Published OTA UI bundle ${next.bundleVersion}`, target: `${rolloutPercent}% rollout` },
    );
    setSummary('');
  };

  const setBundleStatus = (id: string, status: OtaBundleRelease['status'], version: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        otaBundles: prev.otaBundles.map((b) => {
          if (b.id === id) return { ...b, status };
          if (status === 'active' && b.status === 'active') return { ...b, status: 'staged' };
          return b;
        }),
      }),
      { action: `Set OTA ${version} to ${status}`, target: id },
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Over-the-Air (OTA) Feature & UI Updates"
        description="Push signed React UI, 3D graphics, theme, and prompt bundle updates directly to existing users without requiring an APK reinstall (for APKs running the OTA client)."
      />

      <PanelBlock
        title="Publish Verified Web Bundle"
        subtitle="Applies to Layer 1 (mobile.html, React UI, Three.js, prompts). Native Java/Permission updates still use the APK Build System."
      >
        <form onSubmit={handlePublishOta} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Bundle Version</label>
            <input
              type="text"
              required
              value={bundleVersion}
              onChange={(e) => setBundleVersion(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Min Native APK Code</label>
            <input
              type="number"
              min={1}
              value={minNativeCode}
              onChange={(e) => setMinNativeCode(Number(e.target.value) || 5)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Rollout (%)</label>
            <input
              type="number"
              min={1}
              max={100}
              value={rolloutPercent}
              onChange={(e) => setRolloutPercent(Math.max(1, Math.min(100, Number(e.target.value) || 100)))}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Bundle ZIP SHA-256</label>
            <input
              type="text"
              value={sha256}
              onChange={(e) => setSha256(e.target.value)}
              placeholder="Hex digest for integrity check"
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Signed HTTPS Bundle URL</label>
            <input
              type="url"
              required
              value={downloadUrl}
              onChange={(e) => setDownloadUrl(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div className="lg:col-span-2 flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Update Summary</label>
              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="What changed in UI / features..."
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer whitespace-nowrap"
            >
              Publish OTA
            </button>
          </div>
        </form>
      </PanelBlock>

      <PanelBlock title={`OTA Bundle History (${state.otaBundles.length})`}>
        <div className="divide-y divide-white/10">
          {state.otaBundles.map((b) => (
            <div key={b.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Layers size={15} className="text-amber-400" />
                  <span className="text-sm font-semibold font-mono text-white">v{b.bundleVersion}</span>
                  <StatusText
                    tone={b.status === 'active' ? 'active' : b.status === 'rolled_back' ? 'danger' : 'muted'}
                    label={b.status.replace('_', ' ').toUpperCase()}
                  />
                  <span className="text-xs text-slate-400 tabular-nums">
                    {b.rolloutPercent}% rollout · min APK code {b.minNativeVersionCode} · {formatShortDate(b.publishedAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">{b.summary}</p>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate max-w-xl">SHA-256: {b.sha256}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {b.status !== 'active' && (
                  <button
                    type="button"
                    onClick={() => setBundleStatus(b.id, 'active', b.bundleVersion)}
                    className="px-3 py-1.5 rounded border border-emerald-500/35 text-xs text-emerald-300 hover:bg-emerald-500/15 cursor-pointer"
                  >
                    Activate
                  </button>
                )}
                {b.status === 'active' && (
                  <button
                    type="button"
                    onClick={() => setBundleStatus(b.id, 'rolled_back', b.bundleVersion)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-rose-500/35 text-xs text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <RotateCcw size={12} />
                    Rollback
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </PanelBlock>
    </div>
  );
};
