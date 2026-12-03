import { useState } from 'react';
import { LogIn, Shield, UserPlus, X } from 'lucide-react';
import { loginSimplePlayer, registerSimplePlayer } from '../lib/store';

interface AuthModalProps {
  onSuccess: (playerUid: string) => void;
  onClose: () => void;
  onOpenAdminLogin: () => void;
}

export function AuthModal({
  onSuccess,
  onClose,
  onOpenAdminLogin,
}: AuthModalProps) {
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [nameOrIgn, setNameOrIgn] = useState('');
  const [ffUid, setFfUid] = useState('');
  const [contact, setContact] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  function switchMode(next: 'signup' | 'login') {
    setMode(next);
    setError('');
  }

  function extractErrorMessage(err: unknown, fallback: string): string {
    if (err instanceof Error) {
      try {
        const parsed = JSON.parse(err.message);
        if (parsed && typeof parsed.error === 'string') {
          return parsed.error;
        }
      } catch {
        return err.message;
      }
      return err.message;
    }
    return fallback;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const trimmedName = nameOrIgn.trim();
    const trimmedUid = ffUid.trim();
    const trimmedContact = contact.trim();

    if (mode === 'signup' && (trimmedName.length < 2 || trimmedName.length > 60)) {
      setError('Enter your Full Name / In-Game Name (2 to 60 characters).');
      return;
    }
    if (!/^\d{5,15}$/.test(trimmedUid)) {
      setError('Enter a valid Free Fire UID (5 to 15 digits).');
      return;
    }
    if (!trimmedContact) {
      setError('Enter your Mobile Number or Email address.');
      return;
    }

    setLoading(true);
    try {
      const uid =
        mode === 'signup'
          ? await registerSimplePlayer({
              nameOrIgn: trimmedName,
              ffUid: trimmedUid,
              contact: trimmedContact,
              referralCode,
            })
          : await loginSimplePlayer({
              ffUid: trimmedUid,
              contact: trimmedContact,
            });
      onSuccess(uid);
      onClose();
    } catch (err: unknown) {
      setError(
        extractErrorMessage(
          err,
          mode === 'signup'
            ? 'Unable to create account. Please try again.'
            : 'Unable to log in. Please check your details.'
        )
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-t-3xl border border-white/10 bg-[#12151B] p-6 shadow-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/8">
          <div>
            <h2 id="auth-modal-title" className="font-display text-2xl font-bold text-zinc-100">
              {mode === 'signup' ? 'Create Player Account' : 'Player Login'}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {mode === 'signup'
                ? 'Quick registration — enter the arena immediately without any OAuth popups.'
                : 'Log in with your Free Fire UID and registered Mobile Number or Email.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-white/8 bg-[#08090B] p-1">
          <button
            type="button"
            onClick={() => switchMode('signup')}
            className={`min-h-[42px] rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              mode === 'signup'
                ? 'bg-orange-600 text-white'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Sign Up
          </button>
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`min-h-[42px] rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              mode === 'login'
                ? 'bg-orange-600 text-white'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Login
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-500/35 bg-red-500/15 px-4 py-3 text-sm text-red-300"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Full Name / In-Game Name (IGN)
              </label>
              <input
                type="text"
                value={nameOrIgn}
                onChange={(e) => setNameOrIgn(e.target.value)}
                placeholder="e.g. Rahul Sharma or IND_RAIDER"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-orange-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Free Fire UID
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={ffUid}
              onChange={(e) => setFfUid(e.target.value.replace(/\D/g, ''))}
              placeholder="e.g. 2451098765"
              className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-orange-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Mobile Number (or Email)
            </label>
            <input
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="e.g. 9876543210 or player@gmail.com"
              className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-orange-500 focus:outline-none"
            />
          </div>

          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Referral Code (Optional)
              </label>
              <input
                type="text"
                value={referralCode}
                onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                placeholder="e.g. FF8821"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm uppercase text-zinc-100 placeholder:text-zinc-500 focus:border-orange-500 focus:outline-none"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-500 disabled:opacity-50"
          >
            {mode === 'signup' ? (
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            ) : (
              <LogIn className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {loading
                ? mode === 'signup'
                  ? 'Creating Account...'
                  : 'Logging In...'
                : mode === 'signup'
                ? 'Sign Up & Enter Arena'
                : 'Login & Enter Arena'}
            </span>
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-white/8 flex items-center justify-between text-xs text-zinc-400">
          <span>Tournament Organizer?</span>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenAdminLogin();
            }}
            className="inline-flex items-center gap-1.5 font-medium text-amber-400 hover:text-amber-300"
          >
            <Shield className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Admin Panel</span>
          </button>
        </div>
      </div>
    </div>
  );
}
