import { useState } from 'react';
import { Check, Copy, Gift, Share2, Trophy, Users } from 'lucide-react';
import { formatCurrency, formatMatchDateTime } from '../lib/api';
import type { LeaderboardPlayer, PublicSettings, ReferralFriend, UserProfile } from '../types';

interface ReferViewProps {
  user: UserProfile | null;
  referrals: ReferralFriend[];
  settings: PublicSettings;
  onRequireAuth: () => void;
}

export function ReferView({
  user,
  referrals,
  settings,
  onRequireAuth,
}: ReferViewProps) {
  const [copied, setCopied] = useState(false);

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#12151B] px-6 py-16 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
          <Gift className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 font-display text-2xl font-bold text-zinc-100">
          Refer Friends &amp; Earn {formatCurrency(settings.referralBonus)} Each
        </h2>
        <p className="mt-1.5 max-w-md text-sm text-zinc-400">
          Sign in or register to unlock your unique referral code. When a referred friend joins their first paid match, {formatCurrency(settings.referralBonus)} is credited directly to your Winning Balance.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="mt-5 min-h-[44px] rounded-xl bg-orange-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-orange-500"
        >
          Sign In / Register
        </button>
      </div>
    );
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(user!.referralCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }

  const shareText = `Join Booyah Arena Free Fire Esports Tournaments! Sign up using my referral code ${user.referralCode} and compete in daily custom rooms for real UPI cash prizes. ${window.location.origin}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/10 bg-[#12151B] p-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2 max-w-xl">
            <p className="text-xs font-semibold text-amber-400">REFER &amp; EARN PROGRAM</p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-white text-balance">
              Earn {formatCurrency(settings.referralBonus)} Per Active Player
            </h1>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Share your unique referral code with your squad. Once your friend registers with your code and joins their first paid tournament, {formatCurrency(settings.referralBonus)} is automatically credited to your Winning Balance.
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#08090B] p-5 min-w-[260px]">
            <div className="text-xs text-zinc-400">Your Unique Referral Code</div>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="font-mono text-2xl font-bold tracking-wider text-orange-400">
                {user.referralCode}
              </span>
              <button
                type="button"
                onClick={copyCode}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#12151B] px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:border-orange-500/40"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <a
              href={whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              <span>Share on WhatsApp</span>
            </a>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-[#12151B] p-5">
          <div className="text-xs font-medium text-zinc-400">Referred Friends</div>
          <div className="mt-1.5 font-mono text-3xl font-bold tabular-nums text-zinc-100">
            {referrals.length}
          </div>
        </div>
        <div className="rounded-2xl border border-amber-500/25 bg-[#12151B] p-5">
          <div className="text-xs font-medium text-amber-400">Total Referral Earnings</div>
          <div className="mt-1.5 font-mono text-3xl font-bold tabular-nums text-amber-400">
            {formatCurrency(user.referralEarnings)}
          </div>
        </div>
      </div>

      <section className="rounded-2xl border border-white/10 bg-[#12151B] p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <Users className="h-5 w-5 text-zinc-400" aria-hidden="true" />
          <h2 className="font-display text-2xl font-bold text-zinc-100">
            Your Invited Players
          </h2>
        </div>

        {referrals.length === 0 ? (
          <p className="mt-4 text-sm text-zinc-400">
            No friends have signed up with your code yet. Share your code on WhatsApp to start earning.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-white/8">
            {referrals.map((friend) => (
              <div
                key={friend.id}
                className="flex items-center justify-between gap-4 py-3.5"
              >
                <div>
                  <div className="text-sm font-semibold text-zinc-100">{friend.ign}</div>
                  <div className="text-xs text-zinc-500">
                    Joined {formatMatchDateTime(friend.joinedAt)}
                  </div>
                </div>
                <span
                  className={`text-xs font-semibold ${
                    friend.bonusCredited ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {friend.bonusCredited ? 'Bonus Credited' : 'Pending Paid Match'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

interface LeaderboardViewProps {
  players: LeaderboardPlayer[];
  loading: boolean;
}

export function LeaderboardView({ players, loading }: LeaderboardViewProps) {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/10 bg-[#12151B] p-6">
        <p className="text-xs font-semibold text-amber-400">OFFICIAL RANKINGS</p>
        <h1 className="mt-1 font-display text-3xl sm:text-4xl font-bold text-white">
          Top Arena Players
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Live rankings calculated strictly from verified tournament winnings and confirmed kills.
        </p>
      </section>

      {loading ? (
        <div className="h-64 animate-pulse rounded-2xl border border-white/10 bg-[#12151B]" />
      ) : players.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#12151B] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Trophy className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-display text-2xl font-bold text-zinc-100">
            Leaderboard Is Clean
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-zinc-400">
            Registered players will appear here automatically as accounts are created and tournament winnings are distributed.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#12151B]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 bg-[#0B0D11] text-xs font-semibold text-zinc-400">
                  <th className="px-4 py-3.5">Rank</th>
                  <th className="px-4 py-3.5">Player IGN</th>
                  <th className="px-4 py-3.5">FF UID</th>
                  <th className="px-4 py-3.5 text-right">Wins</th>
                  <th className="px-4 py-3.5 text-right">Kills</th>
                  <th className="px-4 py-3.5 text-right">Total Winnings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8 text-sm">
                {players.map((p) => (
                  <tr key={p.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3.5 font-mono font-bold tabular-nums">
                      <span
                        className={
                          p.rank === 1
                            ? 'text-amber-400'
                            : p.rank === 2
                            ? 'text-zinc-200'
                            : p.rank === 3
                            ? 'text-orange-400'
                            : 'text-zinc-500'
                        }
                      >
                        #{p.rank}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-zinc-100">{p.ign}</td>
                    <td className="px-4 py-3.5 font-mono text-xs text-zinc-400">{p.ffUid}</td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-zinc-200">
                      {p.totalWins}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-zinc-200">
                      {p.totalKills}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-bold tabular-nums text-amber-400">
                      {formatCurrency(p.totalWinningsEarned)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
