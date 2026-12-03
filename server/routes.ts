import type { Express, Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import {
  db,
  generateUniqueReferralCode,
  getPublicSettings,
  getSettingValue,
  hashPassword,
  hashToken,
  runInTransaction,
  sanitizeHttpUrl,
  setSettingValue,
  verifyPassword,
} from './db.ts';

interface AuthContext {
  subjectType: 'user' | 'admin';
  userId: string | null;
}

interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

const VALID_MODES = ['Solo', 'Duo', 'Squad', 'Clash Squad'] as const;
const VALID_MAPS = ['Bermuda', 'Purgatory', 'Kalahari', 'Alpine'] as const;
const VALID_STATUSES = ['Upcoming', 'Live', 'Completed'] as const;

function createSession(subjectType: 'user' | 'admin', userId: string | null): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, subject_type, user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, subjectType, userId, expiresAt, now.toISOString());
  return rawToken;
}

function resolveAuthFromRequest(req: Request): AuthContext | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      'SELECT subject_type, user_id, expires_at FROM sessions WHERE token_hash = ?'
    )
    .get(tokenHash) as
    | { subject_type: 'user' | 'admin'; user_id: string | null; expires_at: string }
    | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return {
    subjectType: row.subject_type,
    userId: row.user_id,
  };
}

function attachOptionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  req.auth = resolveAuthFromRequest(req) || undefined;
  next();
}

function requireUser(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const auth = resolveAuthFromRequest(req);
  if (!auth || auth.subjectType !== 'user' || !auth.userId) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.auth = auth;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const auth = resolveAuthFromRequest(req);
  if (!auth || auth.subjectType !== 'admin') {
    res.status(403).json({ error: 'Admin access required.' });
    return;
  }
  req.auth = auth;
  next();
}

function normalizeContact(raw: string): { contact: string; type: 'email' | 'phone' } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    return { contact: email, type: 'email' };
  }
  const digits = trimmed.replace(/\D/g, '');
  const phone = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  if (!/^\d{10}$/.test(phone)) return null;
  return { contact: phone, type: 'phone' };
}

function validateImageDataUrl(dataUrl: string, maxBytes = 3_500_000): string | null {
  if (typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return null;
  }
  if (trimmed.length > maxBytes) {
    return null;
  }
  return trimmed;
}

function parseIntSafe(val: unknown, fallback = NaN): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.trunc(val);
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number.parseInt(val.trim(), 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || '').trim();
}

function isAdminBootstrapped(): { needsSetup: boolean; envLocked: boolean } {
  const envPass = getEnvAdminPassword();
  if (envPass.length > 0) {
    return { needsSetup: false, envLocked: true };
  }
  const storedHash = getSettingValue('adminPasswordHash');
  return { needsSetup: !storedHash, envLocked: false };
}

function formatUserRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    fullName: String(row.full_name),
    contact: String(row.contact),
    contactType: String(row.contact_type),
    ffUid: String(row.ff_uid),
    ign: String(row.ign),
    referralCode: String(row.referral_code),
    referralEarnings: Number(row.referral_earnings || 0),
    depositBalance: Number(row.deposit_balance || 0),
    winningBalance: Number(row.winning_balance || 0),
    totalKills: Number(row.total_kills || 0),
    totalWins: Number(row.total_wins || 0),
    totalWinningsEarned: Number(row.total_winnings_earned || 0),
    createdAt: String(row.created_at),
  };
}

