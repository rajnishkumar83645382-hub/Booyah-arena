import { useEffect, useMemo, useRef, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Filter,
  Landmark,
  Lock,
  Mail,
  Plus,
  QrCode,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  Trophy,
  Unlock,
  Upload,
  UserX,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  formatCurrency,
  formatMatchDateTime,
  readImageAsDataUrl,
} from '../lib/api';
import {
  getNotificationPermission,
  requestBrowserNotificationPermission,
  triggerWebNotification,
} from '../lib/notifications';
import {
  approveDepositRequest,
  BOOTSTRAP_ADMIN_EMAIL,
  bulkApproveWithdrawals,
  deleteAdminMatch,
  distributeMatchWinnings,
  ensureDefaultPublicSettings,
  fetchAdminEmailNotifyStatus,
  markWithdrawalPaid,
  rejectDepositRequest,
  rejectWithdrawalRequest,
  removePlayerFromMatch,
  saveAdminMatch,
  savePaymentSettings,
  savePublicSettings,
  sendTestAdminEmailNotification,
  signInWithGoogle,
  signOutUser,
  subscribeAdminDeposits,
  subscribeAdminMatches,
  subscribeAdminPlayers,
  subscribeAdminVaultWithdrawals,
  subscribeAdminWithdrawals,
  withdrawAdminVaultBalance,
} from '../lib/store';
import type { AdminEmailNotifyStatus } from '../lib/store';
import type {
  AdminDepositRequest,
  AdminMatch,
  AdminMatchPlayer,
  AdminVaultWithdrawal,
  AdminWithdrawalRequest,
  MapName,
  MatchMode,
  MatchStatus,
  PublicSettings,
  UserProfile,
} from '../types';

interface AdminPanelProps {
  fbUser: FirebaseUser | null;
  isAdmin: boolean;
  adminChecking: boolean;
  settings: PublicSettings;
  onBackToApp: () => void;
}

type AdminTab =
  | 'matches'
  | 'results'
  | 'deposits'
  | 'withdrawals'
  | 'payment_vault'
  | 'players'
  | 'settings';

type DepositAutoFilter = 'all' | 'pending' | 'valid' | 'suspicious';

const MODES: MatchMode[] = ['Solo', 'Duo', 'Squad', 'Clash Squad'];
const MAPS: MapName[] = ['Bermuda', 'Purgatory', 'Kalahari', 'Alpine'];
const STATUSES: MatchStatus[] = ['Upcoming', 'Live', 'Completed'];

function toLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback for restricted iframe environments
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadPayoutCsv(rows: AdminWithdrawalRequest[]): void {
  const header = ['Player Name', 'FF UID', 'UPI ID', 'Amount'];
  const lines = [
    header.map(escapeCsvCell).join(','),
    ...rows.map((row) =>
      [row.fullName || row.ign, row.ffUid, row.upiId, row.amount].map(escapeCsvCell).join(',')
    ),
  ];
  const csvContent = lines.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const dateTag = new Date().toISOString().slice(0, 10);
  const link = document.createElement('a');
  link.href = url;
  link.download = `booyah-arena-payouts-${dateTag}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildUpiIntentHref(upiId: string, playerName: string, amount: number): string {
  const pa = encodeURIComponent(upiId.trim());
  const pn = encodeURIComponent((playerName || 'Player').trim().slice(0, 60));
  const am = encodeURIComponent(String(amount));
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR`;
}

