import React, { useMemo, useState } from 'react';
import {
  Ban,
  CalendarClock,
  Check,
  Copy,
  Download,
  FolderArchive,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { formatPlanLabel, isPermanentPlan } from '../../data/initialAdminState';
import {
  defaultPriceForPlan,
  generateLicenseKeyCode,
  planDurationDays,
  planDurationHours,
  updateUserAccountStatusApi,
} from '../../services/adminApi';
import type {
  AdminDashboardState,
  AdminSectionId,
  AppUserRecord,
  LicenseKeyRecord,
  LicensePlan,
} from '../../types/admin';
import {
  MetricTile,
  PanelBlock,
  SectionHeader,
  StatusText,
  ToggleSwitch,
  formatDateTime,
  formatRemainingDays,
  formatShortDate,
} from '../DashboardUi';
import { UserSubscriptionModal } from '../UserSubscriptionModal';

interface OperationsProps {
  state: AdminDashboardState;
  onUpdate: (
    updater: (prev: AdminDashboardState) => AdminDashboardState,
    auditAction?: { action: string; target: string },
  ) => void;
  onReplaceState?: (next: AdminDashboardState, banner?: string) => void;
  onNavigate: (section: AdminSectionId) => void;
  onOpenDownload?: () => void;
}

export const OverviewSection: React.FC<OperationsProps> = ({
  state,
  onUpdate,
  onNavigate,
  onOpenDownload,
}) => {
  const totalUsers = state.users.length;
  const activeUsers = state.users.filter((u) => u.status === 'active').length;
  const expiredUsers = state.users.filter((u) => u.subscriptionStatus === 'expired').length;
  const permanentUsers = state.users.filter(
    (u) => isPermanentPlan(u.plan) || u.subscriptionStatus === 'permanent',
  ).length;
  const activeSubscriptions = state.users.filter(
    (u) => u.subscriptionStatus === 'active' || u.subscriptionStatus === 'permanent',
  ).length;
  const expiredSubscriptions = Math.max(
    expiredUsers,
    state.licenses.filter((l) => l.status === 'expired').length,
  );
  const activeLicenses = state.licenses.filter((l) => l.status === 'active').length;
  const unusedLicenses = state.licenses.filter((l) => l.status === 'unused').length;
  const boundDevices = state.devices.filter((d) => d.status === 'bound').length;
  const latestApk = state.apkReleases.find((r) => r.status === 'published') || state.apkReleases[0];
  const activeOta = state.otaBundles.find((b) => b.status === 'active');

  const recentUsers = useMemo(
    () =>
      [...state.users]
        .sort((a, b) => new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime())
        .slice(0, 5),
    [state.users],
  );

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Command Overview"
        description="Unified control center for DARK MASK AI subscriptions, custom durations, 1-device locks, remote themes, OTA updates, and deployment downloads."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {onOpenDownload && (
              <button
                type="button"
                onClick={onOpenDownload}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <FolderArchive size={15} />
                Download Website ZIP
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onUpdate(
                  (prev) => ({
                    ...prev,
                    maintenance: {
                      ...prev.maintenance,
                      enabled: !prev.maintenance.enabled,
                      updatedAt: new Date().toISOString(),
                    },
                  }),
                  {
                    action: state.maintenance.enabled ? 'Disabled Maintenance Mode' : 'Enabled Maintenance Mode',
                    target: 'Global APK Access',
                  },
                )
              }
              className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                state.maintenance.enabled
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  : 'bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200'
              }`}
            >
              {state.maintenance.enabled ? 'Disable Maintenance Mode' : 'Enable Maintenance Mode'}
            </button>
          </div>
        }
      />

      {/* Primary KPI Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricTile
          label="Total Registered Users"
          value={totalUsers}
          detail={`${activeUsers} active accounts · ${boundDevices} bound devices`}
        />
        <MetricTile
          label="Active Subscriptions"
          value={activeSubscriptions}
          detail={`${activeLicenses} active keys · ${unusedLicenses} unused stock`}
          tone="success"
        />
        <MetricTile
          label="Permanent Subscribers"
          value={permanentUsers}
          detail="No expiry lifetime & permanent users"
          tone="warning"
        />
        <MetricTile
          label="Expired Users & Plans"
          value={expiredSubscriptions}
          detail={`${expiredUsers} expired user accounts`}
          tone={expiredSubscriptions > 0 ? 'danger' : 'neutral'}
        />
      </div>

      {/* System Status Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <MetricTile
          label="Published APK & OTA"
          value={latestApk ? `v${latestApk.versionName}` : 'Unset'}
          detail={activeOta ? `OTA ${activeOta.bundleVersion} active` : 'No active OTA bundle'}
        />
        <MetricTile
          label="APK Service Gate"
          value={state.maintenance.enabled ? 'Maintenance' : 'Operational'}
          detail={state.theme.forceRemoteTheme ? `Remote theme: ${state.theme.preset}` : 'Device theme active'}
          tone={state.maintenance.enabled ? 'danger' : 'success'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <PanelBlock
            title="Quick Owner Operations"
            subtitle="Jump straight into high-frequency management controls."
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="flex items-start gap-3 p-4 rounded-lg border border-white/10 bg-[#060911] hover:border-amber-400/50 text-left transition-colors cursor-pointer"
              >
                <CalendarClock size={18} className="text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-medium text-white">Custom User Subscriptions</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    1d, 3d, 15d, 30d, Permanent, or any custom days
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('licenses')}
                className="flex items-start gap-3 p-4 rounded-lg border border-white/10 bg-[#060911] hover:border-amber-400/50 text-left transition-colors cursor-pointer"
              >
                <KeyRound size={18} className="text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-medium text-white">Generate License Keys</div>
                  <div className="text-xs text-slate-400 mt-0.5">Create & extend preset or custom-day keys</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('devices')}
                className="flex items-start gap-3 p-4 rounded-lg border border-white/10 bg-[#060911] hover:border-amber-400/50 text-left transition-colors cursor-pointer"
              >
                <Smartphone size={18} className="text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-medium text-white">Unbind / Reset Devices</div>
                  <div className="text-xs text-slate-400 mt-0.5">Enforce 1-device-per-key policy</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => (onOpenDownload ? onOpenDownload() : onNavigate('themes'))}
                className="flex items-start gap-3 p-4 rounded-lg border border-white/10 bg-[#060911] hover:border-amber-400/50 text-left transition-colors cursor-pointer"
              >
                <FolderArchive size={18} className="text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-medium text-white">Download & Deploy ZIPs</div>
                  <div className="text-xs text-slate-400 mt-0.5">Netlify Drop ZIP & complete project bundle</div>
                </div>
              </button>
            </div>
          </PanelBlock>

          <PanelBlock
            title="Recently Registered Users"
            subtitle="Latest buyers and subscription status"
            right={
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="text-xs text-amber-300 hover:underline cursor-pointer"
              >
                Manage all users
              </button>
            }
          >
            {recentUsers.length === 0 ? (
              <p className="text-xs text-slate-400">No users registered yet.</p>
            ) : (
              <div className="divide-y divide-white/10">
                {recentUsers.map((u) => {
                  const rem = formatRemainingDays(u.subscriptionExpiresAt, u.plan, u.subscriptionStatus);
                  return (
                    <div key={u.id} className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-white truncate">
                          {u.displayName}{' '}
                          <span className="font-mono text-[11px] text-slate-500">({u.id})</span>
                        </div>
                        <div className="text-slate-400 mt-0.5 truncate">
                          {formatPlanLabel(u.plan, u.customDays)} · {u.email || u.contact} · Joined {formatShortDate(u.joinedAt)}
                        </div>
                      </div>
                      <StatusText tone={rem.tone} label={rem.label} />
                    </div>
                  );
                })}
              </div>
            )}
          </PanelBlock>
        </div>

        <PanelBlock
          title="Recent Admin Activities"
          subtitle="Recorded with exact date & time"
          right={
            <button
              type="button"
              onClick={() => onNavigate('security')}
              className="text-xs text-amber-300 hover:underline cursor-pointer"
            >
              View full log
            </button>
          }
        >
          {state.auditLogs.length === 0 ? (
            <p className="text-xs text-slate-400">No admin activities logged yet.</p>
          ) : (
            <ul className="divide-y divide-white/10">
              {state.auditLogs.slice(0, 8).map((log) => (
                <li key={log.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="text-xs font-medium text-slate-200">{log.action}</div>
                  <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span>{log.target}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatDateTime(log.timestamp)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </PanelBlock>
      </div>
    </div>
  );
};

export const LicensesSection: React.FC<OperationsProps> = ({ state, onUpdate }) => {
  const [plan, setPlan] = useState<LicensePlan>('30d');
  const [customDays, setCustomDays] = useState<string>('45');
  const [extendDays, setExtendDays] = useState<string>('30');
  const [count, setCount] = useState(1);
  const [prefix, setPrefix] = useState('DMASK');
  const [priceLabel, setPriceLabel] = useState(defaultPriceForPlan('30d'));
  const [customerLabel, setCustomerLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | LicenseKeyRecord['status']>('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editBuyer, setEditBuyer] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.licenses.filter((item) => {
      if (filterStatus !== 'all' && item.status !== filterStatus) return false;
      if (!q) return true;
      return (
        item.keyCode.toLowerCase().includes(q) ||
        item.customerLabel.toLowerCase().includes(q) ||
        (item.boundDeviceModel || '').toLowerCase().includes(q)
      );
    });
  }, [state.licenses, filterStatus, search]);

  const handlePlanChange = (nextPlan: LicensePlan) => {
    setPlan(nextPlan);
    const parsedCustom = Math.max(1, Math.floor(Number(customDays) || 45));
    setPriceLabel(defaultPriceForPlan(nextPlan, parsedCustom));
  };

  const handleGenerate = (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Math.max(1, Math.min(50, count));
    const now = new Date().toISOString();
    const parsedCustomDays = plan === 'custom' ? Math.max(1, Math.floor(Number(customDays) || 1)) : undefined;
    const durationDays = planDurationDays(plan, parsedCustomDays);
    const durationHours = planDurationHours(plan, parsedCustomDays);
    const created: LicenseKeyRecord[] = Array.from({ length: qty }, (_, idx) => ({
      id: `lic-${Date.now()}-${idx}`,
      keyCode: generateLicenseKeyCode(plan, prefix, parsedCustomDays),
      plan,
      durationDays,
      durationHours,
      priceLabel: priceLabel.trim() || defaultPriceForPlan(plan, parsedCustomDays),
      status: 'unused',
      assignedUserId: null,
      customerLabel: customerLabel.trim() || 'Unassigned Stock',
      boundDeviceHash: null,
      boundDeviceModel: null,
      createdAt: now,
      activatedAt: null,
      expiresAt: null,
      notes: notes.trim() || `${formatPlanLabel(plan, parsedCustomDays)} license key`,
    }));

    onUpdate(
      (prev) => ({
        ...prev,
        licenses: [...created, ...prev.licenses],
      }),
      {
        action: `Generated ${qty} license key(s) (${formatPlanLabel(plan, parsedCustomDays)})`,
        target: created[0]?.keyCode || plan,
      },
    );
    setCustomerLabel('');
    setNotes('');
  };

  const handleCopy = async (id: string, keyCode: string) => {
    try {
      await navigator.clipboard.writeText(keyCode);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch {
      /* ignore clipboard denial */
    }
  };

  const handleExportCsv = () => {
    const header = ['Key', 'Plan', 'Days', 'Status', 'Price', 'Customer', 'BoundDevice', 'ExpiresAt'].join(',');
    const rows = filtered.map((l) =>
      [
        l.keyCode,
        l.plan,
        l.durationDays ?? 'Permanent',
        l.status,
        `"${l.priceLabel.replace(/"/g, '""')}"`,
        `"${l.customerLabel.replace(/"/g, '""')}"`,
        `"${(l.boundDeviceModel || 'Unbound').replace(/"/g, '""')}"`,
        l.expiresAt || 'Permanent',
      ].join(','),
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dark-mask-licenses-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const updateLicense = (id: string, patch: Partial<LicenseKeyRecord>, actionLabel: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        licenses: prev.licenses.map((l) => (l.id === id ? { ...l, ...patch } : l)),
      }),
      { action: actionLabel, target: id },
    );
  };

  const extendLicenseCustomDays = (item: LicenseKeyRecord) => {
    const addDays = Math.max(1, Math.floor(Number(extendDays) || 30));
    const baseMs = item.expiresAt ? Math.max(Date.now(), new Date(item.expiresAt).getTime()) : Date.now();
    const nextIso = new Date(baseMs + addDays * 24 * 3600 * 1000).toISOString();
    const nextDays = (item.durationDays || 0) + addDays;
    updateLicense(
      item.id,
      { expiresAt: nextIso, status: 'active', durationDays: nextDays, durationHours: nextDays * 24 },
      `Extended key ${item.keyCode} by ${addDays} day(s)`,
    );
  };

  const deleteLicense = (item: LicenseKeyRecord) => {
    onUpdate(
      (prev) => ({
        ...prev,
        licenses: prev.licenses.filter((l) => l.id !== item.id),
      }),
      { action: `Deleted license key ${item.keyCode}`, target: item.customerLabel },
    );
  };

  const startEditLicense = (item: LicenseKeyRecord) => {
    setEditingKeyId(item.id);
    setEditBuyer(item.customerLabel);
    setEditNotes(item.notes);
  };

  const saveEditLicense = (item: LicenseKeyRecord) => {
    updateLicense(
      item.id,
      {
        customerLabel: editBuyer.trim() || 'Unassigned Stock',
        notes: editNotes.trim(),
      },
      `Updated buyer/notes for ${item.keyCode}`,
    );
    setEditingKeyId(null);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="License Key Generator"
        description="Create, sell, extend by any custom number of days, and revoke single-device license keys (1d, 3d, 15d, 30d, Permanent, or Custom)."
        action={
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-white/15 bg-[#0c121e] hover:border-amber-400/50 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download size={14} />
            Export CSV
          </button>
        }
      />

      <PanelBlock title="Create New License Keys" subtitle="Keys remain valid for one bound Android device once activated.">
        <form onSubmit={handleGenerate} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Validity Plan</label>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 rounded-lg border border-white/10 bg-[#060911] p-1">
              {(
                [
                  { id: '1d', label: '1 Day' },
                  { id: '3d', label: '3 Days' },
                  { id: '15d', label: '15 Days' },
                  { id: '30d', label: '30 Days' },
                  { id: 'permanent', label: 'Permanent' },
                  { id: 'custom', label: 'Custom' },
                ] as { id: LicensePlan; label: string }[]
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handlePlanChange(p.id)}
                  className={`min-h-[36px] rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap px-1 ${
                    plan === p.id ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {plan === 'custom' && (
            <div>
              <label htmlFor="lic-custom-days" className="block text-xs font-medium text-slate-300 mb-1.5">
                Custom Days (Any)
              </label>
              <input
                id="lic-custom-days"
                type="number"
                min={1}
                max={36500}
                required
                value={customDays}
                onChange={(e) => {
                  setCustomDays(e.target.value);
                  setPriceLabel(defaultPriceForPlan('custom', Number(e.target.value) || 1));
                }}
                placeholder="e.g. 45, 90, 365"
                className="w-full min-h-[44px] rounded-lg border border-amber-400/50 bg-[#060911] px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-amber-400"
              />
            </div>
          )}

          <div>
            <label htmlFor="lic-qty" className="block text-xs font-medium text-slate-300 mb-1.5">
              Quantity (1–50)
            </label>
            <input
              id="lic-qty"
              type="number"
              min={1}
              max={50}
              value={count}
              onChange={(e) => setCount(Number(e.target.value) || 1)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-amber-400"
            />
          </div>

          <div>
            <label htmlFor="lic-prefix" className="block text-xs font-medium text-slate-300 mb-1.5">
              Key Prefix
            </label>
            <input
              id="lic-prefix"
              type="text"
              maxLength={8}
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 py-2 text-sm text-white font-mono uppercase focus:outline-none focus:border-amber-400"
            />
          </div>

          <div>
            <label htmlFor="lic-price" className="block text-xs font-medium text-slate-300 mb-1.5">
              Sale Price Label
            </label>
            <input
              id="lic-price"
              type="text"
              value={priceLabel}
              onChange={(e) => setPriceLabel(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="lic-customer" className="block text-xs font-medium text-slate-300 mb-1.5">
              Buyer / Label
            </label>
            <input
              id="lic-customer"
              type="text"
              placeholder="Optional buyer name"
              value={customerLabel}
              onChange={(e) => setCustomerLabel(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className={plan === 'custom' ? 'sm:col-span-2 lg:col-span-3' : 'sm:col-span-2 lg:col-span-3'}>
            <label htmlFor="lic-notes" className="block text-xs font-medium text-slate-300 mb-1.5">
              Order / Payment Note
            </label>
            <input
              id="lic-notes"
              type="text"
              placeholder="UPI ref, WhatsApp buyer note, or reseller batch"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm px-4 py-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus size={16} />
              Generate
            </button>
          </div>
        </form>
      </PanelBlock>

      <PanelBlock
        title={`Issued Keys (${filtered.length})`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-300">
              <span>Extend Step:</span>
              <input
                type="number"
                min={1}
                max={36500}
                aria-label="Days to extend per click"
                value={extendDays}
                onChange={(e) => setExtendDays(e.target.value)}
                className="min-h-[36px] w-16 rounded-lg border border-white/15 bg-[#060911] px-2 text-xs font-mono text-amber-300 focus:outline-none focus:border-amber-400"
              />
              <span className="text-slate-500">d</span>
            </div>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search key or buyer..."
                className="min-h-[38px] w-44 sm:w-52 rounded-lg border border-white/10 bg-[#060911] pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
            <div className="inline-flex rounded-lg border border-white/10 bg-[#060911] p-0.5 overflow-x-auto max-w-full">
              {(['all', 'unused', 'active', 'expired', 'revoked'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilterStatus(st)}
                  className={`px-2.5 py-1.5 rounded-md text-xs capitalize transition-colors cursor-pointer whitespace-nowrap ${
                    filterStatus === st ? 'bg-slate-800 text-white font-medium' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {filtered.length === 0 ? (
          <p className="text-sm text-slate-400 py-6 text-center">No license keys match your filter.</p>
        ) : (
          <div className="overflow-x-auto -mx-4 sm:-mx-5">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-white/10 text-xs text-slate-400">
                  <th className="py-2.5 px-4 sm:px-5 font-medium">License Key</th>
                  <th className="py-2.5 px-3 font-medium">Plan · Price</th>
                  <th className="py-2.5 px-3 font-medium">Buyer & Bound Device</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Expires</th>
                  <th className="py-2.5 px-4 sm:px-5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-sm">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 sm:px-5">
                      <div className="flex items-center gap-2">
                        <code className="text-xs font-mono text-amber-300">{item.keyCode}</code>
                        <button
                          type="button"
                          onClick={() => void handleCopy(item.id, item.keyCode)}
                          aria-label={`Copy ${item.keyCode}`}
                          className="p-1.5 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                        >
                          {copiedId === item.id ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                        </button>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-300 tabular-nums">
                      {formatPlanLabel(item.plan, item.durationDays)} · {item.priceLabel}
                    </td>
                    <td className="py-3 px-3">
                      {editingKeyId === item.id ? (
                        <div className="space-y-1.5">
                          <input
                            type="text"
                            value={editBuyer}
                            onChange={(e) => setEditBuyer(e.target.value)}
                            placeholder="Buyer name"
                            className="w-full min-h-[32px] rounded border border-amber-400/50 bg-[#060911] px-2 text-xs text-white focus:outline-none"
                          />
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Payment / order note"
                            className="w-full min-h-[32px] rounded border border-white/15 bg-[#060911] px-2 text-xs text-slate-300 focus:outline-none"
                          />
                        </div>
                      ) : (
                        <>
                          <div className="text-xs font-medium text-slate-200">{item.customerLabel}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {item.boundDeviceModel || 'Not bound to any phone'}
                            {item.notes ? ` · ${item.notes}` : ''}
                          </div>
                        </>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <StatusText
                        tone={
                          item.status === 'active'
                            ? 'active'
                            : item.status === 'unused'
                              ? 'warning'
                              : item.status === 'revoked'
                                ? 'danger'
                                : 'muted'
                        }
                        label={item.status.toUpperCase()}
                      />
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-300 tabular-nums">
                      {isPermanentPlan(item.plan)
                        ? 'Permanent'
                        : item.expiresAt
                          ? formatShortDate(item.expiresAt)
                          : 'Starts on 1st activation'}
                    </td>
                    <td className="py-3 px-4 sm:px-5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {editingKeyId === item.id ? (
                          <>
                            <button
                              type="button"
                              onClick={() => saveEditLicense(item)}
                              className="px-2.5 py-1.5 rounded bg-amber-500 text-slate-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingKeyId(null)}
                              aria-label="Cancel edit"
                              className="p-1.5 rounded border border-white/15 text-slate-300 cursor-pointer"
                            >
                              <X size={13} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEditLicense(item)}
                              aria-label={`Edit ${item.keyCode}`}
                              className="p-1.5 rounded border border-white/10 text-slate-400 hover:text-white hover:border-amber-400/50 cursor-pointer"
                            >
                              <Pencil size={13} />
                            </button>
                            {!isPermanentPlan(item.plan) && item.status !== 'revoked' && (
                              <button
                                type="button"
                                onClick={() => extendLicenseCustomDays(item)}
                                className="px-2.5 py-1.5 rounded border border-white/10 hover:border-amber-400/50 text-xs text-slate-200 cursor-pointer whitespace-nowrap font-mono"
                              >
                                +{Math.max(1, Math.floor(Number(extendDays) || 30))}d
                              </button>
                            )}
                            {item.status !== 'revoked' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  updateLicense(item.id, { status: 'revoked' }, `Revoked key ${item.keyCode}`)
                                }
                                className="px-2.5 py-1.5 rounded border border-rose-500/30 hover:bg-rose-500/15 text-xs text-rose-300 cursor-pointer whitespace-nowrap"
                              >
                                Revoke
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  updateLicense(
                                    item.id,
                                    { status: item.boundDeviceHash ? 'active' : 'unused' },
                                    `Restored key ${item.keyCode}`,
                                  )
                                }
                                className="px-2.5 py-1.5 rounded border border-emerald-500/30 hover:bg-emerald-500/15 text-xs text-emerald-300 cursor-pointer whitespace-nowrap"
                              >
                                Restore
                              </button>
                            )}
                            {(item.status === 'revoked' || item.status === 'unused') && (
                              <button
                                type="button"
                                onClick={() => deleteLicense(item)}
                                aria-label={`Delete ${item.keyCode}`}
                                className="p-1.5 rounded border border-white/10 text-slate-400 hover:text-rose-300 hover:border-rose-500/30 cursor-pointer"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PanelBlock>
    </div>
  );
};

export const DevicesSection: React.FC<OperationsProps> = ({ state, onUpdate }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'bound' | 'unbound' | 'blocked'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.devices.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.deviceModel.toLowerCase().includes(q) ||
        d.deviceHash.toLowerCase().includes(q) ||
        d.licenseKey.toLowerCase().includes(q) ||
        d.userLabel.toLowerCase().includes(q)
      );
    });
  }, [state.devices, search, statusFilter]);

  const unbindDevice = (deviceId: string, licenseKey: string, model: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        devices: prev.devices.map((d) => (d.id === deviceId ? { ...d, status: 'unbound' } : d)),
        licenses: prev.licenses.map((l) =>
          l.keyCode === licenseKey
            ? {
                ...l,
                boundDeviceHash: null,
                boundDeviceModel: null,
                status: l.status === 'active' ? 'unused' : l.status,
              }
            : l,
        ),
      }),
      { action: `Unbound 1-device lock (${model})`, target: licenseKey },
    );
  };

  const toggleBlockDevice = (deviceId: string, currentlyBlocked: boolean, model: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        devices: prev.devices.map((d) =>
          d.id === deviceId ? { ...d, status: currentlyBlocked ? 'bound' : 'blocked' } : d,
        ),
      }),
      {
        action: currentlyBlocked ? `Unblocked device ${model}` : `Blocked device ${model}`,
        target: deviceId,
      },
    );
  };

  const removeDeviceRecord = (deviceId: string, model: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        devices: prev.devices.filter((d) => d.id !== deviceId),
      }),
      { action: `Removed unbound device log (${model})`, target: deviceId },
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Single-Device Lock Registry"
        description="Each license key binds atomically to one Android device fingerprint (ANDROID_ID + Keystore token). Reset locks here when a user switches phones."
      />

      <PanelBlock
        title={`Registered Devices (${filtered.length})`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search device or key..."
                className="min-h-[38px] w-48 sm:w-56 rounded-lg border border-white/10 bg-[#060911] pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
            <div className="inline-flex rounded-lg border border-white/10 bg-[#060911] p-0.5">
              {(['all', 'bound', 'unbound', 'blocked'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1.5 rounded-md text-xs capitalize transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === st ? 'bg-slate-800 text-white font-medium' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {filtered.length === 0 ? (
          <p className="text-sm text-slate-400 py-6 text-center">No bound devices found.</p>
        ) : (
          <div className="overflow-x-auto -mx-4 sm:-mx-5">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-white/10 text-xs text-slate-400">
                  <th className="py-2.5 px-4 sm:px-5 font-medium">Device & Fingerprint</th>
                  <th className="py-2.5 px-3 font-medium">Owner / License Key</th>
                  <th className="py-2.5 px-3 font-medium">APK Version</th>
                  <th className="py-2.5 px-3 font-medium">Lock Status</th>
                  <th className="py-2.5 px-3 font-medium">Last Seen</th>
                  <th className="py-2.5 px-4 sm:px-5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-sm">
                {filtered.map((dev) => (
                  <tr key={dev.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 sm:px-5">
                      <div className="text-xs font-medium text-white">{dev.deviceModel}</div>
                      <div className="text-xs font-mono text-slate-500 mt-0.5">
                        {dev.deviceHash} · {dev.androidVersion}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-xs text-slate-200">{dev.userLabel}</div>
                      <code className="text-xs font-mono text-amber-300">{dev.licenseKey}</code>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-300 tabular-nums">
                      v{dev.appVersionName} (code {dev.appVersionCode})
                    </td>
                    <td className="py-3 px-3">
                      <StatusText
                        tone={dev.status === 'bound' ? 'active' : dev.status === 'blocked' ? 'danger' : 'muted'}
                        label={
                          dev.status === 'bound'
                            ? `BOUND (${dev.blockedAttemptCount} blocked clones)`
                            : dev.status.toUpperCase()
                        }
                      />
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-400 tabular-nums">
                      {formatDateTime(dev.lastSeenAt)}
                    </td>
                    <td className="py-3 px-4 sm:px-5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {dev.status !== 'unbound' && (
                          <button
                            type="button"
                            onClick={() => unbindDevice(dev.id, dev.licenseKey, dev.deviceModel)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-white/15 hover:border-amber-400/50 text-xs text-slate-200 cursor-pointer whitespace-nowrap"
                          >
                            <RefreshCw size={12} />
                            Unbind
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleBlockDevice(dev.id, dev.status === 'blocked', dev.deviceModel)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded border text-xs cursor-pointer whitespace-nowrap ${
                            dev.status === 'blocked'
                              ? 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/15'
                              : 'border-rose-500/30 text-rose-300 hover:bg-rose-500/15'
                          }`}
                        >
                          {dev.status === 'blocked' ? <Unlock size={12} /> : <Ban size={12} />}
                          {dev.status === 'blocked' ? 'Unblock' : 'Block'}
                        </button>
                        {dev.status === 'unbound' && (
                          <button
                            type="button"
                            onClick={() => removeDeviceRecord(dev.id, dev.deviceModel)}
                            aria-label={`Remove unbound record for ${dev.deviceModel}`}
                            className="p-1.5 rounded border border-white/10 text-slate-400 hover:text-rose-300 hover:border-rose-500/30 cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PanelBlock>
    </div>
  );
};

type UserFilterTab = 'all' | 'active' | 'expired' | 'permanent' | 'inactive' | 'blocked';

export const UsersSection: React.FC<OperationsProps> = ({ state, onUpdate, onReplaceState }) => {
  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<UserFilterTab>('all');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [contact, setContact] = useState('');
  const [licenseKey, setLicenseKey] = useState('');
  const [plan, setPlan] = useState<LicensePlan>('30d');
  const [customDays, setCustomDays] = useState('45');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editKey, setEditKey] = useState('');
  const [managingUserId, setManagingUserId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.users.filter((u) => {
      if (filterTab === 'active' && u.status !== 'active') return false;
      if (filterTab === 'inactive' && u.status !== 'inactive') return false;
      if (filterTab === 'blocked' && u.status !== 'blocked') return false;
      if (filterTab === 'expired' && u.subscriptionStatus !== 'expired') return false;
      if (filterTab === 'permanent' && !isPermanentPlan(u.plan) && u.subscriptionStatus !== 'permanent') {
        return false;
      }
      if (!q) return true;
      return (
        u.id.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        u.contact.toLowerCase().includes(q) ||
        u.licenseKey.toLowerCase().includes(q)
      );
    });
  }, [state.users, search, filterTab]);

  const managingUser = useMemo(
    () => (managingUserId ? state.users.find((u) => u.id === managingUserId) || null : null),
    [state.users, managingUserId],
  );

  const handleAddUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const customInt = plan === 'custom' ? Math.max(1, Math.floor(Number(customDays) || 1)) : undefined;
    const resolvedDays = planDurationDays(plan, customInt);
    const key = licenseKey.trim() || generateLicenseKeyCode(plan, 'DMASK', customInt);
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt =
      resolvedDays === null ? null : new Date(now.getTime() + resolvedDays * 24 * 3600 * 1000).toISOString();
    const newUserId = `usr-${Date.now()}`;
    const newUser: AppUserRecord = {
      id: newUserId,
      displayName: name.trim(),
      email: email.trim(),
      contact: contact.trim() || 'Direct Buyer',
      status: 'active',
      blockReason: '',
      licenseKey: key,
      plan,
      customDays: resolvedDays,
      subscriptionStatus: isPermanentPlan(plan) ? 'permanent' : 'active',
      subscriptionStartAt: nowIso,
      subscriptionExpiresAt: expiresAt,
      deviceModel: 'Pending activation',
      appVersion: state.apkReleases[0]?.versionName || '1.0.0-rc.5',
      joinedAt: nowIso,
      lastActiveAt: nowIso,
    };

    const existingLic = state.licenses.find((l) => l.keyCode.toUpperCase() === key.toUpperCase());
    const createdLic: LicenseKeyRecord | null = existingLic
      ? null
      : {
          id: `lic-${Date.now()}`,
          keyCode: key,
          plan,
          durationDays: resolvedDays,
          durationHours: resolvedDays === null ? null : resolvedDays * 24,
          priceLabel: defaultPriceForPlan(plan, customInt),
          status: 'active',
          assignedUserId: newUserId,
          customerLabel: newUser.displayName,
          boundDeviceHash: null,
          boundDeviceModel: null,
          createdAt: nowIso,
          activatedAt: nowIso,
          expiresAt,
          notes: `Assigned via User Management (${formatPlanLabel(plan, resolvedDays)})`,
        };

    onUpdate(
      (prev) => ({
        ...prev,
        users: [newUser, ...prev.users],
        licenses: createdLic ? [createdLic, ...prev.licenses] : prev.licenses,
        subscriptionHistory: [
          {
            id: `subh-${Date.now().toString(36)}`,
            userId: newUserId,
            licenseKey: key,
            action: isPermanentPlan(plan) ? 'permanent' : 'assigned',
            plan,
            durationDays: resolvedDays,
            previousExpiresAt: null,
            newExpiresAt: expiresAt,
            actor: 'SK Sefa Official',
            note: `Registered user with ${formatPlanLabel(plan, resolvedDays)}`,
            timestamp: nowIso,
          },
          ...(prev.subscriptionHistory || []),
        ],
      }),
      {
        action: `Added user ${newUser.displayName} (${formatPlanLabel(plan, resolvedDays)})`,
        target: key,
      },
    );
    setName('');
    setEmail('');
    setContact('');
    setLicenseKey('');
  };

  const setUserStatus = async (user: AppUserRecord, nextStatus: AppUserRecord['status']) => {
    const reason =
      nextStatus === 'blocked'
        ? 'Blocked by Super Admin SK Sefa Official'
        : nextStatus === 'inactive'
          ? 'Deactivated by Super Admin'
          : '';
    if (onReplaceState) {
      const next = await updateUserAccountStatusApi(user.id, nextStatus, reason, state);
      onReplaceState(next, `Updated ${user.displayName} to ${nextStatus}`);
      return;
    }
    onUpdate(
      (prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === user.id ? { ...u, status: nextStatus, blockReason: reason } : u,
        ),
      }),
      {
        action:
          nextStatus === 'blocked'
            ? `Blocked user ${user.displayName}`
            : user.status === 'blocked' && nextStatus === 'active'
              ? `Unblocked user ${user.displayName}`
              : `Changed user status to ${nextStatus}`,
        target: user.id,
      },
    );
  };

  const removeUser = (user: AppUserRecord) => {
    onUpdate(
      (prev) => ({
        ...prev,
        users: prev.users.filter((u) => u.id !== user.id),
      }),
      { action: 'Removed user record', target: `${user.displayName} (${user.id})` },
    );
  };

  const startEditUser = (user: AppUserRecord) => {
    setEditingUserId(user.id);
    setEditName(user.displayName);
    setEditEmail(user.email || '');
    setEditContact(user.contact);
    setEditKey(user.licenseKey);
  };

  const saveEditUser = (user: AppUserRecord) => {
    onUpdate(
      (prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === user.id
            ? {
                ...u,
                displayName: editName.trim() || u.displayName,
                email: editEmail.trim(),
                contact: editContact.trim() || u.contact,
                licenseKey: editKey.trim() || u.licenseKey,
              }
            : u,
        ),
      }),
      { action: `Edited user ${editName.trim() || user.displayName}`, target: editKey.trim() || user.licenseKey },
    );
    setEditingUserId(null);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="User & Subscription Management"
        description="Search users by name, email, or ID. Assign 1d, 3d, 15d, 30d, Permanent, or any custom day duration, adjust expiry dates, and review subscription history."
      />

      <PanelBlock title="Register User & Assign Custom Subscription">
        <form onSubmit={handleAddUser} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full name"
            className="min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            className="min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
          <input
            type="text"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            placeholder="WhatsApp / Phone"
            className="min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
          <input
            type="text"
            value={licenseKey}
            onChange={(e) => setLicenseKey(e.target.value)}
            placeholder="Key (or auto-generate)"
            className="min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
          <div className="flex gap-2">
            <select
              aria-label="Subscription plan"
              value={plan}
              onChange={(e) => setPlan(e.target.value as LicensePlan)}
              className="flex-1 min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-2.5 text-sm text-white focus:outline-none focus:border-amber-400"
            >
              <option value="1d">1 Day</option>
              <option value="3d">3 Days</option>
              <option value="15d">15 Days</option>
              <option value="30d">30 Days</option>
              <option value="permanent">Permanent</option>
              <option value="custom">Custom Days</option>
            </select>
            {plan === 'custom' && (
              <input
                type="number"
                min={1}
                max={36500}
                required
                aria-label="Custom subscription days"
                value={customDays}
                onChange={(e) => setCustomDays(e.target.value)}
                placeholder="Days"
                className="w-20 min-h-[44px] rounded-lg border border-amber-400/50 bg-[#060911] px-2.5 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
              />
            )}
          </div>
          <button
            type="submit"
            className="min-h-[44px] rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm px-4 transition-colors cursor-pointer whitespace-nowrap"
          >
            Add User
          </button>
        </form>
      </PanelBlock>

      <PanelBlock
        title={`Registered Users (${filtered.length})`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, or user ID..."
                className="min-h-[38px] w-52 sm:w-64 rounded-lg border border-white/10 bg-[#060911] pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
            <div className="inline-flex rounded-lg border border-white/10 bg-[#060911] p-0.5 overflow-x-auto max-w-full">
              {(['all', 'active', 'expired', 'permanent', 'inactive', 'blocked'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilterTab(st)}
                  className={`px-2.5 py-1.5 rounded-md text-xs capitalize transition-colors cursor-pointer whitespace-nowrap ${
                    filterTab === st ? 'bg-slate-800 text-white font-medium' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {filtered.length === 0 ? (
          <p className="text-sm text-slate-400 py-6 text-center">No users match your search or filter.</p>
        ) : (
          <div className="overflow-x-auto -mx-4 sm:-mx-5">
            <table className="w-full text-left border-collapse min-w-[900px]">
              <thead>
                <tr className="border-b border-white/10 text-xs text-slate-400">
                  <th className="py-2.5 px-4 sm:px-5 font-medium">User · Email · ID</th>
                  <th className="py-2.5 px-3 font-medium">License · Plan</th>
                  <th className="py-2.5 px-3 font-medium">Expiry & Remaining</th>
                  <th className="py-2.5 px-3 font-medium">Status · Last Active</th>
                  <th className="py-2.5 px-4 sm:px-5 text-right font-medium">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-sm">
                {filtered.map((user) => {
                  const remaining = formatRemainingDays(
                    user.subscriptionExpiresAt,
                    user.plan,
                    user.subscriptionStatus,
                  );
                  return (
                    <tr key={user.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 sm:px-5">
                        {editingUserId === user.id ? (
                          <div className="space-y-1.5">
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="Name"
                              className="w-full min-h-[32px] rounded border border-amber-400/50 bg-[#060911] px-2 text-xs text-white focus:outline-none"
                            />
                            <input
                              type="email"
                              value={editEmail}
                              onChange={(e) => setEditEmail(e.target.value)}
                              placeholder="Email"
                              className="w-full min-h-[32px] rounded border border-white/15 bg-[#060911] px-2 text-xs text-slate-300 focus:outline-none"
                            />
                            <input
                              type="text"
                              value={editContact}
                              onChange={(e) => setEditContact(e.target.value)}
                              placeholder="Contact"
                              className="w-full min-h-[32px] rounded border border-white/15 bg-[#060911] px-2 text-xs text-slate-300 focus:outline-none"
                            />
                          </div>
                        ) : (
                          <>
                            <div className="text-xs font-medium text-white">
                              {user.displayName}{' '}
                              <span className="font-mono text-[11px] text-slate-500">{user.id}</span>
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5">
                              {user.email ? `${user.email} · ` : ''}
                              {user.contact}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {user.deviceModel} · v{user.appVersion}
                            </div>
                          </>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        {editingUserId === user.id ? (
                          <input
                            type="text"
                            value={editKey}
                            onChange={(e) => setEditKey(e.target.value)}
                            className="w-full min-h-[32px] rounded border border-white/15 bg-[#060911] px-2 text-xs font-mono text-amber-300 focus:outline-none"
                          />
                        ) : (
                          <>
                            <code className="text-xs font-mono text-amber-300">{user.licenseKey || 'Unassigned'}</code>
                            <div className="text-xs text-slate-300 mt-0.5">
                              {formatPlanLabel(user.plan, user.customDays)}
                            </div>
                          </>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div>
                          <StatusText tone={remaining.tone} label={remaining.label} />
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                          {isPermanentPlan(user.plan)
                            ? 'No Expiry'
                            : user.subscriptionExpiresAt
                              ? `Exp: ${formatShortDate(user.subscriptionExpiresAt)}`
                              : 'Not scheduled'}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <StatusText
                            tone={
                              user.status === 'active'
                                ? 'active'
                                : user.status === 'blocked'
                                  ? 'danger'
                                  : 'muted'
                            }
                            label={user.status.toUpperCase()}
                          />
                          <span className="text-[11px] text-slate-500">
                            · {(user.subscriptionStatus || 'active').toUpperCase()}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          Last active: {formatDateTime(user.lastActiveAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4 sm:px-5 text-right">
                        <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                          {editingUserId === user.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => saveEditUser(user)}
                                className="px-2.5 py-1.5 rounded bg-amber-500 text-slate-950 text-xs font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingUserId(null)}
                                aria-label="Cancel edit user"
                                className="p-1.5 rounded border border-white/15 text-slate-300 cursor-pointer"
                              >
                                <X size={13} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setManagingUserId(user.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 hover:bg-amber-500/25 text-xs font-semibold text-amber-200 cursor-pointer whitespace-nowrap"
                              >
                                <CalendarClock size={12} />
                                Manage Sub
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditUser(user)}
                                aria-label={`Edit ${user.displayName}`}
                                className="p-1.5 rounded border border-white/10 text-slate-400 hover:text-white hover:border-amber-400/50 cursor-pointer"
                              >
                                <Pencil size={13} />
                              </button>
                              {user.status !== 'active' && (
                                <button
                                  type="button"
                                  onClick={() => void setUserStatus(user, 'active')}
                                  className="px-2.5 py-1.5 rounded border border-emerald-500/30 text-xs text-emerald-300 hover:bg-emerald-500/15 cursor-pointer whitespace-nowrap"
                                >
                                  {user.status === 'blocked' ? 'Unblock' : 'Activate'}
                                </button>
                              )}
                              {user.status === 'active' && (
                                <button
                                  type="button"
                                  onClick={() => void setUserStatus(user, 'inactive')}
                                  className="px-2.5 py-1.5 rounded border border-white/15 text-xs text-slate-300 hover:border-amber-400/50 cursor-pointer whitespace-nowrap"
                                >
                                  Deactivate
                                </button>
                              )}
                              {user.status !== 'blocked' && (
                                <button
                                  type="button"
                                  onClick={() => void setUserStatus(user, 'blocked')}
                                  className="px-2.5 py-1.5 rounded border border-rose-500/30 text-xs text-rose-300 hover:bg-rose-500/15 cursor-pointer whitespace-nowrap"
                                >
                                  Block
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => removeUser(user)}
                                aria-label={`Delete ${user.displayName}`}
                                className="p-1.5 rounded border border-white/10 text-slate-400 hover:text-rose-300 hover:border-rose-500/30 cursor-pointer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </PanelBlock>

      {managingUser && (
        <UserSubscriptionModal
          user={managingUser}
          state={state}
          onReplaceState={(next, banner) => {
            if (onReplaceState) {
              onReplaceState(next, banner);
            } else {
              onUpdate(() => next);
            }
          }}
          onClose={() => setManagingUserId(null)}
        />
      )}
    </div>
  );
};

export const MaintenanceSection: React.FC<OperationsProps> = ({ state, onUpdate }) => {
  const [bypassInput, setBypassInput] = useState(state.maintenance.ownerBypassDeviceIds.join(', '));
  const m = state.maintenance;

  const patchMaintenance = (patch: Partial<typeof m>, label: string) => {
    onUpdate(
      (prev) => ({
        ...prev,
        maintenance: {
          ...prev.maintenance,
          ...patch,
          updatedAt: new Date().toISOString(),
        },
      }),
      { action: label, target: 'Maintenance Gate' },
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Remote Maintenance Mode"
        description="Immediately pause APK usage across all connected devices with a custom owner message while optionally keeping your own test devices unlocked."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <PanelBlock title="Global Kill-Switch & Message">
            <div className="space-y-4">
              <ToggleSwitch
                checked={m.enabled}
                onChange={(enabled) =>
                  patchMaintenance({ enabled }, enabled ? 'Enabled Maintenance Mode' : 'Disabled Maintenance Mode')
                }
                label="Enable APK Maintenance Mode"
                description="When enabled, connected APK clients display the full-screen maintenance notice on startup and resume."
              />

              <div className="pt-2 border-t border-white/10 space-y-4">
                <div>
                  <label htmlFor="maint-title" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Maintenance Screen Title
                  </label>
                  <input
                    id="maint-title"
                    type="text"
                    value={m.title}
                    onChange={(e) => patchMaintenance({ title: e.target.value }, 'Updated maintenance title')}
                    className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label htmlFor="maint-msg" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Notice Message Shown to Users
                  </label>
                  <textarea
                    id="maint-msg"
                    rows={3}
                    value={m.message}
                    onChange={(e) => patchMaintenance({ message: e.target.value }, 'Updated maintenance message')}
                    className="w-full rounded-lg border border-white/10 bg-[#060911] p-3 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="maint-start" className="block text-xs font-medium text-slate-300 mb-1.5">
                      Scheduled Start (Optional)
                    </label>
                    <input
                      id="maint-start"
                      type="datetime-local"
                      value={m.scheduledStartAt}
                      onChange={(e) =>
                        patchMaintenance({ scheduledStartAt: e.target.value }, 'Updated scheduled maintenance start')
                      }
                      className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <div>
                    <label htmlFor="maint-end" className="block text-xs font-medium text-slate-300 mb-1.5">
                      Expected Resume Time (Optional)
                    </label>
                    <input
                      id="maint-end"
                      type="datetime-local"
                      value={m.scheduledEndAt}
                      onChange={(e) =>
                        patchMaintenance({ scheduledEndAt: e.target.value }, 'Updated scheduled maintenance end')
                      }
                      className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                <ToggleSwitch
                  checked={m.allowBypassForOwnerDevices}
                  onChange={(allowBypassForOwnerDevices) =>
                    patchMaintenance({ allowBypassForOwnerDevices }, 'Toggled owner maintenance bypass')
                  }
                  label="Allow Owner Test Devices to Bypass"
                  description="Devices listed below keep full AI & WhatsApp access during maintenance."
                />

                <div>
                  <label htmlFor="maint-bypass" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Owner Bypass Device Hashes (comma-separated)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="maint-bypass"
                      type="text"
                      value={bypassInput}
                      onChange={(e) => setBypassInput(e.target.value)}
                      className="flex-1 min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3.5 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        patchMaintenance(
                          {
                            ownerBypassDeviceIds: bypassInput
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean),
                          },
                          'Updated owner bypass device list',
                        )
                      }
                      className="min-h-[44px] px-4 rounded-lg border border-white/15 hover:border-amber-400/50 text-xs font-medium text-white cursor-pointer"
                    >
                      Save IDs
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </PanelBlock>
        </div>

        <PanelBlock title="Live APK Screen Preview" subtitle="How DARK MASK AI appears on user phones">
          <div className="mx-auto max-w-[260px] rounded-2xl border border-white/15 bg-[#03060f] p-5 text-center space-y-4">
            <div className="mx-auto h-12 w-12 rounded-xl border border-amber-500/35 bg-amber-500/10 flex items-center justify-center text-amber-400">
              <ShieldAlert size={22} />
            </div>
            <div>
              <div className="text-xs font-mono text-slate-400">
                {m.enabled ? 'MAINTENANCE ACTIVE' : 'PREVIEW (CURRENTLY OFF)'}
              </div>
              <h4 className="mt-1.5 text-base font-semibold text-white">{m.title || 'Maintenance'}</h4>
              <p className="mt-2 text-xs text-slate-300 leading-relaxed">{m.message}</p>
              {(m.scheduledStartAt || m.scheduledEndAt) && (
                <p className="mt-2 text-[11px] font-mono text-amber-300">
                  {m.scheduledStartAt ? `From ${m.scheduledStartAt.replace('T', ' ')}` : ''}{' '}
                  {m.scheduledEndAt ? `Until ${m.scheduledEndAt.replace('T', ' ')}` : ''}
                </p>
              )}
            </div>
            <div className="pt-2 border-t border-white/10 text-xs text-slate-500">
              SK Sefa Official · DARK MASK AI
            </div>
          </div>
        </PanelBlock>
      </div>
    </div>
  );
};
