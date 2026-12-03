import { useEffect, useState } from 'react';
import { Check, Copy, Lock, ScrollText, ShieldCheck, Unlock } from 'lucide-react';
import {
  formatCountdown,
  formatCurrency,
  formatMatchDateTime,
  MAP_BANNERS,
} from '../lib/api';
import { subscribeRoomVault } from '../lib/store';
import type { MatchItem } from '../types';

interface MatchCardProps {
  match: MatchItem;
  nowMs: number;
  onOpenRules: (match: MatchItem) => void;
  onJoinClick: (match: MatchItem) => void;
}

export function MatchCard({
  match,
  nowMs,
  onOpenRules,
  onJoinClick,
}: MatchCardProps) {
  const [copiedField, setCopiedField] = useState<'id' | 'pass' | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [vaultCreds, setVaultCreds] = useState<{ roomId: string; roomPassword: string } | null>(
    null
  );

  const isJoined = Boolean(match.myEntry);

  useEffect(() => {
    if (!isJoined || !match.roomPublished) {
      setVaultCreds(null);
      return;
    }
    const unsub = subscribeRoomVault(match.id, setVaultCreds);
    return () => unsub();
  }, [isJoined, match.roomPublished, match.id]);

  const slotsPct = Math.min(
    100,
    Math.round((match.filledSlots / Math.max(1, match.totalSlots)) * 100)
  );
  const isFull = match.filledSlots >= match.totalSlots;
  const canJoin = match.status === 'Upcoming' && !isJoined && !isFull;

  async function copyText(val: string, field: 'id' | 'pass') {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // clipboard blocked fallback
    }
  }

  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#12151B]">
      {/* 16:9 Map Banner */}
      <div className="relative aspect-video w-full overflow-hidden bg-[#0A0C10]">
        {!imgFailed ? (
          <img
            src={MAP_BANNERS[match.mapName]}
            alt={`${match.mapName} tournament map`}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-orange-950/60 via-[#12151B] to-amber-950/40">
            <span className="font-display text-2xl font-bold text-zinc-300">
              {match.mapName}
            </span>
          </div>
        )}
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#12151B] via-[#12151B]/50 to-transparent"
          aria-hidden="true"
        />

        <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 px-4 pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <span>{match.mapName}</span>
              <span aria-hidden="true">·</span>
              <span>{match.mode}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{formatMatchDateTime(match.scheduledAt)}</span>
            </div>
            <h3 className="mt-1 font-display text-2xl font-bold leading-tight tracking-wide text-white truncate">
              {match.title}
            </h3>
          </div>

          <div className="shrink-0 text-right">
            {match.status === 'Upcoming' ? (
              <div className="font-mono text-xs font-bold tabular-nums text-amber-400">
                {formatCountdown(match.scheduledAt, nowMs)}
              </div>
            ) : match.status === 'Live' ? (
              <div className="text-xs font-semibold text-emerald-400">
                Live Now
              </div>
            ) : (
              <div className="text-xs font-semibold text-zinc-400">
                Completed
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Card Body */}
      <div className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
        <div className="grid grid-cols-3 divide-x divide-white/8 rounded-xl bg-[#0B0D11] py-3 text-center border border-white/6">
          <div className="px-2">
            <div className="text-xs text-zinc-400">Prize Pool</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-amber-400">
              {formatCurrency(match.prizePool)}
            </div>
          </div>
          <div className="px-2">
            <div className="text-xs text-zinc-400">Per Kill</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-zinc-100">
              {formatCurrency(match.perKillReward)}
            </div>
          </div>
          <div className="px-2">
            <div className="text-xs text-zinc-400">Entry Fee</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-orange-400">
              {match.entryFee === 0 ? 'Free' : formatCurrency(match.entryFee)}
            </div>
          </div>
        </div>

        {/* Slots Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400">
              {isFull ? 'Lobby Full' : `${match.totalSlots - match.filledSlots} spots left`}
            </span>
            <span className="font-mono font-semibold tabular-nums text-zinc-200">
              {match.filledSlots}/{match.totalSlots} Joined
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#08090B]">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                isFull ? 'bg-amber-500' : 'bg-orange-500'
              }`}
              style={{ width: `${slotsPct}%` }}
            />
          </div>
        </div>

        {/* Room ID & Password Vault */}
        {isJoined && (
          <div className="rounded-xl border border-white/10 bg-[#0B0D11] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-200">
                {match.roomPublished && vaultCreds?.roomId ? (
                  <>
                    <Unlock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Room Vault Unlocked · Slot #{match.myEntry?.slotNumber}</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    <span>Room Vault Locked · Slot #{match.myEntry?.slotNumber}</span>
                  </>
                )}
              </span>
            </div>

            {match.roomPublished && vaultCreds?.roomId ? (
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => copyText(vaultCreds.roomId, 'id')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#12151B] px-3 py-2 text-left hover:border-orange-500/40"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] text-zinc-400">Room ID</div>
                    <div className="font-mono text-xs font-bold text-zinc-100 truncate">
                      {vaultCreds.roomId}
                    </div>
                  </div>
                  {copiedField === 'id' ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => copyText(vaultCreds.roomPassword || '', 'pass')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#12151B] px-3 py-2 text-left hover:border-orange-500/40"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] text-zinc-400">Password</div>
                    <div className="font-mono text-xs font-bold text-zinc-100 truncate">
                      {vaultCreds.roomPassword || 'Open'}
                    </div>
                  </div>
                  {copiedField === 'pass' ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  )}
                </button>
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-zinc-400">
                Room ID &amp; Password will appear here live once published by Admin before match start.
              </p>
            )}

            {match.prizesDistributed && match.myEntry && (
              <div className="mt-2.5 pt-2.5 border-t border-white/8 flex items-center justify-between text-xs">
                <span className="text-zinc-400">
                  Result: {match.myEntry.kills} Kills
                  {match.myEntry.rankPosition > 0 ? ` · Rank #${match.myEntry.rankPosition}` : ''}
                </span>
                <span className="font-mono font-bold text-amber-400">
                  Won {formatCurrency(match.myEntry.totalPrizeWon)}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Action Footer */}
        <div className="mt-auto flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => onOpenRules(match)}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0D11] px-3.5 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:bg-white/5 whitespace-nowrap shrink-0"
          >
            <ScrollText className="h-4 w-4 text-zinc-400" aria-hidden="true" />
            <span>Match Rules</span>
          </button>

          {isJoined ? (
            <div className="flex flex-1 min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-400 whitespace-nowrap">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Joined · Slot #{match.myEntry?.slotNumber}</span>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canJoin}
              onClick={() => onJoinClick(match)}
              className="flex-1 min-h-[44px] rounded-xl bg-orange-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-orange-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500 whitespace-nowrap"
            >
              {match.status === 'Completed'
                ? 'Match Ended'
                : match.status === 'Live'
                ? 'Entry Closed'
                : isFull
                ? 'Slots Full'
                : match.entryFee === 0
                ? 'Join Free Match'
                : `Join · ${formatCurrency(match.entryFee)}`}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
