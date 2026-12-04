import React, { useState } from 'react';
import {
  Bell,
  Check,
  Copy,
  Database,
  ExternalLink,
  FolderArchive,
  Hammer,
  PackageCheck,
  Search,
  Shield,
  Trash2,
} from 'lucide-react';
import {
  buildApkBootstrapPreview,
  getConfiguredApiBase,
  triggerRemoteApkBuild,
} from '../../services/adminApi';
import {
  resetLocalClaimForTesting,
  rotateLocalOwnerPasscode,
} from '../../services/authService';
import type {
  AdminDashboardState,
  AnnouncementRecord,
  ApkVersionRelease,
} from '../../types/admin';
import {
  PanelBlock,
  SectionHeader,
  StatusText,
  ToggleSwitch,
  formatDateTime,
  formatShortDate,
} from '../DashboardUi';

interface ReleaseProps {
  state: AdminDashboardState;
  onUpdate: (
    updater: (prev: AdminDashboardState) => AdminDashboardState,
    auditAction?: { action: string; target: string },
  ) => void;
  onResetSandbox?: () => void;
  onOpenDownload?: () => void;
}

export const ApkBuildsSection: React.FC<ReleaseProps> = ({ state, onUpdate }) => {
  const latestCode = state.apkReleases[0]?.versionCode || 5;
  const [versionCode, setVersionCode] = useState(latestCode + 1);
  const [versionName, setVersionName] = useState(`1.0.${latestCode + 1}`);
  const [channel, setChannel] = useState<'release' | 'beta'>('release');
  const [enableOtaUpdater, setEnableOtaUpdater] = useState(true);
  const [enableLicenseGate, setEnableLicenseGate] = useState(true);
  const [backendBaseUrl, setBackendBaseUrl] = useState(
    state.security.apiEndpointUrl || 'https://api.darkmaskai.example',
  );
  const [releaseNotes, setReleaseNotes] = useState(
    'Connected license activation, 1-device lock, remote theme sync, and verified OTA updater.',
  );
  const [dispatching, setDispatching] = useState(false);
  const [buildFeedback, setBuildFeedback] = useState<string | null>(null);

  const handleTriggerBuild = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatching(true);
    setBuildFeedback(null);
    try {
      const job = await triggerRemoteApkBuild({
        versionCode,
        versionName: versionName.trim(),
        channel,
        enableOtaUpdater,
        enableLicenseGate,
        backendBaseUrl: backendBaseUrl.trim(),
        releaseNotes: releaseNotes.trim(),
      });
      onUpdate(
        (prev) => ({
          ...prev,
          buildJobs: [job, ...prev.buildJobs],
        }),
        { action: `Triggered APK build v${job.versionName}`, target: `code ${job.versionCode}` },
      );
      setBuildFeedback(
        getConfiguredApiBase()
          ? `Dispatched GitHub Actions build #${job.id} cleanly.`
          : 'Build job queued in local sandbox. Connect your backend + GitHub PAT to execute workflow_dispatch on GitHub Actions.',
      );
    } catch (err) {
      setBuildFeedback(err instanceof Error ? err.message : 'Failed to queue APK build.');
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="APK Build System"
        description="Configure and trigger signed DARK MASK AI Android APK builds via GitHub Actions (scripts/build-android.mjs + android-build.yml)."
      />

      <PanelBlock
        title="Trigger Cloud APK Build"
        subtitle={`Target workflow: ${state.security.githubRepoSlug} · .github/workflows/${state.security.githubWorkflowFile}`}
      >
        <form onSubmit={handleTriggerBuild} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Version Code (Integer)</label>
              <input
                type="number"
                min={latestCode}
                required
                value={versionCode}
                onChange={(e) => setVersionCode(Number(e.target.value) || latestCode + 1)}
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Version Name</label>
              <input
                type="text"
                required
                value={versionName}
                onChange={(e) => setVersionName(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Release Channel</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as 'release' | 'beta')}
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
              >
                <option value="release">Production Release</option>
                <option value="beta">Beta Channel</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Backend API URL for APK</label>
              <input
                type="url"
                value={backendBaseUrl}
                onChange={(e) => setBackendBaseUrl(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/10">
            <ToggleSwitch
              checked={enableLicenseGate}
              onChange={setEnableLicenseGate}
              label="Include License & 1-Device Gate"
              description="Enforces key activation and device binding inside the APK."
            />
            <ToggleSwitch
              checked={enableOtaUpdater}
              onChange={setEnableOtaUpdater}
              label="Include Verified OTA Web Updater"
              description="Allows future React/UI/3D updates without APK reinstall."
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Release Notes</label>
            <textarea
              rows={2}
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#060911] p-3 text-sm text-white focus:outline-none focus:border-amber-400"
            />
          </div>

          {buildFeedback && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              {buildFeedback}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-400">
              Release keystore status:{' '}
              <strong className="text-slate-200">
                {state.security.releaseKeystoreConfigured ? 'Configured in GitHub Secrets' : 'Configure permanent Release Keystore before production rollouts'}
              </strong>
            </span>
            <button
              type="submit"
              disabled={dispatching}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm cursor-pointer whitespace-nowrap"
            >
              <Hammer size={16} />
              {dispatching ? 'Dispatching...' : 'Build New APK'}
            </button>
          </div>
        </form>
      </PanelBlock>

      <PanelBlock title={`Build Queue & History (${state.buildJobs.length})`}>
        <div className="divide-y divide-white/10">
          {state.buildJobs.map((job) => (
            <div key={job.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold font-mono text-white">
                    v{job.versionName} (code {job.versionCode})
                  </span>
                  <StatusText
                    tone={
                      job.status === 'completed'
                        ? 'active'
                        : job.status === 'failed'
                          ? 'danger'
                          : 'warning'
                    }
                    label={job.status.toUpperCase()}
                  />
                  <span className="text-xs text-slate-400">
                    {job.channel} · {formatShortDate(job.triggeredAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">{job.progressStep}</p>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                  Artifact: {job.artifactName} · SHA-256: {job.sha256.slice(0, 24)}...
                </p>
              </div>
            </div>
          ))}
        </div>
      </PanelBlock>
    </div>
  );
};

export const ApkVersionsSection: React.FC<ReleaseProps> = ({ state, onUpdate }) => {
  const [versionCode, setVersionCode] = useState((state.apkReleases[0]?.versionCode || 5) + 1);
  const [versionName, setVersionName] = useState('1.0.6');
  const [apkDownloadUrl, setApkDownloadUrl] = useState(
    'https://github.com/sksefaofficial/dark-mask-ai/releases/download/v1.0.6/DARK-MYRAA.apk',
  );
  const [minSupported, setMinSupported] = useState(5);
  const [mandatoryUpdate, setMandatoryUpdate] = useState(false);
  const [releaseNotes, setReleaseNotes] = useState('');

  const handlePublishVersion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!apkDownloadUrl.trim()) return;
    const item: ApkVersionRelease = {
      id: `rel-${Date.now()}`,
      versionCode,
      versionName: versionName.trim(),
      channel: 'release',
      mandatoryUpdate,
      minSupportedVersionCode: minSupported,
      apkDownloadUrl: apkDownloadUrl.trim(),
      sha256: 'verify-against-build-artifact-sha256',
      sizeMb: 18.8,
      releaseNotes: releaseNotes.trim() || 'Performance, licensing, and UI enhancements.',
      status: 'published',
      publishedAt: new Date().toISOString(),
    };
    onUpdate(
      (prev) => ({
        ...prev,
        apkReleases: [item, ...prev.apkReleases],
      }),
      { action: `Published APK release v${item.versionName}`, target: `min code ${item.minSupportedVersionCode}` },
    );
    setReleaseNotes('');
  };

  const toggleMandatory = (id: string, nextVal: boolean, version: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        apkReleases: prev.apkReleases.map((r) => (r.id === id ? { ...r, mandatoryUpdate: nextVal } : r)),
      }),
      { action: nextVal ? `Marked v${version} as mandatory update` : `Marked v${version} optional`, target: id },
    );
  };

  const toggleDeprecated = (id: string, current: ApkVersionRelease['status'], version: string) => {
    const next = current === 'published' ? 'deprecated' : 'published';
    onUpdate(
      (prev) => ({
        ...prev,
        apkReleases: prev.apkReleases.map((r) => (r.id === id ? { ...r, status: next } : r)),
      }),
      { action: `Changed APK v${version} to ${next}`, target: id },
    );
  };

  const deleteRelease = (id: string, version: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        apkReleases: prev.apkReleases.filter((r) => r.id !== id),
      }),
      { action: `Removed deprecated APK v${version}`, target: id },
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="APK Versions & Update Notifications"
        description="Manage published APK versions, checksums, release notes, and mandatory minimum version enforcement."
      />

      <PanelBlock title="Register New APK Release">
        <form onSubmit={handlePublishVersion} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Version Code</label>
            <input
              type="number"
              min={1}
              required
              value={versionCode}
              onChange={(e) => setVersionCode(Number(e.target.value) || 6)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Version Name</label>
            <input
              type="text"
              required
              value={versionName}
              onChange={(e) => setVersionName(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Min Supported Code</label>
            <input
              type="number"
              min={1}
              value={minSupported}
              onChange={(e) => setMinSupported(Number(e.target.value) || 5)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div className="flex items-end">
            <ToggleSwitch
              checked={mandatoryUpdate}
              onChange={setMandatoryUpdate}
              label="Force Update"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Direct APK Download URL</label>
            <input
              type="url"
              required
              value={apkDownloadUrl}
              onChange={(e) => setApkDownloadUrl(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div className="sm:col-span-2 flex gap-3 items-end">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Changelog / Notes</label>
              <input
                type="text"
                value={releaseNotes}
                onChange={(e) => setReleaseNotes(e.target.value)}
                placeholder="Release highlights shown inside update dialog"
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer whitespace-nowrap"
            >
              Publish
            </button>
          </div>
        </form>
      </PanelBlock>

      <PanelBlock title={`Published Releases (${state.apkReleases.length})`}>
        <div className="divide-y divide-white/10">
          {state.apkReleases.map((rel) => (
            <div key={rel.id} className="py-4 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <PackageCheck size={15} className="text-amber-400" />
                  <span className="text-sm font-semibold font-mono text-white">
                    v{rel.versionName} (code {rel.versionCode})
                  </span>
                  <StatusText
                    tone={rel.status === 'published' ? 'active' : 'muted'}
                    label={rel.status.toUpperCase()}
                  />
                  <span className="text-xs text-slate-400 tabular-nums">
                    {rel.mandatoryUpdate ? 'Mandatory Update' : 'Optional Update'} · {rel.sizeMb} MB ·{' '}
                    {formatShortDate(rel.publishedAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">{rel.releaseNotes}</p>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate max-w-2xl">
                  {rel.apkDownloadUrl}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleMandatory(rel.id, !rel.mandatoryUpdate, rel.versionName)}
                  className="px-3 py-1.5 rounded border border-white/15 hover:border-amber-400/50 text-xs text-slate-200 cursor-pointer"
                >
                  {rel.mandatoryUpdate ? 'Make Optional' : 'Force Update'}
                </button>
                <button
                  type="button"
                  onClick={() => toggleDeprecated(rel.id, rel.status, rel.versionName)}
                  className="px-3 py-1.5 rounded border border-white/15 hover:border-rose-400/50 text-xs text-slate-300 cursor-pointer"
                >
                  {rel.status === 'published' ? 'Deprecate' : 'Republish'}
                </button>
                {rel.status === 'deprecated' && (
                  <button
                    type="button"
                    onClick={() => deleteRelease(rel.id, rel.versionName)}
                    aria-label={`Delete APK v${rel.versionName}`}
                    className="p-1.5 rounded border border-white/10 text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 size={14} />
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

export const AnnouncementsSection: React.FC<ReleaseProps> = ({ state, onUpdate }) => {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [severity, setSeverity] = useState<AnnouncementRecord['severity']>('info');
  const [audience, setAudience] = useState<AnnouncementRecord['audience']>('all');
  const [actionLabel, setActionLabel] = useState('Open Link');
  const [actionUrl, setActionUrl] = useState(state.remoteSettings.mainYoutubeUrl);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    const next: AnnouncementRecord = {
      id: `ann-${Date.now()}`,
      title: title.trim(),
      body: body.trim(),
      severity,
      audience,
      actionLabel: actionLabel.trim() || 'View',
      actionUrl: actionUrl.trim(),
      active: true,
      createdAt: new Date().toISOString(),
    };
    onUpdate(
      (prev) => ({ ...prev, announcements: [next, ...prev.announcements] }),
      { action: `Published announcement "${next.title}"`, target: next.audience },
    );
    setTitle('');
    setBody('');
  };

  const toggleActive = (id: string, active: boolean) => {
    onUpdate(
      (prev) => ({
        ...prev,
        announcements: prev.announcements.map((a) => (a.id === id ? { ...a, active } : a)),
      }),
      { action: active ? 'Activated announcement' : 'Paused announcement', target: id },
    );
  };

  const deleteAnnouncement = (id: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        announcements: prev.announcements.filter((a) => a.id !== id),
      }),
      { action: 'Deleted announcement', target: id },
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Announcements & Broadcasts"
        description="Send in-app banners, YouTube/WhatsApp notices, and update notifications directly to DARK MASK AI users."
      />

      <PanelBlock title="New Broadcast Message">
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Headline</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., DARK MASK AI v1.0.6 Update Live"
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Severity</label>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as AnnouncementRecord['severity'])}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
            >
              <option value="info">Information</option>
              <option value="update">Update Alert</option>
              <option value="warning">Important Warning</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Target Audience</label>
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value as AnnouncementRecord['audience'])}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
            >
              <option value="all">All App Users</option>
              <option value="active_license">Active Subscribers Only</option>
              <option value="outdated_apk">Outdated APK Versions</option>
            </select>
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Message Body</label>
            <textarea
              rows={2}
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write the message users will see inside DARK MASK AI..."
              className="w-full rounded-lg border border-white/10 bg-[#060911] p-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Action Button Text</label>
            <input
              type="text"
              value={actionLabel}
              onChange={(e) => setActionLabel(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Action Link (HTTPS)</label>
            <input
              type="url"
              value={actionUrl}
              onChange={(e) => setActionUrl(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              className="w-full min-h-[44px] rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer"
            >
              Send Broadcast
            </button>
          </div>
        </form>
      </PanelBlock>

      <PanelBlock title={`Active & Past Broadcasts (${state.announcements.length})`}>
        <div className="divide-y divide-white/10">
          {state.announcements.map((ann) => (
            <div key={ann.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Bell size={14} className="text-amber-400" />
                  <span className="text-sm font-semibold text-white">{ann.title}</span>
                  <StatusText
                    tone={ann.active ? 'active' : 'muted'}
                    label={ann.active ? 'LIVE' : 'PAUSED'}
                  />
                  <span className="text-xs text-slate-400">
                    {ann.severity} · {ann.audience.replace('_', ' ')} · {formatShortDate(ann.createdAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">{ann.body}</p>
                {/^https?:\/\//i.test(ann.actionUrl.trim()) && (
                  <a
                    href={ann.actionUrl.trim()}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-amber-300 hover:underline mt-1"
                  >
                    {ann.actionLabel}
                    <ExternalLink size={11} />
                  </a>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleActive(ann.id, !ann.active)}
                  className="px-3 py-1.5 rounded border border-white/15 text-xs text-slate-200 hover:border-amber-400/50 cursor-pointer"
                >
                  {ann.active ? 'Pause' : 'Activate'}
                </button>
                <button
                  type="button"
                  onClick={() => deleteAnnouncement(ann.id)}
                  aria-label="Delete announcement"
                  className="p-1.5 rounded border border-white/10 text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </PanelBlock>
    </div>
  );
};

export const SecurityBackendSection: React.FC<ReleaseProps> = ({
  state,
  onUpdate,
  onResetSandbox,
  onOpenDownload,
}) => {
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [passMsg, setPassMsg] = useState<string | null>(null);
  const [copiedBootstrap, setCopiedBootstrap] = useState(false);
  const [auditQuery, setAuditQuery] = useState('');

  const bootstrapJson = JSON.stringify(buildApkBootstrapPreview(state), null, 2);
  const sec = state.security;
  const filteredLogs = state.auditLogs.filter((entry) => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.action.toLowerCase().includes(q) ||
      entry.target.toLowerCase().includes(q) ||
      entry.actor.toLowerCase().includes(q)
    );
  });

  const handlePasscodeUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMsg(null);
    try {
      await rotateLocalOwnerPasscode(currentPass, newPass);
      setCurrentPass('');
      setNewPass('');
      setPassMsg('Owner passcode updated successfully.');
      onUpdate(
        (prev) => prev,
        { action: 'Changed Super Admin password', target: sec.ownerEmail },
      );
    } catch (err) {
      setPassMsg(err instanceof Error ? err.message : 'Failed to update passcode.');
    }
  };

  const handleCopyBootstrap = async () => {
    try {
      await navigator.clipboard.writeText(bootstrapJson);
      setCopiedBootstrap(true);
      setTimeout(() => setCopiedBootstrap(false), 1600);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Owner Security & Backend Integration"
        description="Lock Super Admin access strictly to SK Sefa Official, configure backend/database readiness, export deployment packages, and audit all admin activities."
        action={
          onOpenDownload && (
            <button
              type="button"
              onClick={onOpenDownload}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <FolderArchive size={15} />
              Download Website ZIP
            </button>
          )
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <PanelBlock title="Private Owner Identity & Passcode">
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs rounded-lg border border-white/10 bg-[#060911] p-3.5">
              <div>
                <div className="text-slate-400">Authorized Owner</div>
                <div className="text-sm font-medium text-white mt-0.5">{sec.ownerName}</div>
              </div>
              <div>
                <div className="text-slate-400">Allowlisted Email</div>
                <div className="text-sm font-mono text-amber-300 mt-0.5 truncate">{sec.ownerEmail}</div>
              </div>
            </div>

            <ToggleSwitch
              checked={sec.requireTwoFactorOnProduction}
              onChange={(requireTwoFactorOnProduction) =>
                onUpdate(
                  (prev) => ({
                    ...prev,
                    security: { ...prev.security, requireTwoFactorOnProduction },
                  }),
                  { action: 'Updated production 2FA enforcement', target: 'Owner Security' },
                )
              }
              label="Require 2FA / TOTP on Cloud Backend"
              description="Enforces 6-digit authenticator verification whenever connected to your live HTTPS server."
            />

            <div>
              <label htmlFor="sec-timeout" className="block text-xs font-medium text-slate-300 mb-1.5">
                Admin Session Idle Timeout
              </label>
              <select
                id="sec-timeout"
                value={sec.sessionTimeoutMinutes}
                onChange={(e) =>
                  onUpdate(
                    (prev) => ({
                      ...prev,
                      security: { ...prev.security, sessionTimeoutMinutes: Number(e.target.value) || 60 },
                    }),
                    { action: `Set session timeout to ${e.target.value}m`, target: 'Owner Security' },
                  )
                }
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
              >
                <option value={15}>15 minutes (Strict)</option>
                <option value={30}>30 minutes</option>
                <option value={60}>60 minutes (Default)</option>
                <option value={120}>2 hours</option>
                <option value={240}>4 hours</option>
              </select>
            </div>

            <form onSubmit={handlePasscodeUpdate} className="pt-3 border-t border-white/10 space-y-3">
              <div className="text-xs font-medium text-slate-300">Change Super Admin Passcode</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="password"
                  required
                  value={currentPass}
                  onChange={(e) => setCurrentPass(e.target.value)}
                  placeholder="Current passcode"
                  className="min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="New passcode (min 8 chars)"
                  className="min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>
              {passMsg && <p className="text-xs text-amber-300">{passMsg}</p>}
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-lg border border-white/15 hover:border-amber-400/50 text-xs font-semibold text-white cursor-pointer"
              >
                Update Passcode
              </button>
            </form>
          </div>
        </PanelBlock>

        <PanelBlock title="Backend, Database & GitHub Readiness">
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs rounded-lg border border-white/10 bg-[#060911] p-3.5">
              <div className="flex items-center gap-2.5">
                <Database size={16} className="text-amber-400" />
                <div>
                  <div className="font-medium text-white">
                    {getConfiguredApiBase() ? 'Connected to Remote API' : 'Local Sandbox Mode (Ready for API)'}
                  </div>
                  <div className="text-slate-400 mt-0.5">
                    {getConfiguredApiBase() || 'Set VITE_ADMIN_API_URL in hosting environment to go live'}
                  </div>
                </div>
              </div>
              <Shield size={16} className="text-emerald-400" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Database Target</label>
                <select
                  value={sec.databaseEngine}
                  onChange={(e) =>
                    onUpdate(
                      (prev) => ({
                        ...prev,
                        security: {
                          ...prev.security,
                          databaseEngine: e.target.value as 'postgresql' | 'firestore',
                        },
                      }),
                      { action: `Selected ${e.target.value} blueprint`, target: 'Backend Config' },
                    )
                  }
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  <option value="postgresql">PostgreSQL (Supabase / Neon / Cloud SQL)</option>
                  <option value="firestore">Firebase Firestore + Auth</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">GitHub Repo Slug</label>
                <input
                  type="text"
                  value={sec.githubRepoSlug}
                  onChange={(e) =>
                    onUpdate(
                      (prev) => ({
                        ...prev,
                        security: { ...prev.security, githubRepoSlug: e.target.value },
                      }),
                      { action: 'Updated GitHub repository slug', target: e.target.value },
                    )
                  }
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div>
              <label htmlFor="sec-workflow" className="block text-xs font-medium text-slate-300 mb-1.5">
                GitHub Actions Workflow File
              </label>
              <input
                id="sec-workflow"
                type="text"
                value={sec.githubWorkflowFile}
                onChange={(e) =>
                  onUpdate(
                    (prev) => ({
                      ...prev,
                      security: { ...prev.security, githubWorkflowFile: e.target.value },
                    }),
                    { action: 'Updated GitHub workflow filename', target: e.target.value },
                  )
                }
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <ToggleSwitch
              checked={sec.releaseKeystoreConfigured}
              onChange={(releaseKeystoreConfigured) =>
                onUpdate(
                  (prev) => ({
                    ...prev,
                    security: { ...prev.security, releaseKeystoreConfigured },
                  }),
                  { action: 'Updated Release Keystore checklist flag', target: 'APK Signing' },
                )
              }
              label="Permanent Release Keystore Stored in GitHub Secrets"
              description="Required before Step 2 so APK upgrades and 1-device ANDROID_ID bindings never break."
            />

            {!getConfiguredApiBase() && onResetSandbox && (
              <div className="pt-3 border-t border-white/10 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onResetSandbox}
                  className="px-3.5 py-2 rounded-lg border border-white/15 hover:border-amber-400/50 text-xs text-slate-300 cursor-pointer"
                >
                  Reset Sample Data
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetLocalClaimForTesting();
                    window.location.reload();
                  }}
                  className="px-3.5 py-2 rounded-lg border border-rose-500/30 hover:bg-rose-500/15 text-xs text-rose-300 cursor-pointer"
                >
                  Reset Local Passcode Claim
                </button>
              </div>
            )}
          </div>
        </PanelBlock>
      </div>

      <PanelBlock
        title="Live APK Bootstrap Payload (/api/v1/client/bootstrap)"
        subtitle="Exact JSON schema the DARK MASK AI APK will fetch once Step 2 backend integration is connected."
        right={
          <button
            type="button"
            onClick={() => void handleCopyBootstrap()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 hover:border-amber-400/50 text-xs text-slate-200 cursor-pointer"
          >
            {copiedBootstrap ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
            {copiedBootstrap ? 'Copied JSON' : 'Copy JSON'}
          </button>
        }
      >
        <pre className="rounded-lg border border-white/10 bg-[#060911] p-4 text-xs font-mono text-slate-300 overflow-x-auto max-h-80">
          {bootstrapJson}
        </pre>
      </PanelBlock>

      <PanelBlock
        title={`Owner Audit Log (${filteredLogs.length})`}
        subtitle="Complete activity trail of Super Admin changes."
        right={
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={auditQuery}
              onChange={(e) => setAuditQuery(e.target.value)}
              placeholder="Search audit log..."
              className="min-h-[38px] w-48 sm:w-56 rounded-lg border border-white/10 bg-[#060911] pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>
        }
      >
        {filteredLogs.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">No matching audit entries.</p>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-white/10">
            {filteredLogs.map((log) => (
              <div key={log.id} className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">{log.action}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {log.actor} · {log.target}
                  </div>
                </div>
                <div className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
                  {formatDateTime(log.timestamp)}
                </div>
              </div>
            ))}
          </div>
        )}
      </PanelBlock>
    </div>
  );
};
