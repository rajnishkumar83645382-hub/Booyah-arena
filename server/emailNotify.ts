import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';

const DEFAULT_ADMIN_NOTIFY_EMAIL = 'rajnishkumar83645382@gmail.com';
const BOOTSTRAP_ADMIN_EMAIL = 'rkr418788@gmail.com';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
}

type FirestoreFields = Record<string, FirestoreValue>;

interface VerifiedWalletDoc {
  type: 'deposit' | 'withdrawal';
  requestId: string;
  fullName: string;
  ign: string;
  ffUid: string;
  contact: string;
  amount: number;
  detailLabel: string;
  detailValue: string;
  status: string;
  createdAt: string;
}

const sentRequestKeys = new Set<string>();
const ipRateWindows = new Map<string, { count: number; resetAt: number }>();

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
    if (!parsed.projectId || !parsed.apiKey || !parsed.firestoreDatabaseId) {
      return null;
    }
    return {
      projectId: String(parsed.projectId),
      apiKey: String(parsed.apiKey),
      firestoreDatabaseId: String(parsed.firestoreDatabaseId),
    };
  } catch {
    return null;
  }
}

function getSmtpConfig() {
  const user = (process.env.SMTP_USER || process.env.GMAIL_USER || '').trim();
  const pass = (process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '').trim();
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number.parseInt(process.env.SMTP_PORT || '465', 10) || 465;
  const recipientEmail =
    (process.env.ADMIN_NOTIFY_EMAIL || DEFAULT_ADMIN_NOTIFY_EMAIL).trim() ||
    DEFAULT_ADMIN_NOTIFY_EMAIL;

  return {
    user,
    pass,
    host,
    port,
    recipientEmail,
    configured: user.length > 0 && pass.length > 0,
  };
}

function maskEmail(email: string): string | null {
  if (!email || !email.includes('@')) return null;
  const [local, domain] = email.split('@');
  if (!local || !domain) return null;
  const visible = local.slice(0, Math.min(3, local.length));
  return `${visible}***@${domain}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHeaderNewlines(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function readStringField(fields: FirestoreFields, key: string): string {
  const f = fields[key];
  if (!f) return '';
  if (typeof f.stringValue === 'string') return f.stringValue;
  if (typeof f.timestampValue === 'string') return f.timestampValue;
  return '';
}

function readNumberField(fields: FirestoreFields, key: string): number {
  const f = fields[key];
  if (!f) return 0;
  if (typeof f.integerValue === 'string') {
    const parsed = Number.parseInt(f.integerValue, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof f.doubleValue === 'number' && Number.isFinite(f.doubleValue)) {
    return f.doubleValue;
  }
  return 0;
}

function checkRateLimit(req: Request, limit = 30, windowMs = 60 * 60 * 1000): boolean {
  const forwarded = req.headers['x-forwarded-for'];
  const clientIp =
    (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    'unknown';
  const now = Date.now();
  const current = ipRateWindows.get(clientIp);
  if (!current || current.resetAt <= now) {
    if (ipRateWindows.size > 2000) {
      ipRateWindows.clear();
    }
    ipRateWindows.set(clientIp, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= limit) {
    return false;
  }
  current.count += 1;
  return true;
}

function getSafeAdminPanelUrl(): string {
  const raw = (process.env.APP_URL || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return `${parsed.origin}/admin`;
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

function formatIstTimestamp(isoString: string): string {
  const date = isoString ? new Date(isoString) : new Date();
  if (Number.isNaN(date.getTime())) {
    return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  }
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

async function fetchVerifiedFirestoreRequest(
  config: FirebaseAppletConfig,
  type: 'deposit' | 'withdrawal',
  requestId: string
): Promise<VerifiedWalletDoc | null> {
  const collectionName = type === 'deposit' ? 'depositRequests' : 'withdrawalRequests';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(config.firestoreDatabaseId)}/documents/${collectionName}/${encodeURIComponent(
    requestId
  )}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url);
    if (res.status === 404 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      continue;
    }
    if (!res.ok) {
      return null;
    }

    const payload = (await res.json()) as { fields?: FirestoreFields };
    const fields = payload.fields;
    if (!fields) return null;

    const status = readStringField(fields, 'status');
    const amount = readNumberField(fields, 'amount');
    if (status !== 'Pending' || amount <= 0) {
      return null;
    }

    return {
      type,
      requestId,
      fullName: readStringField(fields, 'fullName') || 'Player',
      ign: readStringField(fields, 'ign') || 'Player',
      ffUid: readStringField(fields, 'ffUid') || 'N/A',
      contact: readStringField(fields, 'email') || 'N/A',
      amount,
      detailLabel: type === 'deposit' ? '12-Digit UTR' : 'Player UPI ID',
      detailValue:
        type === 'deposit'
          ? readStringField(fields, 'utrNumber')
          : readStringField(fields, 'upiId'),
      status,
      createdAt: readStringField(fields, 'createdAt'),
    };
  }

  return null;
}

async function verifyAdminBearerToken(
  req: Request,
  config: FirebaseAppletConfig
): Promise<{ uid: string; email: string } | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const idToken = header.slice(7).trim();
  if (!idToken) return null;

  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(config.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );
  if (!lookupRes.ok) return null;

  const lookupJson = (await lookupRes.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const fbUser = lookupJson.users?.[0];
  if (!fbUser?.localId || !fbUser.emailVerified) return null;

  const email = (fbUser.email || '').toLowerCase();
  if (email === BOOTSTRAP_ADMIN_EMAIL) {
    return { uid: fbUser.localId, email };
  }

  const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(config.firestoreDatabaseId)}/documents/admins/${encodeURIComponent(
    fbUser.localId
  )}`;
  const adminRes = await fetch(adminDocUrl, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (adminRes.ok) {
    return { uid: fbUser.localId, email };
  }
  return null;
}

function createTransporter(smtp: ReturnType<typeof getSmtpConfig>) {
  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });
}

