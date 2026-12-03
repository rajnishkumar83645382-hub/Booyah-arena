import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Bell, BellOff, BellRing, CheckCircle2, ScrollText, ShieldAlert, Swords, X } from 'lucide-react';
import { formatCurrency, HERO_ARENA_BANNER } from '../lib/api';
import type { BrowserNotificationPermission } from '../lib/notifications';
import { joinMatchTransaction } from '../lib/store';
import type { MatchItem, MatchMode, MatchStatus, PublicSettings, UserProfile } from '../types';
import { MatchCard } from './MatchCard';
import { WhatsAppBannerCard } from './WhatsAppSupport';

interface MatchesViewProps {
  matches: MatchItem[];
  loading: boolean;
  user: UserProfile | null;
  settings: PublicSettings;
  notificationPermission: BrowserNotificationPermission;
  onRequestNotifications: () => void;
  onRequireAuth: () => void;
  onGoToWallet: () => void;
}

const MODE_TABS: Array<'All' | MatchMode> = ['All', 'Solo', 'Duo', 'Squad', 'Clash Squad'];
const STATUS_TABS: MatchStatus[] = ['Upcoming', 'Live', 'Completed'];

export function MatchesView({
  matches,
  loading,
  user,
  settings,
  notificationPermission,
  onRequestNotifications,
  onRequireAuth,
  onGoToWallet,
}: MatchesViewProps) {
  const [selectedMode, setSelectedMode] = useState<'All' | MatchMode>('All');
  const [selectedStatus, setSelectedStatus] = useState<MatchStatus>('Upcoming');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [rulesMatch, setRulesMatch] = useState<MatchItem | null>(null);
  const [joinMatch, setJoinMatch] = useState<MatchItem | null>(null);
  const [joinUid, setJoinUid] = useState('');
  const [joinIgn, setJoinIgn] = useState('');
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [joinSuccess, setJoinSuccess] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (selectedMode !== 'All' && m.mode !== selectedMode) return false;
      if (m.status !== selectedStatus) return false;
      return true;
    });
  }, [matches, selectedMode, selectedStatus]);

  const statusCounts = useMemo(() => {
    const counts: Record<MatchStatus, number> = { Upcoming: 0, Live: 0, Completed: 0 };
    for (const m of matches) {
      if (selectedMode === 'All' || m.mode === selectedMode) {
        counts[m.status] = (counts[m.status] || 0) + 1;
      }
    }
    return counts;
  }, [matches, selectedMode]);

  function openJoinModal(match: MatchItem) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setJoinError('');
    setJoinSuccess('');
    setJoinUid(user.ffUid);
    setJoinIgn(user.ign);
    setJoinMatch(match);
  }

  async function confirmJoin(e: React.FormEvent) {
    e.preventDefault();
    if (!joinMatch || !user) return;
    setJoinError('');
    setJoinLoading(true);
    try {
      const slotNumber = await joinMatchTransaction(user.uid, joinMatch.id, {
        ffUid: joinUid.trim(),
        ign: joinIgn.trim(),
      });
      setJoinSuccess(`Slot #${slotNumber} locked for ${joinMatch.title}!`);
      setTimeout(() => {
        setJoinMatch(null);
        setJoinSuccess('');
      }, 1100);
    } catch (err: unknown) {
      setJoinError(err instanceof Error ? err.message : 'Unable to join match.');
    } finally {
      setJoinLoading(false);
    }
  }

  const totalBalance = user ? user.depositBalance + user.winningBalance : 0;

  return (
    <div className="space-y-6">
      {/* Arena Hero Focal Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#12151B]">
        <div className="relative h-56 sm:h-64 w-full">
          <img
            src={HERO_ARENA_BANNER}
            alt="Booyah Arena Competitive Stage"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div
            className="absolute inset-0 bg-gradient-to-r from-[#08090B] via-[#08090B]/80 to-transparent"
            aria-hidden="true"
          />
          <div className="absolute inset-0 flex flex-col justify-center px-6 sm:px-8 max-w-2xl">
            <p className="text-xs font-semibold tracking-wider text-amber-400">
              FREE FIRE ESPORTS ARENA
            </p>
            <h1 className="mt-1.5 font-display text-3xl sm:text-5xl font-bold leading-[1.05] text-white text-balance">
              Compete in Custom Rooms. Win Real UPI Cash.
            </h1>
            <p className="mt-2 text-sm text-zinc-300 max-w-lg">
              Solo, Duo, Squad &amp; Clash Squad lobbies with live Firestore slot sync, automated prize payouts, and instant withdrawals.
            </p>
            <div className="mt-4 flex items-center gap-3">
              {!user ? (
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="min-h-[44px] rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-500 whitespace-nowrap"
                >
                  Sign In to Join Matches
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onGoToWallet}
                  className="min-h-[44px] rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-500 whitespace-nowrap tabular-nums"
                >
                  Wallet Balance: {formatCurrency(totalBalance)}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Filter Controls */}
      <section aria-label="Tournament filters" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-white/10 bg-[#12151B] p-1">
            {MODE_TABS.map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setSelectedMode(mode)}
                className={`min-h-[40px] rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selectedMode === mode
                    ? 'bg-orange-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#12151B] p-1">
              {STATUS_TABS.map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setSelectedStatus(status)}
                  className={`min-h-[40px] rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    selectedStatus === status
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {status} ({statusCounts[status]})
                </button>
              ))}
            </div>

            {notificationPermission !== 'unsupported' && (
              <button
                type="button"
                onClick={onRequestNotifications}
                title="Receive browser alerts when Room ID/Password is published or a joined match is starting soon"
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  notificationPermission === 'granted'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : notificationPermission === 'denied'
                    ? 'border-red-500/25 bg-red-500/10 text-red-300'
                    : 'border-white/10 bg-[#12151B] text-zinc-200 hover:border-orange-500/40'
                }`}
              >
                {notificationPermission === 'granted' ? (
                  <>
                    <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Alerts On</span>
                  </>
                ) : notificationPermission === 'denied' ? (
                  <>
                    <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Alerts Blocked</span>
                  </>
                ) : (
                  <>
                    <Bell className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    <span>Enable Alerts</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Matches Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-96 animate-pulse rounded-2xl border border-white/8 bg-[#12151B]"
            />
          ))}
        </div>
      ) : filteredMatches.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#12151B] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/5 text-zinc-400">
            <Swords className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-display text-2xl font-bold text-zinc-100">
            No {selectedStatus} {selectedMode === 'All' ? '' : `${selectedMode} `}Matches Yet
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-zinc-400">
            Tournaments published by the Admin appear here in real time across all players&apos; devices.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {filteredMatches.map((match) => (
            <MatchCard
              key={match.id}
              match={match}
              nowMs={nowMs}
              onOpenRules={setRulesMatch}
              onJoinClick={openJoinModal}
            />
          ))}
        </div>
      )}

      <WhatsAppBannerCard whatsappLink={settings.whatsappLink} />

      {/* Match Rules Modal */}
      {rulesMatch && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rules-modal-title"
        >
          <div className="w-full max-w-lg rounded-t-3xl border border-white/10 bg-[#12151B] p-6 shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/8">
              <div className="flex items-center gap-2.5">
                <ScrollText className="h-5 w-5 text-amber-400" aria-hidden="true" />
                <h2 id="rules-modal-title" className="font-display text-2xl font-bold text-zinc-100">
                  Match Rules
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setRulesMatch(null)}
                aria-label="Close rules"
                className="flex h-11 w-11 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div className="text-xs font-medium text-zinc-400">
                {rulesMatch.title} · {rulesMatch.mapName} · {rulesMatch.mode}
              </div>
              <div className="max-h-72 overflow-y-auto rounded-xl border border-white/8 bg-[#08090B] p-4 text-sm leading-relaxed text-zinc-200 whitespace-pre-line">
                {rulesMatch.rules}
              </div>
            </div>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setRulesMatch(null)}
                className="min-h-[44px] rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-500"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Join Match Confirmation Modal */}
      {joinMatch && user && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="join-modal-title"
        >
          <div className="w-full max-w-md rounded-t-3xl border border-white/10 bg-[#12151B] p-6 shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/8">
              <div>
                <h2 id="join-modal-title" className="font-display text-2xl font-bold text-zinc-100">
                  Confirm Match Entry
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {joinMatch.title} · {joinMatch.mapName} ({joinMatch.mode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJoinMatch(null)}
                aria-label="Close join dialog"
                className="flex h-11 w-11 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={confirmJoin} className="mt-4 space-y-4">
              <div className="rounded-xl border border-white/8 bg-[#08090B] p-3.5 space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Entry Fee</span>
                  <span className="font-mono font-bold tabular-nums text-orange-400">
                    {joinMatch.entryFee === 0 ? 'Free' : formatCurrency(joinMatch.entryFee)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Your Wallet Balance</span>
                  <span className="font-mono font-bold tabular-nums text-zinc-100">
                    {formatCurrency(totalBalance)}
                  </span>
                </div>
              </div>

              {totalBalance < joinMatch.entryFee && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                  <div className="space-y-1.5">
                    <p>
                      Insufficient balance. You need {formatCurrency(joinMatch.entryFee - totalBalance)} more to join this match.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setJoinMatch(null);
                        onGoToWallet();
                      }}
                      className="font-semibold text-amber-400 underline hover:text-amber-300"
                    >
                      Add Money via UPI QR
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Confirm Free Fire UID
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={joinUid}
                  onChange={(e) => setJoinUid(e.target.value.replace(/\D/g, ''))}
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Confirm In-Game Name (IGN)
                </label>
                <input
                  type="text"
                  required
                  value={joinIgn}
                  onChange={(e) => setJoinIgn(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
                />
              </div>

              {joinError && (
                <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{joinError}</span>
                </div>
              )}

              {joinSuccess && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{joinSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={joinLoading || totalBalance < joinMatch.entryFee}
                className="w-full min-h-[48px] rounded-xl bg-orange-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
              >
                {joinLoading
                  ? 'Locking Slot...'
                  : joinMatch.entryFee === 0
                  ? 'Lock Free Slot'
                  : `Pay ${formatCurrency(joinMatch.entryFee)} & Lock Slot`}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
