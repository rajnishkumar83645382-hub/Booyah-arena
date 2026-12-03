import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  Bell,
  Gift,
  Megaphone,
  Shield,
  Swords,
  Trophy,
  User,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { AuthModal } from './components/AuthModal';
import { MatchesView } from './components/MatchesView';
import { ProfileView } from './components/ProfileView';
import { LeaderboardView, ReferView } from './components/ReferAndLeaderboardView';
import { FloatingWhatsAppButton } from './components/WhatsAppSupport';
import { WalletView } from './components/WalletView';
import { formatCurrency } from './lib/api';
import { auth } from './lib/firebase';
import {
  getNotificationPermission,
  requestBrowserNotificationPermission,
  triggerWebNotification,
  type BrowserNotificationPermission,
} from './lib/notifications';
import {
  checkIsAdmin,
  DEFAULT_SETTINGS,
  getStoredPlayerUid,
  signOutPlayer,
  subscribeLeaderboard,
  subscribeMatches,
  subscribeMyEntries,
  subscribePaymentSettings,
  subscribePublicSettings,
  subscribeReferrals,
  subscribeTransactions,
  subscribeUserProfile,
} from './lib/store';
import type {
  LeaderboardPlayer,
  MatchItem,
  MyMatchEntry,
  PaymentSettings,
  PublicSettings,
  ReferralFriend,
  UserProfile,
  WalletTransaction,
} from './types';