export function AdminPanel({
  fbUser,
  isAdmin,
  adminChecking,
  settings,
  onBackToApp,
}: AdminPanelProps) {
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('matches');
  const [matches, setMatches] = useState<AdminMatch[]>([]);
  const [deposits, setDeposits] = useState<AdminDepositRequest[]>([]);
  const [withdrawals, setWithdrawals] = useState<AdminWithdrawalRequest[]>([]);
  const [adminVaultWithdrawals, setAdminVaultWithdrawals] = useState<AdminVaultWithdrawal[]>([]);
  const [players, setPlayers] = useState<UserProfile[]>([]);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Match Editor Modal
  const [editingMatch, setEditingMatch] = useState<AdminMatch | null>(null);
  const [showMatchForm, setShowMatchForm] = useState(false);
  const [mTitle, setMTitle] = useState('');
  const [mMode, setMMode] = useState<MatchMode>('Solo');
  const [mMap, setMMap] = useState<MapName>('Bermuda');
  const [mStatus, setMStatus] = useState<MatchStatus>('Upcoming');
  const [mDate, setMDate] = useState('');
  const [mEntryFee, setMEntryFee] = useState('20');
  const [mPerKill, setMPerKill] = useState('15');
  const [mPrizePool, setMPrizePool] = useState('500');
  const [mTotalSlots, setMTotalSlots] = useState('48');
  const [mRules, setMRules] = useState(
    '1. No hacks, config files, or teaming allowed.\n2. Join room 10 minutes before match start.\n3. Screen recording recommended for dispute verification.'
  );
  const [mRoomId, setMRoomId] = useState('');
  const [mRoomPass, setMRoomPass] = useState('');
  const [mRoomPublished, setMRoomPublished] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Results & Prize Distributor
  const [resultMatchId, setResultMatchId] = useState<string>('');
  const [resultInputs, setResultInputs] = useState<
    Record<string, { kills: string; rankPosition: string; rankPrize: string }>
  >({});

  // Screenshot preview modal & Deposit auto-verification filter
  const [previewDeposit, setPreviewDeposit] = useState<AdminDepositRequest | null>(null);
  const [depositFilter, setDepositFilter] = useState<DepositAutoFilter>('all');
  const [processingDepositId, setProcessingDepositId] = useState<string | null>(null);

  // Withdrawal bulk & 1-click states
  const [selectedWithdrawalIds, setSelectedWithdrawalIds] = useState<string[]>([]);
  const [processingWithdrawalId, setProcessingWithdrawalId] = useState<string | null>(null);
  const [bulkPayoutLoading, setBulkPayoutLoading] = useState(false);

  // Payment Settings & Vault states
  const [pUpiId, setPUpiId] = useState(settings.upiId);
  const [pUpiName, setPUpiName] = useState(settings.upiAccountName);
  const [pQrImage, setPQrImage] = useState(settings.upiQrImage);
  const [pFallbackQrUrl, setPFallbackQrUrl] = useState('');
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [showVaultWithdrawForm, setShowVaultWithdrawForm] = useState(false);
  const [vaultWithdrawAmount, setVaultWithdrawAmount] = useState('');
  const [vaultWithdrawDest, setVaultWithdrawDest] = useState(settings.upiId);
  const [vaultWithdrawNote, setVaultWithdrawNote] = useState('');
  const [vaultWithdrawLoading, setVaultWithdrawLoading] = useState(false);

  // Automatic Gmail Notification status
  const [emailNotifyStatus, setEmailNotifyStatus] = useState<AdminEmailNotifyStatus | null>(null);
  const [emailTestLoading, setEmailTestLoading] = useState(false);
  const [adminBrowserNotifPerm, setAdminBrowserNotifPerm] = useState(() => getNotificationPermission());
  const seenDepositIdsRef = useRef<Set<string> | null>(null);
  const seenWithdrawalIdsRef = useRef<Set<string> | null>(null);

  // Joined Players modal
  const [viewPlayersMatchId, setViewPlayersMatchId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [kickCandidate, setKickCandidate] = useState<AdminMatchPlayer | null>(null);
  const [kickRefund, setKickRefund] = useState(true);
  const [kickLoading, setKickLoading] = useState(false);
  const [playersModalMsg, setPlayersModalMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Settings form
  const [sUpiId, setSUpiId] = useState(settings.upiId);
  const [sUpiName, setSUpiName] = useState(settings.upiAccountName);
  const [sQrImage, setSQrImage] = useState(settings.upiQrImage);
  const [sWhatsapp, setSWhatsapp] = useState(settings.whatsappLink);
  const [sRefBonus, setSRefBonus] = useState(String(settings.referralBonus));
  const [sMinWithdraw, setSMinWithdraw] = useState(String(settings.minWithdrawal));
  const [sAnnouncement, setSAnnouncement] = useState(settings.announcementText);

  useEffect(() => {
    setSUpiId(settings.upiId);
    setSUpiName(settings.upiAccountName);
    setSQrImage(settings.upiQrImage);
    setSWhatsapp(settings.whatsappLink);
    setSRefBonus(String(settings.referralBonus));
    setSMinWithdraw(String(settings.minWithdrawal));
    setSAnnouncement(settings.announcementText);

    setPUpiId(settings.upiId);
    setPUpiName(settings.upiAccountName);
    setPQrImage(settings.upiQrImage);
    setVaultWithdrawDest((prev) => prev || settings.upiId);
  }, [settings]);

  useEffect(() => {
    const upiDeepLink = `upi://pay?pa=${encodeURIComponent(
      pUpiId || settings.upiId
    )}&pn=${encodeURIComponent(pUpiName || settings.upiAccountName)}&cu=INR`;
    QRCode.toDataURL(upiDeepLink, {
      width: 240,
      margin: 2,
      color: { dark: '#0B0D11', light: '#FFFFFF' },
    })
      .then((url) => setPFallbackQrUrl(url))
      .catch(() => setPFallbackQrUrl(''));
  }, [pUpiId, pUpiName, settings.upiId, settings.upiAccountName]);

  useEffect(() => {
    if (!fbUser || !isAdmin) return;
    ensureDefaultPublicSettings().catch(() => {});
    fetchAdminEmailNotifyStatus()
      .then((status) => setEmailNotifyStatus(status))
      .catch(() => {});
    const unsubMatches = subscribeAdminMatches(setMatches);
    const unsubDeposits = subscribeAdminDeposits(setDeposits);
    const unsubWithdrawals = subscribeAdminWithdrawals(setWithdrawals);
    const unsubVaultWithdrawals = subscribeAdminVaultWithdrawals(setAdminVaultWithdrawals);
    const unsubPlayers = subscribeAdminPlayers(setPlayers);
    return () => {
      unsubMatches();
      unsubDeposits();
      unsubWithdrawals();
      unsubVaultWithdrawals();
      unsubPlayers();
    };
  }, [fbUser, isAdmin]);

  // Real-time browser alert when new pending deposit arrives
  useEffect(() => {
    const pendingDeposits = deposits.filter((d) => d.status === 'Pending');
    if (seenDepositIdsRef.current === null) {
      if (deposits.length > 0) {
        seenDepositIdsRef.current = new Set(pendingDeposits.map((d) => d.id));
      }
      return;
    }
    const newlyArrived = pendingDeposits.filter((d) => !seenDepositIdsRef.current!.has(d.id));
    for (const dep of newlyArrived) {
      seenDepositIdsRef.current.add(dep.id);
      triggerWebNotification({
        title: `New Deposit Request: ${formatCurrency(dep.amount)}`,
        body: `${dep.ign} (${dep.ffUid}) · UTR ${dep.utrNumber}`,
        tag: `admin-dep-${dep.id}`,
      });
      setBannerMsg({
        type: 'ok',
        text: `New Deposit Request: ${formatCurrency(dep.amount)} from ${dep.ign} (UTR ${dep.utrNumber})`,
      });
    }
  }, [deposits]);

  // Real-time browser alert when new pending withdrawal arrives
  useEffect(() => {
    const pendingWithdrawals = withdrawals.filter((w) => w.status === 'Pending');
    if (seenWithdrawalIdsRef.current === null) {
      if (withdrawals.length > 0) {
        seenWithdrawalIdsRef.current = new Set(pendingWithdrawals.map((w) => w.id));
      }
      return;
    }
    const newlyArrived = pendingWithdrawals.filter(
      (w) => !seenWithdrawalIdsRef.current!.has(w.id)
    );
    for (const wd of newlyArrived) {
      seenWithdrawalIdsRef.current.add(wd.id);
      triggerWebNotification({
        title: `New Withdrawal Request: ${formatCurrency(wd.amount)}`,
        body: `${wd.ign} (${wd.ffUid}) · UPI ${wd.upiId}`,
        tag: `admin-wd-${wd.id}`,
      });
      setBannerMsg({
        type: 'ok',
        text: `New Withdrawal Request: ${formatCurrency(wd.amount)} from ${wd.ign} (${wd.upiId})`,
      });
    }
  }, [withdrawals]);

  // Keep selected withdrawal IDs pruned to currently pending withdrawals
  useEffect(() => {
    const pendingSet = new Set(
      withdrawals.filter((w) => w.status === 'Pending').map((w) => w.id)
    );
    setSelectedWithdrawalIds((prev) => prev.filter((id) => pendingSet.has(id)));
  }, [withdrawals]);

  async function handleSendTestEmail() {
    setEmailTestLoading(true);
    setBannerMsg(null);
    try {
      const res = await sendTestAdminEmailNotification();
      setBannerMsg({ type: 'ok', text: res.message });
      const refreshed = await fetchAdminEmailNotifyStatus().catch(() => null);
      if (refreshed) setEmailNotifyStatus(refreshed);
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to send test Gmail notification.',
      });
    } finally {
      setEmailTestLoading(false);
    }
  }

  async function handleEnableAdminBrowserAlerts() {
    const perm = await requestBrowserNotificationPermission();
    setAdminBrowserNotifPerm(perm);
    if (perm === 'granted') {
      setBannerMsg({
        type: 'ok',
        text: 'Live browser alerts enabled for new Deposit & Withdrawal requests!',
      });
    }
  }

  async function handleAdminGoogleSignIn() {
    setAuthError('');
    setAuthLoading(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleSwitchAccount() {
    setAuthError('');
    setAuthLoading(true);
    try {
      await signOutUser();
      await signInWithGoogle();
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Account switch failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  function openNewMatchModal() {
    setEditingMatch(null);
    setMTitle('');
    setMMode('Solo');
    setMMap('Bermuda');
    setMStatus('Upcoming');
    const twoHoursLater = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    setMDate(toLocalDateTimeInput(twoHoursLater));
    setMEntryFee('20');
    setMPerKill('15');
    setMPrizePool('500');
    setMTotalSlots('48');
    setMRules(
      '1. No hacks, config files, or teaming allowed.\n2. Join room 10 minutes before match start.\n3. Screen recording recommended for verification.'
    );
    setMRoomId('');
    setMRoomPass('');
    setMRoomPublished(false);
    setShowMatchForm(true);
  }

  function openEditMatchModal(match: AdminMatch) {
    setEditingMatch(match);
    setMTitle(match.title);
    setMMode(match.mode);
    setMMap(match.mapName);
    setMStatus(match.status);
    setMDate(toLocalDateTimeInput(match.scheduledAt));
    setMEntryFee(String(match.entryFee));
    setMPerKill(String(match.perKillReward));
    setMPrizePool(String(match.prizePool));
    setMTotalSlots(String(match.totalSlots));
    setMRules(match.rules);
    setMRoomId(match.roomId);
    setMRoomPass(match.roomPassword);
    setMRoomPublished(match.roomPublished);
    setShowMatchForm(true);
  }

  async function saveMatch(e: React.FormEvent) {
    e.preventDefault();
    setBannerMsg(null);
    try {
      await saveAdminMatch(editingMatch?.id || null, {
        title: mTitle,
        mode: mMode,
        mapName: mMap,
        status: mStatus,
        scheduledAt: new Date(mDate).toISOString(),
        entryFee: Number(mEntryFee),
        perKillReward: Number(mPerKill),
        prizePool: Number(mPrizePool),
        totalSlots: Number(mTotalSlots),
        rules: mRules,
        roomId: mRoomId,
        roomPassword: mRoomPass,
        roomPublished: mRoomPublished,
      });
      setShowMatchForm(false);
      setBannerMsg({
        type: 'ok',
        text: editingMatch ? 'Match updated in Firestore.' : 'Match published to all devices!',
      });
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save match.',
      });
    }
  }

  async function handleDeleteMatch(matchId: string) {
    try {
      await deleteAdminMatch(matchId);
      setConfirmDeleteId(null);
      setBannerMsg({ type: 'ok', text: 'Match deleted from Firestore.' });
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
    }
  }

  async function togglePublishRoom(match: AdminMatch) {
    try {
      await saveAdminMatch(match.id, {
        title: match.title,
        mode: match.mode,
        mapName: match.mapName,
        status: match.status,
        scheduledAt: match.scheduledAt,
        entryFee: match.entryFee,
        perKillReward: match.perKillReward,
        prizePool: match.prizePool,
        totalSlots: match.totalSlots,
        rules: match.rules,
        roomId: match.roomId,
        roomPassword: match.roomPassword,
        roomPublished: !match.roomPublished,
      });
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to toggle room vault.',
      });
    }
  }

  function openJoinedPlayersModal(match: AdminMatch) {
    setViewPlayersMatchId(match.id);
    setKickCandidate(null);
    setKickRefund(match.entryFee > 0);
    setPlayersModalMsg(null);
    setCopiedKey(null);
  }

  async function handleCopyValue(key: string, text: string) {
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      setPlayersModalMsg({ type: 'err', text: 'Clipboard copy blocked by browser.' });
      return;
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  }

  async function handleConfirmKickPlayer() {
    if (!viewPlayersMatch || !kickCandidate) return;
    setKickLoading(true);
    setPlayersModalMsg(null);
    try {
      const res = await removePlayerFromMatch(
        viewPlayersMatch.id,
        kickCandidate.id,
        kickRefund
      );
      const refundNote =
        res.refundedAmount > 0
          ? ` Entry fee (${formatCurrency(res.refundedAmount)}) refunded.`
          : '';
      const msg = `Removed ${res.ign} from "${viewPlayersMatch.title}".${refundNote}`;
      setKickCandidate(null);
      setPlayersModalMsg({ type: 'ok', text: msg });
      setBannerMsg({ type: 'ok', text: msg });
    } catch (err: unknown) {
      setPlayersModalMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove player.',
      });
    } finally {
      setKickLoading(false);
    }
  }

  function selectMatchForResults(matchId: string) {
    setResultMatchId(matchId);
    const match = matches.find((m) => m.id === matchId);
    if (!match) return;
    const next: Record<string, { kills: string; rankPosition: string; rankPrize: string }> = {};
    for (const p of match.players) {
      next[p.id] = {
        kills: String(p.kills || 0),
        rankPosition: String(p.rankPosition || 0),
        rankPrize: String(p.rankPrize || 0),
      };
    }
    setResultInputs(next);
  }

  async function handleDistributeWinnings(match: AdminMatch) {
    setBannerMsg(null);
    const results = match.players.map((p) => {
      const row = resultInputs[p.id] || { kills: '0', rankPosition: '0', rankPrize: '0' };
      return {
        entryId: p.id,
        kills: Number(row.kills || 0),
        rankPosition: Number(row.rankPosition || 0),
        rankPrize: Number(row.rankPrize || 0),
      };
    });

    try {
      await distributeMatchWinnings(match, results);
      setBannerMsg({
        type: 'ok',
        text: `Winnings distributed to players for "${match.title}".`,
      });
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to distribute prizes.',
      });
    }
  }

  async function handleProcessDeposit(id: string, action: 'approve' | 'reject') {
    setBannerMsg(null);
    setProcessingDepositId(id);
    try {
      if (action === 'approve') {
        await approveDepositRequest(id);
        setBannerMsg({
          type: 'ok',
          text: 'Deposit verified & credited to player Deposit Balance and Admin Vault!',
        });
      } else {
        await rejectDepositRequest(id);
        setBannerMsg({ type: 'ok', text: 'Deposit rejected.' });
      }
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to process deposit.',
      });
    } finally {
      setProcessingDepositId(null);
    }
  }

  async function handleProcessWithdrawal(id: string, action: 'paid' | 'reject') {
    setBannerMsg(null);
    setProcessingWithdrawalId(id);
    try {
      if (action === 'paid') {
        await markWithdrawalPaid(id);
        setBannerMsg({
          type: 'ok',
          text: 'Withdrawal confirmed as Paid & Admin Vault updated.',
        });
      } else {
        await rejectWithdrawalRequest(id);
        setBannerMsg({
          type: 'ok',
          text: 'Withdrawal rejected & refunded to player Winning Balance.',
        });
      }
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to process withdrawal.',
      });
    } finally {
      setProcessingWithdrawalId(null);
    }
  }

  async function handleBulkApproveAndExport() {
    if (selectedPendingWithdrawals.length === 0) return;
    setBannerMsg(null);
    setBulkPayoutLoading(true);
    try {
      downloadPayoutCsv(selectedPendingWithdrawals);
      const res = await bulkApproveWithdrawals(selectedPendingWithdrawals.map((w) => w.id));
      setSelectedWithdrawalIds([]);
      setBannerMsg({
        type: 'ok',
        text: `Bulk approved ${res.count} payout${res.count > 1 ? 's' : ''} (${formatCurrency(
          res.totalAmount
        )}), exported CSV payout sheet, and updated Admin Vault.`,
      });
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Bulk payout failed.',
      });
    } finally {
      setBulkPayoutLoading(false);
    }
  }

  async function handleQrUpload(
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'settings' | 'payment'
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageAsDataUrl(file);
      if (target === 'payment') {
        setPQrImage(dataUrl);
      } else {
        setSQrImage(dataUrl);
      }
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Invalid QR image.',
      });
    }
  }

  async function handleSavePaymentSettings(e: React.FormEvent) {
    e.preventDefault();
    setBannerMsg(null);
    setPaymentSaving(true);
    try {
      await savePaymentSettings({
        upiId: pUpiId,
        upiAccountName: pUpiName,
        upiQrImage: pQrImage,
      });
      setBannerMsg({
        type: 'ok',
        text: 'Official UPI ID & QR code saved to settings/payment and updated on Player Deposit page!',
      });
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save payment settings.',
      });
    } finally {
      setPaymentSaving(false);
    }
  }

  async function handleVaultWithdrawSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!fbUser) return;
    setBannerMsg(null);
    setVaultWithdrawLoading(true);
    try {
      await withdrawAdminVaultBalance({
        amount: Number(vaultWithdrawAmount),
        destination: vaultWithdrawDest,
        note: vaultWithdrawNote,
        adminEmail: fbUser.email || BOOTSTRAP_ADMIN_EMAIL,
        totalDepositsCollected,
        totalWithdrawalsPaid,
        totalAdminWithdrawn,
      });
      const amt = Math.trunc(Number(vaultWithdrawAmount));
      setVaultWithdrawAmount('');
      setVaultWithdrawNote('');
      setShowVaultWithdrawForm(false);
      setBannerMsg({
        type: 'ok',
        text: `Logged Admin Vault withdrawal of ${formatCurrency(amt)} to ${vaultWithdrawDest}.`,
      });
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to withdraw Admin Vault balance.',
      });
    } finally {
      setVaultWithdrawLoading(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBannerMsg(null);
    try {
      await savePublicSettings({
        upiId: sUpiId,
        upiAccountName: sUpiName,
        upiQrImage: sQrImage,
        whatsappLink: sWhatsapp,
        referralBonus: Number(sRefBonus),
        minWithdrawal: Number(sMinWithdraw),
        announcementText: sAnnouncement,
      });
      setBannerMsg({ type: 'ok', text: 'App settings synced across all players.' });
    } catch (err: unknown) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save settings.',
      });
    }
  }

  // Gate: Firebase Google Admin Auth
  if (adminChecking) {
    return (
      <div className="mx-auto max-w-md py-12 text-center text-sm text-zinc-400">
        Verifying admin permissions...
      </div>
    );
  }

  if (!fbUser || !isAdmin) {
    return (
      <div className="mx-auto max-w-md py-8">
        <button
          type="button"
          onClick={onBackToApp}
          className="mb-4 inline-flex min-h-[40px] items-center gap-2 text-xs font-semibold text-zinc-400 hover:text-zinc-100"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Tournaments</span>
        </button>

        <div className="rounded-2xl border border-white/10 bg-[#12151B] p-6 shadow-xl">
          <div className="flex items-center gap-3 pb-4 border-b border-white/8">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <Shield className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-white">
                Admin Console Login
              </h1>
              <p className="text-xs text-zinc-400">
                Sign in with your authorized Admin Google account ({BOOTSTRAP_ADMIN_EMAIL})
              </p>
            </div>
          </div>

          {authError && (
            <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {authError}
            </div>
          )}

          {!fbUser ? (
            <div className="mt-5 space-y-4">
              <button
                type="button"
                disabled={authLoading}
                onClick={handleAdminGoogleSignIn}
                className="w-full min-h-[48px] rounded-xl bg-orange-600 px-4 py-3 text-sm font-semibold text-white hover:bg-orange-500 disabled:opacity-50"
              >
                {authLoading ? 'Connecting...' : 'Sign In with Google as Admin'}
              </button>
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-200">
                Signed in as <span className="font-semibold">{fbUser.email}</span>, which does not have Admin privileges. Switch to <span className="font-mono font-semibold">{BOOTSTRAP_ADMIN_EMAIL}</span> to open the Admin Panel.
              </div>
              <button
                type="button"
                disabled={authLoading}
                onClick={handleSwitchAccount}
                className="w-full min-h-[48px] rounded-xl bg-orange-600 px-4 py-3 text-sm font-semibold text-white hover:bg-orange-500 disabled:opacity-50"
              >
                {authLoading ? 'Switching...' : 'Switch Google Account'}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const pendingDepositsCount = deposits.filter((d) => d.status === 'Pending').length;
  const pendingWithdrawals = useMemo(
    () => withdrawals.filter((w) => w.status === 'Pending'),
    [withdrawals]
  );
  const pendingWithdrawalsCount = pendingWithdrawals.length;
  const selectedPendingWithdrawals = useMemo(
    () => pendingWithdrawals.filter((w) => selectedWithdrawalIds.includes(w.id)),
    [pendingWithdrawals, selectedWithdrawalIds]
  );
  const selectedTotalPayout = selectedPendingWithdrawals.reduce((sum, w) => sum + w.amount, 0);
  const allPendingSelected =
    pendingWithdrawals.length > 0 &&
    pendingWithdrawals.every((w) => selectedWithdrawalIds.includes(w.id));

  // Admin Collection Vault totals computed live from Firestore ledger
  const totalDepositsCollected = useMemo(
    () =>
      deposits
        .filter((d) => d.status === 'Approved')
        .reduce((sum, d) => sum + Number(d.amount || 0), 0),
    [deposits]
  );
  const totalWithdrawalsPaid = useMemo(
    () =>
      withdrawals
        .filter((w) => w.status === 'Paid')
        .reduce((sum, w) => sum + Number(w.amount || 0), 0),
    [withdrawals]
  );
  const totalAdminWithdrawn = useMemo(
    () =>
      adminVaultWithdrawals.reduce((sum, w) => sum + Number(w.amount || 0), 0),
    [adminVaultWithdrawals]
  );
  const rawNetVaultBalance =
    totalDepositsCollected - totalWithdrawalsPaid - totalAdminWithdrawn;
  const netAvailableVaultBalance = Math.max(0, rawNetVaultBalance);

  // Smart Deposit Auto-Verification analysis across all deposit requests
  const depositAnalysis = useMemo(() => {
    const utrCounts = new Map<string, number>();
    for (const d of deposits) {
      const clean = (d.utrNumber || '').trim();
      if (clean) {
        utrCounts.set(clean, (utrCounts.get(clean) || 0) + 1);
      }
    }
    const map = new Map<
      string,
      { isAutoValid: boolean; reason: string; isDuplicate: boolean }
    >();
    for (const d of deposits) {
      const clean = (d.utrNumber || '').trim();
      const validFormat = /^\d{12}$/.test(clean);
      const hasShot = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(
        d.screenshotData || ''
      );
      const count = utrCounts.get(clean) || 0;
      const isDuplicate = count > 1;
      if (!validFormat) {
        map.set(d.id, {
          isAutoValid: false,
          isDuplicate,
          reason: 'Invalid UTR format (must be 12 numeric digits)',
        });
      } else if (isDuplicate) {
        map.set(d.id, {
          isAutoValid: false,
          isDuplicate: true,
          reason: `Duplicate UTR detected (${count} submissions with same UTR)`,
        });
      } else if (!hasShot) {
        map.set(d.id, {
          isAutoValid: false,
          isDuplicate: false,
          reason: 'Missing valid payment screenshot',
        });
      } else {
        map.set(d.id, {
          isAutoValid: true,
          isDuplicate: false,
          reason: '12-digit unique UTR & screenshot verified',
        });
      }
    }
    return map;
  }, [deposits]);

  const validFormatDepositsCount = deposits.filter(
    (d) => depositAnalysis.get(d.id)?.isAutoValid
  ).length;
  const suspiciousDepositsCount = deposits.filter(
    (d) => !depositAnalysis.get(d.id)?.isAutoValid
  ).length;
  const filteredDeposits = deposits.filter((d) => {
    if (depositFilter === 'pending') return d.status === 'Pending';
    if (depositFilter === 'valid') return Boolean(depositAnalysis.get(d.id)?.isAutoValid);
    if (depositFilter === 'suspicious') return !depositAnalysis.get(d.id)?.isAutoValid;
    return true;
  });

  const selectedResultMatch = matches.find((m) => m.id === resultMatchId) || null;
  const viewPlayersMatch = matches.find((m) => m.id === viewPlayersMatchId) || null;
  const playersByUid = new Map<string, UserProfile>(players.map((u) => [u.uid, u]));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-[#12151B] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
            <Shield className="h-4 w-4" aria-hidden="true" />
            <span>CLOUD REAL-TIME ADMIN CONSOLE · {fbUser.email}</span>
          </div>
          <h1 className="mt-1 font-display text-3xl font-bold text-white">
            Admin Management Panel
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToApp}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#08090B] px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Player View</span>
          </button>
          <button
            type="button"
            onClick={() => signOutUser()}
            className="min-h-[40px] rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
          >
            Sign Out
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-white/10 bg-[#12151B] p-1.5">
        {(
          [
            { id: 'matches', label: `Matches (${matches.length})`, icon: Trophy },
            { id: 'results', label: 'Results & Prizes', icon: CheckCircle2 },
            {
              id: 'deposits',
              label: `Deposits${pendingDepositsCount ? ` (${pendingDepositsCount})` : ''}`,
              icon: Wallet,
            },
            {
              id: 'withdrawals',
              label: `Withdrawals${pendingWithdrawalsCount ? ` (${pendingWithdrawalsCount})` : ''}`,
              icon: Wallet,
            },
            {
              id: 'payment_vault',
              label: 'Admin Payment Settings & Vault',
              icon: Landmark,
            },
            { id: 'players', label: `Players (${players.length})`, icon: Users },
            { id: 'settings', label: 'App Settings', icon: Settings },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === t.id
                  ? 'bg-orange-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {bannerMsg && (
        <div
          className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 text-sm ${
            bannerMsg.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-300'
          }`}
        >
          <span>{bannerMsg.text}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-xs underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: MATCH MANAGER */}
      {activeTab === 'matches' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-2xl font-bold text-zinc-100">
              Match &amp; Room Manager
            </h2>
            <button
              type="button"
              onClick={openNewMatchModal}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-500 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Create Match</span>
            </button>
          </div>

          {matches.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#12151B] p-10 text-center">
              <p className="text-sm text-zinc-400">
                No matches created yet. Click &ldquo;Create Match&rdquo; to publish a tournament to all players live.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {matches.map((match) => (
                <div
                  key={match.id}
                  className="rounded-2xl border border-white/10 bg-[#12151B] p-5"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                        <span className="font-semibold text-orange-400">{match.status}</span>
                        <span>·</span>
                        <span>{match.mode}</span>
                        <span>·</span>
                        <span>{match.mapName}</span>
                        <span>·</span>
                        <span>{formatMatchDateTime(match.scheduledAt)}</span>
                      </div>
                      <h3 className="font-display text-2xl font-bold text-white">
                        {match.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-300 tabular-nums">
                        <span>Entry: {formatCurrency(match.entryFee)}</span>
                        <span>Per Kill: {formatCurrency(match.perKillReward)}</span>
                        <span>Prize Pool: {formatCurrency(match.prizePool)}</span>
                        <span>
                          Slots: {match.filledSlots}/{match.totalSlots}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openJoinedPlayersModal(match)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-orange-500/30 bg-orange-500/10 px-3.5 py-2 text-xs font-semibold text-orange-300 hover:bg-orange-500/20"
                      >
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>View Joined Players ({match.players.length})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => togglePublishRoom(match)}
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          match.roomPublished
                            ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                            : 'border-white/10 bg-[#08090B] text-zinc-300 hover:border-amber-500/40'
                        }`}
                      >
                        {match.roomPublished ? (
                          <>
                            <Unlock className="h-3.5 w-3.5" />
                            <span>Room Published</span>
                          </>
                        ) : (
                          <>
                            <Lock className="h-3.5 w-3.5" />
                            <span>Publish Room</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditMatchModal(match)}
                        className="min-h-[40px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:border-orange-500/40"
                      >
                        Edit / Room ID
                      </button>

                      {confirmDeleteId === match.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDeleteMatch(match.id)}
                            className="min-h-[40px] rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-500"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[40px] rounded-xl border border-white/10 px-3 py-2 text-xs text-zinc-300"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(match.id)}
                          aria-label={`Delete ${match.title}`}
                          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-red-500/20 bg-red-500/10 text-red-400 hover:bg-red-500/20"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: RESULTS & AUTO PRIZE DISTRIBUTOR */}
      {activeTab === 'results' && (
        <div className="space-y-5 rounded-2xl border border-white/10 bg-[#12151B] p-5 sm:p-6">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-100">
              Result &amp; Auto Prize Distributor
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Select a match, enter each joined player&apos;s Kills &amp; Rank Prize, and distribute winnings directly to their Winning Balance.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Select Match
            </label>
            <select
              value={resultMatchId}
              onChange={(e) => selectMatchForResults(e.target.value)}
              className="w-full max-w-md min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
            >
              <option value="">-- Choose a match --</option>
              {matches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.players.length} players) {m.prizesDistributed ? '[Distributed]' : ''}
                </option>
              ))}
            </select>
          </div>

          {selectedResultMatch && (
            <div className="space-y-4">
              <div className="text-xs text-zinc-400">
                Per Kill Reward:{' '}
                <span className="font-mono font-bold text-amber-400">
                  {formatCurrency(selectedResultMatch.perKillReward)}
                </span>{' '}
                · Status: {selectedResultMatch.status}
              </div>

              {selectedResultMatch.players.length === 0 ? (
                <p className="text-sm text-zinc-400">No players joined this match yet.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#08090B]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 text-xs text-zinc-400">
                        <th className="px-3.5 py-3">Slot</th>
                        <th className="px-3.5 py-3">Player IGN</th>
                        <th className="px-3.5 py-3">FF UID</th>
                        <th className="px-3.5 py-3">Kills</th>
                        <th className="px-3.5 py-3">Rank #</th>
                        <th className="px-3.5 py-3">Rank Prize (₹)</th>
                        <th className="px-3.5 py-3 text-right">Auto Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8 text-sm">
                      {selectedResultMatch.players.map((p) => {
                        const row = resultInputs[p.id] || {
                          kills: String(p.kills),
                          rankPosition: String(p.rankPosition),
                          rankPrize: String(p.rankPrize),
                        };
                        const total =
                          Number(row.kills || 0) * selectedResultMatch.perKillReward +
                          Number(row.rankPrize || 0);
                        return (
                          <tr key={p.id}>
                            <td className="px-3.5 py-2.5 font-mono text-xs text-zinc-400">
                              #{p.slotNumber}
                            </td>
                            <td className="px-3.5 py-2.5 font-semibold text-zinc-100">
                              {p.ign}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-xs text-zinc-400">
                              {p.ffUid}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <input
                                type="number"
                                min={0}
                                disabled={selectedResultMatch.prizesDistributed}
                                value={row.kills}
                                onChange={(e) =>
                                  setResultInputs((prev) => ({
                                    ...prev,
                                    [p.id]: { ...row, kills: e.target.value },
                                  }))
                                }
                                className="w-20 min-h-[38px] rounded-lg border border-white/10 bg-[#12151B] px-2.5 font-mono text-xs text-zinc-100"
                              />
                            </td>
                            <td className="px-3.5 py-2.5">
                              <input
                                type="number"
                                min={0}
                                disabled={selectedResultMatch.prizesDistributed}
                                value={row.rankPosition}
                                onChange={(e) =>
                                  setResultInputs((prev) => ({
                                    ...prev,
                                    [p.id]: { ...row, rankPosition: e.target.value },
                                  }))
                                }
                                className="w-20 min-h-[38px] rounded-lg border border-white/10 bg-[#12151B] px-2.5 font-mono text-xs text-zinc-100"
                              />
                            </td>
                            <td className="px-3.5 py-2.5">
                              <input
                                type="number"
                                min={0}
                                disabled={selectedResultMatch.prizesDistributed}
                                value={row.rankPrize}
                                onChange={(e) =>
                                  setResultInputs((prev) => ({
                                    ...prev,
                                    [p.id]: { ...row, rankPrize: e.target.value },
                                  }))
                                }
                                className="w-24 min-h-[38px] rounded-lg border border-white/10 bg-[#12151B] px-2.5 font-mono text-xs text-zinc-100"
                              />
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono font-bold tabular-nums text-amber-400">
                              {formatCurrency(total)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {selectedResultMatch.players.length > 0 && (
                <div className="flex justify-end">
                  {selectedResultMatch.prizesDistributed ? (
                    <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Winnings Already Distributed</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleDistributeWinnings(selectedResultMatch)}
                      className="min-h-[44px] rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-500"
                    >
                      Distribute Winnings
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DEPOSIT REQUESTS (SMART AUTO-VERIFICATION) */}
      {activeTab === 'deposits' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-2xl font-bold text-zinc-100">
                UPI Deposit Requests &amp; Auto-Verification
              </h2>
              <p className="text-xs text-zinc-400">
                Smart checks validate 12-digit numeric UTRs, screenshot proofs, and flag duplicate UTR attempts.
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Auto-Check &amp; Verify Active</span>
            </div>
          </div>

          {/* Auto-Check & Verify Filter Pills */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#12151B] p-2">
            <span className="inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-zinc-400">
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Auto-Check Filter:</span>
            </span>
            {(
              [
                { id: 'all', label: `All (${deposits.length})`, tone: 'default' },
                { id: 'pending', label: `Pending (${pendingDepositsCount})`, tone: 'amber' },
                { id: 'valid', label: `Valid Format (${validFormatDepositsCount})`, tone: 'emerald' },
                {
                  id: 'suspicious',
                  label: `Duplicate / Suspicious UTR (${suspiciousDepositsCount})`,
                  tone: 'red',
                },
              ] as const
            ).map((f) => {
              const active = depositFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDepositFilter(f.id)}
                  className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? f.tone === 'emerald'
                        ? 'bg-emerald-600 text-white'
                        : f.tone === 'red'
                        ? 'bg-red-600 text-white'
                        : 'bg-orange-600 text-white'
                      : 'bg-[#08090B] text-zinc-300 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          {filteredDeposits.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#12151B] p-10 text-center text-sm text-zinc-400">
              {deposits.length === 0
                ? 'No deposit requests submitted yet. Incoming requests from players appear here in real time.'
                : 'No deposit requests match the selected Auto-Check filter.'}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredDeposits.map((dep) => {
                const check = depositAnalysis.get(dep.id) || {
                  isAutoValid: false,
                  isDuplicate: false,
                  reason: 'Unverified format',
                };
                const isBusy = processingDepositId === dep.id;
                return (
                  <div
                    key={dep.id}
                    className={`flex flex-col gap-4 rounded-2xl border bg-[#12151B] p-5 sm:flex-row sm:items-center sm:justify-between ${
                      !check.isAutoValid && dep.status === 'Pending'
                        ? 'border-red-500/35'
                        : 'border-white/10'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`font-semibold ${
                            dep.status === 'Approved'
                              ? 'text-emerald-400'
                              : dep.status === 'Rejected'
                              ? 'text-red-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {dep.status}
                        </span>
                        <span className="text-zinc-500">·</span>
                        <span className="text-zinc-400">{formatMatchDateTime(dep.createdAt)}</span>

                        {check.isAutoValid ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            <span>Valid Format</span>
                          </span>
                        ) : (
                          <span
                            title={check.reason}
                            className="inline-flex items-center gap-1 rounded-md border border-red-500/35 bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-300"
                          >
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            <span>Duplicate / Suspicious UTR</span>
                          </span>
                        )}
                      </div>

                      <div className="font-mono text-2xl font-bold text-white tabular-nums">
                        {formatCurrency(dep.amount)}
                      </div>
                      <div className="text-xs text-zinc-300">
                        Player: <span className="font-semibold">{dep.ign}</span> ({dep.fullName}) · FF UID:{' '}
                        <span className="font-mono">{dep.ffUid}</span>
                      </div>
                      <div className="text-xs text-zinc-400">
                        UTR: <span className="font-mono font-bold text-orange-400">{dep.utrNumber}</span>
                        <span className="ml-2 text-[11px] text-zinc-500">({check.reason})</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewDeposit(dep)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#08090B] px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:border-orange-500/40"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>View Screenshot</span>
                      </button>

                      {dep.status === 'Pending' && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleProcessDeposit(dep.id, 'approve')}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{isBusy ? 'Crediting...' : 'Verify & Credit Wallet'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleProcessDeposit(dep.id, 'reject')}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/15 px-3.5 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/25 disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: WITHDRAWAL REQUESTS (ONE-CLICK UPI & BULK EXPORT) */}
      {activeTab === 'withdrawals' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-2xl font-bold text-zinc-100">
                Withdrawal Requests &amp; Bulk Payouts
              </h2>
              <p className="text-xs text-zinc-400">
                Amounts are deducted from player Winning Balance upon request. Pay via UPI intent or bulk export CSV.
              </p>
            </div>
          </div>

          {withdrawals.length > 0 && (
            <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#12151B] p-4 sm:flex-row sm:items-center sm:justify-between">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-zinc-200">
                <input
                  type="checkbox"
                  disabled={pendingWithdrawals.length === 0}
                  checked={allPendingSelected}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedWithdrawalIds(pendingWithdrawals.map((w) => w.id));
                    } else {
                      setSelectedWithdrawalIds([]);
                    }
                  }}
                  className="h-4 w-4 accent-orange-500"
                />
                <span>
                  Select All Pending ({pendingWithdrawals.length})
                  {selectedPendingWithdrawals.length > 0 && (
                    <span className="ml-2 font-mono text-amber-400">
                      · {selectedPendingWithdrawals.length} selected (
                      {formatCurrency(selectedTotalPayout)})
                    </span>
                  )}
                </span>
              </label>

              <button
                type="button"
                disabled={selectedPendingWithdrawals.length === 0 || bulkPayoutLoading}
                onClick={handleBulkApproveAndExport}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>
                  {bulkPayoutLoading
                    ? 'Processing Bulk Payout...'
                    : 'Bulk Approve & Export Selected Payouts'}
                </span>
              </button>
            </div>
          )}

          {withdrawals.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#12151B] p-10 text-center text-sm text-zinc-400">
              No withdrawal requests submitted yet.
            </div>
          ) : (
            <div className="space-y-3">
              {withdrawals.map((wd) => {
                const isPending = wd.status === 'Pending';
                const isSelected = selectedWithdrawalIds.includes(wd.id);
                const isBusy = processingWithdrawalId === wd.id;
                const upiHref = buildUpiIntentHref(wd.upiId, wd.fullName || wd.ign, wd.amount);

                return (
                  <div
                    key={wd.id}
                    className={`flex flex-col gap-4 rounded-2xl border bg-[#12151B] p-5 lg:flex-row lg:items-center lg:justify-between ${
                      isSelected ? 'border-orange-500/50' : 'border-white/10'
                    }`}
                  >
                    <div className="flex items-start gap-3.5">
                      {isPending && (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          aria-label={`Select withdrawal for ${wd.ign}`}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedWithdrawalIds((prev) =>
                                prev.includes(wd.id) ? prev : [...prev, wd.id]
                              );
                            } else {
                              setSelectedWithdrawalIds((prev) =>
                                prev.filter((id) => id !== wd.id)
                              );
                            }
                          }}
                          className="mt-1.5 h-4 w-4 shrink-0 accent-orange-500"
                        />
                      )}

                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              wd.status === 'Paid'
                                ? 'text-emerald-400'
                                : wd.status === 'Rejected'
                                ? 'text-red-400'
                                : 'text-amber-400'
                            }`}
                          >
                            {wd.status === 'Paid' ? 'Approved / Paid' : wd.status}
                          </span>
                          <span className="text-zinc-500">·</span>
                          <span className="text-zinc-400">{formatMatchDateTime(wd.createdAt)}</span>
                        </div>
                        <div className="font-mono text-2xl font-bold text-amber-400 tabular-nums">
                          {formatCurrency(wd.amount)}
                        </div>
                        <div className="text-xs text-zinc-300">
                          Player: <span className="font-semibold">{wd.ign}</span> ({wd.fullName}) · FF UID:{' '}
                          <span className="font-mono">{wd.ffUid}</span>
                        </div>
                        <div className="text-xs text-zinc-400">
                          Payout UPI / PhonePe:{' '}
                          <span className="font-mono font-bold text-zinc-100">{wd.upiId}</span>
                        </div>
                      </div>
                    </div>

                    {isPending && (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <a
                          href={upiHref}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>1-Click Pay via UPI</span>
                        </a>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={false}
                          disabled={isBusy}
                          onClick={() => handleProcessWithdrawal(wd.id, 'paid')}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-600 hover:text-white disabled:opacity-50 transition-colors"
                        >
                          <span className="inline-flex h-4 w-7 items-center rounded-full bg-black/40 p-0.5">
                            <span className="h-3 w-3 rounded-full bg-emerald-400 transition-transform" />
                          </span>
                          <span>{isBusy ? 'Saving...' : 'Confirm Paid'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleProcessWithdrawal(wd.id, 'reject')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/15 px-3.5 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/25 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Reject &amp; Refund</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: ADMIN PAYMENT SETTINGS & VAULT */}
      {activeTab === 'payment_vault' && (
        <div className="space-y-6">
          {/* Admin Collection Vault Dashboard Card */}
          <div className="rounded-2xl border border-amber-500/25 bg-[#12151B] p-5 sm:p-6 space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <Landmark className="h-4 w-4" aria-hidden="true" />
                  <span>ADMIN COLLECTION VAULT</span>
                </div>
                <h2 className="mt-1 font-display text-2xl font-bold text-white">
                  Platform Revenue &amp; Settlement Vault
                </h2>
              </div>

              <button
                type="button"
                disabled={netAvailableVaultBalance <= 0}
                onClick={() => {
                  setShowVaultWithdrawForm((v) => !v);
                  setVaultWithdrawDest((prev) => prev || pUpiId || settings.upiId);
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                <span>Withdraw Admin Balance to My Bank/UPI</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-white/10 bg-[#08090B] p-4">
                <div className="text-xs font-medium text-zinc-400">
                  Total Verified Deposits Collected
                </div>
                <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-400">
                  {formatCurrency(totalDepositsCollected)}
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  Across {deposits.filter((d) => d.status === 'Approved').length} approved deposits
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#08090B] p-4">
                <div className="text-xs font-medium text-zinc-400">
                  Total Withdrawals Paid
                </div>
                <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-orange-400">
                  {formatCurrency(totalWithdrawalsPaid)}
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  Across {withdrawals.filter((w) => w.status === 'Paid').length} paid payouts
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#08090B] p-4">
                <div className="text-xs font-medium text-zinc-400">
                  Admin Bank/UPI Withdrawn
                </div>
                <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-zinc-200">
                  {formatCurrency(totalAdminWithdrawn)}
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  {adminVaultWithdrawals.length} settlement transfers
                </div>
              </div>

              <div className="rounded-xl border border-amber-500/30 bg-[#0D1015] p-4">
                <div className="text-xs font-medium text-amber-400">
                  Net Available Admin Balance
                </div>
                <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-amber-300">
                  {rawNetVaultBalance < 0 ? '-' : ''}
                  {formatCurrency(Math.abs(rawNetVaultBalance))}
                </div>
                <div className="mt-1 text-[11px] text-zinc-400">
                  Deposits − Player Payouts − Withdrawn
                </div>
              </div>
            </div>

            {showVaultWithdrawForm && (
              <form
                onSubmit={handleVaultWithdrawSubmit}
                className="rounded-xl border border-orange-500/30 bg-[#08090B] p-4 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">
                    Withdraw Collected Funds to Personal Bank / UPI
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowVaultWithdrawForm(false)}
                    className="text-xs text-zinc-400 hover:text-white"
                  >
                    Close
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Amount (₹) · Max {formatCurrency(netAvailableVaultBalance)}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={netAvailableVaultBalance}
                      required
                      value={vaultWithdrawAmount}
                      onChange={(e) => setVaultWithdrawAmount(e.target.value)}
                      placeholder="e.g. 500"
                      className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#12151B] px-3.5 font-mono text-sm text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Destination Bank Account / UPI ID
                    </label>
                    <input
                      type="text"
                      required
                      value={vaultWithdrawDest}
                      onChange={(e) => setVaultWithdrawDest(e.target.value)}
                      placeholder="e.g. 7488132329@ybl or HDFC A/C"
                      className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#12151B] px-3.5 text-sm text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Transfer Note / Ref (Optional)
                    </label>
                    <input
                      type="text"
                      value={vaultWithdrawNote}
                      onChange={(e) => setVaultWithdrawNote(e.target.value)}
                      placeholder="e.g. Weekly bank settlement"
                      className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#12151B] px-3.5 text-sm text-zinc-100"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowVaultWithdrawForm(false)}
                    className="min-h-[40px] rounded-xl border border-white/10 px-4 py-2 text-xs text-zinc-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={vaultWithdrawLoading}
                    className="min-h-[40px] rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {vaultWithdrawLoading ? 'Recording Withdrawal...' : 'Confirm Vault Withdrawal'}
                  </button>
                </div>
              </form>
            )}

            {/* Admin Vault Withdrawal History Log */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Admin Bank / UPI Withdrawal History Log
              </h3>
              {adminVaultWithdrawals.length === 0 ? (
                <div className="rounded-xl border border-white/8 bg-[#08090B] p-5 text-xs text-zinc-400">
                  No Admin Vault withdrawals logged yet.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#08090B]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 text-xs text-zinc-400">
                        <th className="px-3.5 py-2.5">Date &amp; Time</th>
                        <th className="px-3.5 py-2.5">Amount</th>
                        <th className="px-3.5 py-2.5">Destination Bank / UPI</th>
                        <th className="px-3.5 py-2.5">Note</th>
                        <th className="px-3.5 py-2.5">Admin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8 text-xs">
                      {adminVaultWithdrawals.map((item) => (
                        <tr key={item.id}>
                          <td className="px-3.5 py-2.5 text-zinc-400 whitespace-nowrap">
                            {formatMatchDateTime(item.createdAt)}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono font-bold text-amber-400 whitespace-nowrap">
                            {formatCurrency(item.amount)}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-zinc-200 whitespace-nowrap">
                            {item.destination}
                          </td>
                          <td className="px-3.5 py-2.5 text-zinc-300">
                            {item.note || '—'}
                          </td>
                          <td className="px-3.5 py-2.5 text-zinc-400 whitespace-nowrap">
                            {item.adminEmail}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Official UPI ID & QR Code Settings (settings/payment) */}
          <form
            onSubmit={handleSavePaymentSettings}
            className="rounded-2xl border border-white/10 bg-[#12151B] p-5 sm:p-6 space-y-5"
          >
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-orange-400">
                <QrCode className="h-4 w-4" aria-hidden="true" />
                <span>OFFICIAL DEPOSIT GATEWAY (settings/payment)</span>
              </div>
              <h2 className="mt-1 font-display text-2xl font-bold text-white">
                Official UPI ID &amp; PhonePe QR Code
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Changes saved here automatically update the QR code and UPI ID displayed on every player&apos;s Deposit page.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-5 flex flex-col items-center rounded-2xl border border-white/10 bg-[#08090B] p-5 text-center">
                <span className="text-xs font-semibold text-zinc-300">
                  Live Player Deposit QR Preview
                </span>
                <div className="mt-3 rounded-2xl bg-white p-3 shadow-lg">
                  {pQrImage || pFallbackQrUrl ? (
                    <img
                      src={pQrImage || pFallbackQrUrl}
                      alt={`Official UPI QR for ${pUpiId}`}
                      className="h-44 w-44 object-contain"
                    />
                  ) : (
                    <div className="flex h-44 w-44 items-center justify-center text-xs text-zinc-500">
                      Generating QR...
                    </div>
                  )}
                </div>
                <div className="mt-3 text-xs font-bold text-white">{pUpiName}</div>
                <div className="font-mono text-xs font-semibold text-orange-400">{pUpiId}</div>
              </div>

              <div className="lg:col-span-7 space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Official UPI ID
                    </label>
                    <input
                      type="text"
                      required
                      value={pUpiId}
                      onChange={(e) => setPUpiId(e.target.value)}
                      placeholder="7488132329@ybl"
                      className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Account Name
                    </label>
                    <input
                      type="text"
                      required
                      value={pUpiName}
                      onChange={(e) => setPUpiName(e.target.value)}
                      placeholder="RAJNISH KUMAR"
                      className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Upload Custom Official QR Code Image (PNG / JPG / WEBP)
                  </label>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-[#08090B] px-4 py-2 text-xs font-semibold text-zinc-200 hover:border-orange-500/40">
                      <Upload className="h-4 w-4" />
                      <span>Upload Official QR Image</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => handleQrUpload(e, 'payment')}
                        className="sr-only"
                      />
                    </label>
                    {pQrImage && (
                      <button
                        type="button"
                        onClick={() => setPQrImage('')}
                        className="min-h-[40px] rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
                      >
                        Reset to Auto-Generated QR
                      </button>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={paymentSaving}
                  className="min-h-[48px] rounded-xl bg-orange-600 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-500 disabled:opacity-50"
                >
                  {paymentSaving ? 'Saving Official QR & UPI...' : 'Save Official Payment Settings'}
                </button>
              </div>
            </div>
          </form>

          {/* Automatic Gmail & Browser Alert Configuration Card */}
          <div className="rounded-2xl border border-white/10 bg-[#12151B] p-5 sm:p-6 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  <span>AUTOMATIC GMAIL NOTIFICATIONS</span>
                </div>
                <h2 className="mt-1 font-display text-2xl font-bold text-white">
                  Deposit &amp; Withdrawal Gmail Alerts
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Automatically sends an instant email to{' '}
                  <span className="font-mono font-semibold text-zinc-200">
                    {emailNotifyStatus?.recipientEmail || 'rajnishkumar83645382@gmail.com'}
                  </span>{' '}
                  whenever any player submits a Deposit or Withdrawal request.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {adminBrowserNotifPerm !== 'granted' && adminBrowserNotifPerm !== 'unsupported' && (
                  <button
                    type="button"
                    onClick={handleEnableAdminBrowserAlerts}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25"
                  >
                    <Bell className="h-3.5 w-3.5" />
                    <span>Enable Browser Alerts</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={emailTestLoading}
                  onClick={handleSendTestEmail}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{emailTestLoading ? 'Sending Test Alert...' : 'Send Test Gmail Alert'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-white/10 bg-[#08090B] p-3.5">
                <div className="text-[11px] font-medium text-zinc-400">Recipient Gmail</div>
                <div className="mt-1 font-mono text-xs font-semibold text-zinc-100 break-all">
                  {emailNotifyStatus?.recipientEmail || 'rajnishkumar83645382@gmail.com'}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#08090B] p-3.5">
                <div className="text-[11px] font-medium text-zinc-400">SMTP Delivery Status</div>
                <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold">
                  {emailNotifyStatus?.configured ? (
                    <span className="text-emerald-400">
                      Active ({emailNotifyStatus.senderEmailMasked})
                    </span>
                  ) : (
                    <span className="text-amber-400">Needs SMTP_USER &amp; SMTP_PASS Secrets</span>
                  )}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#08090B] p-3.5">
                <div className="text-[11px] font-medium text-zinc-400">Live Browser Alerts</div>
                <div className="mt-1 text-xs font-semibold text-zinc-200">
                  {adminBrowserNotifPerm === 'granted'
                    ? 'Active when Admin tab is open'
                    : adminBrowserNotifPerm === 'denied'
                    ? 'Blocked in browser settings'
                    : 'Click Enable Browser Alerts'}
                </div>
              </div>
            </div>

            {emailNotifyStatus && !emailNotifyStatus.configured && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-200">
                To deliver automatic emails into Gmail, add <code className="font-mono font-bold">SMTP_USER</code> (your sender Gmail address) and <code className="font-mono font-bold">SMTP_PASS</code> (a 16-character Google App Password) in your app&apos;s Secrets panel, then click <strong>Send Test Gmail Alert</strong>.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: PLAYERS DIRECTORY */}
      {activeTab === 'players' && (
        <div className="rounded-2xl border border-white/10 bg-[#12151B] p-5 sm:p-6">
          <h2 className="font-display text-2xl font-bold text-zinc-100">
            Registered Players ({players.length})
          </h2>
          {players.length === 0 ? (
            <p className="mt-4 text-sm text-zinc-400">No players registered yet.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-xs text-zinc-400">
                    <th className="px-3 py-3">IGN</th>
                    <th className="px-3 py-3">Full Name</th>
                    <th className="px-3 py-3">FF UID</th>
                    <th className="px-3 py-3">Mobile / Email</th>
                    <th className="px-3 py-3 text-right">Deposit</th>
                    <th className="px-3 py-3 text-right">Winning</th>
                    <th className="px-3 py-3 text-right">Kills</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8 text-sm">
                  {players.map((p) => (
                    <tr key={p.uid}>
                      <td className="px-3 py-3 font-semibold text-zinc-100">{p.ign}</td>
                      <td className="px-3 py-3 text-zinc-300">{p.fullName}</td>
                      <td className="px-3 py-3 font-mono text-xs text-zinc-400">{p.ffUid}</td>
                      <td className="px-3 py-3 text-xs text-zinc-400">{p.email}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-zinc-200">
                        {formatCurrency(p.depositBalance)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-amber-400">
                        {formatCurrency(p.winningBalance)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-zinc-200">
                        {p.totalKills}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: APP SETTINGS */}
      {activeTab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="max-w-3xl space-y-4 rounded-2xl border border-white/10 bg-[#12151B] p-6"
        >
          <h2 className="font-display text-2xl font-bold text-zinc-100">
            Platform Settings (Synced Live to Cloud)
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Official UPI ID
              </label>
              <input
                type="text"
                required
                value={sUpiId}
                onChange={(e) => setSUpiId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                UPI Account Name
              </label>
              <input
                type="text"
                required
                value={sUpiName}
                onChange={(e) => setSUpiName(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Custom PhonePe QR Code Image (Optional Override)
            </label>
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-[#08090B] px-4 py-2 text-xs font-semibold text-zinc-200 hover:border-orange-500/40">
                <Upload className="h-4 w-4" />
                <span>Upload QR Image</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => handleQrUpload(e, 'settings')}
                  className="sr-only"
                />
              </label>
              {sQrImage && (
                <div className="flex items-center gap-3">
                  <img
                    src={sQrImage}
                    alt="Custom UPI QR preview"
                    className="h-14 w-14 rounded-lg border border-white/10 bg-white object-contain p-1"
                  />
                  <button
                    type="button"
                    onClick={() => setSQrImage('')}
                    className="text-xs text-red-400 hover:underline"
                  >
                    Use Auto-Generated UPI QR
                  </button>
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Official WhatsApp Support / Channel Link
            </label>
            <input
              type="url"
              required
              value={sWhatsapp}
              onChange={(e) => setSWhatsapp(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Referral Bonus Amount (₹)
              </label>
              <input
                type="number"
                min={0}
                required
                value={sRefBonus}
                onChange={(e) => setSRefBonus(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Minimum Withdrawal Limit (₹)
              </label>
              <input
                type="number"
                min={1}
                required
                value={sMinWithdraw}
                onChange={(e) => setSMinWithdraw(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Top Announcement Banner Text
            </label>
            <textarea
              rows={3}
              value={sAnnouncement}
              onChange={(e) => setSAnnouncement(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#08090B] p-3.5 text-sm text-zinc-100"
            />
          </div>

          <button
            type="submit"
            className="min-h-[48px] rounded-xl bg-orange-600 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-500"
          >
            Save App Settings
          </button>
        </form>
      )}

      {/* Match Create / Edit Modal */}
      {showMatchForm && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl rounded-t-3xl border border-white/10 bg-[#12151B] p-6 shadow-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/8">
              <h2 className="font-display text-2xl font-bold text-white">
                {editingMatch ? 'Edit Match & Room Vault' : 'Create New Tournament'}
              </h2>
              <button
                type="button"
                onClick={() => setShowMatchForm(false)}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={saveMatch} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Match Title
                </label>
                <input
                  type="text"
                  required
                  value={mTitle}
                  onChange={(e) => setMTitle(e.target.value)}
                  placeholder="e.g. Bermuda Night Showdown #1"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Mode
                  </label>
                  <select
                    value={mMode}
                    onChange={(e) => setMMode(e.target.value as MatchMode)}
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3 text-sm text-zinc-100"
                  >
                    {MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Map
                  </label>
                  <select
                    value={mMap}
                    onChange={(e) => setMMap(e.target.value as MapName)}
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3 text-sm text-zinc-100"
                  >
                    {MAPS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Status
                  </label>
                  <select
                    value={mStatus}
                    onChange={(e) => setMStatus(e.target.value as MatchStatus)}
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3 text-sm text-zinc-100"
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Date &amp; Exact Time
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={mDate}
                    onChange={(e) => setMDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Total Slots (2–100)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    required
                    value={mTotalSlots}
                    onChange={(e) => setMTotalSlots(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Entry Fee (₹0 = Free)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={mEntryFee}
                    onChange={(e) => setMEntryFee(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Per Kill Reward (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={mPerKill}
                    onChange={(e) => setMPerKill(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Total Prize Pool (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={mPrizePool}
                    onChange={(e) => setMPrizePool(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#08090B] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">
                    Room ID &amp; Password Manager
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-amber-400">
                    <input
                      type="checkbox"
                      checked={mRoomPublished}
                      onChange={(e) => setMRoomPublished(e.target.checked)}
                      className="h-4 w-4 accent-orange-500"
                    />
                    <span>Publish to Joined Players</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={mRoomId}
                    onChange={(e) => setMRoomId(e.target.value)}
                    placeholder="Custom Room ID"
                    className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#12151B] px-3.5 font-mono text-sm text-zinc-100"
                  />
                  <input
                    type="text"
                    value={mRoomPass}
                    onChange={(e) => setMRoomPass(e.target.value)}
                    placeholder="Room Password"
                    className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#12151B] px-3.5 font-mono text-sm text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Match Rules
                </label>
                <textarea
                  rows={3}
                  value={mRules}
                  onChange={(e) => setMRules(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#08090B] p-3.5 text-sm text-zinc-100"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowMatchForm(false)}
                  className="min-h-[44px] rounded-xl border border-white/10 px-4 py-2 text-sm text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-orange-600 px-6 py-2 text-sm font-semibold text-white hover:bg-orange-500"
                >
                  {editingMatch ? 'Save Match Changes' : 'Publish Match'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Joined Players Lobby Modal */}
      {viewPlayersMatch && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="joined-players-modal-title"
        >
          <div className="flex w-full max-w-5xl flex-col rounded-t-3xl border border-white/10 bg-[#12151B] shadow-2xl sm:rounded-2xl max-h-[92vh]">
            <div className="flex items-start justify-between gap-4 border-b border-white/8 p-5 sm:p-6">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span className="font-semibold text-orange-400">{viewPlayersMatch.status}</span>
                  <span>·</span>
                  <span>{viewPlayersMatch.mode}</span>
                  <span>·</span>
                  <span>{viewPlayersMatch.mapName}</span>
                  <span>·</span>
                  <span>Entry: {formatCurrency(viewPlayersMatch.entryFee)}</span>
                </div>
                <h2
                  id="joined-players-modal-title"
                  className="mt-1 font-display text-2xl font-bold text-white"
                >
                  Joined Players · {viewPlayersMatch.title}
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
                  {viewPlayersMatch.players.length} of {viewPlayersMatch.totalSlots} slots filled ·{' '}
                  {formatMatchDateTime(viewPlayersMatch.scheduledAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setViewPlayersMatchId(null);
                  setKickCandidate(null);
                  setPlayersModalMsg(null);
                }}
                aria-label="Close joined players modal"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
              {/* Top Action Bar with Copy All UIDs */}
              <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#08090B] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs text-zinc-300">
                  Verify players in your Free Fire Custom Room lobby before starting the match.
                </div>
                <button
                  type="button"
                  disabled={viewPlayersMatch.players.length === 0}
                  onClick={() =>
                    handleCopyValue(
                      'all_uids',
                      viewPlayersMatch.players
                        .map((p) => p.ffUid)
                        .filter(Boolean)
                        .join('\n')
                    )
                  }
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {copiedKey === 'all_uids' ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Copied {viewPlayersMatch.players.length} UIDs!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy All UIDs</span>
                    </>
                  )}
                </button>
              </div>

              {playersModalMsg && (
                <div
                  className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 text-xs font-medium ${
                    playersModalMsg.type === 'ok'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-red-500/30 bg-red-500/10 text-red-300'
                  }`}
                >
                  <span>{playersModalMsg.text}</span>
                  <button
                    type="button"
                    onClick={() => setPlayersModalMsg(null)}
                    className="underline opacity-80 hover:opacity-100"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Remove / Kick Player Confirmation Bar */}
              {kickCandidate && (
                <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-4 space-y-3">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-semibold text-red-200">
                        Remove / Kick {kickCandidate.ign} (Slot #{kickCandidate.slotNumber} · UID:{' '}
                        <span className="font-mono">{kickCandidate.ffUid}</span>)?
                      </p>
                      <p className="text-xs text-red-300/80">
                        This removes the player from the match roster and frees their slot immediately.
                      </p>
                    </div>
                  </div>

                  {viewPlayersMatch.entryFee > 0 && (
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-200">
                      <input
                        type="checkbox"
                        checked={kickRefund}
                        onChange={(e) => setKickRefund(e.target.checked)}
                        className="h-4 w-4 accent-orange-500"
                      />
                      <span>
                        Refund entry fee ({formatCurrency(viewPlayersMatch.entryFee)}) to player&apos;s Deposit Balance
                      </span>
                    </label>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={kickLoading}
                      onClick={handleConfirmKickPlayer}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      <span>{kickLoading ? 'Removing...' : 'Confirm Remove / Kick'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={kickLoading}
                      onClick={() => setKickCandidate(null)}
                      className="min-h-[38px] rounded-xl border border-white/10 bg-[#08090B] px-4 py-2 text-xs font-semibold text-zinc-300 hover:bg-white/5"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {viewPlayersMatch.players.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-[#08090B] p-10 text-center text-sm text-zinc-400">
                  No players have joined this match yet.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#08090B]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 text-xs text-zinc-400">
                        <th className="px-3.5 py-3 whitespace-nowrap">Slot</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Player Full Name</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Free Fire IGN</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Free Fire UID</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Mobile / Contact</th>
                        <th className="px-3.5 py-3 whitespace-nowrap">Joined Date &amp; Time</th>
                        <th className="px-3.5 py-3 text-right whitespace-nowrap">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8 text-sm">
                      {viewPlayersMatch.players.map((p) => {
                        const profile = playersByUid.get(p.userId);
                        const fullName = profile?.fullName || p.ign || '—';
                        const contact = profile?.email || '—';
                        const ignKey = `ign_${p.id}`;
                        const uidKey = `uid_${p.id}`;
                        return (
                          <tr key={p.id} className="hover:bg-white/[0.02]">
                            <td className="px-3.5 py-3 font-mono text-xs font-bold text-amber-400 whitespace-nowrap">
                              #{p.slotNumber}
                            </td>
                            <td className="px-3.5 py-3 font-medium text-zinc-200 whitespace-nowrap">
                              {fullName}
                            </td>
                            <td className="px-3.5 py-3 whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <span className="font-semibold text-white">{p.ign}</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyValue(ignKey, p.ign)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#12151B] px-2 py-1 text-[11px] font-semibold text-zinc-300 hover:border-orange-500/40 hover:text-white"
                                >
                                  {copiedKey === ignKey ? (
                                    <>
                                      <Check className="h-3 w-3 text-emerald-400" />
                                      <span className="text-emerald-400">Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" />
                                      <span>Copy IGN</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </td>
                            <td className="px-3.5 py-3 whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <span className="font-mono text-xs text-zinc-200">{p.ffUid}</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyValue(uidKey, p.ffUid)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#12151B] px-2 py-1 text-[11px] font-semibold text-zinc-300 hover:border-orange-500/40 hover:text-white"
                                >
                                  {copiedKey === uidKey ? (
                                    <>
                                      <Check className="h-3 w-3 text-emerald-400" />
                                      <span className="text-emerald-400">Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" />
                                      <span>Copy UID</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </td>
                            <td className="px-3.5 py-3 font-mono text-xs text-zinc-300 whitespace-nowrap">
                              {contact}
                            </td>
                            <td className="px-3.5 py-3 text-xs text-zinc-400 whitespace-nowrap">
                              {p.joinedAt ? formatMatchDateTime(p.joinedAt) : 'Just now'}
                            </td>
                            <td className="px-3.5 py-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                disabled={viewPlayersMatch.prizesDistributed}
                                onClick={() => {
                                  setKickCandidate(p);
                                  setKickRefund(viewPlayersMatch.entryFee > 0);
                                  setPlayersModalMsg(null);
                                }}
                                title={
                                  viewPlayersMatch.prizesDistributed
                                    ? 'Prizes already distributed'
                                    : 'Remove player from match'
                                }
                                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <UserX className="h-3.5 w-3.5" />
                                <span>Remove / Kick Player</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Payment Screenshot Preview Modal */}
      {previewDeposit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#12151B] p-5">
            <div className="flex items-center justify-between pb-3 border-b border-white/8">
              <div>
                <h3 className="font-display text-xl font-bold text-white">
                  Payment Screenshot · {formatCurrency(previewDeposit.amount)}
                </h3>
                <p className="text-xs font-mono text-zinc-400">
                  UTR: {previewDeposit.utrNumber} · {previewDeposit.ign}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDeposit(null)}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 flex justify-center rounded-xl bg-[#08090B] p-3">
              <img
                src={previewDeposit.screenshotData}
                alt={`Payment proof for UTR ${previewDeposit.utrNumber}`}
                className="max-h-[65vh] rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
