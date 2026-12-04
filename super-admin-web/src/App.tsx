import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  FolderArchive,
  Hammer,
  KeyRound,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  PackageCheck,
  Palette,
  Shield,
  ShieldAlert,
  Sliders,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { DownloadWebsiteModal } from './components/DownloadWebsiteModal';
import { OwnerLoginScreen } from './components/OwnerLoginScreen';
import {
  DevicesSection,
  LicensesSection,
  MaintenanceSection,
  OverviewSection,
  UsersSection,
} from './components/sections/OperationsSections';
import {
  OtaUpdatesSection,
  RemoteSettingsSection,
  ThemesSection,
} from './components/sections/ConfigurationSections';
import {
  AnnouncementsSection,
  ApkBuildsSection,
  ApkVersionsSection,
  SecurityBackendSection,
} from './components/sections/ReleaseAndSecuritySections';
import { INITIAL_ADMIN_STATE } from './data/initialAdminState';
import {
  loadAdminState,
  resetLocalAdminState,
  saveAdminState,
} from './services/adminApi';
import { signOutOwner, type AdminSession } from './services/authService';
import type { AdminDashboardState, AdminSectionId } from './types/admin';

const NAV_ITEMS: { id: AdminSectionId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'licenses', label: 'License Keys', icon: KeyRound },
  { id: 'devices', label: 'Device Locks', icon: Smartphone },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'maintenance', label: 'Maintenance', icon: ShieldAlert },
  { id: 'themes', label: 'Live Themes', icon: Palette },
  { id: 'settings', label: 'Remote Config', icon: Sliders },
  { id: 'ota', label: 'OTA Updates', icon: Layers },
  { id: 'builds', label: 'APK Builds', icon: Hammer },
  { id: 'versions', label: 'APK Versions', icon: PackageCheck },
  { id: 'announcements', label: 'Broadcasts', icon: Bell },
  { id: 'security', label: 'Owner & API', icon: Shield },
];

