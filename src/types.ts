export type MatchMode = 'Solo' | 'Duo' | 'Squad' | 'Clash Squad';
export type MapName = 'Bermuda' | 'Purgatory' | 'Kalahari' | 'Alpine';
export type MatchStatus = 'Upcoming' | 'Live' | 'Completed';

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  ffUid: string;
  ign: string;
  referralCode: string;
  referredByUid: string;
  referralBonusPaid: boolean;
  referralEarnings: number;
  depositBalance: number;
  winningBalance: number;
  totalKills: number;
  totalWins: number;
  totalWinningsEarned: number;
  createdAt: string;
}

export interface ReferralFriend {
  id: string;
  ign: string;
  bonusCredited: boolean;
  joinedAt: string;
}

export interface PublicSettings {
  upiId: string;
  upiAccountName: string;
  upiQrImage: string;
  whatsappLink: string;
  referralBonus: number;
  minWithdrawal: number;
  announcementText: string;
}

export interface MyMatchEntry {
  matchId: string;
  slotNumber: number;
  kills: number;
  rankPosition: number;
  totalPrizeWon: number;
  ffUid: string;
  ign: string;
}

export interface MatchItem {
  id: string;
  title: string;
  mode: MatchMode;
  mapName: MapName;
  status: MatchStatus;
  scheduledAt: string;
  entryFee: number;
  perKillReward: number;
  prizePool: number;
  totalSlots: number;
  filledSlots: number;
  rules: string;
  roomPublished: boolean;
  roomId: string | null;
  roomPassword: string | null;
  prizesDistributed: boolean;
  myEntry: MyMatchEntry | null;
}

export interface WalletTransaction {
  id: string;
  type: string;
  amount: number;
  direction: 'credit' | 'debit';
  status: string;
  description: string;
  createdAt: string;
}

export interface LeaderboardPlayer {
  rank: number;
  id: string;
  ign: string;
  ffUid: string;
  totalWinningsEarned: number;
  totalKills: number;
  totalWins: number;
}

export interface AdminMatchPlayer {
  id: string;
  userId: string;
  ffUid: string;
  ign: string;
  slotNumber: number;
  kills: number;
  rankPosition: number;
  rankPrize: number;
  totalPrizeWon: number;
  joinedAt: string;
}

export interface AdminMatch extends Omit<MatchItem, 'myEntry'> {
  roomId: string;
  roomPassword: string;
  players: AdminMatchPlayer[];
}

export interface AdminDepositRequest {
  id: string;
  userId: string;
  fullName: string;
  ign: string;
  ffUid: string;
  email: string;
  amount: number;
  utrNumber: string;
  screenshotData: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  createdAt: string;
  reviewedAt: string | null;
}

export interface AdminWithdrawalRequest {
  id: string;
  userId: string;
  fullName: string;
  ign: string;
  ffUid: string;
  email: string;
  amount: number;
  upiId: string;
  status: 'Pending' | 'Paid' | 'Rejected';
  createdAt: string;
  reviewedAt: string | null;
}

export interface PaymentSettings {
  upiId: string;
  upiAccountName: string;
  upiQrImage: string;
}

export interface AdminVaultSummary {
  totalDepositsCollected: number;
  totalWithdrawalsPaid: number;
  totalAdminWithdrawn: number;
}

export interface AdminVaultWithdrawal {
  id: string;
  amount: number;
  destination: string;
  note: string;
  adminEmail: string;
  createdAt: string;
}