function buildWalletRequestEmail(doc: VerifiedWalletDoc) {
  const isDeposit = doc.type === 'deposit';
  const badgeText = isDeposit ? 'NEW DEPOSIT REQUEST' : 'NEW WITHDRAWAL REQUEST';
  const accentColor = isDeposit ? '#10b981' : '#f97316';
  const timeIst = formatIstTimestamp(doc.createdAt);
  const adminUrl = getSafeAdminPanelUrl();

  const subject = stripHeaderNewlines(
    `[Booyah Arena] ${isDeposit ? 'Deposit' : 'Withdrawal'} Alert: Rs.${doc.amount} - ${doc.ign} (${doc.ffUid})`
  );

  const textLines = [
    `BOOYAH ARENA - ${badgeText}`,
    `----------------------------------------`,
    `Type: ${isDeposit ? 'UPI Deposit Request' : 'Winning Withdrawal Request'}`,
    `Amount: Rs.${doc.amount}`,
    `${doc.detailLabel}: ${doc.detailValue}`,
    `Player Name: ${doc.fullName}`,
    `In-Game Name (IGN): ${doc.ign}`,
    `Free Fire UID: ${doc.ffUid}`,
    `Mobile / Email: ${doc.contact}`,
    `Request ID: ${doc.requestId}`,
    `Submitted At (IST): ${timeIst}`,
    ...(adminUrl ? [`Review in Admin Panel: ${adminUrl}`] : []),
  ];

  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;background:#0a0b0f;color:#f4f4f5;padding:24px;border-radius:12px;max-width:560px;margin:0 auto;border:1px solid #27272a;">
      <div style="display:inline-block;padding:6px 12px;border-radius:999px;background:${accentColor}22;color:${accentColor};font-size:12px;font-weight:700;letter-spacing:0.06em;">
        ${escapeHtml(badgeText)}
      </div>
      <h2 style="margin:14px 0 6px;font-size:24px;color:#ffffff;">
        &#8377;${escapeHtml(String(doc.amount))} ${isDeposit ? 'Deposit Submitted' : 'Withdrawal Requested'}
      </h2>
      <p style="margin:0 0 18px;font-size:13px;color:#a1a1aa;">
        A player just submitted a ${isDeposit ? 'UPI deposit verification' : 'winning balance withdrawal'} request on Booyah Arena.
      </p>

      <table style="width:100%;border-collapse:collapse;background:#12151b;border:1px solid #27272a;border-radius:8px;overflow:hidden;font-size:13px;">
        <tr>
          <td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Player IGN</td>
          <td style="padding:10px 14px;color:#ffffff;font-weight:700;border-bottom:1px solid #27272a;">${escapeHtml(doc.ign)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Full Name</td>
          <td style="padding:10px 14px;color:#e4e4e7;border-bottom:1px solid #27272a;">${escapeHtml(doc.fullName)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Free Fire UID</td>
          <td style="padding:10px 14px;color:#fbbf24;font-family:monospace;font-weight:700;border-bottom:1px solid #27272a;">${escapeHtml(doc.ffUid)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Mobile / Email</td>
          <td style="padding:10px 14px;color:#e4e4e7;border-bottom:1px solid #27272a;">${escapeHtml(doc.contact)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">${escapeHtml(doc.detailLabel)}</td>
          <td style="padding:10px 14px;color:${accentColor};font-family:monospace;font-weight:700;border-bottom:1px solid #27272a;">${escapeHtml(doc.detailValue)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Amount</td>
          <td style="padding:10px 14px;color:#ffffff;font-family:monospace;font-weight:700;border-bottom:1px solid #27272a;">&#8377;${escapeHtml(String(doc.amount))}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Request ID</td>
          <td style="padding:10px 14px;color:#a1a1aa;font-family:monospace;border-bottom:1px solid #27272a;">${escapeHtml(doc.requestId)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#a1a1aa;">Time (IST)</td>
          <td style="padding:10px 14px;color:#e4e4e7;">${escapeHtml(timeIst)}</td>
        </tr>
      </table>

      ${
        adminUrl
          ? `<div style="margin-top:18px;">
              <a href="${escapeHtml(adminUrl)}" style="display:inline-block;background:#ea580c;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:11px 18px;border-radius:8px;">
                Open Admin Panel to Verify
              </a>
            </div>`
          : ''
      }
    </div>
  `;

  return {
    subject,
    text: textLines.join('\n'),
    html,
  };
}

export function registerEmailNotificationRoutes(app: Express): void {
  // Triggered automatically right after a player submits a deposit or withdrawal in Firestore
  app.post('/api/notify/wallet-request', async (req: Request, res: Response) => {
    try {
      if (!checkRateLimit(req, 40)) {
        res.status(429).json({ sent: false, error: 'Too many notification requests.' });
        return;
      }

      const body = (req.body || {}) as { type?: unknown; requestId?: unknown };
      const type = body.type === 'deposit' || body.type === 'withdrawal' ? body.type : null;
      const requestId =
        typeof body.requestId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.requestId.trim())
          ? body.requestId.trim()
          : null;

      if (!type || !requestId) {
        res.status(400).json({ sent: false, error: 'Invalid wallet notification payload.' });
        return;
      }

      const dedupeKey = `${type}:${requestId}`;
      if (sentRequestKeys.has(dedupeKey)) {
        res.json({ sent: true, deduplicated: true });
        return;
      }

      const smtp = getSmtpConfig();
      if (!smtp.configured) {
        res.status(202).json({
          sent: false,
          configured: false,
          reason: 'SMTP_USER and SMTP_PASS are not configured in environment secrets.',
        });
        return;
      }

      const fbConfig = loadFirebaseConfig();
      if (!fbConfig) {
        res.status(500).json({ sent: false, error: 'Firebase configuration missing on server.' });
        return;
      }

      const verifiedDoc = await fetchVerifiedFirestoreRequest(fbConfig, type, requestId);
      if (!verifiedDoc) {
        res.status(404).json({ sent: false, error: 'Pending request not found in Firestore.' });
        return;
      }

      const emailContent = buildWalletRequestEmail(verifiedDoc);
      const transporter = createTransporter(smtp);
      await transporter.sendMail({
        from: `"Booyah Arena Alerts" <${smtp.user}>`,
        to: smtp.recipientEmail,
        subject: emailContent.subject,
        text: emailContent.text,
        html: emailContent.html,
      });

      if (sentRequestKeys.size >= 5000) {
        sentRequestKeys.clear();
      }
      sentRequestKeys.add(dedupeKey);

      res.json({ sent: true, recipientEmail: smtp.recipientEmail });
    } catch (err) {
      console.error('Wallet Gmail notification failed:', err);
      res.status(500).json({ sent: false, error: 'Failed to send Gmail notification.' });
    }
  });

  // Admin-only: Check whether SMTP Gmail alerting is configured
  app.get('/api/admin/notify-status', async (req: Request, res: Response) => {
    try {
      const fbConfig = loadFirebaseConfig();
      if (!fbConfig) {
        res.status(500).json({ error: 'Firebase configuration missing.' });
        return;
      }
      const admin = await verifyAdminBearerToken(req, fbConfig);
      if (!admin) {
        res.status(403).json({ error: 'Admin verification required.' });
        return;
      }

      const smtp = getSmtpConfig();
      res.json({
        configured: smtp.configured,
        recipientEmail: smtp.recipientEmail,
        senderEmailMasked: maskEmail(smtp.user),
      });
    } catch (err) {
      console.error('Admin notify status error:', err);
      res.status(500).json({ error: 'Failed to inspect notification status.' });
    }
  });

  // Admin-only: Send a real test notification to rajnishkumar83645382@gmail.com
  app.post('/api/admin/notify-test', async (req: Request, res: Response) => {
    try {
      const fbConfig = loadFirebaseConfig();
      if (!fbConfig) {
        res.status(500).json({ error: 'Firebase configuration missing.' });
        return;
      }
      const admin = await verifyAdminBearerToken(req, fbConfig);
      if (!admin) {
        res.status(403).json({ error: 'Admin verification required.' });
        return;
      }

      const smtp = getSmtpConfig();
      if (!smtp.configured) {
        res.status(400).json({
          sent: false,
          configured: false,
          error:
            'Add SMTP_USER (your Gmail) and SMTP_PASS (16-char Google App Password) in AI Studio Secrets to enable automatic Gmail delivery.',
        });
        return;
      }

      const transporter = createTransporter(smtp);
      const timeIst = formatIstTimestamp(new Date().toISOString());
      const adminUrl = getSafeAdminPanelUrl();

      await transporter.sendMail({
        from: `"Booyah Arena Alerts" <${smtp.user}>`,
        to: smtp.recipientEmail,
        subject: '[Booyah Arena] Test Notification - Gmail Alerts Active',
        text: `Booyah Arena Gmail Alerts are active!\nRecipient: ${smtp.recipientEmail}\nTested by Admin: ${admin.email}\nTime (IST): ${timeIst}`,
        html: `
          <div style="font-family:Segoe UI,Arial,sans-serif;background:#0a0b0f;color:#f4f4f5;padding:24px;border-radius:12px;max-width:520px;border:1px solid #27272a;">
            <div style="display:inline-block;padding:6px 12px;border-radius:999px;background:#10b98122;color:#10b981;font-size:12px;font-weight:700;">
              GMAIL ALERTS VERIFIED
            </div>
            <h2 style="margin:14px 0 8px;color:#ffffff;">Automatic Deposit &amp; Withdrawal Alerts Active</h2>
            <p style="margin:0 0 12px;font-size:13px;color:#d4d4d8;">
              Every time a player submits a Deposit Request or Withdrawal Request on Booyah Arena, an automatic alert will arrive here at <strong>${escapeHtml(
                smtp.recipientEmail
              )}</strong>.
            </p>
            <div style="font-size:12px;color:#a1a1aa;">
              Tested by ${escapeHtml(admin.email)} on ${escapeHtml(timeIst)} IST
            </div>
            ${
              adminUrl
                ? `<div style="margin-top:16px;"><a href="${escapeHtml(
                    adminUrl
                  )}" style="display:inline-block;background:#ea580c;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:10px 16px;border-radius:8px;">Open Admin Panel</a></div>`
                : ''
            }
          </div>
        `,
      });

      res.json({
        sent: true,
        recipientEmail: smtp.recipientEmail,
        message: `Test alert delivered to ${smtp.recipientEmail}!`,
      });
    } catch (err) {
      console.error('Admin test Gmail failed:', err);
      res.status(500).json({
        sent: false,
        error:
          'SMTP connection failed. Verify your Gmail address (SMTP_USER) and 16-digit Google App Password (SMTP_PASS) in Secrets.',
      });
    }
  });
}
