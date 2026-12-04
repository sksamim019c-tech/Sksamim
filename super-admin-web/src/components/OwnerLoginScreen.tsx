import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import {
  claimFirstRunOwnerAccess,
  getAuthEnvironmentInfo,
  probeBackendAuthStatus,
  signInOwner,
  type AdminSession,
} from '../services/authService';

interface OwnerLoginScreenProps {
  onAuthenticated: (session: AdminSession) => void;
}

export const OwnerLoginScreen: React.FC<OwnerLoginScreenProps> = ({ onAuthenticated }) => {
  const initialEnv = getAuthEnvironmentInfo();
  const [isRemoteBackend, setIsRemoteBackend] = useState(initialEnv.isRemoteBackendConfigured);
  const [totpRequired, setTotpRequired] = useState(false);
  const [ownerName, setOwnerName] = useState(initialEnv.ownerName);
  const [needsClaim, setNeedsClaim] = useState(
    !initialEnv.isRemoteBackendConfigured && !initialEnv.hasClaimedLocalOwner,
  );

  const [email, setEmail] = useState(initialEnv.expectedOwnerEmail);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void probeBackendAuthStatus().then((status) => {
      if (!active) return;
      setIsRemoteBackend(status.isRemoteBackendConfigured);
      setTotpRequired(status.totpRequired);
      setOwnerName(status.ownerName);
      setEmail(status.expectedOwnerEmail);
      setNeedsClaim(!status.claimed);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const session = needsClaim
        ? await claimFirstRunOwnerAccess(email, passcode, confirmPasscode)
        : await signInOwner(email, passcode, totpCode);
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#060911] text-slate-100 flex flex-col justify-between px-4 py-8 sm:px-6">
      <div className="w-full max-w-md mx-auto flex items-center justify-between text-xs text-slate-400">
        <span className="font-display font-semibold tracking-tight text-slate-200">DARK MASK AI</span>
        <span>Private Owner Console</span>
      </div>

      <main className="w-full max-w-md mx-auto my-auto py-8">
        <div className="rounded-xl border border-white/10 bg-[#0c121e] p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-5">
            <div className="h-10 w-10 rounded-lg border border-amber-500/30 bg-amber-500/10 flex items-center justify-center text-amber-400 shrink-0">
              {needsClaim ? <KeyRound size={18} /> : <Lock size={18} />}
            </div>
            <div>
              <h1 className="text-xl font-semibold text-white tracking-tight">
                {needsClaim ? 'Claim Owner Access' : 'Super Admin Sign In'}
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Restricted exclusively to {ownerName}
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-300 leading-relaxed mb-6">
            {needsClaim
              ? isRemoteBackend
                ? 'Database ready. Create your private Super Admin passcode once to claim owner access.'
                : 'No remote backend URL is connected yet. Set a private owner passcode to unlock the local Super Admin sandbox before deploying your cloud server.'
              : 'Authenticate with your verified owner account to manage licenses, device locks, remote themes, maintenance mode, and APK builds.'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="owner-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                Owner Email
              </label>
              <input
                id="owner-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={initialEnv.expectedOwnerEmail}
                className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label htmlFor="owner-passcode" className="block text-xs font-medium text-slate-300 mb-1.5">
                {needsClaim ? 'Create Owner Passcode (min. 8 characters)' : 'Owner Passcode'}
              </label>
              <div className="relative">
                <input
                  id="owner-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  required
                  minLength={needsClaim ? 8 : 1}
                  autoComplete={needsClaim ? 'new-password' : 'current-password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter private passcode"
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] pl-3.5 pr-11 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  {showPasscode ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {needsClaim && (
              <div>
                <label htmlFor="owner-passcode-confirm" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Confirm Owner Passcode
                </label>
                <input
                  id="owner-passcode-confirm"
                  type={showPasscode ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Re-enter passcode"
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>
            )}

            {!needsClaim && isRemoteBackend && totpRequired && (
              <div>
                <label htmlFor="owner-totp" className="block text-xs font-medium text-slate-300 mb-1.5">
                  2FA Authenticator Code
                </label>
                <input
                  id="owner-totp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="6-digit verification code"
                  className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#060911] px-3.5 py-2.5 text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm px-4 py-2.5 transition-colors cursor-pointer"
            >
              {busy
                ? 'Verifying...'
                : needsClaim
                  ? 'Save Passcode & Open Console'
                  : 'Sign In to Super Admin'}
            </button>
          </form>

          <div className="mt-6 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-amber-400" />
              {isRemoteBackend ? 'SQLite Cloud API Auth Active' : 'Standalone Sandbox Mode'}
            </span>
            {!isRemoteBackend && !needsClaim && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNeedsClaim(true);
                }}
                className="text-slate-400 hover:text-slate-200 underline cursor-pointer"
              >
                First-time setup
              </button>
            )}
          </div>
        </div>
      </main>

      <footer className="w-full max-w-md mx-auto text-center text-xs text-slate-500">
        DARK MASK AI Control Architecture · SK Sefa Official
      </footer>
    </div>
  );
};