export function App() {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [activeSection, setActiveSection] = useState<AdminSectionId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [state, setState] = useState<AdminDashboardState>(() => structuredClone(INITIAL_ADMIN_STATE));
  const [dataSource, setDataSource] = useState<'remote_api' | 'local_store'>('local_store');
  const [loading, setLoading] = useState(false);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    let active = true;
    setLoading(true);
    loadAdminState()
      .then((res) => {
        if (!active) return;
        setState(res.state);
        setDataSource(res.source);
      })
      .catch((err) => {
        if (!active) return;
        setSaveBanner(err instanceof Error ? err.message : 'Could not load admin state.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session]);

  const handleUpdate = useCallback(
    (
      updater: (prev: AdminDashboardState) => AdminDashboardState,
      auditAction?: { action: string; target: string },
    ) => {
      setState((prev) => {
        const updated = updater(prev);
        const withAudit: AdminDashboardState = auditAction
          ? {
              ...updated,
              auditLogs: [
                {
                  id: `log-${Date.now().toString(36)}`,
                  actor: session?.ownerName || 'SK Sefa Official',
                  action: auditAction.action,
                  target: auditAction.target,
                  timestamp: new Date().toISOString(),
                },
                ...updated.auditLogs,
              ].slice(0, 150),
            }
          : updated;
        void saveAdminState(withAudit)
          .then((source) => {
            setDataSource(source);
            setSaveBanner(source === 'remote_api' ? 'Synced to SQLite backend' : 'Saved locally');
          })
          .catch((err) => {
            setSaveBanner(err instanceof Error ? err.message : 'Save error');
          });
        return withAudit;
      });
    },
    [session?.ownerName],
  );

  const handleReplaceState = useCallback((next: AdminDashboardState, banner?: string) => {
    setState(next);
    if (banner) setSaveBanner(banner);
  }, []);

  const handleResetSandbox = () => {
    const fresh = resetLocalAdminState();
    setState(fresh);
    setSaveBanner('Sample sandbox state restored.');
  };

  const handleSignOut = useCallback(() => {
    signOutOwner();
    setSession(null);
  }, []);

  useEffect(() => {
    if (!session) return;
    const timeoutMinutes = Math.max(5, state.security.sessionTimeoutMinutes || 60);
    let timerId: number | undefined;

    const resetIdleTimer = () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        handleSignOut();
      }, timeoutMinutes * 60 * 1000);
    };

    resetIdleTimer();
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'scroll'];
    for (const ev of events) {
      window.addEventListener(ev, resetIdleTimer, { passive: true });
    }
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      for (const ev of events) {
        window.removeEventListener(ev, resetIdleTimer);
      }
    };
  }, [session, state.security.sessionTimeoutMinutes, handleSignOut]);

  if (!session) {
    return <OwnerLoginScreen onAuthenticated={setSession} />;
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection) || NAV_ITEMS[0];

  const renderSection = () => {
    switch (activeSection) {
      case 'overview':
        return (
          <OverviewSection
            state={state}
            onUpdate={handleUpdate}
            onReplaceState={handleReplaceState}
            onNavigate={setActiveSection}
            onOpenDownload={() => setDownloadModalOpen(true)}
          />
        );
      case 'licenses':
        return <LicensesSection state={state} onUpdate={handleUpdate} onNavigate={setActiveSection} />;
      case 'devices':
        return <DevicesSection state={state} onUpdate={handleUpdate} onNavigate={setActiveSection} />;
      case 'users':
        return (
          <UsersSection
            state={state}
            onUpdate={handleUpdate}
            onReplaceState={handleReplaceState}
            onNavigate={setActiveSection}
          />
        );
      case 'maintenance':
        return <MaintenanceSection state={state} onUpdate={handleUpdate} onNavigate={setActiveSection} />;
      case 'themes':
        return <ThemesSection state={state} onUpdate={handleUpdate} />;
      case 'settings':
        return <RemoteSettingsSection state={state} onUpdate={handleUpdate} />;
      case 'ota':
        return <OtaUpdatesSection state={state} onUpdate={handleUpdate} />;
      case 'builds':
        return <ApkBuildsSection state={state} onUpdate={handleUpdate} />;
      case 'versions':
        return <ApkVersionsSection state={state} onUpdate={handleUpdate} />;
      case 'announcements':
        return <AnnouncementsSection state={state} onUpdate={handleUpdate} />;
      case 'security':
        return (
          <SecurityBackendSection
            state={state}
            onUpdate={handleUpdate}
            onResetSandbox={handleResetSandbox}
            onOpenDownload={() => setDownloadModalOpen(true)}
          />
        );
    }
  };

  return (
    <div className="min-h-screen bg-[#060911] text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-[260px] lg:shrink-0 lg:flex-col border-r border-white/10 bg-[#080d17]">
        <div className="px-5 py-5 border-b border-white/10">
          <div className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            DARK MASK AI
          </div>
          <div className="text-xs text-slate-400 mt-0.5 truncate">
            Super Admin · {session.ownerName}
          </div>
        </div>

        <nav aria-label="Super Admin sections" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`w-full min-h-[40px] flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-amber-500/15 text-amber-300 font-medium border border-amber-500/30'
                    : 'text-slate-300 hover:bg-white/[0.04] hover:text-white border border-transparent'
                }`}
              >
                <Icon size={16} className="shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-2.5">
          <div className="text-xs text-slate-400">
            <div>{dataSource === 'remote_api' ? 'SQLite Cloud Backend Linked' : 'Local Browser Sandbox'}</div>
            <div className="text-slate-500 mt-0.5 truncate">{session.ownerEmail}</div>
          </div>
          <button
            type="button"
            onClick={() => setDownloadModalOpen(true)}
            className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500/15 border border-amber-500/35 hover:bg-amber-500/25 text-xs font-semibold text-amber-200 cursor-pointer"
          >
            <FolderArchive size={14} />
            Download Website
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 hover:border-rose-400/50 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <LogOut size={14} />
            Lock Console
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-[#080d17] border-r border-white/10 flex flex-col h-full">
            <div className="px-4 py-4 border-b border-white/10 flex items-center justify-between">
              <div>
                <div className="font-display text-sm font-bold text-white">DARK MASK AI</div>
                <div className="text-xs text-slate-400">{session.ownerName}</div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full min-h-[44px] flex items-center gap-3 px-3 rounded-lg text-sm cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-amber-500/15 text-amber-300 font-medium border border-amber-500/30'
                        : 'text-slate-300 hover:bg-white/[0.04]'
                    }`}
                  >
                    <Icon size={16} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-white/10 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setDownloadModalOpen(true);
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                <FolderArchive size={14} />
                Download Website
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 text-xs font-medium text-slate-200 cursor-pointer"
              >
                <Lock size={14} />
                Lock Console
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 lg:px-8 border-b border-white/10 bg-[#060911]/95 backdrop-blur flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-300 hover:text-white cursor-pointer"
            >
              <Menu size={20} />
            </button>
            <div className="text-sm text-slate-400 truncate">
              <span>Super Admin</span>
              <span className="mx-2 text-slate-600">/</span>
              <span className="text-white font-medium">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {saveBanner && (
              <span className="hidden md:inline text-xs text-slate-400">{saveBanner}</span>
            )}
            <button
              type="button"
              onClick={() => setDownloadModalOpen(true)}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderArchive size={13} />
              <span className="hidden sm:inline">Download Website</span>
              <span className="sm:hidden">ZIP</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-white/15 hover:border-amber-400/50 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Lock Panel
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-6 sm:px-6 lg:px-8">
          {loading ? (
            <div className="space-y-4">
              <div className="h-10 w-64 rounded-lg bg-white/5 animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-28 rounded-xl bg-white/5 animate-pulse" />
                ))}
              </div>
            </div>
          ) : (
            renderSection()
          )}
        </main>
      </div>

      {downloadModalOpen && <DownloadWebsiteModal onClose={() => setDownloadModalOpen(false)} />}
    </div>
  );
}

export default App;
