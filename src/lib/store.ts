import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AdminDepositRequest,
  AdminMatch,
  AdminMatchPlayer,
  AdminVaultSummary,
  AdminVaultWithdrawal,
  AdminWithdrawalRequest,
  LeaderboardPlayer,
  MapName,
  MatchItem,
  MatchMode,
  MatchStatus,
  MyMatchEntry,
  PaymentSettings,
  PublicSettings,
  ReferralFriend,
  UserProfile,
  WalletTransaction,
} from '../types';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';

const LEGACY_WHATSAPP_CHANNEL = 'https://whatsapp.com/channel/0029VbDi43lICVfnU5IEed0P';

export const DEFAULT_SETTINGS: PublicSettings = {
  upiId: '7488132329@ybl',
  upiAccountName: 'RAJNISH KUMAR',
  upiQrImage: '',
  whatsappLink: 'https://chat.whatsapp.com/LcIBq9iwqF0H7p5N9Rg8sr?s=cl&p=a&mlu=4&ilr=4&iam=2',
  referralBonus: 20,
  minWithdrawal: 50,
  announcementText:
    'Welcome to Booyah Arena! Register your FF UID, join daily Solo, Duo, Squad & Clash Squad tournaments, and win instant UPI cash.',
};

function resolveWhatsappLink(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || value === LEGACY_WHATSAPP_CHANNEL) {
    return DEFAULT_SETTINGS.whatsappLink;
  }
  return value;
}

export const BOOTSTRAP_ADMIN_EMAIL = 'rkr418788@gmail.com';

