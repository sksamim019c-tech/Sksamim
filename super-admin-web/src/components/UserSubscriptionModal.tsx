import React, { useMemo, useState } from 'react';
import { Calendar, Clock, History, Infinity as InfinityIcon, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { formatPlanLabel, isPermanentPlan } from '../data/initialAdminState';
import { mutateUserSubscriptionApi, type SubscriptionMutationPayload } from '../services/adminApi';
import type { AdminDashboardState, AppUserRecord, LicensePlan } from '../types/admin';
import { StatusText, formatDateTime, formatRemainingDays } from './DashboardUi';

interface UserSubscriptionModalProps {
  user: AppUserRecord;
  state: AdminDashboardState;
  onReplaceState: (next: AdminDashboardState, banner?: string) => void;
  onClose: () => void;
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  const base = iso ? new Date(iso) : new Date(Date.now() + 30 * 24 * 3600 * 1000);
  if (Number.isNaN(base.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}T${pad(base.getHours())}:${pad(base.getMinutes())}`;
}

export const UserSubscriptionModal: React.FC<UserSubscriptionModalProps> = ({
  user,
  state,
  onReplaceState,
  onClose,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<LicensePlan>(user.plan || '30d');
  const [customDaysInput, setCustomDaysInput] = useState<string>(
    String(user.customDays && user.customDays > 0 ? user.customDays : 45),
  );
  const [adjustDaysInput, setAdjustDaysInput] = useState<string>('7');
  const [manualExpiryInput, setManualExpiryInput] = useState<string>(
    toDatetimeLocalValue(user.subscriptionExpiresAt),
  );
  const [noteInput, setNoteInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const userHistory = useMemo(
    () => (state.subscriptionHistory || []).filter((h) => h.userId === user.id),
    [state.subscriptionHistory, user.id],
  );

  const remaining = formatRemainingDays(user.subscriptionExpiresAt, user.plan, user.subscriptionStatus);

  const effectivePreviewExpiry = useMemo(() => {
    if (isPermanentPlan(selectedPlan)) return 'Never (Permanent)';
    const presetDays: Record<string, number> = { '1d': 1, '3d': 3, '7d': 7, '15d': 15, '30d': 30 };
    const days =
      selectedPlan === 'custom'
        ? Math.max(1, Math.floor(Number(customDaysInput) || 1))
        : presetDays[selectedPlan] || 30;
    const expiry = new Date(Date.now() + days * 24 * 3600 * 1000);
    return formatDateTime(expiry.toISOString());
  }, [selectedPlan, customDaysInput]);

  const runMutation = async (payload: SubscriptionMutationPayload, okMessage: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const nextState = await mutateUserSubscriptionApi(
        user.id,
        {
          ...payload,
          note: noteInput.trim() || payload.note,
        },
        state,
      );
      onReplaceState(nextState, okMessage);
      setFeedback({ tone: 'ok', text: okMessage });
      const refreshedUser = nextState.users.find((u) => u.id === user.id);
      if (refreshedUser?.subscriptionExpiresAt) {
        setManualExpiryInput(toDatetimeLocalValue(refreshedUser.subscriptionExpiresAt));
      }
      setNoteInput('');
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Subscription update failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAssignSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPermanentPlan(selectedPlan)) {
      void runMutation({ action: 'make_permanent', plan: 'permanent' }, `Assigned Permanent plan to ${user.displayName}`);
      return;
    }
    const presetDays: Record<string, number> = { '1d': 1, '3d': 3, '7d': 7, '15d': 15, '30d': 30 };
    const days =
      selectedPlan === 'custom'
        ? Math.floor(Number(customDaysInput))
        : presetDays[selectedPlan] || 30;
    if (!Number.isFinite(days) || days < 1) {
      setFeedback({ tone: 'err', text: 'Enter a valid custom duration (1 or more days).' });
      return;
    }
    void runMutation(
      { action: 'assign', plan: selectedPlan, days },
      `Assigned ${days}-day subscription to ${user.displayName}`,
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sub-modal-title"
    >
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-xl border border-white/15 bg-[#080d17] text-slate-100 shadow-2xl overflow-hidden">
        {/* Sticky Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6 border-b border-white/10 bg-[#0c121e]">
          <div className="min-w-0">
            <h3 id="sub-modal-title" className="text-base sm:text-lg font-semibold text-white truncate">
              Subscription Control · {user.displayName}
            </h3>
            <p className="text-xs text-slate-400 truncate mt-0.5">
              ID: <span className="font-mono text-slate-300">{user.id}</span> ·{' '}
              {user.email || user.contact || 'No email'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close subscription modal"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:text-white hover:border-white/30 cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* User Overview Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-white/10 bg-[#0c121e] p-4 text-xs">
            <div>
              <div className="text-slate-400">Account Status</div>
              <div className="mt-1">
                <StatusText
                  tone={user.status === 'active' ? 'active' : user.status === 'blocked' ? 'danger' : 'muted'}
                  label={user.status.toUpperCase()}
                />
              </div>
            </div>
            <div>
              <div className="text-slate-400">Subscription</div>
              <div className="mt-1">
                <StatusText
                  tone={
                    user.subscriptionStatus === 'permanent' || user.subscriptionStatus === 'active'
                      ? 'active'
                      : user.subscriptionStatus === 'expired'
                        ? 'danger'
                        : 'muted'
                  }
                  label={(user.subscriptionStatus || 'active').toUpperCase()}
                />
              </div>
            </div>
            <div>
              <div className="text-slate-400">Current Plan</div>
              <div className="mt-1 font-medium text-white">
                {formatPlanLabel(user.plan, user.customDays)}
              </div>
            </div>
            <div>
              <div className="text-slate-400">Remaining Time</div>
              <div className="mt-1">
                <StatusText tone={remaining.tone} label={remaining.label} />
              </div>
            </div>
            <div className="col-span-2">
              <div className="text-slate-400">Start Date · Expiry Date</div>
              <div className="mt-1 text-slate-200 tabular-nums">
                {formatDateTime(user.subscriptionStartAt || user.joinedAt)} →{' '}
                <strong className="text-amber-300">
                  {isPermanentPlan(user.plan) ? 'Permanent (No Expiry)' : formatDateTime(user.subscriptionExpiresAt)}
                </strong>
              </div>
            </div>
            <div className="col-span-2">
              <div className="text-slate-400">License Key · Last Active</div>
              <div className="mt-1 text-slate-200 truncate">
                <code className="font-mono text-amber-300">{user.licenseKey || 'None'}</code> ·{' '}
                <span className="tabular-nums">{formatDateTime(user.lastActiveAt)}</span>
              </div>
            </div>
          </div>

          {feedback && (
            <div
              role="status"
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                feedback.tone === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Section 1: Assign Any Preset or Custom Duration */}
          <form
            onSubmit={handleAssignSubmit}
            className="rounded-xl border border-white/10 bg-[#0c121e] p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-white">Assign Plan or Custom Days</h4>
              <span className="text-xs text-slate-400 tabular-nums">
                Calculated Expiry: <strong className="text-amber-300">{effectivePreviewExpiry}</strong>
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {(
                [
                  { id: '1d', label: '1 Day' },
                  { id: '3d', label: '3 Days' },
                  { id: '15d', label: '15 Days' },
                  { id: '30d', label: '30 Days' },
                  { id: 'permanent', label: 'Permanent' },
                  { id: 'custom', label: 'Custom Days' },
                ] as { id: LicensePlan; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedPlan(opt.id)}
                  className={`min-h-[40px] rounded-lg border px-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    selectedPlan === opt.id
                      ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
                      : 'border-white/10 bg-[#060911] text-slate-300 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              {selectedPlan === 'custom' && (
                <div>
                  <label htmlFor="sub-custom-days" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Enter Any Number of Days
                  </label>
                  <input
                    id="sub-custom-days"
                    type="number"
                    min={1}
                    max={36500}
                    required
                    value={customDaysInput}
                    onChange={(e) => setCustomDaysInput(e.target.value)}
                    placeholder="e.g. 2, 5, 7, 45, 90, 180, 365"
                    className="w-full min-h-[44px] rounded-lg border border-amber-400/50 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
              )}

              <div className={selectedPlan === 'custom' ? '' : 'sm:col-span-2'}>
                <label htmlFor="sub-note" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Admin Note (Saved to History)
                </label>
                <input
                  id="sub-note"
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Optional payment ref or reason"
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm px-4 cursor-pointer"
              >
                <Plus size={15} />
                Assign Subscription
              </button>
            </div>
          </form>

          {/* Section 2: Extend, Reduce, Renew, Activate/Deactivate, Manual Expiry */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-white/10 bg-[#0c121e] p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Clock size={15} className="text-amber-400" />
                Extend or Reduce Duration
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={36500}
                  aria-label="Number of days to extend or reduce"
                  value={adjustDaysInput}
                  onChange={(e) => setAdjustDaysInput(e.target.value)}
                  className="w-24 min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const days = Math.floor(Number(adjustDaysInput));
                    if (!Number.isFinite(days) || days < 1) {
                      setFeedback({ tone: 'err', text: 'Enter at least 1 day.' });
                      return;
                    }
                    void runMutation({ action: 'extend', days }, `Extended subscription by ${days} day(s)`);
                  }}
                  className="flex-1 min-h-[44px] rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-200 px-3 cursor-pointer"
                >
                  + Extend Days
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const days = Math.floor(Number(adjustDaysInput));
                    if (!Number.isFinite(days) || days < 1) {
                      setFeedback({ tone: 'err', text: 'Enter at least 1 day.' });
                      return;
                    }
                    void runMutation({ action: 'reduce', days }, `Reduced subscription by ${days} day(s)`);
                  }}
                  className="flex-1 min-h-[44px] rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 px-3 cursor-pointer"
                >
                  - Reduce Days
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[2, 5, 10, 45, 90, 365].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAdjustDaysInput(String(preset))}
                    className="px-2.5 py-1 rounded border border-white/10 bg-[#060911] text-[11px] font-mono text-slate-300 hover:border-amber-400/50 cursor-pointer"
                  >
                    {preset}d
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0c121e] p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Calendar size={15} className="text-amber-400" />
                Manual Expiry Date & Controls
              </div>
              <div className="flex gap-2">
                <input
                  type="datetime-local"
                  aria-label="Manual expiry date and time"
                  value={manualExpiryInput}
                  onChange={(e) => setManualExpiryInput(e.target.value)}
                  className="flex-1 min-w-0 min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-2.5 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  disabled={busy || !manualExpiryInput}
                  onClick={() =>
                    void runMutation(
                      { action: 'set_expiry', expiresAt: new Date(manualExpiryInput).toISOString() },
                      'Updated subscription expiry date manually',
                    )
                  }
                  className="min-h-[44px] px-3 rounded-lg border border-amber-400/50 text-xs font-semibold text-amber-200 hover:bg-amber-500/15 cursor-pointer whitespace-nowrap"
                >
                  Save Date
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runMutation(
                      { action: 'renew', plan: user.plan === 'custom' ? 'custom' : user.plan, days: user.customDays },
                      `Renewed ${user.displayName}'s subscription`,
                    )
                  }
                  className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 hover:border-amber-400/50 text-xs text-slate-200 cursor-pointer"
                >
                  <RefreshCw size={13} />
                  Renew Plan
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runMutation({ action: 'make_permanent', plan: 'permanent' }, 'Granted Permanent access')
                  }
                  className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 hover:border-amber-400/50 text-xs text-slate-200 cursor-pointer"
                >
                  <InfinityIcon size={13} />
                  Make Permanent
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runMutation({ action: 'activate' }, 'Activated subscription')}
                  className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/35 text-xs text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                >
                  <ShieldCheck size={13} />
                  Activate Sub
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runMutation({ action: 'deactivate' }, 'Deactivated subscription')}
                  className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/35 text-xs text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                >
                  Cancel / Pause
                </button>
              </div>
            </div>
          </div>

          {/* Section 3: Subscription History */}
          <div className="rounded-xl border border-white/10 bg-[#0c121e] p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <History size={15} className="text-amber-400" />
              Subscription History ({userHistory.length})
            </div>
            {userHistory.length === 0 ? (
              <p className="text-xs text-slate-400">No subscription changes logged for this user yet.</p>
            ) : (
              <div className="max-h-52 overflow-y-auto divide-y divide-white/10">
                {userHistory.map((h) => (
                  <div key={h.id} className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold uppercase text-amber-300">{h.action.replace('_', ' ')}</span>
                      <span className="text-slate-300 ml-2">{h.note || formatPlanLabel(h.plan, h.durationDays)}</span>
                      <div className="text-slate-500 mt-0.5">
                        Expiry: {h.newExpiresAt ? formatDateTime(h.newExpiresAt) : isPermanentPlan(h.plan) ? 'Permanent' : 'Cleared'} · By {h.actor}
                      </div>
                    </div>
                    <div className="font-mono text-slate-400 tabular-nums shrink-0">
                      {formatDateTime(h.timestamp)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