export function registerRoutes(app: Express): void {
  // Public Settings
  app.get('/api/settings', (_req, res) => {
    res.json(getPublicSettings());
  });

  // Auth: Register
  app.post('/api/auth/register', (req, res) => {
    const body = req.body || {};
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const ffUid = typeof body.ffUid === 'string' ? body.ffUid.trim() : '';
    const ign = typeof body.ign === 'string' ? body.ign.trim() : '';
    const referralCodeInput =
      typeof body.referralCode === 'string' ? body.referralCode.trim().toUpperCase() : '';

    const normalized = normalizeContact(String(body.contact || ''));
    if (!normalized) {
      res.status(400).json({ error: 'Enter a valid email address or 10-digit phone number.' });
      return;
    }
    if (normalized.contact === 'admin@ffesports.com') {
      res.status(400).json({ error: 'This email is reserved for tournament administration.' });
      return;
    }
    if (fullName.length < 2 || fullName.length > 60) {
      res.status(400).json({ error: 'Full name must be between 2 and 60 characters.' });
      return;
    }
    if (password.length < 6 || password.length > 100) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (!/^\d{5,15}$/.test(ffUid)) {
      res.status(400).json({ error: 'Free Fire UID must be 5 to 15 digits.' });
      return;
    }
    if (ign.length < 2 || ign.length > 30) {
      res.status(400).json({ error: 'In-Game Name (IGN) must be 2 to 30 characters.' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM users WHERE contact = ?')
      .get(normalized.contact);
    if (existing) {
      res.status(409).json({ error: 'An account with this email or phone already exists.' });
      return;
    }

    let referredByUserId: string | null = null;
    if (referralCodeInput) {
      const referrer = db
        .prepare('SELECT id FROM users WHERE referral_code = ?')
        .get(referralCodeInput) as { id: string } | undefined;
      if (!referrer) {
        res.status(400).json({ error: 'Invalid referral code. Leave blank or check the code.' });
        return;
      }
      referredByUserId = referrer.id;
    }

    const userId = crypto.randomUUID();
    const myReferralCode = generateUniqueReferralCode();
    const passwordHash = hashPassword(password);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO users (
        id, full_name, contact, contact_type, password_hash, ff_uid, ign,
        referral_code, referred_by_user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      fullName,
      normalized.contact,
      normalized.type,
      passwordHash,
      ffUid,
      ign,
      myReferralCode,
      referredByUserId,
      now
    );

    const token = createSession('user', userId);
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
      string,
      unknown
    >;

    res.status(201).json({
      token,
      user: formatUserRow(userRow),
      referrals: [],
    });
  });

  // Auth: Login
  app.post('/api/auth/login', (req, res) => {
    const body = req.body || {};
    const password = typeof body.password === 'string' ? body.password : '';
    const normalized = normalizeContact(String(body.contact || ''));

    if (!normalized || !password) {
      res.status(400).json({ error: 'Enter your email/phone and password.' });
      return;
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE contact = ?')
      .get(normalized.contact) as Record<string, unknown> | undefined;

    if (!userRow || !verifyPassword(password, String(userRow.password_hash))) {
      res.status(401).json({ error: 'Invalid email/phone or password.' });
      return;
    }

    const token = createSession('user', String(userRow.id));
    const referrals = db
      .prepare(
        'SELECT id, ign, referral_bonus_paid, created_at FROM users WHERE referred_by_user_id = ? ORDER BY created_at DESC'
      )
      .all(String(userRow.id)) as Array<{
      id: string;
      ign: string;
      referral_bonus_paid: number;
      created_at: string;
    }>;

    res.json({
      token,
      user: formatUserRow(userRow),
      referrals: referrals.map((r) => ({
        id: r.id,
        ign: r.ign,
        bonusCredited: r.referral_bonus_paid === 1,
        joinedAt: r.created_at,
      })),
    });
  });

  // Auth: Logout
  app.post('/api/auth/logout', (req, res) => {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      const token = header.slice(7).trim();
      if (token) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
      }
    }
    res.json({ ok: true });
  });

  // Auth: Me
  app.get('/api/auth/me', requireUser, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.userId!;
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    if (!userRow) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const referrals = db
      .prepare(
        'SELECT id, ign, referral_bonus_paid, created_at FROM users WHERE referred_by_user_id = ? ORDER BY created_at DESC'
      )
      .all(userId) as Array<{
      id: string;
      ign: string;
      referral_bonus_paid: number;
      created_at: string;
    }>;

    res.json({
      user: formatUserRow(userRow),
      referrals: referrals.map((r) => ({
        id: r.id,
        ign: r.ign,
        bonusCredited: r.referral_bonus_paid === 1,
        joinedAt: r.created_at,
      })),
    });
  });

  // Auth: Update Profile
  app.patch('/api/auth/profile', requireUser, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.userId!;
    const body = req.body || {};
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const ffUid = typeof body.ffUid === 'string' ? body.ffUid.trim() : '';
    const ign = typeof body.ign === 'string' ? body.ign.trim() : '';

    if (fullName.length < 2 || fullName.length > 60) {
      res.status(400).json({ error: 'Full name must be 2 to 60 characters.' });
      return;
    }
    if (!/^\d{5,15}$/.test(ffUid)) {
      res.status(400).json({ error: 'Free Fire UID must be 5 to 15 digits.' });
      return;
    }
    if (ign.length < 2 || ign.length > 30) {
      res.status(400).json({ error: 'In-Game Name (IGN) must be 2 to 30 characters.' });
      return;
    }

    db.prepare('UPDATE users SET full_name = ?, ff_uid = ?, ign = ? WHERE id = ?').run(
      fullName,
      ffUid,
      ign,
      userId
    );
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
      string,
      unknown
    >;
    res.json({ user: formatUserRow(updated) });
  });

  // Matches: Public list (Room ID & Password strictly gated to joined players when published)
  app.get('/api/matches', attachOptionalAuth, (req: AuthenticatedRequest, res) => {
    const userId = req.auth?.subjectType === 'user' ? req.auth.userId : null;
    const matches = db
      .prepare('SELECT * FROM matches ORDER BY scheduled_at ASC')
      .all() as Array<Record<string, unknown>>;

    const countsRows = db
      .prepare('SELECT match_id, COUNT(*) as cnt FROM match_entries GROUP BY match_id')
      .all() as Array<{ match_id: string; cnt: number }>;
    const countMap = new Map<string, number>();
    for (const row of countsRows) {
      countMap.set(row.match_id, Number(row.cnt));
    }

    const userEntryMap = new Map<
      string,
      {
        slotNumber: number;
        kills: number;
        rankPosition: number;
        totalPrizeWon: number;
        ffUid: string;
        ign: string;
      }
    >();
    if (userId) {
      const myEntries = db
        .prepare(
          'SELECT match_id, slot_number, kills, rank_position, total_prize_won, ff_uid, ign FROM match_entries WHERE user_id = ?'
        )
        .all(userId) as Array<{
        match_id: string;
        slot_number: number;
        kills: number;
        rank_position: number;
        total_prize_won: number;
        ff_uid: string;
        ign: string;
      }>;
      for (const entry of myEntries) {
        userEntryMap.set(entry.match_id, {
          slotNumber: entry.slot_number,
          kills: entry.kills,
          rankPosition: entry.rank_position,
          totalPrizeWon: entry.total_prize_won,
          ffUid: entry.ff_uid,
          ign: entry.ign,
        });
      }
    }

    const result = matches.map((m) => {
      const id = String(m.id);
      const myEntry = userEntryMap.get(id) || null;
      const roomPublished = Number(m.room_published) === 1;
      const canSeeVault = Boolean(myEntry && roomPublished);

      return {
        id,
        title: String(m.title),
        mode: String(m.mode),
        mapName: String(m.map_name),
        status: String(m.status),
        scheduledAt: String(m.scheduled_at),
        entryFee: Number(m.entry_fee),
        perKillReward: Number(m.per_kill_reward),
        prizePool: Number(m.prize_pool),
        totalSlots: Number(m.total_slots),
        filledSlots: countMap.get(id) || 0,
        rules: String(m.rules),
        roomPublished,
        roomId: canSeeVault ? String(m.room_id) : null,
        roomPassword: canSeeVault ? String(m.room_password) : null,
        prizesDistributed: Number(m.prizes_distributed) === 1,
        myEntry,
      };
    });

    res.json({ matches: result });
  });

  // Matches: Join Match (atomic slot lock + wallet deduction + first paid referral bonus)
  app.post('/api/matches/:id/join', requireUser, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.userId!;
    const matchId = String(req.params.id || '');
    const body = req.body || {};
    const ffUid = typeof body.ffUid === 'string' ? body.ffUid.trim() : '';
    const ign = typeof body.ign === 'string' ? body.ign.trim() : '';

    if (!/^\d{5,15}$/.test(ffUid)) {
      res.status(400).json({ error: 'Free Fire UID must be 5 to 15 digits.' });
      return;
    }
    if (ign.length < 2 || ign.length > 30) {
      res.status(400).json({ error: 'In-Game Name (IGN) must be 2 to 30 characters.' });
      return;
    }

    try {
      const outcome = runInTransaction(() => {
        const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as
          | Record<string, unknown>
          | undefined;
        if (!match) {
          throw { status: 404, message: 'Match not found.' };
        }
        if (String(match.status) !== 'Upcoming') {
          throw { status: 400, message: 'Joining is only open for Upcoming matches.' };
        }

        const existingEntry = db
          .prepare('SELECT id FROM match_entries WHERE match_id = ? AND user_id = ?')
          .get(matchId, userId);
        if (existingEntry) {
          throw { status: 409, message: 'You have already joined this match.' };
        }

        const countRow = db
          .prepare('SELECT COUNT(*) as cnt FROM match_entries WHERE match_id = ?')
          .get(matchId) as { cnt: number };
        const filled = Number(countRow.cnt);
        const totalSlots = Number(match.total_slots);
        if (filled >= totalSlots) {
          throw { status: 409, message: 'All slots for this match are full.' };
        }

        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
          | Record<string, unknown>
          | undefined;
        if (!user) {
          throw { status: 404, message: 'User account not found.' };
        }

        const entryFee = Number(match.entry_fee);
        const depositBal = Number(user.deposit_balance);
        const winningBal = Number(user.winning_balance);
        if (depositBal + winningBal < entryFee) {
          throw {
            status: 400,
            message: `Insufficient wallet balance. Need ₹${entryFee}, available ₹${depositBal + winningBal}.`,
          };
        }

        const fromDeposit = Math.min(depositBal, entryFee);
        const fromWinning = entryFee - fromDeposit;
        const newDeposit = depositBal - fromDeposit;
        const newWinning = winningBal - fromWinning;

        db.prepare(
          'UPDATE users SET deposit_balance = ?, winning_balance = ?, ff_uid = ?, ign = ? WHERE id = ?'
        ).run(newDeposit, newWinning, ffUid, ign, userId);

        const now = new Date().toISOString();
        const entryId = crypto.randomUUID();
        const slotNumber = filled + 1;

        db.prepare(
          `INSERT INTO match_entries (id, match_id, user_id, ff_uid, ign, slot_number, joined_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(entryId, matchId, userId, ffUid, ign, slotNumber, now);

        if (entryFee > 0) {
          db.prepare(
            `INSERT INTO wallet_transactions (id, user_id, type, amount, direction, status, reference_id, description, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            userId,
            'Match Entry',
            entryFee,
            'debit',
            'Completed',
            entryId,
            `Joined ${String(match.title)} (Slot #${slotNumber})`,
            now
          );

          // Trigger referral bonus on referred user's first paid match
          const referredBy = user.referred_by_user_id ? String(user.referred_by_user_id) : null;
          const bonusPaid = Number(user.referral_bonus_paid) === 1;
          if (referredBy && !bonusPaid) {
            const settings = getPublicSettings();
            if (settings.referralBonus > 0) {
              db.prepare(
                `UPDATE users
                 SET winning_balance = winning_balance + ?,
                     referral_earnings = referral_earnings + ?,
                     total_winnings_earned = total_winnings_earned + ?
                 WHERE id = ?`
              ).run(
                settings.referralBonus,
                settings.referralBonus,
                settings.referralBonus,
                referredBy
              );

              db.prepare(
                `INSERT INTO wallet_transactions (id, user_id, type, amount, direction, status, reference_id, description, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
              ).run(
                crypto.randomUUID(),
                referredBy,
                'Referral Bonus',
                settings.referralBonus,
                'credit',
                'Completed',
                userId,
                `Referral bonus from ${ign} joining first paid match`,
                now
              );
            }
            db.prepare('UPDATE users SET referral_bonus_paid = 1 WHERE id = ?').run(userId);
          }
        }

        const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
          string,
          unknown
        >;
        return { slotNumber, user: formatUserRow(updatedUser) };
      });

      res.json(outcome);
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      throw err;
    }
  });

  // Wallet: Get balance + transactions
  app.get('/api/wallet', requireUser, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.userId!;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const transactions = db
      .prepare('SELECT * FROM wallet_transactions WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;

    res.json({
      depositBalance: Number(user.deposit_balance),
      winningBalance: Number(user.winning_balance),
      referralEarnings: Number(user.referral_earnings),
      transactions: transactions.map((t) => ({
        id: String(t.id),
        type: String(t.type),
        amount: Number(t.amount),
        direction: String(t.direction),
        status: String(t.status),
        description: String(t.description),
        createdAt: String(t.created_at),
      })),
    });
  });

  // Wallet: Submit UPI Deposit Request
  app.post('/api/wallet/deposit', requireUser, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.userId!;
    const body = req.body || {};
    const amount = parseIntSafe(body.amount);
    const utrNumber = typeof body.utrNumber === 'string' ? body.utrNumber.trim() : '';
    const screenshot = validateImageDataUrl(String(body.screenshotData || ''));

    if (!Number.isInteger(amount) || amount < 10 || amount > 100000) {
      res.status(400).json({ error: 'Deposit amount must be between ₹10 and ₹1,00,000.' });
      return;
    }
    if (!/^\d{12}$/.test(utrNumber)) {
      res.status(400).json({ error: 'Enter a valid 12-digit UTR / Transaction ID.' });
      return;
    }
    if (!screenshot) {
      res.status(400).json({ error: 'Upload a valid PNG, JPG, or WEBP payment screenshot (max 2.5MB).' });
      return;
    }

    const existingUtr = db
      .prepare("SELECT id FROM deposit_requests WHERE utr_number = ? AND status != 'Rejected'")
      .get(utrNumber);
    if (existingUtr) {
      res.status(409).json({ error: 'This UTR / Transaction ID has already been submitted.' });
      return;
    }

    const reqId = crypto.randomUUID();
    const now = new Date().toISOString();

    runInTransaction(() => {
      db.prepare(
        `INSERT INTO deposit_requests (id, user_id, amount, utr_number, screenshot_data, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'Pending', ?)`
      ).run(reqId, userId, amount, utrNumber, screenshot, now);

      db.prepare(
        `INSERT INTO wallet_transactions (id, user_id, type, amount, direction, status, reference_id, description, created_at)
         VALUES (?, ?, 'Deposit', ?, 'credit', 'Pending', ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        userId,
        amount,
        reqId,
        `UPI Deposit · UTR ${utrNumber}`,
        now
      );
    });

    res.status(201).json({ ok: true, id: reqId });
  });

  // Wallet: Submit Withdrawal Request
  app.post('/api/wallet/withdraw', requireUser, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.userId!;
    const body = req.body || {};
    const amount = parseIntSafe(body.amount);
    const upiId = typeof body.upiId === 'string' ? body.upiId.trim() : '';
    const settings = getPublicSettings();

    if (!Number.isInteger(amount) || amount < settings.minWithdrawal) {
      res.status(400).json({
        error: `Minimum withdrawal amount is ₹${settings.minWithdrawal}.`,
      });
      return;
    }
    if (upiId.length < 5 || upiId.length > 80) {
      res.status(400).json({ error: 'Enter a valid UPI ID or PhonePe number.' });
      return;
    }

    try {
      const reqId = crypto.randomUUID();
      const now = new Date().toISOString();

      const updatedUser = runInTransaction(() => {
        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
          | Record<string, unknown>
          | undefined;
        if (!user) {
          throw { status: 404, message: 'Account not found.' };
        }
        const winningBal = Number(user.winning_balance);
        if (winningBal < amount) {
          throw {
            status: 400,
            message: `Insufficient Winning Balance. Available: ₹${winningBal}.`,
          };
        }

        db.prepare('UPDATE users SET winning_balance = winning_balance - ? WHERE id = ?').run(
          amount,
          userId
        );

        db.prepare(
          `INSERT INTO withdrawal_requests (id, user_id, amount, upi_id, status, created_at)
           VALUES (?, ?, ?, ?, 'Pending', ?)`
        ).run(reqId, userId, amount, upiId, now);

        db.prepare(
          `INSERT INTO wallet_transactions (id, user_id, type, amount, direction, status, reference_id, description, created_at)
           VALUES (?, ?, 'Withdrawal', ?, 'debit', 'Pending', ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          userId,
          amount,
          reqId,
          `Withdrawal to ${upiId}`,
          now
        );

        const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
          string,
          unknown
        >;
        return formatUserRow(refreshed);
      });

      res.status(201).json({ ok: true, id: reqId, user: updatedUser });
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      throw err;
    }
  });

  // Leaderboard: Real registered players ranked by winnings & kills
  app.get('/api/leaderboard', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, ign, ff_uid, total_winnings_earned, total_kills, total_wins
         FROM users
         ORDER BY total_winnings_earned DESC, total_kills DESC, total_wins DESC, created_at ASC
         LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      players: rows.map((r, index) => ({
        rank: index + 1,
        id: String(r.id),
        ign: String(r.ign),
        ffUid: String(r.ff_uid),
        totalWinningsEarned: Number(r.total_winnings_earned),
        totalKills: Number(r.total_kills),
        totalWins: Number(r.total_wins),
      })),
    });
  });

  // ---------------- ADMIN AUTH ----------------
  app.get('/api/admin/status', (_req, res) => {
    res.json(isAdminBootstrapped());
  });

  app.post('/api/admin/bootstrap', (req, res) => {
    const body = req.body || {};
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 6 || password.length > 100) {
      res.status(400).json({ error: 'Admin password must be at least 6 characters.' });
      return;
    }

    try {
      const token = runInTransaction(() => {
        const envPass = getEnvAdminPassword();
        const existingHash = getSettingValue('adminPasswordHash');
        if (envPass.length > 0 || existingHash.length > 0) {
          throw { status: 409, message: 'Admin password is already configured.' };
        }
        setSettingValue('adminPasswordHash', hashPassword(password));
        return createSession('admin', null);
      });
      res.status(201).json({ token });
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      throw err;
    }
  });

  app.post('/api/admin/login', (req, res) => {
    const body = req.body || {};
    const password = typeof body.password === 'string' ? body.password : '';
    const status = isAdminBootstrapped();

    if (status.needsSetup) {
      res.status(409).json({
        error: 'Admin password has not been set up yet.',
        needsSetup: true,
      });
      return;
    }

    const envPass = getEnvAdminPassword();
    let valid = false;
    if (envPass.length > 0) {
      const a = Buffer.from(password, 'utf8');
      const b = Buffer.from(envPass, 'utf8');
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else {
      const storedHash = getSettingValue('adminPasswordHash');
      valid = verifyPassword(password, storedHash);
    }

    if (!valid) {
      res.status(401).json({ error: 'Invalid admin password.' });
      return;
    }

    const token = createSession('admin', null);
    res.json({ token });
  });

  app.post('/api/admin/change-password', requireAdmin, (req, res) => {
    const body = req.body || {};
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (getEnvAdminPassword().length > 0) {
      res.status(400).json({
        error: 'ADMIN_PASSWORD is controlled by environment secrets and cannot be changed here.',
      });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 100) {
      res.status(400).json({ error: 'New password must be at least 6 characters.' });
      return;
    }

    const storedHash = getSettingValue('adminPasswordHash');
    if (!verifyPassword(currentPassword, storedHash)) {
      res.status(401).json({ error: 'Current admin password is incorrect.' });
      return;
    }

    setSettingValue('adminPasswordHash', hashPassword(newPassword));
    res.json({ ok: true });
  });

  // ---------------- ADMIN PANEL DATA & OPERATIONS ----------------
  app.get('/api/admin/matches', requireAdmin, (_req, res) => {
    const matches = db
      .prepare('SELECT * FROM matches ORDER BY scheduled_at DESC')
      .all() as Array<Record<string, unknown>>;
    const entries = db
      .prepare('SELECT * FROM match_entries ORDER BY slot_number ASC')
      .all() as Array<Record<string, unknown>>;

    const entryMap = new Map<string, Array<Record<string, unknown>>>();
    for (const e of entries) {
      const mId = String(e.match_id);
      const list = entryMap.get(mId) || [];
      list.push({
        id: String(e.id),
        userId: String(e.user_id),
        ffUid: String(e.ff_uid),
        ign: String(e.ign),
        slotNumber: Number(e.slot_number),
        kills: Number(e.kills),
        rankPosition: Number(e.rank_position),
        rankPrize: Number(e.rank_prize),
        totalPrizeWon: Number(e.total_prize_won),
        joinedAt: String(e.joined_at),
      });
      entryMap.set(mId, list);
    }

    res.json({
      matches: matches.map((m) => {
        const id = String(m.id);
        const players = entryMap.get(id) || [];
        return {
          id,
          title: String(m.title),
          mode: String(m.mode),
          mapName: String(m.map_name),
          status: String(m.status),
          scheduledAt: String(m.scheduled_at),
          entryFee: Number(m.entry_fee),
          perKillReward: Number(m.per_kill_reward),
          prizePool: Number(m.prize_pool),
          totalSlots: Number(m.total_slots),
          filledSlots: players.length,
          rules: String(m.rules),
          roomId: String(m.room_id),
          roomPassword: String(m.room_password),
          roomPublished: Number(m.room_published) === 1,
          prizesDistributed: Number(m.prizes_distributed) === 1,
          players,
        };
      }),
    });
  });

  app.post('/api/admin/matches', requireAdmin, (req, res) => {
    const b = req.body || {};
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    const mode = String(b.mode || '');
    const mapName = String(b.mapName || '');
    const status = String(b.status || 'Upcoming');
    const scheduledAt = typeof b.scheduledAt === 'string' ? b.scheduledAt.trim() : '';
    const entryFee = parseIntSafe(b.entryFee, -1);
    const perKillReward = parseIntSafe(b.perKillReward, -1);
    const prizePool = parseIntSafe(b.prizePool, -1);
    const totalSlots = parseIntSafe(b.totalSlots, -1);
    const rules = typeof b.rules === 'string' ? b.rules.trim() : '';
    const roomId = typeof b.roomId === 'string' ? b.roomId.trim() : '';
    const roomPassword = typeof b.roomPassword === 'string' ? b.roomPassword.trim() : '';
    const roomPublished = b.roomPublished ? 1 : 0;

    if (title.length < 3 || title.length > 100) {
      res.status(400).json({ error: 'Match title must be 3 to 100 characters.' });
      return;
    }
    if (!VALID_MODES.includes(mode as (typeof VALID_MODES)[number])) {
      res.status(400).json({ error: 'Invalid mode selected.' });
      return;
    }
    if (!VALID_MAPS.includes(mapName as (typeof VALID_MAPS)[number])) {
      res.status(400).json({ error: 'Invalid map selected.' });
      return;
    }
    if (!VALID_STATUSES.includes(status as (typeof VALID_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid status selected.' });
      return;
    }
    if (!scheduledAt || Number.isNaN(Date.parse(scheduledAt))) {
      res.status(400).json({ error: 'Provide a valid match date and time.' });
      return;
    }
    if (entryFee < 0 || perKillReward < 0 || prizePool < 0 || totalSlots < 2 || totalSlots > 100) {
      res.status(400).json({ error: 'Check fees, rewards, and slots (2–100).' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO matches (
        id, title, mode, map_name, status, scheduled_at, entry_fee, per_kill_reward,
        prize_pool, total_slots, rules, room_id, room_password, room_published, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      title,
      mode,
      mapName,
      status,
      new Date(scheduledAt).toISOString(),
      entryFee,
      perKillReward,
      prizePool,
      totalSlots,
      rules || 'No hacks, teaming, or emulator abuse allowed. Fair play mandatory.',
      roomId,
      roomPassword,
      roomPublished,
      now
    );

    res.status(201).json({ ok: true, id });
  });

  app.put('/api/admin/matches/:id', requireAdmin, (req, res) => {
    const matchId = String(req.params.id || '');
    const existing = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!existing) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const b = req.body || {};
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    const mode = String(b.mode || '');
    const mapName = String(b.mapName || '');
    const status = String(b.status || 'Upcoming');
    const scheduledAt = typeof b.scheduledAt === 'string' ? b.scheduledAt.trim() : '';
    const entryFee = parseIntSafe(b.entryFee, -1);
    const perKillReward = parseIntSafe(b.perKillReward, -1);
    const prizePool = parseIntSafe(b.prizePool, -1);
    const totalSlots = parseIntSafe(b.totalSlots, -1);
    const rules = typeof b.rules === 'string' ? b.rules.trim() : '';
    const roomId = typeof b.roomId === 'string' ? b.roomId.trim() : '';
    const roomPassword = typeof b.roomPassword === 'string' ? b.roomPassword.trim() : '';
    const roomPublished = b.roomPublished ? 1 : 0;

    if (title.length < 3 || title.length > 100) {
      res.status(400).json({ error: 'Match title must be 3 to 100 characters.' });
      return;
    }
    if (!VALID_MODES.includes(mode as (typeof VALID_MODES)[number])) {
      res.status(400).json({ error: 'Invalid mode.' });
      return;
    }
    if (!VALID_MAPS.includes(mapName as (typeof VALID_MAPS)[number])) {
      res.status(400).json({ error: 'Invalid map.' });
      return;
    }
    if (!VALID_STATUSES.includes(status as (typeof VALID_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }
    if (!scheduledAt || Number.isNaN(Date.parse(scheduledAt))) {
      res.status(400).json({ error: 'Invalid scheduled date.' });
      return;
    }
    if (entryFee < 0 || perKillReward < 0 || prizePool < 0 || totalSlots < 2 || totalSlots > 100) {
      res.status(400).json({ error: 'Invalid numeric fields.' });
      return;
    }

    db.prepare(
      `UPDATE matches SET
        title = ?, mode = ?, map_name = ?, status = ?, scheduled_at = ?,
        entry_fee = ?, per_kill_reward = ?, prize_pool = ?, total_slots = ?,
        rules = ?, room_id = ?, room_password = ?, room_published = ?
       WHERE id = ?`
    ).run(
      title,
      mode,
      mapName,
      status,
      new Date(scheduledAt).toISOString(),
      entryFee,
      perKillReward,
      prizePool,
      totalSlots,
      rules,
      roomId,
      roomPassword,
      roomPublished,
      matchId
    );

    res.json({ ok: true });
  });

  app.delete('/api/admin/matches/:id', requireAdmin, (req, res) => {
    const matchId = String(req.params.id || '');
    runInTransaction(() => {
      db.prepare('DELETE FROM match_entries WHERE match_id = ?').run(matchId);
      db.prepare('DELETE FROM matches WHERE id = ?').run(matchId);
    });
    res.json({ ok: true });
  });

  // Admin: Distribute Match Winnings
  app.post('/api/admin/matches/:id/distribute', requireAdmin, (req, res) => {
    const matchId = String(req.params.id || '');
    const resultsInput = Array.isArray(req.body?.results) ? req.body.results : null;
    if (!resultsInput) {
      res.status(400).json({ error: 'Results payload is required.' });
      return;
    }

    try {
      runInTransaction(() => {
        const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as
          | Record<string, unknown>
          | undefined;
        if (!match) {
          throw { status: 404, message: 'Match not found.' };
        }
        if (Number(match.prizes_distributed) === 1) {
          throw { status: 409, message: 'Prizes have already been distributed for this match.' };
        }

        const perKill = Number(match.per_kill_reward);
        const now = new Date().toISOString();

        for (const item of resultsInput) {
          const entryId = String(item?.entryId || '');
          const kills = Math.max(0, parseIntSafe(item?.kills, 0));
          const rankPosition = Math.max(0, parseIntSafe(item?.rankPosition, 0));
          const rankPrize = Math.max(0, parseIntSafe(item?.rankPrize, 0));

          const entry = db
            .prepare('SELECT * FROM match_entries WHERE id = ? AND match_id = ?')
            .get(entryId, matchId) as Record<string, unknown> | undefined;
          if (!entry) continue;

          const totalWon = kills * perKill + rankPrize;
          const userId = String(entry.user_id);

          db.prepare(
            `UPDATE match_entries
             SET kills = ?, rank_position = ?, rank_prize = ?, total_prize_won = ?
             WHERE id = ?`
          ).run(kills, rankPosition, rankPrize, totalWon, entryId);

          const isWin = rankPosition === 1 ? 1 : 0;
          db.prepare(
            `UPDATE users
             SET winning_balance = winning_balance + ?,
                 total_kills = total_kills + ?,
                 total_wins = total_wins + ?,
                 total_winnings_earned = total_winnings_earned + ?
             WHERE id = ?`
          ).run(totalWon, kills, isWin, totalWon, userId);

          if (totalWon > 0) {
            db.prepare(
              `INSERT INTO wallet_transactions (id, user_id, type, amount, direction, status, reference_id, description, created_at)
               VALUES (?, ?, 'Match Winnings', ?, 'credit', 'Completed', ?, ?, ?)`
            ).run(
              crypto.randomUUID(),
              userId,
              totalWon,
              matchId,
              `${String(match.title)} · ${kills} Kills${rankPosition > 0 ? ` · Rank #${rankPosition}` : ''}`,
              now
            );
          }
        }

        db.prepare(
          "UPDATE matches SET status = 'Completed', prizes_distributed = 1 WHERE id = ?"
        ).run(matchId);
      });

      res.json({ ok: true });
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      throw err;
    }
  });

  // Admin: Deposits
  app.get('/api/admin/deposits', requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT d.*, u.full_name, u.ign, u.ff_uid, u.contact
         FROM deposit_requests d
         JOIN users u ON u.id = d.user_id
         ORDER BY CASE WHEN d.status = 'Pending' THEN 0 ELSE 1 END, d.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      deposits: rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        fullName: String(r.full_name),
        ign: String(r.ign),
        ffUid: String(r.ff_uid),
        contact: String(r.contact),
        amount: Number(r.amount),
        utrNumber: String(r.utr_number),
        screenshotData: String(r.screenshot_data),
        status: String(r.status),
        createdAt: String(r.created_at),
        reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      })),
    });
  });

  app.post('/api/admin/deposits/:id/approve', requireAdmin, (req, res) => {
    const reqId = String(req.params.id || '');
    try {
      runInTransaction(() => {
        const dep = db
          .prepare('SELECT * FROM deposit_requests WHERE id = ?')
          .get(reqId) as Record<string, unknown> | undefined;
        if (!dep) {
          throw { status: 404, message: 'Deposit request not found.' };
        }
        if (String(dep.status) !== 'Pending') {
          throw { status: 409, message: 'Deposit request has already been processed.' };
        }

        const now = new Date().toISOString();
        const amount = Number(dep.amount);
        const userId = String(dep.user_id);

        db.prepare(
          "UPDATE deposit_requests SET status = 'Approved', reviewed_at = ? WHERE id = ?"
        ).run(now, reqId);
        db.prepare('UPDATE users SET deposit_balance = deposit_balance + ? WHERE id = ?').run(
          amount,
          userId
        );
        db.prepare(
          "UPDATE wallet_transactions SET status = 'Approved' WHERE reference_id = ? AND type = 'Deposit'"
        ).run(reqId);
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      throw err;
    }
  });

  app.post('/api/admin/deposits/:id/reject', requireAdmin, (req, res) => {
    const reqId = String(req.params.id || '');
    try {
      runInTransaction(() => {
        const dep = db
          .prepare('SELECT * FROM deposit_requests WHERE id = ?')
          .get(reqId) as Record<string, unknown> | undefined;
        if (!dep) {
          throw { status: 404, message: 'Deposit request not found.' };
        }
        if (String(dep.status) !== 'Pending') {
          throw { status: 409, message: 'Deposit request has already been processed.' };
        }
        const now = new Date().toISOString();
        db.prepare(
          "UPDATE deposit_requests SET status = 'Rejected', reviewed_at = ? WHERE id = ?"
        ).run(now, reqId);
        db.prepare(
          "UPDATE wallet_transactions SET status = 'Rejected' WHERE reference_id = ? AND type = 'Deposit'"
        ).run(reqId);
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      throw err;
    }
  });

  // Admin: Withdrawals
  app.get('/api/admin/withdrawals', requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT w.*, u.full_name, u.ign, u.ff_uid, u.contact
         FROM withdrawal_requests w
         JOIN users u ON u.id = w.user_id
         ORDER BY CASE WHEN w.status = 'Pending' THEN 0 ELSE 1 END, w.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      withdrawals: rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        fullName: String(r.full_name),
        ign: String(r.ign),
        ffUid: String(r.ff_uid),
        contact: String(r.contact),
        amount: Number(r.amount),
        upiId: String(r.upi_id),
        status: String(r.status),
        createdAt: String(r.created_at),
        reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      })),
    });
  });

  app.post('/api/admin/withdrawals/:id/paid', requireAdmin, (req, res) => {
    const reqId = String(req.params.id || '');
    try {
      runInTransaction(() => {
        const wd = db
          .prepare('SELECT * FROM withdrawal_requests WHERE id = ?')
          .get(reqId) as Record<string, unknown> | undefined;
        if (!wd) {
          throw { status: 404, message: 'Withdrawal request not found.' };
        }
        if (String(wd.status) !== 'Pending') {
          throw { status: 409, message: 'Withdrawal request has already been processed.' };
        }
        const now = new Date().toISOString();
        db.prepare(
          "UPDATE withdrawal_requests SET status = 'Paid', reviewed_at = ? WHERE id = ?"
        ).run(now, reqId);
        db.prepare(
          "UPDATE wallet_transactions SET status = 'Approved' WHERE reference_id = ? AND type = 'Withdrawal'"
        ).run(reqId);
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      throw err;
    }
  });

  app.post('/api/admin/withdrawals/:id/reject', requireAdmin, (req, res) => {
    const reqId = String(req.params.id || '');
    try {
      runInTransaction(() => {
        const wd = db
          .prepare('SELECT * FROM withdrawal_requests WHERE id = ?')
          .get(reqId) as Record<string, unknown> | undefined;
        if (!wd) {
          throw { status: 404, message: 'Withdrawal request not found.' };
        }
        if (String(wd.status) !== 'Pending') {
          throw { status: 409, message: 'Withdrawal request has already been processed.' };
        }
        const now = new Date().toISOString();
        const amount = Number(wd.amount);
        const userId = String(wd.user_id);

        db.prepare(
          "UPDATE withdrawal_requests SET status = 'Rejected', reviewed_at = ? WHERE id = ?"
        ).run(now, reqId);
        db.prepare('UPDATE users SET winning_balance = winning_balance + ? WHERE id = ?').run(
          amount,
          userId
        );
        db.prepare(
          "UPDATE wallet_transactions SET status = 'Rejected' WHERE reference_id = ? AND type = 'Withdrawal'"
        ).run(reqId);
        db.prepare(
          `INSERT INTO wallet_transactions (id, user_id, type, amount, direction, status, reference_id, description, created_at)
           VALUES (?, ?, 'Withdrawal Refund', ?, 'credit', 'Completed', ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          userId,
          amount,
          reqId,
          `Refunded rejected withdrawal (${String(wd.upi_id)})`,
          now
        );
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'status' in err && 'message' in err) {
        const typed = err as { status: number; message: string };
        res.status(typed.status).json({ error: typed.message });
        return;
      }
      throw err;
    }
  });

  // Admin: Registered Users
  app.get('/api/admin/users', requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM users ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json({ users: rows.map(formatUserRow) });
  });

  // Admin: App Settings
  app.put('/api/admin/settings', requireAdmin, (req, res) => {
    const b = req.body || {};
    const upiId = typeof b.upiId === 'string' ? b.upiId.trim() : '7488132329@ybl';
    const upiAccountName =
      typeof b.upiAccountName === 'string' ? b.upiAccountName.trim() : 'RAJNISH KUMAR';
    const rawQr = typeof b.upiQrImage === 'string' ? b.upiQrImage.trim() : '';
    const whatsappLink = sanitizeHttpUrl(
      String(b.whatsappLink || ''),
      'https://whatsapp.com/channel/0029VbDi43lICVfnU5IEed0P'
    );
    const referralBonus = Math.max(0, parseIntSafe(b.referralBonus, 20));
    const minWithdrawal = Math.max(1, parseIntSafe(b.minWithdrawal, 50));
    const announcementText =
      typeof b.announcementText === 'string' ? b.announcementText.trim() : '';

    if (rawQr !== '') {
      const validatedQr = validateImageDataUrl(rawQr);
      if (!validatedQr) {
        res.status(400).json({ error: 'QR image must be a valid PNG, JPG, or WEBP image.' });
        return;
      }
      setSettingValue('upiQrImage', validatedQr);
    } else {
      setSettingValue('upiQrImage', '');
    }

    setSettingValue('upiId', upiId || '7488132329@ybl');
    setSettingValue('upiAccountName', upiAccountName || 'RAJNISH KUMAR');
    setSettingValue('whatsappLink', whatsappLink);
    setSettingValue('referralBonus', String(referralBonus));
    setSettingValue('minWithdrawal', String(minWithdrawal));
    setSettingValue('announcementText', announcementText);

    res.json({ settings: getPublicSettings() });
  });
}