function timestampToIso(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

function generateId(prefix = ''): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}_${raw}` : raw;
}

async function generateUniqueReferralCode(): Promise<string> {
  for (let i = 0; i < 15; i++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const code = `FF${num}`;
    try {
      const snap = await getDoc(doc(db, 'referralCodes', code));
      if (!snap.exists()) return code;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `referralCodes/${code}`);
    }
  }
  return `FF${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

const PLAYER_SESSION_KEY = 'booyah_player_uid';

export function getStoredPlayerUid(): string | null {
  try {
    const val = window.localStorage.getItem(PLAYER_SESSION_KEY);
    return val && /^[a-zA-Z0-9_-]{3,128}$/.test(val) ? val : null;
  } catch {
    return null;
  }
}

export function setStoredPlayerUid(uid: string | null): void {
  try {
    if (uid) {
      window.localStorage.setItem(PLAYER_SESSION_KEY, uid);
    } else {
      window.localStorage.removeItem(PLAYER_SESSION_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function signOutPlayer(): void {
  setStoredPlayerUid(null);
}

export function normalizeContact(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits || trimmed.toLowerCase();
}

function validateSimpleContact(raw: string): string {
  const normalized = normalizeContact(raw);
  if (normalized.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized) || normalized.length > 120) {
      throw new Error('Enter a valid Email address or 10-digit Mobile Number.');
    }
    return normalized;
  }
  if (!/^\d{10,15}$/.test(normalized)) {
    throw new Error('Enter a valid 10-digit Mobile Number or Email address.');
  }
  return normalized;
}

export async function signInWithGoogle(): Promise<FirebaseUser> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function checkIsAdmin(fbUser: FirebaseUser | null): Promise<boolean> {
  if (!fbUser || !fbUser.emailVerified) return false;
  if ((fbUser.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', fbUser.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function ensureDefaultPublicSettings(): Promise<void> {
  const path = 'appSettings/public';
  try {
    const ref = doc(db, 'appSettings', 'public');
    const paymentRef = doc(db, 'settings', 'payment');
    const [snap, paymentSnap] = await Promise.all([getDoc(ref), getDoc(paymentRef)]);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...DEFAULT_SETTINGS,
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data().whatsappLink === LEGACY_WHATSAPP_CHANNEL) {
      const existing = snap.data();
      await setDoc(ref, {
        upiId: String(existing.upiId || DEFAULT_SETTINGS.upiId),
        upiAccountName: String(existing.upiAccountName || DEFAULT_SETTINGS.upiAccountName),
        upiQrImage: String(existing.upiQrImage || ''),
        whatsappLink: DEFAULT_SETTINGS.whatsappLink,
        referralBonus: Number(existing.referralBonus ?? DEFAULT_SETTINGS.referralBonus),
        minWithdrawal: Number(existing.minWithdrawal ?? DEFAULT_SETTINGS.minWithdrawal),
        announcementText: String(existing.announcementText ?? DEFAULT_SETTINGS.announcementText),
        updatedAt: serverTimestamp(),
      });
    }
    if (!paymentSnap.exists()) {
      const existingData = snap.exists() ? snap.data() : {};
      await setDoc(paymentRef, {
        upiId: String(existingData.upiId || DEFAULT_SETTINGS.upiId),
        upiAccountName: String(existingData.upiAccountName || DEFAULT_SETTINGS.upiAccountName),
        upiQrImage: String(existingData.upiQrImage || ''),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function registerSimplePlayer(input: {
  nameOrIgn: string;
  ffUid: string;
  contact: string;
  referralCode?: string;
}): Promise<string> {
  const fullName = input.nameOrIgn.trim();
  const ffUid = input.ffUid.trim();
  const contact = validateSimpleContact(input.contact);
  const refInput = (input.referralCode || '').trim().toUpperCase();

  if (fullName.length < 2 || fullName.length > 60) {
    throw new Error('Full Name / In-Game Name must be 2 to 60 characters.');
  }
  if (!/^\d{5,15}$/.test(ffUid)) {
    throw new Error('Free Fire UID must be 5 to 15 digits.');
  }

  const ign = fullName.slice(0, 30).trim();
  if (ign.length < 2) {
    throw new Error('Full Name / In-Game Name must be at least 2 characters.');
  }

  const uid = `ff_${ffUid}`;

  const existingSnap = await getDoc(doc(db, 'users', uid));
  if (existingSnap.exists()) {
    throw new Error(
      `Free Fire UID ${ffUid} is already registered. Please switch to Login.`
    );
  }

  let referredByUid = '';
  if (refInput) {
    try {
      const refSnap = await getDoc(doc(db, 'referralCodes', refInput));
      if (!refSnap.exists()) {
        throw new Error('Invalid referral code. Leave blank or check the code.');
      }
      const refData = refSnap.data();
      if (refData.uid === uid) {
        throw new Error('You cannot use your own referral code.');
      }
      referredByUid = String(refData.uid || '');
    } catch (err) {
      if (err instanceof Error && err.message.includes('Invalid referral code')) throw err;
      if (err instanceof Error && err.message.includes('own referral code')) throw err;
      handleFirestoreError(err, OperationType.GET, `referralCodes/${refInput}`);
    }
  }

  const myCode = await generateUniqueReferralCode();
  const batch = writeBatch(db);

  batch.set(doc(db, 'users', uid), {
    uid,
    fullName,
    email: contact,
    ffUid,
    ign,
    referralCode: myCode,
    referredByUid,
    referralBonusPaid: false,
    referralEarnings: 0,
    depositBalance: 0,
    winningBalance: 0,
    totalKills: 0,
    totalWins: 0,
    totalWinningsEarned: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'leaderboard', uid), {
    uid,
    ign,
    ffUid,
    totalWinningsEarned: 0,
    totalKills: 0,
    totalWins: 0,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'referralCodes', myCode), {
    code: myCode,
    uid,
    ign,
    createdAt: serverTimestamp(),
  });

  if (referredByUid) {
    batch.set(doc(db, 'referrals', uid), {
      referrerUid: referredByUid,
      referredUid: uid,
      referredIgn: ign,
      bonusCredited: false,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  setStoredPlayerUid(uid);
  return uid;
}

export async function loginSimplePlayer(input: {
  ffUid: string;
  contact: string;
}): Promise<string> {
  const ffUid = input.ffUid.trim();
  const contact = validateSimpleContact(input.contact);

  if (!/^\d{5,15}$/.test(ffUid)) {
    throw new Error('Free Fire UID must be 5 to 15 digits.');
  }

  const uid = `ff_${ffUid}`;
  let snap;
  try {
    snap = await getDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  if (!snap || !snap.exists()) {
    throw new Error('No account found with this Free Fire UID. Please Sign Up first.');
  }

  const savedContact = normalizeContact(String(snap.data().email || ''));
  if (savedContact !== contact) {
    throw new Error('Mobile Number or Email does not match this Free Fire UID.');
  }

  setStoredPlayerUid(uid);
  return uid;
}

export async function registerPlayerProfile(
  fbUser: FirebaseUser,
  input: { fullName: string; ffUid: string; ign: string; referralCode?: string }
): Promise<void> {
  const fullName = input.fullName.trim();
  const ffUid = input.ffUid.trim();
  const ign = input.ign.trim();
  const refInput = (input.referralCode || '').trim().toUpperCase();

  if (fullName.length < 2 || fullName.length > 60) {
    throw new Error('Full name must be 2 to 60 characters.');
  }
  if (!/^\d{5,15}$/.test(ffUid)) {
    throw new Error('Free Fire UID must be 5 to 15 digits.');
  }
  if (ign.length < 2 || ign.length > 30) {
    throw new Error('In-Game Name (IGN) must be 2 to 30 characters.');
  }

  let referredByUid = '';
  if (refInput) {
    try {
      const refSnap = await getDoc(doc(db, 'referralCodes', refInput));
      if (!refSnap.exists()) {
        throw new Error('Invalid referral code. Leave blank or check the code.');
      }
      const refData = refSnap.data();
      if (refData.uid === fbUser.uid) {
        throw new Error('You cannot use your own referral code.');
      }
      referredByUid = String(refData.uid || '');
    } catch (err) {
      if (err instanceof Error && err.message.includes('Invalid referral code')) throw err;
      if (err instanceof Error && err.message.includes('own referral code')) throw err;
      handleFirestoreError(err, OperationType.GET, `referralCodes/${refInput}`);
    }
  }

  const myCode = await generateUniqueReferralCode();
  const batch = writeBatch(db);

  batch.set(doc(db, 'users', fbUser.uid), {
    uid: fbUser.uid,
    fullName,
    email: fbUser.email || '',
    ffUid,
    ign,
    referralCode: myCode,
    referredByUid,
    referralBonusPaid: false,
    referralEarnings: 0,
    depositBalance: 0,
    winningBalance: 0,
    totalKills: 0,
    totalWins: 0,
    totalWinningsEarned: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'leaderboard', fbUser.uid), {
    uid: fbUser.uid,
    ign,
    ffUid,
    totalWinningsEarned: 0,
    totalKills: 0,
    totalWins: 0,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'referralCodes', myCode), {
    code: myCode,
    uid: fbUser.uid,
    ign,
    createdAt: serverTimestamp(),
  });

  if (referredByUid) {
    batch.set(doc(db, 'referrals', fbUser.uid), {
      referrerUid: referredByUid,
      referredUid: fbUser.uid,
      referredIgn: ign,
      bonusCredited: false,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${fbUser.uid}`);
  }
}

export async function updatePlayerProfile(
  uid: string,
  input: { fullName: string; ffUid: string; ign: string }
): Promise<void> {
  const fullName = input.fullName.trim();
  const ffUid = input.ffUid.trim();
  const ign = input.ign.trim();

  if (fullName.length < 2 || fullName.length > 60) {
    throw new Error('Full name must be 2 to 60 characters.');
  }
  if (!/^\d{5,15}$/.test(ffUid)) {
    throw new Error('Free Fire UID must be 5 to 15 digits.');
  }
  if (ign.length < 2 || ign.length > 30) {
    throw new Error('In-Game Name (IGN) must be 2 to 30 characters.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', uid), {
    fullName,
    ffUid,
    ign,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'leaderboard', uid), {
    ign,
    ffUid,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export function subscribePublicSettings(
  onData: (settings: PublicSettings) => void
): Unsubscribe {
  const path = 'appSettings/public';
  return onSnapshot(
    doc(db, 'appSettings', 'public'),
    (snap) => {
      if (!snap.exists()) {
        onData(DEFAULT_SETTINGS);
        return;
      }
      const d = snap.data();
      onData({
        upiId: String(d.upiId || DEFAULT_SETTINGS.upiId),
        upiAccountName: String(d.upiAccountName || DEFAULT_SETTINGS.upiAccountName),
        upiQrImage: String(d.upiQrImage || ''),
        whatsappLink: resolveWhatsappLink(d.whatsappLink),
        referralBonus: Number(d.referralBonus ?? DEFAULT_SETTINGS.referralBonus),
        minWithdrawal: Number(d.minWithdrawal ?? DEFAULT_SETTINGS.minWithdrawal),
        announcementText: String(d.announcementText ?? DEFAULT_SETTINGS.announcementText),
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, path)
  );
}

export function subscribePaymentSettings(
  onData: (payment: PaymentSettings | null) => void
): Unsubscribe {
  const path = 'settings/payment';
  return onSnapshot(
    doc(db, 'settings', 'payment'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        upiId: String(d.upiId || DEFAULT_SETTINGS.upiId),
        upiAccountName: String(d.upiAccountName || DEFAULT_SETTINGS.upiAccountName),
        upiQrImage: String(d.upiQrImage || ''),
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, path)
  );
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile | null) => void
): Unsubscribe {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        uid: snap.id,
        fullName: String(d.fullName || ''),
        email: String(d.email || ''),
        ffUid: String(d.ffUid || ''),
        ign: String(d.ign || ''),
        referralCode: String(d.referralCode || ''),
        referredByUid: String(d.referredByUid || ''),
        referralBonusPaid: Boolean(d.referralBonusPaid),
        referralEarnings: Number(d.referralEarnings || 0),
        depositBalance: Number(d.depositBalance || 0),
        winningBalance: Number(d.winningBalance || 0),
        totalKills: Number(d.totalKills || 0),
        totalWins: Number(d.totalWins || 0),
        totalWinningsEarned: Number(d.totalWinningsEarned || 0),
        createdAt: timestampToIso(d.createdAt),
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, path)
  );
}

export function subscribeMatches(
  onData: (matches: Omit<MatchItem, 'roomId' | 'roomPassword' | 'myEntry'>[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'matches'),
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title || ''),
            mode: String(data.mode || 'Solo') as MatchMode,
            mapName: String(data.mapName || 'Bermuda') as MapName,
            status: String(data.status || 'Upcoming') as MatchStatus,
            scheduledAt: String(data.scheduledAt || ''),
            entryFee: Number(data.entryFee || 0),
            perKillReward: Number(data.perKillReward || 0),
            prizePool: Number(data.prizePool || 0),
            totalSlots: Number(data.totalSlots || 48),
            filledSlots: Number(data.filledSlots || 0),
            rules: String(data.rules || ''),
            roomPublished: Boolean(data.roomPublished),
            prizesDistributed: Boolean(data.prizesDistributed),
          };
        })
        .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'matches')
  );
}

export function subscribeMyEntries(
  uid: string,
  onData: (entries: Record<string, MyMatchEntry>) => void
): Unsubscribe {
  const q = query(collectionGroup(db, 'entries'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, MyMatchEntry> = {};
      for (const d of snap.docs) {
        const data = d.data();
        const matchId = String(data.matchId || '');
        if (!matchId) continue;
        map[matchId] = {
          matchId,
          slotNumber: Number(data.slotNumber || 0),
          kills: Number(data.kills || 0),
          rankPosition: Number(data.rankPosition || 0),
          totalPrizeWon: Number(data.totalPrizeWon || 0),
          ffUid: String(data.ffUid || ''),
          ign: String(data.ign || ''),
        };
      }
      onData(map);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `entries[userId=${uid}]`)
  );
}

export function subscribeRoomVault(
  matchId: string,
  onData: (creds: { roomId: string; roomPassword: string } | null) => void
): Unsubscribe {
  const path = `matches/${matchId}/vault/credentials`;
  return onSnapshot(
    doc(db, 'matches', matchId, 'vault', 'credentials'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        roomId: String(d.roomId || ''),
        roomPassword: String(d.roomPassword || ''),
      });
    },
    () => {
      // Room vault is strictly gated until published; return null silently on transition
      onData(null);
    }
  );
}

export function subscribeTransactions(
  uid: string,
  onData: (txs: WalletTransaction[]) => void
): Unsubscribe {
  const q = query(collection(db, 'transactions'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: WalletTransaction[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            type: String(data.type || ''),
            amount: Number(data.amount || 0),
            direction: (data.direction === 'credit' ? 'credit' : 'debit') as 'credit' | 'debit',
            status: String(data.status || 'Pending'),
            description: String(data.description || ''),
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `transactions[userId=${uid}]`)
  );
}

export function subscribeReferrals(
  uid: string,
  onData: (refs: ReferralFriend[]) => void
): Unsubscribe {
  const q = query(collection(db, 'referrals'), where('referrerUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: ReferralFriend[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ign: String(data.referredIgn || ''),
            bonusCredited: Boolean(data.bonusCredited),
            joinedAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => b.joinedAt.localeCompare(a.joinedAt));
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `referrals[referrerUid=${uid}]`)
  );
}

export function subscribeLeaderboard(
  onData: (players: LeaderboardPlayer[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'leaderboard'),
    orderBy('totalWinningsEarned', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const raw = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ign: String(data.ign || ''),
          ffUid: String(data.ffUid || ''),
          totalWinningsEarned: Number(data.totalWinningsEarned || 0),
          totalKills: Number(data.totalKills || 0),
          totalWins: Number(data.totalWins || 0),
        };
      });
      raw.sort(
        (a, b) =>
          b.totalWinningsEarned - a.totalWinningsEarned ||
          b.totalKills - a.totalKills ||
          b.totalWins - a.totalWins
      );
      onData(raw.map((p, idx) => ({ ...p, rank: idx + 1 })));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'leaderboard')
  );
}

export async function joinMatchTransaction(
  uid: string,
  matchId: string,
  input: { ffUid: string; ign: string }
): Promise<number> {
  const ffUid = input.ffUid.trim();
  const ign = input.ign.trim();
  if (!/^\d{5,15}$/.test(ffUid)) {
    throw new Error('Free Fire UID must be 5 to 15 digits.');
  }
  if (ign.length < 2 || ign.length > 30) {
    throw new Error('In-Game Name (IGN) must be 2 to 30 characters.');
  }

  try {
    return await runTransaction(db, async (tx) => {
      const matchRef = doc(db, 'matches', matchId);
      const userRef = doc(db, 'users', uid);
      const entryRef = doc(db, 'matches', matchId, 'entries', uid);
      const referralRef = doc(db, 'referrals', uid);
      const settingsRef = doc(db, 'appSettings', 'public');

      const [matchSnap, userSnap, entrySnap] = await Promise.all([
        tx.get(matchRef),
        tx.get(userRef),
        tx.get(entryRef),
      ]);

      if (!matchSnap.exists()) throw new Error('Match not found.');
      if (!userSnap.exists()) throw new Error('Player profile not found.');
      if (entrySnap.exists()) throw new Error('You have already joined this match.');

      const matchData = matchSnap.data();
      if (matchData.status !== 'Upcoming') {
        throw new Error('Joining is only open for Upcoming matches.');
      }

      const filledSlots = Number(matchData.filledSlots || 0);
      const totalSlots = Number(matchData.totalSlots || 0);
      if (filledSlots >= totalSlots) {
        throw new Error('All slots for this match are full.');
      }

      const userData = userSnap.data();
      const entryFee = Number(matchData.entryFee || 0);
      const depositBal = Number(userData.depositBalance || 0);
      const winningBal = Number(userData.winningBalance || 0);
      if (depositBal + winningBal < entryFee) {
        throw new Error(
          `Insufficient wallet balance. Need ₹${entryFee}, available ₹${depositBal + winningBal}.`
        );
      }

      // Check referral bonus eligibility BEFORE any writes
      let referrerData: Record<string, unknown> | null = null;
      let referrerLbData: Record<string, unknown> | null = null;
      let bonusAmount = 0;
      const referredByUid = String(userData.referredByUid || '');
      const bonusAlreadyPaid = Boolean(userData.referralBonusPaid);

      if (entryFee > 0 && referredByUid && !bonusAlreadyPaid) {
        const [refSnap, settingsSnap, referrerSnap, referrerLbSnap] = await Promise.all([
          tx.get(referralRef),
          tx.get(settingsRef),
          tx.get(doc(db, 'users', referredByUid)),
          tx.get(doc(db, 'leaderboard', referredByUid)),
        ]);
        if (
          refSnap.exists() &&
          refSnap.data().bonusCredited === false &&
          settingsSnap.exists() &&
          referrerSnap.exists() &&
          referrerLbSnap.exists()
        ) {
          bonusAmount = Number(settingsSnap.data().referralBonus || 0);
          if (bonusAmount > 0) {
            referrerData = referrerSnap.data();
            referrerLbData = referrerLbSnap.data();
          }
        }
      }

      const fromDeposit = Math.min(depositBal, entryFee);
      const fromWinning = entryFee - fromDeposit;
      const newDeposit = depositBal - fromDeposit;
      const newWinning = winningBal - fromWinning;
      const slotNumber = filledSlots + 1;

      tx.update(matchRef, {
        filledSlots: slotNumber,
        updatedAt: serverTimestamp(),
      });

      tx.set(entryRef, {
        matchId,
        userId: uid,
        ffUid,
        ign,
        slotNumber,
        kills: 0,
        rankPosition: 0,
        rankPrize: 0,
        totalPrizeWon: 0,
        joinedAt: serverTimestamp(),
      });

      const willMarkReferralPaid = Boolean(referrerData && bonusAmount > 0);
      tx.update(userRef, {
        depositBalance: newDeposit,
        winningBalance: newWinning,
        ffUid,
        ign,
        referralBonusPaid: bonusAlreadyPaid || willMarkReferralPaid,
        updatedAt: serverTimestamp(),
      });

      if (entryFee > 0) {
        const txId = generateId('join');
        tx.set(doc(db, 'transactions', txId), {
          userId: uid,
          type: 'Match Entry',
          amount: entryFee,
          direction: 'debit',
          status: 'Completed',
          referenceId: matchId,
          description: `Joined ${String(matchData.title)} (Slot #${slotNumber})`,
          createdAt: serverTimestamp(),
        });
      }

      if (willMarkReferralPaid && referrerData && referrerLbData) {
        tx.update(referralRef, { bonusCredited: true });
        tx.update(doc(db, 'users', referredByUid), {
          winningBalance: Number(referrerData.winningBalance || 0) + bonusAmount,
          referralEarnings: Number(referrerData.referralEarnings || 0) + bonusAmount,
          totalWinningsEarned: Number(referrerData.totalWinningsEarned || 0) + bonusAmount,
          lastReferralUid: uid,
          updatedAt: serverTimestamp(),
        });
        tx.update(doc(db, 'leaderboard', referredByUid), {
          totalWinningsEarned: Number(referrerLbData.totalWinningsEarned || 0) + bonusAmount,
          updatedAt: serverTimestamp(),
        });
        const bonusTxId = generateId('ref');
        tx.set(doc(db, 'transactions', bonusTxId), {
          userId: referredByUid,
          type: 'Referral Bonus',
          amount: bonusAmount,
          direction: 'credit',
          status: 'Completed',
          referenceId: uid,
          description: `Referral bonus from ${ign} joining first paid match`,
          createdAt: serverTimestamp(),
        });
      }

      return slotNumber;
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Match not found') ||
        err.message.includes('already joined') ||
        err.message.includes('only open') ||
        err.message.includes('slots') ||
        err.message.includes('Insufficient'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `matches/${matchId}/entries/${uid}`);
  }
}

export async function checkUtrAlreadyUsed(utrNumber: string): Promise<boolean> {
  const clean = utrNumber.trim();
  if (!/^\d{12}$/.test(clean)) return false;
  try {
    const snap = await getDoc(doc(db, 'usedUtrs', clean));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function submitDepositRequest(
  user: UserProfile,
  input: { amount: number; utrNumber: string; screenshotData: string }
): Promise<void> {
  const amount = Math.trunc(input.amount);
  const utrNumber = input.utrNumber.trim();
  const screenshotData = input.screenshotData.trim();

  if (!Number.isInteger(amount) || amount < 10 || amount > 100000) {
    throw new Error('Deposit amount must be between ₹10 and ₹1,00,000.');
  }
  if (!/^\d{12}$/.test(utrNumber)) {
    throw new Error('Enter a valid 12-digit numeric UTR / Transaction ID.');
  }
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(screenshotData)) {
    throw new Error('Upload a valid PNG, JPG, or WEBP payment screenshot.');
  }
  if (screenshotData.length > 700_000) {
    throw new Error('Screenshot is too large. Please upload a smaller image.');
  }

  const reqId = generateId('dr');
  const txId = `dep_${reqId}`;

  try {
    await runTransaction(db, async (tx) => {
      const utrRef = doc(db, 'usedUtrs', utrNumber);
      const utrSnap = await tx.get(utrRef);
      if (utrSnap.exists()) {
        throw new Error(
          `UTR ${utrNumber} has already been submitted. Duplicate UTR numbers are not allowed.`
        );
      }

      tx.set(doc(db, 'depositRequests', reqId), {
        userId: user.uid,
        fullName: user.fullName,
        ign: user.ign,
        ffUid: user.ffUid,
        email: user.email,
        amount,
        utrNumber,
        screenshotData,
        status: 'Pending',
        createdAt: serverTimestamp(),
      });

      tx.set(utrRef, {
        utrNumber,
        depositId: reqId,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'transactions', txId), {
        userId: user.uid,
        type: 'Deposit',
        amount,
        direction: 'credit',
        status: 'Pending',
        referenceId: reqId,
        description: `UPI Deposit · UTR ${utrNumber}`,
        createdAt: serverTimestamp(),
      });
    });

    void notifyAdminWalletRequest('deposit', reqId);
  } catch (err) {
    if (err instanceof Error && err.message.includes('already been submitted')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, `depositRequests/${reqId}`);
  }
}

async function notifyAdminWalletRequest(
  type: 'deposit' | 'withdrawal',
  requestId: string
): Promise<void> {
  try {
    await fetch('/api/notify/wallet-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, requestId }),
    });
  } catch {
    // Non-blocking: Firestore request is already saved in real time
  }
}

export async function submitWithdrawalRequest(
  user: UserProfile,
  minWithdrawal: number,
  input: { amount: number; upiId: string }
): Promise<void> {
  const rawAmount = Number(input.amount);
  const upiId = input.upiId.trim();
  const minLimit = Math.max(1, Math.trunc(minWithdrawal || 1));

  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    throw new Error('Withdrawal amount must be greater than ₹0.');
  }
  if (!Number.isInteger(rawAmount)) {
    throw new Error('Withdrawal amount must be a whole rupee amount.');
  }
  const amount = rawAmount;

  if (amount < minLimit) {
    throw new Error(`Minimum withdrawal amount is ₹${minLimit}.`);
  }
  if (amount > user.winningBalance) {
    throw new Error(
      `Insufficient Winning Balance. Available: ₹${user.winningBalance}.`
    );
  }
  if (upiId.length < 5 || upiId.length > 80) {
    throw new Error('Enter a valid UPI ID or PhonePe number (5 to 80 characters).');
  }

  const reqId = generateId('wr');
  const txId = `wd_${reqId}`;

  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', user.uid);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) throw new Error('Account not found.');
      const userData = userSnap.data();
      const winningBal = Number(userData.winningBalance || 0);
      if (winningBal < amount) {
        throw new Error(`Insufficient Winning Balance. Available: ₹${winningBal}.`);
      }

      tx.update(userRef, {
        winningBalance: winningBal - amount,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'withdrawalRequests', reqId), {
        userId: user.uid,
        fullName: String(userData.fullName || user.fullName),
        ign: String(userData.ign || user.ign),
        ffUid: String(userData.ffUid || user.ffUid),
        email: String(userData.email || user.email),
        amount,
        upiId,
        status: 'Pending',
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'transactions', txId), {
        userId: user.uid,
        type: 'Withdrawal',
        amount,
        direction: 'debit',
        status: 'Pending',
        referenceId: reqId,
        description: `Withdrawal to ${upiId}`,
        createdAt: serverTimestamp(),
      });
    });

    void notifyAdminWalletRequest('withdrawal', reqId);
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Insufficient Winning Balance') ||
        err.message.includes('Account not found'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `withdrawalRequests/${reqId}`);
  }
}

export interface AdminEmailNotifyStatus {
  configured: boolean;
  recipientEmail: string;
  senderEmailMasked: string | null;
}

export async function fetchAdminEmailNotifyStatus(): Promise<AdminEmailNotifyStatus> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Admin sign-in required.');
  }
  const res = await fetch('/api/admin/notify-status', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as AdminEmailNotifyStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to check Gmail alert status.');
  }
  return data;
}

export async function sendTestAdminEmailNotification(): Promise<{
  sent: boolean;
  message: string;
}> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Admin sign-in required.');
  }
  const res = await fetch('/api/admin/notify-test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  const data = (await res.json()) as {
    sent?: boolean;
    message?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to send test Gmail alert.');
  }
  return {
    sent: Boolean(data.sent),
    message: data.message || 'Test Gmail alert sent!',
  };
}

// ---------------- ADMIN REAL-TIME LISTENERS & MUTATIONS ----------------

export function subscribeAdminMatches(onData: (matches: AdminMatch[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'matches'),
    async (snap) => {
      try {
        const items = await Promise.all(
          snap.docs.map(async (mDoc) => {
            const d = mDoc.data();
            const [vaultSnap, entriesSnap] = await Promise.all([
              getDoc(doc(db, 'matches', mDoc.id, 'vault', 'credentials')),
              getDocs(collection(db, 'matches', mDoc.id, 'entries')),
            ]);
            const vaultData = vaultSnap.exists() ? vaultSnap.data() : {};
            const players: AdminMatchPlayer[] = entriesSnap.docs
              .map((e) => {
                const ed = e.data();
                return {
                  id: e.id,
                  userId: String(ed.userId || e.id),
                  ffUid: String(ed.ffUid || ''),
                  ign: String(ed.ign || ''),
                  slotNumber: Number(ed.slotNumber || 0),
                  kills: Number(ed.kills || 0),
                  rankPosition: Number(ed.rankPosition || 0),
                  rankPrize: Number(ed.rankPrize || 0),
                  totalPrizeWon: Number(ed.totalPrizeWon || 0),
                  joinedAt: timestampToIso(ed.joinedAt),
                };
              })
              .sort((a, b) => a.slotNumber - b.slotNumber);

            return {
              id: mDoc.id,
              title: String(d.title || ''),
              mode: String(d.mode || 'Solo') as MatchMode,
              mapName: String(d.mapName || 'Bermuda') as MapName,
              status: String(d.status || 'Upcoming') as MatchStatus,
              scheduledAt: String(d.scheduledAt || ''),
              entryFee: Number(d.entryFee || 0),
              perKillReward: Number(d.perKillReward || 0),
              prizePool: Number(d.prizePool || 0),
              totalSlots: Number(d.totalSlots || 48),
              filledSlots: Number(d.filledSlots || players.length),
              rules: String(d.rules || ''),
              roomPublished: Boolean(d.roomPublished),
              prizesDistributed: Boolean(d.prizesDistributed),
              roomId: String(vaultData.roomId || ''),
              roomPassword: String(vaultData.roomPassword || ''),
              players,
            } as AdminMatch;
          })
        );
        items.sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));
        onData(items);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, 'matches/admin-hydrate');
      }
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'matches')
  );
}

export function subscribeAdminDeposits(
  onData: (deposits: AdminDepositRequest[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'depositRequests'),
    (snap) => {
      const list: AdminDepositRequest[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            userId: String(data.userId || ''),
            fullName: String(data.fullName || ''),
            ign: String(data.ign || ''),
            ffUid: String(data.ffUid || ''),
            email: String(data.email || ''),
            amount: Number(data.amount || 0),
            utrNumber: String(data.utrNumber || ''),
            screenshotData: String(data.screenshotData || ''),
            status: String(data.status || 'Pending') as 'Pending' | 'Approved' | 'Rejected',
            createdAt: timestampToIso(data.createdAt),
            reviewedAt: data.reviewedAt ? timestampToIso(data.reviewedAt) : null,
          };
        })
        .sort((a, b) => {
          if (a.status === 'Pending' && b.status !== 'Pending') return -1;
          if (a.status !== 'Pending' && b.status === 'Pending') return 1;
          return b.createdAt.localeCompare(a.createdAt);
        });
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'depositRequests')
  );
}

