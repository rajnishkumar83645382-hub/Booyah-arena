# Security Specification & Invariants

## 1. Data Invariants
1. **Zero-Balance Onboarding**: A newly registered player document (`users/{uid}`) MUST start with `depositBalance == 0`, `winningBalance == 0`, `referralEarnings == 0`, `totalKills == 0`, `totalWins == 0`, `totalWinningsEarned == 0`, and `referralBonusPaid == false`.
2. **PII Isolation**: Player email and financial balances live in `users/{uid}` and can ONLY be read by the document owner or a verified Admin. Public rankings use `leaderboard/{uid}` with zero PII.
3. **Room Vault Secrecy**: Room ID and Password live in `matches/{matchId}/vault/credentials` and can ONLY be read by Admin or by a verified player who holds a valid slot in `matches/{matchId}/entries/{uid}` AND when `matches/{matchId}.roomPublished == true`.
4. **No Client Balance Inflation**: Players may only deduct balances (`depositBalance` / `winningBalance`) when atomically creating a match entry or a pending withdrawal request; only Admin (or a verified one-time referral credit bounded by `appSettings/public.referralBonus`) can increment balances.
5. **Strict Admin Gate**: Admin status is verified via `request.auth.token.email_verified == true` against `rkr418788@gmail.com` or `admins/{uid}` existence.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. Creating `users/{uid}` with `depositBalance: 5000` -> Denied (`depositBalance == 0` required).
2. Creating `users/{otherUid}` as `request.auth.uid != otherUid` -> Denied (`isOwner(userId)` required).
3. Reading `users/{otherUid}` as non-admin player -> Denied (PII isolation).
4. Updating `users/{uid}` to increase `winningBalance` directly -> Denied (must not exceed existing balance).
5. Updating `users/{uid}` with ghost field `isAdmin: true` -> Denied (`hasOnly` schema check).
6. Reading `matches/{matchId}/vault/credentials` without having an entry in `matches/{matchId}/entries/{uid}` -> Denied.
7. Reading `matches/{matchId}/vault/credentials` as a joined player when `roomPublished == false` -> Denied.
8. Creating `matches/{matchId}` as non-admin player -> Denied.
9. Creating `depositRequests/{id}` with `status: "Approved"` -> Denied (`status == "Pending"` required).
10. Approving `depositRequests/{id}` as the requesting player -> Denied (`isAdmin()` required).
11. Listing `depositRequests` without `where("userId", "==", auth.uid)` as non-admin -> Denied (`resource.data.userId == request.auth.uid` enforced).
12. Spoofing `request.auth.token.email == 'rkr418788@gmail.com'` with `email_verified: false` -> Denied (`email_verified == true` required).