type AppTab = 'matches' | 'wallet' | 'refer' | 'leaderboard' | 'profile' | 'admin';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>(() =>
    window.location.pathname === '/admin' ? 'admin' : 'matches'
  );
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminChecking, setAdminChecking] = useState(true);

  const [playerUid, setPlayerUid] = useState<string | null>(() => getStoredPlayerUid());
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [referrals, setReferrals] = useState<ReferralFriend[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);

  const [publicSettings, setPublicSettings] = useState<PublicSettings>(DEFAULT_SETTINGS);
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings | null>(null);
  const settings: PublicSettings = useMemo(() => {
    if (!paymentSettings) return publicSettings;
    return {
      ...publicSettings,
      upiId: paymentSettings.upiId || publicSettings.upiId,
      upiAccountName: paymentSettings.upiAccountName || publicSettings.upiAccountName,
      upiQrImage: paymentSettings.upiQrImage,
    };
  }, [publicSettings, paymentSettings]);
  const [rawMatches, setRawMatches] = useState<
    Omit<MatchItem, 'roomId' | 'roomPassword' | 'myEntry'>[]
  >([]);
  const [myEntries, setMyEntries] = useState<Record<string, MyMatchEntry>>({});
  const [matchesLoading, setMatchesLoading] = useState(true);

  const [leaderboard, setLeaderboard] = useState<LeaderboardPlayer[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);
  const [showAuthModal, setShowAuthModal] = useState(false);

  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationPermission>(() => getNotificationPermission());
  const [activeAlertToast, setActiveAlertToast] = useState<{
    id: string;
    title: string;
    body: string;
  } | null>(null);
  const seenRoomStateRef = useRef<Record<string, boolean> | null>(null);
  const notifiedSoonIdsRef = useRef<Set<string>>(new Set());

  const navigateTo = useCallback((tab: AppTab) => {
    setActiveTab(tab);
    const nextPath = tab === 'admin' ? '/admin' : '/';
    if (window.location.pathname !== nextPath) {
      window.history.pushState({ tab }, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    function handlePopState() {
      setActiveTab(window.location.pathname === '/admin' ? 'admin' : 'matches');
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Admin auth listener (only used for /admin console access)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setFbUser(nextUser);
      if (!nextUser) {
        setIsAdmin(false);
        setAdminChecking(false);
        return;
      }
      setAdminChecking(true);
      const adminOk = await checkIsAdmin(nextUser);
      setIsAdmin(adminOk);
      setAdminChecking(false);
    });
    return () => unsub();
  }, []);

  // Public real-time listeners
  useEffect(() => {
    const unsubSettings = subscribePublicSettings(setPublicSettings);
    const unsubPayment = subscribePaymentSettings(setPaymentSettings);
    const unsubMatches = subscribeMatches((list) => {
      setRawMatches(list);
      setMatchesLoading(false);
    });
    const unsubLb = subscribeLeaderboard((list) => {
      setLeaderboard(list);
      setLeaderboardLoading(false);
    });
    return () => {
      unsubSettings();
      unsubPayment();
      unsubMatches();
      unsubLb();
    };
  }, []);

  // Authenticated player real-time listeners (driven by instant playerUid)
  useEffect(() => {
    if (!playerUid) {
      setUserProfile(null);
      setReferrals([]);
      setTransactions([]);
      setMyEntries({});
      return;
    }
    const unsubProfile = subscribeUserProfile(playerUid, (prof) => {
      if (!prof) {
        signOutPlayer();
        setPlayerUid(null);
        setUserProfile(null);
        return;
      }
      setUserProfile(prof);
    });
    const unsubEntries = subscribeMyEntries(playerUid, setMyEntries);
    const unsubTxs = subscribeTransactions(playerUid, setTransactions);
    const unsubRefs = subscribeReferrals(playerUid, setReferrals);
    return () => {
      unsubProfile();
      unsubEntries();
      unsubTxs();
      unsubRefs();
    };
  }, [playerUid]);

  const handleSignOutPlayer = useCallback(() => {
    signOutPlayer();
    setPlayerUid(null);
    setUserProfile(null);
    setReferrals([]);
    setTransactions([]);
    setMyEntries({});
  }, []);

  const matches: MatchItem[] = useMemo(() => {
    return rawMatches.map((m) => ({
      ...m,
      roomId: null,
      roomPassword: null,
      myEntry: myEntries[m.id] || null,
    }));
  }, [rawMatches, myEntries]);

  // Auto-dismiss in-app alert toast
  useEffect(() => {
    if (!activeAlertToast) return;
    const timer = window.setTimeout(() => setActiveAlertToast(null), 8000);
    return () => window.clearTimeout(timer);
  }, [activeAlertToast]);

  // Trigger browser notification when Room ID & Password is published for a joined match
  useEffect(() => {
    if (matchesLoading) return;
    if (seenRoomStateRef.current === null) {
      const initial: Record<string, boolean> = {};
      for (const m of matches) {
        initial[m.id] = Boolean(m.roomPublished);
      }
      seenRoomStateRef.current = initial;
      return;
    }

    const prev = seenRoomStateRef.current;
    const next: Record<string, boolean> = {};
    for (const m of matches) {
      const isPublished = Boolean(m.roomPublished);
      next[m.id] = isPublished;
      if (m.myEntry && isPublished && prev[m.id] !== true) {
        const title = 'Room ID & Password Published!';
        const body = `${m.title} (${m.mapName} · ${m.mode}) room details are now live in your match card.`;
        triggerWebNotification({ title, body, tag: `room-published-${m.id}` });
        setActiveAlertToast({ id: `room-${m.id}-${Date.now()}`, title, body });
      }
    }
    seenRoomStateRef.current = next;
  }, [matches, matchesLoading]);

  // Trigger browser notification when a joined Upcoming match is within 10 minutes of start time
  useEffect(() => {
    if (matchesLoading) return;

    function checkStartingSoon() {
      const now = Date.now();
      for (const m of matches) {
        if (!m.myEntry || m.status !== 'Upcoming') continue;
        const startMs = Date.parse(m.scheduledAt);
        if (Number.isNaN(startMs)) continue;
        const diffMs = startMs - now;
        if (diffMs > 0 && diffMs <= 10 * 60 * 1000 && !notifiedSoonIdsRef.current.has(m.id)) {
          notifiedSoonIdsRef.current.add(m.id);
          const mins = Math.max(1, Math.ceil(diffMs / 60000));
          const title = 'Match Starting Soon!';
          const body = `${m.title} (${m.mapName} · ${m.mode}) starts in ${mins} min. Get ready in Free Fire!`;
          triggerWebNotification({ title, body, tag: `match-soon-${m.id}` });
          setActiveAlertToast({ id: `soon-${m.id}-${now}`, title, body });
        }
      }
    }

    checkStartingSoon();
    const intervalId = window.setInterval(checkStartingSoon, 15000);
    return () => window.clearInterval(intervalId);
  }, [matches, matchesLoading]);

  const handleRequestNotifications = useCallback(async () => {
    if (notificationPermission === 'unsupported') return;
    if (notificationPermission === 'denied') {
      setActiveAlertToast({
        id: `notif-denied-${Date.now()}`,
        title: 'Notifications Blocked in Browser',
        body: 'Allow notifications for this site in your browser settings to receive Room ID & match start alerts.',
      });
      return;
    }
    const nextPerm = await requestBrowserNotificationPermission();
    setNotificationPermission(nextPerm);
    if (nextPerm === 'granted') {
      const title = 'Match Alerts Enabled';
      const body =
        'You will be notified when Room ID/Password is published or a joined match is starting soon.';
      triggerWebNotification({ title, body, tag: 'alerts-enabled' });
      setActiveAlertToast({ id: `notif-granted-${Date.now()}`, title, body });
    } else if (nextPerm === 'denied') {
      setActiveAlertToast({
        id: `notif-denied-${Date.now()}`,
        title: 'Notifications Blocked',
        body: 'Permission was denied. You can enable notifications in your browser settings anytime.',
      });
    }
  }, [notificationPermission]);

  const totalBalance = userProfile
    ? userProfile.depositBalance + userProfile.winningBalance
    : 0;

  return (
    <div className="min-h-screen bg-[#08090B] text-zinc-100 flex flex-col">
      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#08090B]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 md:h-16 md:gap-8">
          <button
            type="button"
            onClick={() => navigateTo('matches')}
            className="font-display text-2xl font-bold tracking-wide text-white whitespace-nowrap shrink-0 hover:text-orange-400 transition-colors"
          >
            Booyah Arena
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400"
          >
            {(
              [
                { id: 'matches', label: 'Matches' },
                { id: 'wallet', label: 'Wallet' },
                { id: 'refer', label: 'Refer & Earn' },
                { id: 'leaderboard', label: 'Leaderboard' },
                { id: 'profile', label: 'Profile' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  activeTab === item.id
                    ? 'border-orange-500 text-white'
                    : 'border-transparent hover:text-zinc-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            {userProfile ? (
              <button
                type="button"
                onClick={() => navigateTo('wallet')}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-orange-500 whitespace-nowrap shrink-0 tabular-nums"
              >
                <WalletIcon className="h-4 w-4" aria-hidden="true" />
                <span>{formatCurrency(totalBalance)}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowAuthModal(true)}
                className="min-h-[40px] rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-orange-500 whitespace-nowrap shrink-0"
              >
                Sign Up / Login
              </button>
            )}
          </div>
        </div>
      </header>

      {activeTab !== 'admin' && settings.announcementText && (
        <div
          aria-label="Platform announcement"
          className="border-b border-amber-500/20 bg-[#12100B] py-2 overflow-hidden"
        >
          <div className="mx-auto max-w-7xl px-4 flex items-center gap-3">
            <Megaphone className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <div className="overflow-hidden flex-1">
              <div className="animate-announcement text-xs font-medium text-amber-200">
                <span className="pr-16 whitespace-nowrap">{settings.announcementText}</span>
                <span className="pr-16 whitespace-nowrap" aria-hidden="true">
                  {settings.announcementText}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 pb-24 sm:px-6 md:pb-10">
        {activeTab === 'matches' && (
          <MatchesView
            matches={matches}
            loading={matchesLoading}
            user={userProfile}
            settings={settings}
            notificationPermission={notificationPermission}
            onRequestNotifications={handleRequestNotifications}
            onRequireAuth={() => setShowAuthModal(true)}
            onGoToWallet={() => navigateTo('wallet')}
          />
        )}

        {activeTab === 'wallet' && (
          <WalletView
            user={userProfile}
            settings={settings}
            transactions={transactions}
            onRequireAuth={() => setShowAuthModal(true)}
          />
        )}

        {activeTab === 'refer' && (
          <ReferView
            user={userProfile}
            referrals={referrals}
            settings={settings}
            onRequireAuth={() => setShowAuthModal(true)}
          />
        )}

        {activeTab === 'leaderboard' && (
          <LeaderboardView players={leaderboard} loading={leaderboardLoading} />
        )}

        {activeTab === 'profile' && (
          <ProfileView
            user={userProfile}
            settings={settings}
            notificationPermission={notificationPermission}
            onRequestNotifications={handleRequestNotifications}
            onRequireAuth={() => setShowAuthModal(true)}
            onSignOutPlayer={handleSignOutPlayer}
            onOpenAdminLogin={() => navigateTo('admin')}
          />
        )}

        {activeTab === 'admin' && (
          <AdminPanel
            fbUser={fbUser}
            isAdmin={isAdmin}
            adminChecking={adminChecking}
            settings={settings}
            onBackToApp={() => navigateTo('matches')}
          />
        )}
      </main>

      {activeTab !== 'admin' && (
        <footer className="hidden md:block border-t border-white/8 bg-[#08090B] py-5">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-6 text-xs text-zinc-500">
            <span>Booyah Arena · Competitive Free Fire Esports Platform</span>
            <button
              type="button"
              onClick={() => navigateTo('admin')}
              className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-amber-400 transition-colors"
            >
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Admin Login</span>
            </button>
          </div>
        </footer>
      )}

      {activeTab !== 'admin' && (
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 items-center border-t border-white/10 bg-[#0C0E12]/95 backdrop-blur-md md:hidden"
        >
          {(
            [
              { id: 'matches', label: 'Matches', icon: Swords },
              { id: 'wallet', label: 'Wallet', icon: WalletIcon },
              { id: 'refer', label: 'Refer', icon: Gift },
              { id: 'leaderboard', label: 'Ranks', icon: Trophy },
              { id: 'profile', label: 'Profile', icon: User },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`flex h-full flex-col items-center justify-center gap-1 transition-colors ${
                  active ? 'text-orange-400' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="text-[10px] font-semibold tracking-tight">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {activeTab !== 'admin' && (
        <FloatingWhatsAppButton whatsappLink={settings.whatsappLink} />
      )}

      {activeAlertToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-4 right-4 z-50 flex items-start gap-3 rounded-2xl border border-amber-500/35 bg-[#12151B]/95 p-4 shadow-2xl backdrop-blur-md md:bottom-6 md:left-6 md:right-auto md:max-w-sm"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Bell className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-zinc-100">{activeAlertToast.title}</div>
            <p className="mt-0.5 text-xs leading-relaxed text-zinc-300">
              {activeAlertToast.body}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveAlertToast(null)}
            aria-label="Dismiss notification"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {showAuthModal && (
        <AuthModal
          onSuccess={(uid) => {
            setPlayerUid(uid);
            setShowAuthModal(false);
          }}
          onClose={() => setShowAuthModal(false)}
          onOpenAdminLogin={() => navigateTo('admin')}
        />
      )}
    </div>
  );
}
