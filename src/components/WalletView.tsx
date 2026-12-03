import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ImagePlus,
  QrCode,
  Wallet as WalletIcon,
  XCircle,
} from 'lucide-react';
import { formatCurrency, formatMatchDateTime, readImageAsDataUrl } from '../lib/api';
import {
  checkUtrAlreadyUsed,
  submitDepositRequest,
  submitWithdrawalRequest,
} from '../lib/store';
import type { PublicSettings, UserProfile, WalletTransaction } from '../types';
import { WhatsAppBannerCard } from './WhatsAppSupport';

interface WalletViewProps {
  user: UserProfile | null;
  settings: PublicSettings;
  transactions: WalletTransaction[];
  onRequireAuth: () => void;
}

export function WalletView({
  user,
  settings,
  transactions,
  onRequireAuth,
}: WalletViewProps) {
  const [tab, setTab] = useState<'deposit' | 'withdraw'>('deposit');
  const [generatedQrUrl, setGeneratedQrUrl] = useState<string>('');
  const [copiedUpi, setCopiedUpi] = useState(false);

  const [depositAmount, setDepositAmount] = useState('');
  const [utrNumber, setUtrNumber] = useState('');
  const [utrDuplicateStatus, setUtrDuplicateStatus] = useState<'idle' | 'checking' | 'duplicate' | 'unique'>('idle');
  const [screenshotData, setScreenshotData] = useState('');
  const [depositLoading, setDepositLoading] = useState(false);
  const [depositMsg, setDepositMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawUpi, setWithdrawUpi] = useState('');
  const [withdrawLoading, setWithdrawLoading] = useState(false);
  const [withdrawMsg, setWithdrawMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const clean = utrNumber.trim();
    if (!/^\d{12}$/.test(clean)) {
      setUtrDuplicateStatus('idle');
      return;
    }
    let cancelled = false;
    setUtrDuplicateStatus('checking');
    checkUtrAlreadyUsed(clean)
      .then((exists) => {
        if (!cancelled) {
          setUtrDuplicateStatus(exists ? 'duplicate' : 'unique');
        }
      })
      .catch(() => {
        if (!cancelled) setUtrDuplicateStatus('idle');
      });
    return () => {
      cancelled = true;
    };
  }, [utrNumber]);

  useEffect(() => {
    const upiDeepLink = `upi://pay?pa=${encodeURIComponent(
      settings.upiId
    )}&pn=${encodeURIComponent(settings.upiAccountName)}&cu=INR`;
    QRCode.toDataURL(upiDeepLink, {
      width: 280,
      margin: 2,
      color: { dark: '#0B0D11', light: '#FFFFFF' },
    })
      .then((url) => setGeneratedQrUrl(url))
      .catch(() => setGeneratedQrUrl(''));
  }, [settings.upiId, settings.upiAccountName]);

  async function copyUpiId() {
    try {
      await navigator.clipboard.writeText(settings.upiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 1800);
    } catch {
      // ignore
    }
  }

  async function handleScreenshotPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setDepositMsg(null);
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setScreenshotData(dataUrl);
    } catch (err: unknown) {
      setDepositMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to process screenshot.',
      });
    }
  }

  async function handleDepositSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setDepositMsg(null);

    const parsedAmount = Number(depositAmount.trim());
    const cleanUtr = utrNumber.trim();
    if (!Number.isInteger(parsedAmount) || parsedAmount < 10 || parsedAmount > 100000) {
      setDepositMsg({
        type: 'err',
        text: 'Deposit amount must be a whole rupee amount between ₹10 and ₹1,00,000.',
      });
      return;
    }
    if (!/^\d{12}$/.test(cleanUtr)) {
      setDepositMsg({
        type: 'err',
        text: 'UTR / Transaction ID must be strictly 12 numeric digits.',
      });
      return;
    }
    if (!screenshotData) {
      setDepositMsg({
        type: 'err',
        text: 'Please upload your payment screenshot before submitting.',
      });
      return;
    }

    setDepositLoading(true);
    try {
      const alreadyUsed = await checkUtrAlreadyUsed(cleanUtr);
      if (alreadyUsed) {
        setUtrDuplicateStatus('duplicate');
        throw new Error(
          `UTR ${cleanUtr} has already been submitted. Duplicate UTR numbers are not allowed.`
        );
      }

      await submitDepositRequest(user, {
        amount: parsedAmount,
        utrNumber: cleanUtr,
        screenshotData,
      });
      setDepositAmount('');
      setUtrNumber('');
      setUtrDuplicateStatus('idle');
      setScreenshotData('');
      setDepositMsg({
        type: 'ok',
        text: 'Deposit request sent to the Admin Panel in real time! Balance updates automatically once approved.',
      });
    } catch (err: unknown) {
      setDepositMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Deposit submission failed.',
      });
    } finally {
      setDepositLoading(false);
    }
  }

  async function handleWithdrawSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setWithdrawMsg(null);

    const trimmedAmount = withdrawAmount.trim();
    const parsedAmount = Number(trimmedAmount);
    const trimmedUpi = withdrawUpi.trim();
    const minLimit = Math.max(1, Math.trunc(settings.minWithdrawal || 1));

    if (!trimmedAmount || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setWithdrawMsg({
        type: 'err',
        text: 'Please enter a withdrawal amount greater than ₹0.',
      });
      return;
    }
    if (!Number.isInteger(parsedAmount)) {
      setWithdrawMsg({
        type: 'err',
        text: 'Please enter a whole rupee amount (no decimals).',
      });
      return;
    }
    if (parsedAmount < minLimit) {
      setWithdrawMsg({
        type: 'err',
        text: `Minimum withdrawal limit is ₹${minLimit}.`,
      });
      return;
    }
    if (parsedAmount > user.winningBalance) {
      setWithdrawMsg({
        type: 'err',
        text: `Insufficient Winning Balance. Available: ${formatCurrency(user.winningBalance)}.`,
      });
      return;
    }
    if (!trimmedUpi || trimmedUpi.length < 5 || trimmedUpi.length > 80) {
      setWithdrawMsg({
        type: 'err',
        text: 'Please enter a valid UPI ID (e.g. yourname@ybl) or PhonePe number.',
      });
      return;
    }

    setWithdrawLoading(true);
    try {
      await submitWithdrawalRequest(user, minLimit, {
        amount: parsedAmount,
        upiId: trimmedUpi,
      });
      setWithdrawAmount('');
      setWithdrawUpi('');
      setWithdrawMsg({
        type: 'ok',
        text: 'Withdrawal request submitted! Amount will be sent to your UPI ID shortly.',
      });
    } catch (err: unknown) {
      let message = 'Withdrawal request failed. Please try again.';
      if (err instanceof Error) {
        try {
          const parsed = JSON.parse(err.message);
          message =
            parsed && typeof parsed.error === 'string'
              ? parsed.error
              : err.message;
        } catch {
          message = err.message;
        }
      }
      setWithdrawMsg({
        type: 'err',
        text: message,
      });
    } finally {
      setWithdrawLoading(false);
    }
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#12151B] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-orange-500/15 text-orange-400">
            <WalletIcon className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-display text-2xl font-bold text-zinc-100">
            Sign In to Access Your Wallet
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-zinc-400">
            Add funds via PhonePe / UPI QR, track UTR verification status in real time, and withdraw tournament winnings directly to your UPI ID.
          </p>
          <button
            type="button"
            onClick={onRequireAuth}
            className="mt-5 min-h-[44px] rounded-xl bg-orange-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-orange-500"
          >
            Sign Up / Login
          </button>
        </div>
        <WhatsAppBannerCard whatsappLink={settings.whatsappLink} />
      </div>
    );
  }

  const qrSrc = settings.upiQrImage || generatedQrUrl;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-[#12151B] p-5">
          <div className="text-xs font-medium text-zinc-400">Deposit Balance</div>
          <div className="mt-1.5 font-mono text-3xl font-bold tabular-nums text-zinc-100">
            {formatCurrency(user.depositBalance)}
          </div>
          <p className="mt-1 text-xs text-zinc-500">Used for tournament entry fees</p>
        </div>

        <div className="rounded-2xl border border-amber-500/25 bg-[#12151B] p-5">
          <div className="text-xs font-medium text-amber-400">Winning Balance</div>
          <div className="mt-1.5 font-mono text-3xl font-bold tabular-nums text-amber-400">
            {formatCurrency(user.winningBalance)}
          </div>
          <p className="mt-1 text-xs text-zinc-400">
            Withdrawable · Min {formatCurrency(settings.minWithdrawal)}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#12151B] p-5">
          <div className="text-xs font-medium text-zinc-400">Total Playable</div>
          <div className="mt-1.5 font-mono text-3xl font-bold tabular-nums text-orange-400">
            {formatCurrency(user.depositBalance + user.winningBalance)}
          </div>
          <p className="mt-1 text-xs text-zinc-500">Combined entry power</p>
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#12151B] p-5 sm:p-6">
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/8 bg-[#08090B] p-1 max-w-md">
          <button
            type="button"
            onClick={() => setTab('deposit')}
            className={`min-h-[44px] rounded-lg px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap ${
              tab === 'deposit'
                ? 'bg-orange-600 text-white'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Add Money (UPI QR)
          </button>
          <button
            type="button"
            onClick={() => setTab('withdraw')}
            className={`min-h-[44px] rounded-lg px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap ${
              tab === 'withdraw'
                ? 'bg-orange-600 text-white'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Withdraw Winnings
          </button>
        </div>

        {tab === 'deposit' ? (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#0B0D11] p-5 flex flex-col items-center text-center">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
                <QrCode className="h-4 w-4 text-orange-400" aria-hidden="true" />
                <span>PhonePe / UPI Payment QR</span>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                Scan with PhonePe, GPay, or Paytm
              </p>

              <div className="mt-4 rounded-2xl bg-white p-3.5 shadow-lg">
                {qrSrc ? (
                  <img
                    src={qrSrc}
                    alt={`UPI QR Code for ${settings.upiId}`}
                    className="h-48 w-48 object-contain"
                  />
                ) : (
                  <div className="flex h-48 w-48 items-center justify-center text-xs text-zinc-600">
                    Generating QR...
                  </div>
                )}
              </div>

              <div className="mt-4 w-full space-y-2 rounded-xl border border-white/8 bg-[#12151B] p-3.5 text-left">
                <div className="text-[11px] text-zinc-400">Account Name</div>
                <div className="text-sm font-bold text-zinc-100">
                  {settings.upiAccountName}
                </div>
                <div className="pt-1 text-[11px] text-zinc-400">Official UPI ID</div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-orange-400 truncate">
                    {settings.upiId}
                  </span>
                  <button
                    type="button"
                    onClick={copyUpiId}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#08090B] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-orange-500/40"
                  >
                    {copiedUpi ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy UPI ID</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <form onSubmit={handleDepositSubmit} noValidate className="lg:col-span-7 space-y-4">
              <div>
                <h3 className="font-display text-2xl font-bold text-zinc-100">
                  Submit Deposit Verification
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Pay using the QR code or UPI ID, then submit your 12-digit UTR and payment screenshot.
                </p>
              </div>

              {depositMsg && (
                <div
                  role="alert"
                  className={`rounded-xl border px-4 py-3 text-sm ${
                    depositMsg.type === 'ok'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-red-500/30 bg-red-500/10 text-red-300'
                  }`}
                >
                  {depositMsg.text}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Deposit Amount (₹)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={100000}
                    required
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                    placeholder="e.g. 100"
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-zinc-300">
                      12-Digit UTR / Transaction ID
                    </label>
                    <span className="font-mono text-[11px] text-zinc-500">
                      {utrNumber.length}/12
                    </span>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={12}
                    value={utrNumber}
                    onChange={(e) => {
                      setUtrNumber(e.target.value.replace(/\D/g, '').slice(0, 12));
                      if (depositMsg?.type === 'err') setDepositMsg(null);
                    }}
                    placeholder="12-digit UTR number"
                    className={`w-full min-h-[44px] rounded-xl border bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100 focus:outline-none ${
                      utrDuplicateStatus === 'duplicate'
                        ? 'border-red-500/60 focus:border-red-500'
                        : utrDuplicateStatus === 'unique'
                        ? 'border-emerald-500/50 focus:border-emerald-500'
                        : 'border-white/10 focus:border-orange-500'
                    }`}
                  />
                  {utrDuplicateStatus === 'checking' && (
                    <p className="mt-1 text-[11px] text-zinc-400">Checking UTR uniqueness...</p>
                  )}
                  {utrDuplicateStatus === 'duplicate' && (
                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-red-400">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span>Duplicate UTR: already submitted before.</span>
                    </p>
                  )}
                  {utrDuplicateStatus === 'unique' && (
                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      <span>12-digit UTR format verified &amp; unique.</span>
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Payment Screenshot (PNG / JPG / WEBP)
                </label>
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-white/20 bg-[#08090B] p-5 text-center transition-colors hover:border-orange-500/50">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleScreenshotPick}
                    className="sr-only"
                  />
                  {screenshotData ? (
                    <div className="flex flex-col items-center gap-2">
                      <img
                        src={screenshotData}
                        alt="Uploaded payment receipt preview"
                        className="max-h-40 rounded-lg border border-white/10 object-contain"
                      />
                      <span className="text-xs font-medium text-emerald-400">
                        Screenshot attached · Click to replace
                      </span>
                    </div>
                  ) : (
                    <>
                      <ImagePlus className="h-6 w-6 text-zinc-400" aria-hidden="true" />
                      <span className="mt-2 text-xs font-medium text-zinc-300">
                        Upload Payment Screenshot
                      </span>
                      <span className="mt-0.5 text-[11px] text-zinc-500">
                        Admin verifies UTR &amp; screenshot in real time
                      </span>
                    </>
                  )}
                </label>
              </div>

              <button
                type="submit"
                disabled={depositLoading || utrDuplicateStatus === 'duplicate'}
                className="w-full min-h-[48px] rounded-xl bg-orange-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {depositLoading ? 'Submitting Request...' : 'Submit Deposit Request'}
              </button>
            </form>
          </div>
        ) : (
          <form onSubmit={handleWithdrawSubmit} noValidate className="mt-6 max-w-xl space-y-4">
            <div>
              <h3 className="font-display text-2xl font-bold text-zinc-100">
                Withdraw Tournament Winnings
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Available Winning Balance: {formatCurrency(user.winningBalance)} · Minimum Withdrawal: {formatCurrency(settings.minWithdrawal)}
              </p>
            </div>

            {withdrawMsg && (
              <div
                role="alert"
                className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium ${
                  withdrawMsg.type === 'ok'
                    ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                    : 'border-red-500/35 bg-red-500/15 text-red-300'
                }`}
              >
                {withdrawMsg.type === 'ok' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                )}
                <span>{withdrawMsg.text}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Withdrawal Amount (₹)
              </label>
              <input
                type="number"
                inputMode="numeric"
                step={1}
                value={withdrawAmount}
                onChange={(e) => {
                  setWithdrawAmount(e.target.value);
                  if (withdrawMsg?.type === 'err') setWithdrawMsg(null);
                }}
                placeholder={`Minimum ₹${settings.minWithdrawal}`}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 font-mono text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Your UPI ID or PhonePe Number
              </label>
              <input
                type="text"
                value={withdrawUpi}
                onChange={(e) => {
                  setWithdrawUpi(e.target.value);
                  if (withdrawMsg?.type === 'err') setWithdrawMsg(null);
                }}
                placeholder="e.g. yourname@ybl or 9876543210"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#08090B] px-3.5 text-sm text-zinc-100 focus:border-orange-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={withdrawLoading}
              className="w-full min-h-[48px] rounded-xl bg-orange-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              {withdrawLoading ? 'Submitting Withdrawal...' : 'Withdraw'}
            </button>
          </form>
        )}
      </div>

      {/* Real-Time Transaction History */}
      <section className="rounded-2xl border border-white/10 bg-[#12151B] p-5 sm:p-6">
        <h3 className="font-display text-2xl font-bold text-zinc-100">
          Transaction History
        </h3>

        {transactions.length === 0 ? (
          <p className="mt-4 text-sm text-zinc-400">
            No transactions yet. Submit a UPI deposit or join a tournament to see your activity here.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-white/8">
            {transactions.map((tx) => {
              const isCredit = tx.direction === 'credit';
              return (
                <div
                  key={tx.id}
                  className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        isCredit
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-orange-500/15 text-orange-400'
                      }`}
                    >
                      {isCredit ? (
                        <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">{tx.type}</div>
                      <div className="text-xs text-zinc-400">{tx.description}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        {formatMatchDateTime(tx.createdAt)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 sm:justify-end">
                    <StatusBadge status={tx.status} />
                    <span
                      className={`font-mono text-sm font-bold tabular-nums ${
                        isCredit ? 'text-emerald-400' : 'text-zinc-200'
                      }`}
                    >
                      {isCredit ? '+' : '-'}
                      {formatCurrency(tx.amount)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <WhatsAppBannerCard whatsappLink={settings.whatsappLink} />
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'Approved' || status === 'Completed' || status === 'Paid') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }
  if (status === 'Rejected') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-400">
        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Rejected</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-400">
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Pending</span>
    </span>
  );
}
