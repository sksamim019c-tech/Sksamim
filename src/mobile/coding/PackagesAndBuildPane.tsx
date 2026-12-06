import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  Download,
  Hammer,
  Package,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { discoverPackagesFromRegistry } from './terminalEngine';
import type { StudioProject, TerminalDiscoveryResult, TerminalDownloadItem } from './types';
import { parsePackageDependencies } from './zipService';

interface PackagesAndBuildPaneProps {
  project: StudioProject;
  terminalRunning: boolean;
  downloads?: TerminalDownloadItem[];
  onRunTerminalCommand: (cmd: string) => void;
  onDownloadUrl?: (url: string, destPath?: string) => void;
  onExportZip: () => void;
  onExportDistHtml: () => void;
}

const CURATED_WEB_PACKAGES = [
  { name: 'canvas-confetti', summary: 'Celebration confetti effects for interactive buttons' },
  { name: 'lucide', summary: 'Clean SVG icon toolkit usable via ESM import' },
  { name: 'chart.js', summary: 'Responsive interactive charts & analytics graphs' },
  { name: 'marked', summary: 'Fast Markdown-to-HTML parser' },
  { name: 'dayjs', summary: 'Lightweight immutable date & time formatting' },
];

export const PackagesAndBuildPane: React.FC<PackagesAndBuildPaneProps> = ({
  project,
  terminalRunning,
  downloads = [],
  onRunTerminalCommand,
  onDownloadUrl,
  onExportZip,
  onExportDistHtml,
}) => {
  const [manager, setManager] = useState<'npm' | 'pip' | 'pkg'>('npm');
  const [packageInput, setPackageInput] = useState('');
  const [checkingRegistry, setCheckingRegistry] = useState(false);
  const [discoveryResult, setDiscoveryResult] = useState<TerminalDiscoveryResult | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [downloadUrlInput, setDownloadUrlInput] = useState('');
  const [downloadDestInput, setDownloadDestInput] = useState('');

  const npmDeps = useMemo(() => Object.entries(parsePackageDependencies(project)), [project]);

  const pipDeps = useMemo(() => {
    const req = project.nodes.find((n) => n.kind === 'file' && n.path === 'requirements.txt');
    if (!req?.content) return [];
    return req.content
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  }, [project.nodes]);

  const termuxDeps = useMemo(() => {
    const pkgFile = project.nodes.find((n) => n.kind === 'file' && n.path === '.termux-packages.json');
    if (!pkgFile?.content) return [] as Array<{ name: string; version: string }>;
    try {
      const parsed = JSON.parse(pkgFile.content);
      return Object.entries(parsed?.packages || {}).map(([name, meta]: [string, any]) => ({
        name,
        version: String(meta?.version || 'declared'),
      }));
    } catch {
      return [];
    }
  }, [project.nodes]);

  const distFiles = useMemo(
    () => project.nodes.filter((n) => n.kind === 'file' && n.path.startsWith('dist/')),
    [project.nodes],
  );

  const handleInstallSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = packageInput.trim();
    if (!clean) return;
    setPackageInput('');
    setDiscoveryResult(null);
    onRunTerminalCommand(`${manager} install ${clean}`);
  };

  const handleVerifyRegistry = async () => {
    const clean = packageInput.trim();
    if (!clean || checkingRegistry) return;
    setCheckingRegistry(true);
    setLookupError(null);
    try {
      const cleanName = clean.replace(/@[^/]+$/, '');
      const res = await discoverPackagesFromRegistry(manager, clean, cleanName);
      if (res && res.items.length > 0) {
        setDiscoveryResult(res);
      } else {
        setDiscoveryResult(null);
        setLookupError(`No verified entries found for "${clean}" on ${manager}.`);
      }
    } catch {
      setLookupError('Registry verification request failed.');
    } finally {
      setCheckingRegistry(false);
    }
  };

  return (
    <div className="cyber-panel-enter h-full min-h-0 overflow-y-auto bg-slate-50 dark:bg-[#050811] text-slate-900 dark:text-slate-100 p-3 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Package Installer Card */}
        <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Package size={16} className="text-cyan-500" />
                <h2 className="font-display text-base sm:text-lg font-bold">
                  AI Package &amp; Toolchain Manager
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                Verify real package metadata from npm, PyPI, or Termux catalogs, install dependencies into <code className="font-mono">package.json</code> / <code className="font-mono">requirements.txt</code> / <code className="font-mono">.termux-packages.json</code>, and wire ESM imports into Live Preview.
              </p>
            </div>
          </div>

          <form onSubmit={handleInstallSubmit} className="flex flex-col sm:flex-row gap-2">
            <select
              aria-label="Package Manager"
              value={manager}
              onChange={(e) => {
                setManager(e.target.value as 'npm' | 'pip' | 'pkg');
                setDiscoveryResult(null);
                setLookupError(null);
              }}
              className="h-10 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-[#0b1220] px-3 text-xs font-mono outline-none"
            >
              <option value="npm">npm (Web / ESM)</option>
              <option value="pip">pip (Python)</option>
              <option value="pkg">pkg (Termux)</option>
            </select>
            <input
              value={packageInput}
              onChange={(e) => setPackageInput(e.target.value)}
              placeholder={
                manager === 'npm'
                  ? 'e.g. chart.js or dayjs@1.11.10'
                  : manager === 'pip'
                    ? 'e.g. fastapi or pydantic==2.9.0'
                    : 'e.g. python, nodejs, git, php, openjdk-17'
              }
              className="min-w-0 flex-1 h-10 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-[#0b1220] px-3.5 text-xs font-mono outline-none focus:border-cyan-500"
            />
            <button
              type="button"
              onClick={handleVerifyRegistry}
              disabled={!packageInput.trim() || checkingRegistry}
              className="cyber-3d-btn inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 px-3.5 text-xs font-mono font-semibold hover:border-cyan-500/45 disabled:opacity-40 cursor-pointer"
            >
              <Search size={14} />
              <span>{checkingRegistry ? 'Checking...' : 'Check Registry'}</span>
            </button>
            <button
              type="submit"
              disabled={!packageInput.trim() || terminalRunning}
              className="cyber-3d-btn cyber-3d-cyan-active inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-cyan-500/50 bg-cyan-500/18 px-4 text-xs font-mono font-bold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/28 disabled:opacity-40 cursor-pointer"
            >
              <Plus size={14} />
              <span>Install Package</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <button
              type="button"
              disabled={terminalRunning}
              onClick={() => onRunTerminalCommand('pkg update')}
              className="cyber-3d-btn rounded-lg border border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:border-cyan-500/45 cursor-pointer"
            >
              pkg update
            </button>
            <button
              type="button"
              disabled={terminalRunning}
              onClick={() => onRunTerminalCommand('pkg upgrade')}
              className="cyber-3d-btn rounded-lg border border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:border-cyan-500/45 cursor-pointer"
            >
              pkg upgrade
            </button>
          </div>

          {lookupError && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              {lookupError}
            </div>
          )}

          {discoveryResult && discoveryResult.items.length > 0 && (
            <div className="cyber-panel-enter rounded-xl border border-cyan-500/35 bg-cyan-500/5 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono text-cyan-700 dark:text-cyan-300">
                <span>Verified source: {discoveryResult.trustedSource}</span>
                <span>{discoveryResult.items.length} match(es)</span>
              </div>
              {discoveryResult.items.map((item) => (
                <div
                  key={item.name}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b1322] p-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-bold">
                      {item.name} <span className="text-cyan-600 dark:text-cyan-300">{item.version}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400">{item.description}</div>
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                      License: {item.license} · {item.runtimeCompatibility}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDiscoveryResult(null);
                      setPackageInput('');
                      onRunTerminalCommand(item.installCommand);
                    }}
                    className="cyber-3d-btn cyber-3d-emerald-active shrink-0 rounded-lg border border-emerald-500/50 bg-emerald-500/18 px-3 py-1.5 text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-200 cursor-pointer"
                  >
                    Confirm Install
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Curated Quick-Install Web Packages */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Quick-Add Web Libraries
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {CURATED_WEB_PACKAGES.map((pkg) => {
                const isInstalled = npmDeps.some(([k]) => k === pkg.name);
                return (
                  <div
                    key={pkg.name}
                    className="cyber-card-hover flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] p-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold truncate">{pkg.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {pkg.summary}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onRunTerminalCommand(
                          isInstalled ? `npm uninstall ${pkg.name}` : `npm install ${pkg.name}`,
                        )
                      }
                      className={`cyber-3d-btn shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[10px] font-mono font-semibold cursor-pointer ${
                        isInstalled
                          ? 'cyber-3d-emerald-active border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 text-slate-700 dark:text-slate-200 hover:border-cyan-500/45'
                      }`}
                    >
                      {isInstalled ? <Check size={11} /> : <Plus size={11} />}
                      <span>{isInstalled ? 'Added' : 'Add'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Installed Dependency Lists */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden">
              <div className="border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] px-3 py-2 text-[11px] font-mono font-bold tabular-nums">
                package.json ({npmDeps.length})
              </div>
              {npmDeps.length === 0 ? (
                <div className="p-3 text-xs text-slate-500 dark:text-slate-400">
                  No npm packages added yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-white/10">
                  {npmDeps.map(([name, ver]) => (
                    <div key={name} className="flex items-center justify-between px-3 py-2 text-xs font-mono">
                      <span className="truncate">
                        {name} <span className="text-slate-400">@{ver}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onRunTerminalCommand(`npm uninstall ${name}`)}
                        aria-label={`Uninstall ${name}`}
                        className="cyber-3d-btn rounded p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden">
              <div className="border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] px-3 py-2 text-[11px] font-mono font-bold tabular-nums">
                requirements.txt ({pipDeps.length})
              </div>
              {pipDeps.length === 0 ? (
                <div className="p-3 text-xs text-slate-500 dark:text-slate-400">
                  No Python dependencies listed yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-white/10">
                  {pipDeps.map((dep) => (
                    <div key={dep} className="flex items-center justify-between px-3 py-2 text-xs font-mono">
                      <span className="truncate">{dep}</span>
                      <button
                        type="button"
                        onClick={() => onRunTerminalCommand(`pip uninstall ${dep}`)}
                        aria-label={`Remove ${dep}`}
                        className="cyber-3d-btn rounded p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden">
              <div className="border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] px-3 py-2 text-[11px] font-mono font-bold tabular-nums">
                .termux-packages ({termuxDeps.length})
              </div>
              {termuxDeps.length === 0 ? (
                <div className="p-3 text-xs text-slate-500 dark:text-slate-400">
                  No Termux toolchains registered yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-white/10">
                  {termuxDeps.map((item) => (
                    <div key={item.name} className="flex items-center justify-between px-3 py-2 text-xs font-mono">
                      <span className="truncate">{item.name}</span>
                      <button
                        type="button"
                        onClick={() => onRunTerminalCommand(`pkg uninstall ${item.name}`)}
                        aria-label={`Remove ${item.name}`}
                        className="cyber-3d-btn rounded p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Build Tools & Release Artifacts */}
        <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Hammer size={16} className="text-cyan-500" />
            <h3 className="font-display text-base font-bold">Build Tools &amp; Distribution Export</h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={terminalRunning}
              onClick={() => onRunTerminalCommand('build')}
              className="cyber-3d-btn cyber-3d-emerald-active inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-emerald-500/50 bg-emerald-500/18 px-4 text-xs font-mono font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/28 cursor-pointer"
            >
              <Hammer size={14} />
              <span>Run Production Build (dist/)</span>
            </button>
            <button
              type="button"
              disabled={terminalRunning}
              onClick={() => onRunTerminalCommand('lint')}
              className="cyber-3d-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3.5 text-xs font-mono font-semibold hover:border-cyan-500/45 cursor-pointer"
            >
              <ShieldCheck size={14} />
              <span>Run Workspace Check</span>
            </button>
            <button
              type="button"
              disabled={terminalRunning || distFiles.length === 0}
              onClick={() => onRunTerminalCommand('clean')}
              className="cyber-3d-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3.5 text-xs font-mono font-semibold hover:border-rose-500/45 disabled:opacity-40 cursor-pointer"
            >
              <Trash2 size={14} />
              <span>Clean dist/</span>
            </button>
            <button
              type="button"
              onClick={onExportDistHtml}
              className="cyber-3d-btn cyber-3d-cyan-active inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-cyan-500/45 bg-cyan-500/12 px-3.5 text-xs font-mono font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/22 cursor-pointer"
            >
              <Download size={14} />
              <span>Download Standalone Dist HTML</span>
            </button>
            <button
              type="button"
              onClick={onExportZip}
              className="cyber-3d-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3.5 text-xs font-mono font-semibold hover:border-cyan-500/45 cursor-pointer"
            >
              <Archive size={14} />
              <span>Download Full Project ZIP</span>
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] p-3">
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
              Generated Build Artifacts ({distFiles.length})
            </div>
            {distFiles.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No <code className="font-mono">dist/</code> artifacts generated yet. Click &ldquo;Run Production Build&rdquo; above to compile <code className="font-mono">dist/index.html</code> and <code className="font-mono">dist/build-manifest.json</code>.
              </div>
            ) : (
              <div className="space-y-1 font-mono text-xs tabular-nums">
                {distFiles.map((f) => (
                  <div key={f.path} className="flex items-center justify-between">
                    <span className="text-emerald-700 dark:text-emerald-300">{f.path}</span>
                    <span className="text-slate-500">{(f.content || '').length} bytes</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
        {/* Real HTTPS File Download Manager */}
        {onDownloadUrl && (
          <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#070c17] p-4 sm:p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Download size={16} className="text-cyan-500" />
              <h3 className="font-display text-base font-bold">File Download Manager (HTTPS -&gt; Workspace)</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Download public HTTPS libraries, datasets, templates, or scripts directly into the workspace with byte verification and error tracking.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!downloadUrlInput.trim()) return;
                onDownloadUrl(downloadUrlInput.trim(), downloadDestInput.trim() || undefined);
                setDownloadUrlInput('');
                setDownloadDestInput('');
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="url"
                value={downloadUrlInput}
                onChange={(e) => setDownloadUrlInput(e.target.value)}
                placeholder="https://raw.githubusercontent.com/..."
                aria-label="Download HTTPS URL"
                className="min-w-0 flex-1 h-10 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-[#0b1220] px-3.5 text-xs font-mono outline-none focus:border-cyan-500"
              />
              <input
                type="text"
                value={downloadDestInput}
                onChange={(e) => setDownloadDestInput(e.target.value)}
                placeholder="Save path (optional, e.g. data/feed.json)"
                aria-label="Destination workspace path"
                className="sm:w-56 h-10 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-[#0b1220] px-3 text-xs font-mono outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                disabled={!downloadUrlInput.trim()}
                className="cyber-3d-btn cyber-3d-cyan-active inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-cyan-500/50 bg-cyan-500/18 px-4 text-xs font-mono font-bold text-cyan-800 dark:text-cyan-200 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <Download size={14} />
                <span>Download File</span>
              </button>
            </form>

            {downloads.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {downloads.slice(0, 6).map((dl) => (
                  <div
                    key={dl.id}
                    className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0a101d] px-3 py-2 text-xs font-mono"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold truncate">{dl.label}</span>
                      <span
                        className={`text-[10px] uppercase shrink-0 ${
                          dl.status === 'failed'
                            ? 'text-rose-500'
                            : dl.status === 'completed'
                              ? 'text-emerald-500'
                              : 'text-cyan-500'
                        }`}
                      >
                        {dl.status} · {Math.round(dl.progress)}%
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {dl.source}
                      {typeof dl.bytes === 'number' ? ` · ${dl.bytes} B` : ''}
                      {dl.destPath ? ` · Saved: ${dl.destPath}` : ''}
                    </div>
                    {dl.errorMessage && (
                      <div className="text-[10px] text-rose-500 truncate mt-0.5">{dl.errorMessage}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