export function subscribeAdminWithdrawals(
  onData: (withdrawals: AdminWithdrawalRequest[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'withdrawalRequests'),
    (snap) => {
      const list: AdminWithdrawalRequest[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            userId: String(data.userId || ''),
            fullName: String(data.fullName || ''),
            ign: String(data.ign || ''),
            ffUid: String(data.ffUid || ''),
            email: String(data.email || ''),
            amount: Number(data.amount || 0),
            upiId: String(data.upiId || ''),
            status: String(data.status || 'Pending') as 'Pending' | 'Paid' | 'Rejected',
            createdAt: timestampToIso(data.createdAt),
            reviewedAt: data.reviewedAt ? timestampToIso(data.reviewedAt) : null,
          };
        })
        .sort((a, b) => {
          if (a.status === 'Pending' && b.status !== 'Pending') return -1;
          if (a.status !== 'Pending' && b.status === 'Pending') return 1;
          return b.createdAt.localeCompare(a.createdAt);
        });
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'withdrawalRequests')
  );
}

export function subscribeAdminPlayers(onData: (users: UserProfile[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'users'),
    (snap) => {
      const list: UserProfile[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            uid: d.id,
            fullName: String(data.fullName || ''),
            email: String(data.email || ''),
            ffUid: String(data.ffUid || ''),
            ign: String(data.ign || ''),
            referralCode: String(data.referralCode || ''),
            referredByUid: String(data.referredByUid || ''),
            referralBonusPaid: Boolean(data.referralBonusPaid),
            referralEarnings: Number(data.referralEarnings || 0),
            depositBalance: Number(data.depositBalance || 0),
            winningBalance: Number(data.winningBalance || 0),
            totalKills: Number(data.totalKills || 0),
            totalWins: Number(data.totalWins || 0),
            totalWinningsEarned: Number(data.totalWinningsEarned || 0),
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'users')
  );
}

export async function saveAdminMatch(
  matchId: string | null,
  payload: {
    title: string;
    mode: MatchMode;
    mapName: MapName;
    status: MatchStatus;
    scheduledAt: string;
    entryFee: number;
    perKillReward: number;
    prizePool: number;
    totalSlots: number;
    rules: string;
    roomId: string;
    roomPassword: string;
    roomPublished: boolean;
  }
): Promise<void> {
  const id = matchId || generateId('m');
  const matchRef = doc(db, 'matches', id);
  const vaultRef = doc(db, 'matches', id, 'vault', 'credentials');

  try {
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(matchRef);
      if (existingSnap.exists()) {
        tx.update(matchRef, {
          title: payload.title.trim(),
          mode: payload.mode,
          mapName: payload.mapName,
          status: payload.status,
          scheduledAt: payload.scheduledAt,
          entryFee: Math.max(0, Math.trunc(payload.entryFee)),
          perKillReward: Math.max(0, Math.trunc(payload.perKillReward)),
          prizePool: Math.max(0, Math.trunc(payload.prizePool)),
          totalSlots: Math.min(100, Math.max(2, Math.trunc(payload.totalSlots))),
          rules: payload.rules.trim() || 'Fair play mandatory.',
          roomPublished: payload.roomPublished,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(matchRef, {
          title: payload.title.trim(),
          mode: payload.mode,
          mapName: payload.mapName,
          status: payload.status,
          scheduledAt: payload.scheduledAt,
          entryFee: Math.max(0, Math.trunc(payload.entryFee)),
          perKillReward: Math.max(0, Math.trunc(payload.perKillReward)),
          prizePool: Math.max(0, Math.trunc(payload.prizePool)),
          totalSlots: Math.min(100, Math.max(2, Math.trunc(payload.totalSlots))),
          filledSlots: 0,
          rules: payload.rules.trim() || 'Fair play mandatory.',
          roomPublished: payload.roomPublished,
          prizesDistributed: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(vaultRef, {
        roomId: payload.roomId.trim(),
        roomPassword: payload.roomPassword.trim(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `matches/${id}`);
  }
}

export async function deleteAdminMatch(matchId: string): Promise<void> {
  try {
    const entriesSnap = await getDocs(collection(db, 'matches', matchId, 'entries'));
    const batch = writeBatch(db);
    for (const entry of entriesSnap.docs) {
      batch.delete(entry.ref);
    }
    batch.delete(doc(db, 'matches', matchId, 'vault', 'credentials'));
    batch.delete(doc(db, 'matches', matchId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `matches/${matchId}`);
  }
}

export async function removePlayerFromMatch(
  matchId: string,
  entryId: string,
  refundEntryFee: boolean
): Promise<{ refundedAmount: number; ign: string }> {
  try {
    return await runTransaction(db, async (tx) => {
      const matchRef = doc(db, 'matches', matchId);
      const entryRef = doc(db, 'matches', matchId, 'entries', entryId);

      const [matchSnap, entrySnap] = await Promise.all([tx.get(matchRef), tx.get(entryRef)]);
      if (!matchSnap.exists()) throw new Error('Match not found.');
      if (!entrySnap.exists()) throw new Error('Player entry not found in this match.');

      const matchData = matchSnap.data();
      if (matchData.prizesDistributed) {
        throw new Error('Cannot remove players after prizes have been distributed.');
      }

      const entryData = entrySnap.data();
      const userId = String(entryData.userId || entryId);
      const ign = String(entryData.ign || 'Player');
      const entryFee = Math.max(0, Number(matchData.entryFee || 0));
      const matchTitle = String(matchData.title || 'Match').slice(0, 100);
      const shouldRefund = Boolean(refundEntryFee && entryFee > 0);

      const userRef = doc(db, 'users', userId);
      const userSnap = shouldRefund ? await tx.get(userRef) : null;

      const currentFilled = Number(matchData.filledSlots || 0);
      const nextFilled = Math.max(0, currentFilled - 1);

      tx.delete(entryRef);
      tx.update(matchRef, {
        filledSlots: nextFilled,
        updatedAt: serverTimestamp(),
      });

      let refundedAmount = 0;
      if (shouldRefund && userSnap && userSnap.exists()) {
        const currentDeposit = Number(userSnap.data().depositBalance || 0);
        tx.update(userRef, {
          depositBalance: currentDeposit + entryFee,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'transactions', generateId('mref')), {
          userId,
          type: 'Match Refund',
          amount: entryFee,
          direction: 'credit',
          status: 'Completed',
          referenceId: matchId,
          description: `Removed from ${matchTitle} (Entry Fee Refunded)`.slice(0, 200),
          createdAt: serverTimestamp(),
        });
        refundedAmount = entryFee;
      }

      return { refundedAmount, ign };
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Match not found') ||
        err.message.includes('Player entry not found') ||
        err.message.includes('Cannot remove players'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `matches/${matchId}/entries/${entryId}`);
  }
}

export async function distributeMatchWinnings(
  match: AdminMatch,
  results: Array<{ entryId: string; kills: number; rankPosition: number; rankPrize: number }>
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const matchRef = doc(db, 'matches', match.id);
      const matchSnap = await tx.get(matchRef);
      if (!matchSnap.exists()) throw new Error('Match not found.');
      if (matchSnap.data().prizesDistributed) {
        throw new Error('Prizes have already been distributed for this match.');
      }

      const perKill = Number(matchSnap.data().perKillReward || 0);
      const matchTitle = String(matchSnap.data().title || match.title);

      // Phase 1: ALL READS first
      const hydrated = await Promise.all(
        results.map(async (item) => {
          const entryRef = doc(db, 'matches', match.id, 'entries', item.entryId);
          const entrySnap = await tx.get(entryRef);
          if (!entrySnap.exists()) return null;
          const userId = String(entrySnap.data().userId || item.entryId);
          const userRef = doc(db, 'users', userId);
          const lbRef = doc(db, 'leaderboard', userId);
          const [userSnap, lbSnap] = await Promise.all([tx.get(userRef), tx.get(lbRef)]);
          return { item, entryRef, userRef, lbRef, userSnap, lbSnap, userId };
        })
      );

      // Phase 2: ALL WRITES
      for (const row of hydrated) {
        if (!row || !row.userSnap.exists()) continue;
        const kills = Math.max(0, Math.trunc(row.item.kills));
        const rankPosition = Math.max(0, Math.trunc(row.item.rankPosition));
        const rankPrize = Math.max(0, Math.trunc(row.item.rankPrize));
        const totalWon = kills * perKill + rankPrize;
        const isWin = rankPosition === 1 ? 1 : 0;

        tx.update(row.entryRef, {
          kills,
          rankPosition,
          rankPrize,
          totalPrizeWon: totalWon,
        });

        const ud = row.userSnap.data();
        const nextWinning = Number(ud.winningBalance || 0) + totalWon;
        const nextKills = Number(ud.totalKills || 0) + kills;
        const nextWins = Number(ud.totalWins || 0) + isWin;
        const nextEarned = Number(ud.totalWinningsEarned || 0) + totalWon;

        tx.update(row.userRef, {
          winningBalance: nextWinning,
          totalKills: nextKills,
          totalWins: nextWins,
          totalWinningsEarned: nextEarned,
          updatedAt: serverTimestamp(),
        });

        if (row.lbSnap.exists()) {
          tx.update(row.lbRef, {
            totalKills: nextKills,
            totalWins: nextWins,
            totalWinningsEarned: nextEarned,
            updatedAt: serverTimestamp(),
          });
        }

        if (totalWon > 0) {
          tx.set(doc(db, 'transactions', generateId('win')), {
            userId: row.userId,
            type: 'Match Winnings',
            amount: totalWon,
            direction: 'credit',
            status: 'Completed',
            referenceId: match.id,
            description: `${matchTitle} · ${kills} Kills${
              rankPosition > 0 ? ` · Rank #${rankPosition}` : ''
            }`,
            createdAt: serverTimestamp(),
          });
        }
      }

      tx.update(matchRef, {
        status: 'Completed',
        prizesDistributed: true,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('already been distributed')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `matches/${match.id}/distribute`);
  }
}

export async function approveDepositRequest(depositId: string): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const depRef = doc(db, 'depositRequests', depositId);
      const txRef = doc(db, 'transactions', `dep_${depositId}`);
      const vaultRef = doc(db, 'adminVault', 'summary');
      const [depSnap, txSnap, vaultSnap] = await Promise.all([
        tx.get(depRef),
        tx.get(txRef),
        tx.get(vaultRef),
      ]);

      if (!depSnap.exists()) throw new Error('Deposit request not found.');
      const depData = depSnap.data();
      if (depData.status !== 'Pending') {
        throw new Error('Deposit request has already been processed.');
      }

      const userId = String(depData.userId);
      const userRef = doc(db, 'users', userId);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) throw new Error('Player profile not found.');

      const amount = Number(depData.amount || 0);
      const currentDep = Number(userSnap.data().depositBalance || 0);
      const vaultData = vaultSnap.exists() ? vaultSnap.data() : {};

      tx.update(depRef, {
        status: 'Approved',
        reviewedAt: serverTimestamp(),
      });
      tx.update(userRef, {
        depositBalance: currentDep + amount,
        updatedAt: serverTimestamp(),
      });
      if (txSnap.exists()) {
        tx.update(txRef, { status: 'Approved' });
      }
      tx.set(vaultRef, {
        totalDepositsCollected: Number(vaultData.totalDepositsCollected || 0) + amount,
        totalWithdrawalsPaid: Number(vaultData.totalWithdrawalsPaid || 0),
        totalAdminWithdrawn: Number(vaultData.totalAdminWithdrawn || 0),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('already been processed')) throw err;
    handleFirestoreError(err, OperationType.WRITE, `depositRequests/${depositId}`);
  }
}

export async function rejectDepositRequest(depositId: string): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const depRef = doc(db, 'depositRequests', depositId);
      const txRef = doc(db, 'transactions', `dep_${depositId}`);
      const [depSnap, txSnap] = await Promise.all([tx.get(depRef), tx.get(txRef)]);
      if (!depSnap.exists()) throw new Error('Deposit request not found.');
      if (depSnap.data().status !== 'Pending') {
        throw new Error('Deposit request has already been processed.');
      }

      tx.update(depRef, {
        status: 'Rejected',
        reviewedAt: serverTimestamp(),
      });
      if (txSnap.exists()) {
        tx.update(txRef, { status: 'Rejected' });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `depositRequests/${depositId}`);
  }
}

export async function markWithdrawalPaid(withdrawalId: string): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const wdRef = doc(db, 'withdrawalRequests', withdrawalId);
      const txRef = doc(db, 'transactions', `wd_${withdrawalId}`);
      const vaultRef = doc(db, 'adminVault', 'summary');
      const [wdSnap, txSnap, vaultSnap] = await Promise.all([
        tx.get(wdRef),
        tx.get(txRef),
        tx.get(vaultRef),
      ]);
      if (!wdSnap.exists()) throw new Error('Withdrawal request not found.');
      const wdData = wdSnap.data();
      if (wdData.status !== 'Pending') {
        throw new Error('Withdrawal request has already been processed.');
      }

      const amount = Number(wdData.amount || 0);
      const vaultData = vaultSnap.exists() ? vaultSnap.data() : {};

      tx.update(wdRef, {
        status: 'Paid',
        reviewedAt: serverTimestamp(),
      });
      if (txSnap.exists()) {
        tx.update(txRef, { status: 'Approved' });
      }
      tx.set(vaultRef, {
        totalDepositsCollected: Number(vaultData.totalDepositsCollected || 0),
        totalWithdrawalsPaid: Number(vaultData.totalWithdrawalsPaid || 0) + amount,
        totalAdminWithdrawn: Number(vaultData.totalAdminWithdrawn || 0),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `withdrawalRequests/${withdrawalId}`);
  }
}

export async function bulkApproveWithdrawals(
  withdrawalIds: string[]
): Promise<{ count: number; totalAmount: number }> {
  const uniqueIds = Array.from(new Set(withdrawalIds)).filter(Boolean);
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one pending withdrawal request.');
  }

  try {
    return await runTransaction(db, async (tx) => {
      const vaultRef = doc(db, 'adminVault', 'summary');
      const vaultSnapPromise = tx.get(vaultRef);
      const rowPromises = uniqueIds.map(async (id) => {
        const wdRef = doc(db, 'withdrawalRequests', id);
        const txRef = doc(db, 'transactions', `wd_${id}`);
        const [wdSnap, txSnap] = await Promise.all([tx.get(wdRef), tx.get(txRef)]);
        return { id, wdRef, txRef, wdSnap, txSnap };
      });

      const [vaultSnap, rows] = await Promise.all([
        vaultSnapPromise,
        Promise.all(rowPromises),
      ]);

      let count = 0;
      let totalAmount = 0;

      for (const row of rows) {
        if (!row.wdSnap.exists()) continue;
        const wdData = row.wdSnap.data();
        if (wdData.status !== 'Pending') continue;
        count += 1;
        totalAmount += Number(wdData.amount || 0);
      }

      if (count === 0) {
        throw new Error('No pending withdrawal requests found in the selection.');
      }

      for (const row of rows) {
        if (!row.wdSnap.exists()) continue;
        if (row.wdSnap.data().status !== 'Pending') continue;
        tx.update(row.wdRef, {
          status: 'Paid',
          reviewedAt: serverTimestamp(),
        });
        if (row.txSnap.exists()) {
          tx.update(row.txRef, { status: 'Approved' });
        }
      }

      const vaultData = vaultSnap.exists() ? vaultSnap.data() : {};
      tx.set(vaultRef, {
        totalDepositsCollected: Number(vaultData.totalDepositsCollected || 0),
        totalWithdrawalsPaid: Number(vaultData.totalWithdrawalsPaid || 0) + totalAmount,
        totalAdminWithdrawn: Number(vaultData.totalAdminWithdrawn || 0),
        updatedAt: serverTimestamp(),
      });

      return { count, totalAmount };
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('No pending withdrawal')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'withdrawalRequests/bulk-approve');
  }
}

export async function rejectWithdrawalRequest(withdrawalId: string): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const wdRef = doc(db, 'withdrawalRequests', withdrawalId);
      const txRef = doc(db, 'transactions', `wd_${withdrawalId}`);
      const [wdSnap, txSnap] = await Promise.all([tx.get(wdRef), tx.get(txRef)]);
      if (!wdSnap.exists()) throw new Error('Withdrawal request not found.');
      const wdData = wdSnap.data();
      if (wdData.status !== 'Pending') {
        throw new Error('Withdrawal request has already been processed.');
      }

      const userId = String(wdData.userId);
      const userRef = doc(db, 'users', userId);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) throw new Error('Player profile not found.');

      const amount = Number(wdData.amount || 0);
      const currentWinning = Number(userSnap.data().winningBalance || 0);

      tx.update(wdRef, {
        status: 'Rejected',
        reviewedAt: serverTimestamp(),
      });
      tx.update(userRef, {
        winningBalance: currentWinning + amount,
        updatedAt: serverTimestamp(),
      });
      if (txSnap.exists()) {
        tx.update(txRef, { status: 'Rejected' });
      }
      tx.set(doc(db, 'transactions', generateId('wdr')), {
        userId,
        type: 'Withdrawal Refund',
        amount,
        direction: 'credit',
        status: 'Completed',
        referenceId: withdrawalId,
        description: `Refunded rejected withdrawal (${String(wdData.upiId || '')})`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `withdrawalRequests/${withdrawalId}`);
  }
}

export function subscribeAdminVaultSummary(
  onData: (summary: AdminVaultSummary | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'adminVault', 'summary'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        totalDepositsCollected: Number(d.totalDepositsCollected || 0),
        totalWithdrawalsPaid: Number(d.totalWithdrawalsPaid || 0),
        totalAdminWithdrawn: Number(d.totalAdminWithdrawn || 0),
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, 'adminVault/summary')
  );
}

export function subscribeAdminVaultWithdrawals(
  onData: (items: AdminVaultWithdrawal[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'adminVaultWithdrawals'),
    (snap) => {
      const list: AdminVaultWithdrawal[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            amount: Number(data.amount || 0),
            destination: String(data.destination || ''),
            note: String(data.note || ''),
            adminEmail: String(data.adminEmail || ''),
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'adminVaultWithdrawals')
  );
}

export async function withdrawAdminVaultBalance(input: {
  amount: number;
  destination: string;
  note: string;
  adminEmail: string;
  totalDepositsCollected: number;
  totalWithdrawalsPaid: number;
  totalAdminWithdrawn: number;
}): Promise<void> {
  const amount = Math.trunc(Number(input.amount));
  const destination = input.destination.trim();
  const note = input.note.trim().slice(0, 200);
  const adminEmail = input.adminEmail.trim();
  const available = Math.max(
    0,
    input.totalDepositsCollected - input.totalWithdrawalsPaid - input.totalAdminWithdrawn
  );

  if (!Number.isFinite(amount) || amount < 1) {
    throw new Error('Enter a valid withdrawal amount (minimum ₹1).');
  }
  if (amount > available) {
    throw new Error(
      `Insufficient Admin Vault balance. Available net balance: ₹${available.toLocaleString('en-IN')}.`
    );
  }
  if (destination.length < 3 || destination.length > 120) {
    throw new Error('Enter your destination Bank Account or UPI ID (3 to 120 characters).');
  }

  const id = generateId('avw');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'adminVaultWithdrawals', id), {
      amount,
      destination,
      note,
      adminEmail,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'adminVault', 'summary'), {
      totalDepositsCollected: Math.max(0, Math.trunc(input.totalDepositsCollected)),
      totalWithdrawalsPaid: Math.max(0, Math.trunc(input.totalWithdrawalsPaid)),
      totalAdminWithdrawn: Math.max(0, Math.trunc(input.totalAdminWithdrawn + amount)),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `adminVaultWithdrawals/${id}`);
  }
}

export async function savePaymentSettings(payment: PaymentSettings): Promise<void> {
  const cleanUpi = payment.upiId.trim() || DEFAULT_SETTINGS.upiId;
  const cleanName = payment.upiAccountName.trim() || DEFAULT_SETTINGS.upiAccountName;
  const cleanQr = payment.upiQrImage.trim();

  if (cleanUpi.length < 3 || cleanUpi.length > 80) {
    throw new Error('Official UPI ID must be 3 to 80 characters.');
  }
  if (cleanName.length < 2 || cleanName.length > 80) {
    throw new Error('Account Name must be 2 to 80 characters.');
  }
  if (cleanQr.length > 700_000) {
    throw new Error('QR image is too large. Please upload a smaller image.');
  }

  try {
    const publicRef = doc(db, 'appSettings', 'public');
    const publicSnap = await getDoc(publicRef);
    const existingPublic = publicSnap.exists() ? publicSnap.data() : DEFAULT_SETTINGS;

    const batch = writeBatch(db);
    batch.set(doc(db, 'settings', 'payment'), {
      upiId: cleanUpi,
      upiAccountName: cleanName,
      upiQrImage: cleanQr,
      updatedAt: serverTimestamp(),
    });
    batch.set(publicRef, {
      upiId: cleanUpi,
      upiAccountName: cleanName,
      upiQrImage: cleanQr,
      whatsappLink: resolveWhatsappLink(existingPublic.whatsappLink),
      referralBonus: Number(existingPublic.referralBonus ?? DEFAULT_SETTINGS.referralBonus),
      minWithdrawal: Number(existingPublic.minWithdrawal ?? DEFAULT_SETTINGS.minWithdrawal),
      announcementText: String(existingPublic.announcementText ?? DEFAULT_SETTINGS.announcementText),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/payment');
  }
}

export async function savePublicSettings(settings: PublicSettings): Promise<void> {
  const cleanUpi = settings.upiId.trim() || DEFAULT_SETTINGS.upiId;
  const cleanName = settings.upiAccountName.trim() || DEFAULT_SETTINGS.upiAccountName;
  const cleanQr = settings.upiQrImage.trim();

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'appSettings', 'public'), {
      upiId: cleanUpi,
      upiAccountName: cleanName,
      upiQrImage: cleanQr,
      whatsappLink: settings.whatsappLink.trim() || DEFAULT_SETTINGS.whatsappLink,
      referralBonus: Math.max(0, Math.trunc(settings.referralBonus)),
      minWithdrawal: Math.max(1, Math.trunc(settings.minWithdrawal)),
      announcementText: settings.announcementText.trim(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'settings', 'payment'), {
      upiId: cleanUpi,
      upiAccountName: cleanName,
      upiQrImage: cleanQr,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'appSettings/public');
  }
}
