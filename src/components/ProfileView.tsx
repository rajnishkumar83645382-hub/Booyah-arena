import { useState } from 'react';
import { Bell, BellOff, BellRing, LogOut, Shield, UserCheck } from 'lucide-react';
import { formatCurrency } from '../lib/api';
import type { BrowserNotificationPermission } from '../lib/notifications';
import { updatePlayerProfile } from '../lib/store';
import type { PublicSettings, UserProfile } from '../types';
import { WhatsAppBannerCard } from './WhatsAppSupport';

interface ProfileViewProps {
  user: UserProfile | null;
  settings: PublicSettings;
  notificationPermission: BrowserNotificationPermission;
  onRequestNotifications: () => void;
  onRequireAuth: () => void;
  onSignOutPlayer: () => void;
  onOpenAdminLogin: () => void;
}

export function ProfileView({
  user,
  settings,
  notificationPermission,
  onRequestNotifications,
  onRequireAuth,
  onSignOutPlayer,
  onOpenAdminLogin,
}: ProfileViewProps) {
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [ffUid, setFfUid] = useState(user?.ffUid || '');
  const [ign, setIgn] = useState(user?.ign || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  function startEdit() {
    if (!user) return;
    setFullName(user.fullName);
    setFfUid(user.ffUid);
    setIgn(user.ign);
    setMsg(null);
    setEditing(true);
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setMsg(null);
    try {
      await updatePlayerProfile(user.uid, { fullName, ffUid, ign });
      setEditing(false);
      setMsg({ type: 'ok', text: 'Profile updated across cloud database.' });
    } catch (err: unknown) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update profile.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#12151B] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-orange-500/15 text-orange-400">
            <UserCheck className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-display text-2xl font-bold text-zinc-100">
            Player Profile
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-zinc-400">
            Register or sign in with your Name / IGN, Free Fire UID, and Mobile Number (or Email) to track your kills, wins, and wallet balances in real time.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onRequireAuth}
              className="min-h-[44px] rounded-xl bg-orange-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-orange-500"
            >
              Sign Up / Login
            </button>
            <button
              type="button"
              onClick={onOpenAdminLogin}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/10 bg-[#08090B] px-5 py-2.5 text-sm font-semibold text-amber-400 hover:border-amber-500/40"
            >
              <Shield className="h-4 w-4" aria-hidden="true" />
              <span>Admin Login</span>
            </button>
          </div>
        </div>
        <WhatsAppBannerCard whatsappLink={settings.whatsappLink} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/10 bg-[#12151B] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-semibold text-orange-400">VERIFIED PLAYER</div>
            <h1 className="mt-1 font-display text-3xl font-bold text-white">
              {user.ign}
            </h1>
            <p className="text-sm text-zinc-400">
              {user.fullName} · {user.email}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {!editing && (
              <button
                type="button"
                onClick={startEdit}
                className="min-h-[40px] rounded-xl border border-white/10 bg-[#08090B] px-4 py-2 text-xs font-semibold text-zinc-200 hover:border-orange-500/40"
              >
                Edit UID / IGN
              </button>
            )}
            <button
              type="button"
              onClick={onSignOutPlayer}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-white/8 bg-[#08090B] p-3.5">
            <div className="text-xs text-zinc-400">Deposit Balance</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-100">
              {formatCurrency(user.depositBalance)}
            </div>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#08090B] p-3.5">
            <div className="text-xs text-zinc-400">Winning Balance</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-400">
              {formatCurrency(user.winningBalance)}
            </div>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#08090B] p-3.5">
            <div className="text-xs text-zinc-400">Total Kills</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-100">
              {user.totalKills}
            </div>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#08090B] p-3.5">
            <div className="text-xs text-zinc-400">Total Wins</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-400">
              {user.totalWins}
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-xl border border-white/8 bg-[#08090B] p-4 text-sm">
          <div>
            <span className="text-xs text-zinc-400">Free Fire UID</span>
            <div className="font-mono font-bold text-zinc-100 mt-0.5">{user.ffUid}</div>
          </div>
          <div>
            <span className="text-xs text-zinc-400">Referral Code</span>
            <div className="font-mono font-bold text-orange-400 mt-0.5">{user.referralCode}</div>
          </div>
        </div>

        {msg && (
          <div
            className={`mt-4 rounded-xl border px-4 py-3 text-sm ${
              msg.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/30 bg-red-500/10 text-red-300'
            }`}
          >
            {msg.text}
          </div>
        )}

        {editing && (
          <form onSubmit={saveProfile} className="mt-5 space-y-4 border-t border-white/8 pt-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Free Fire UID
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={ffUid}
                  onChange={(e) => setFfUid(e.target.value.replace(/\D/g, ''))}
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  In-Game Name (IGN)
                </label>
                <input
                  type="text"
                  required
                  value={ign}
                  onChange={(e) => setIgn(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] rounded-xl bg-orange-600 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-500 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="min-h-[44px] rounded-xl border border-white/10 px-4 py-2 text-sm text-zinc-300 hover:bg-white/5"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="rounded-2xl border border-white/10 bg-[#12151B] p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              {notificationPermission === 'granted' ? (
                <BellRing className="h-5 w-5" aria-hidden="true" />
              ) : notificationPermission === 'denied' ? (
                <BellOff className="h-5 w-5 text-red-400" aria-hidden="true" />
              ) : (
                <Bell className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Browser Match &amp; Room Alerts
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Get instant browser notifications when Admin publishes Room ID &amp; Password or when your joined match is within 10 minutes of starting.
              </p>
            </div>
          </div>

          {notificationPermission === 'unsupported' ? (
            <span className="text-xs font-medium text-zinc-500 whitespace-nowrap shrink-0">
              Not supported in this browser
            </span>
          ) : (
            <button
              type="button"
              onClick={onRequestNotifications}
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                notificationPermission === 'granted'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : notificationPermission === 'denied'
                  ? 'border-red-500/25 bg-red-500/10 text-red-300'
                  : 'border-orange-500/40 bg-orange-600 text-white hover:bg-orange-500'
              }`}
            >
              {notificationPermission === 'granted' ? (
                <>
                  <BellRing className="h-4 w-4" aria-hidden="true" />
                  <span>Alerts Active</span>
                </>
              ) : notificationPermission === 'denied' ? (
                <>
                  <BellOff className="h-4 w-4" aria-hidden="true" />
                  <span>Alerts Blocked</span>
                </>
              ) : (
                <>
                  <Bell className="h-4 w-4" aria-hidden="true" />
                  <span>Enable Browser Alerts</span>
                </>
              )}
            </button>
          )}
        </div>
      </section>

      <WhatsAppBannerCard whatsappLink={settings.whatsappLink} />

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onOpenAdminLogin}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/8 bg-[#12151B] px-4 py-2 text-xs font-medium text-zinc-400 hover:text-amber-400"
        >
          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Admin Panel Access</span>
        </button>
      </div>
    </div>
  );
}
