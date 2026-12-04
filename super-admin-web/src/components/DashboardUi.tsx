import type { ReactNode } from 'react';
import type { LicensePlan, SubscriptionStatus } from '../types/admin';

export function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-5 border-b border-white/10">
      <div className="min-w-0">
        <h2 className="text-xl sm:text-2xl font-semibold text-white tracking-tight text-balance">
          {title}
        </h2>
        <p className="mt-1 text-sm text-slate-400 max-w-2xl leading-relaxed">{description}</p>
      </div>
      {action && <div className="shrink-0 flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

export function MetricTile({
  label,
  value,
  detail,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  detail: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger';
}) {
  const toneClass =
    tone === 'success'
      ? 'text-emerald-400'
      : tone === 'warning'
        ? 'text-amber-400'
        : tone === 'danger'
          ? 'text-rose-400'
          : 'text-white';

  return (
    <div className="rounded-xl border border-white/10 bg-[#0c121e] p-4 sm:p-5">
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className={`mt-2 text-2xl font-semibold tabular-nums tracking-tight ${toneClass}`}>
        {value}
      </div>
      <div className="mt-1.5 text-xs text-slate-500">{detail}</div>
    </div>
  );
}

export function PanelBlock({
  title,
  subtitle,
  children,
  right,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-white/10 bg-[#0c121e] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5 border-b border-white/10">
        <div>
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        {right && <div className="shrink-0">{right}</div>}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-sm font-medium text-slate-100">{label}</div>
        {description && <div className="text-xs text-slate-400 mt-0.5 leading-snug">{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
          checked
            ? 'bg-amber-500 border-amber-400'
            : 'bg-slate-800 border-white/15'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export function StatusText({
  tone,
  label,
}: {
  tone: 'active' | 'warning' | 'danger' | 'muted';
  label: string;
}) {
  const cls =
    tone === 'active'
      ? 'text-emerald-400'
      : tone === 'warning'
        ? 'text-amber-400'
        : tone === 'danger'
          ? 'text-rose-400'
          : 'text-slate-400';
  return <span className={`text-xs font-medium whitespace-nowrap ${cls}`}>{label}</span>;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRemainingDays(
  expiresAt: string | null | undefined,
  plan: LicensePlan,
  subStatus?: SubscriptionStatus,
): { label: string; tone: 'active' | 'warning' | 'danger' | 'muted' } {
  if (plan === 'permanent' || plan === 'lifetime' || subStatus === 'permanent') {
    return { label: 'Permanent', tone: 'active' };
  }
  if (subStatus === 'inactive') {
    return { label: 'Inactive', tone: 'muted' };
  }
  if (!expiresAt) {
    return { label: 'Pending start', tone: 'warning' };
  }
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (Number.isNaN(diffMs)) {
    return { label: 'Unknown', tone: 'muted' };
  }
  if (diffMs <= 0) {
    const expiredDays = Math.floor(Math.abs(diffMs) / 86400000);
    return {
      label: expiredDays === 0 ? 'Expired today' : `Expired ${expiredDays}d ago`,
      tone: 'danger',
    };
  }
  if (diffMs < 86400000) {
    const hoursLeft = Math.max(1, Math.ceil(diffMs / 3600000));
    return { label: `${hoursLeft}h left`, tone: 'warning' };
  }
  const daysLeft = Math.ceil(diffMs / 86400000);
  return {
    label: `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`,
    tone: daysLeft <= 3 ? 'warning' : 'active',
  };
}
