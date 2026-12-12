# Relic OS — Application Workflow

Relic OS is a loan-distribution CRM for **Relic Wealth Solutions**. It tracks a loan lead from first enquiry to disbursement, works out the commission owed by the bank and to the channel partner, and bills for it through invoices.

---

## 1. Big picture

```
 Lead sources            Lead pipeline              Money
 ────────────           ──────────────            ─────────────────────────
 Manual entry  ─┐
 Google Sheet  ─┼─►  Lead  ─► Underwriting ─► Sanctioned ─► Disbursed ─►  Commission  ─► Invoice ─► Payment
 Ad campaigns ──┘     (RM works it, uploads docs, updates status)          (auto-calculated)  (billed)  (recorded)
 Partner portal
```

| Who | Sees | Lives on |
|---|---|---|
| **Admin / Team** (staff) | Everything | `one.relicwealth.in` |
| **Channel Partner** | Only their own leads, commissions and company profile | `pro.relicwealth.in` |

On `localhost` there is no domain redirect — every role uses the same host.

---

## 2. Step-by-step workflow

### Step 1 — Sign in
1. User opens `/login` (the root `/` redirects to `/dashboard`, which redirects to `/login` if not signed in).
2. The server action `login` ([app/actions/auth.ts](app/actions/auth.ts)) checks email + bcrypt password and that the account is **Active**.
3. A `Session` row is created; a short-lived **access token** and a long-lived **refresh token** (JWT) are set as HTTP-only cookies.
4. On production hosts the user is sent to the right subdomain for their role (staff → `one.`, partner → `pro.`).
5. If the access token expires but a refresh token exists, the dashboard layout redirects through `/api/auth/refresh`, which issues new tokens silently.
6. `/register` creates a new account (name, email, password, role). Logout invalidates the session in the database and clears the cookies.

### Step 2 — One-time setup (Admin)
Set these up first, because leads and commissions depend on them.

1. **Loan Types** (`/loan-types`) — Home Loan, Personal Loan, Business Loan, etc.
2. **Banks** (`/banks`) — each bank/branch with manager contact, IFSC, and a **commission table**: for each loan type, a rate (percentage or fixed), effective dates, and an optional min/max loan amount. This is what the bank pays *us*.
3. **Channel Partners** (`/channel-partners`) — agents who bring leads. Each has KYC/GST/PAN details and their own **commission table** (what we pay *them*). A login can be created for them so they can use the partner portal.
4. **Corporates** (`/corporates`) — companies with employee-loan tie-ups, with their own commission table.
5. **Team** (`/team`) — staff users and their profiles (employee ID, department, designation, reporting manager).
6. **Settings** (`/settings`) — organisation name, timezone, date format, currency, and the Google Sheets integration.

### Step 3 — Lead intake
A lead enters through one of four doors:

| Source | How |
|---|---|
| **Manual** | Staff or partner clicks *Add Lead* on `/leads` (applicant, phone, email, loan type/amount, bank, partner/corporate). An application number such as `APP-2026-12345` is generated automatically. |
| **Google Sheet** | In Settings, paste the sheet URL and choose an interval (1h to 24h). The dashboard layout triggers a background sync when the interval has passed. Columns are matched by header name (e.g. "Applicant Name", "Phone"). New rows become leads; the count is shown under *last sync*. A manual "Sync now" is also available. |
| **Ad Leads** (`/ad-leads`) | Raw leads from ad campaigns sit in a separate pool and are not counted in the main KPIs. |
| **Partner portal** | A channel partner adds leads that are automatically tagged to them. |

Moving an **Ad Lead → main Lead** (the *Move* action) copies it into the Leads collection under a fresh application number, so it joins the pipeline.

### Step 4 — Working a lead
Open a lead (`/leads/[id]`). The assigned RM:

1. **Assigns** the lead to a team member.
2. **Updates the status** as it progresses. Typical path:
   `New → Assigned → Processing → Underwriting → Approved / Sanctioned → Disbursed`
   Side exits: `Document Pending`, `PDD` (post-disbursal documents), `Not Connected`, `Not Contactable`, `Not Interested`, `Rejected / Reject`.
3. **Uploads documents** into folders (KYC, Bank Documents, Financial, Property, Other). The `/files` page is a lead-by-lead browser for these.
4. **Adds remarks.** Every status change, remark, upload and assignment is written to the lead's **activity timeline**, and system-level events go to the global **Activity** log (`/activity`).
5. On **Approved / Sanctioned** the approval date is stored; on **Disbursed** the disbursed amount and date are stored.

Deleting a lead (or a document) asks for confirmation and is a *soft delete* — the record is hidden, not erased.

### Step 5 — Commission calculation (automatic)
Whenever a lead is created or edited, `calculateLeadCommissions` ([lib/services/commission.service.ts](lib/services/commission.service.ts)) runs:

1. Takes the lead's **loan type**, **amount**, and **created date**.
2. Finds the matching rule in the **bank's** commission table (loan type → effective date range → min/max amount).
3. Does the same in the **channel partner's** table, if the lead has a partner.
4. Computes the amount: `Fixed` → the value itself; `Percentage` → `loan amount × rate ÷ 100`.
5. Upserts one `Commission` record per party (Bank, ChannelPartner, Corporate) with `expected`, `paid`, `pending` and status **Unpaid / Partially Paid / Paid**.
6. Copies the totals back onto the lead (`bankExpected/Paid/PendingCommission`, `partner…`) so lists and the dashboard stay fast.

If a bank's or partner's table is edited, **Recalculate** re-runs this for all their leads. If no rule matches, the commission is ₹0 and a custom rate can be set later at invoice time.

### Step 6 — Billing & invoices (`/billing`)
Only leads with status **Disbursed** are billable.

1. Pick an **entity** (Bank, Channel Partner or Corporate) and optionally a date range on *disbursed date*.
2. The **Billable Leads** table lists that entity's disbursed leads that haven't been invoiced yet, with a suggested rate and commission. Rows with no matching rule are flagged *needs rate override*.
3. Select leads → **Generate Invoice**. Choose tax rate (e.g. 18%), period, notes, and override any line rate if needed.
4. The invoice (`INV-YYYY-NNNN`) stores a **snapshot** of the entity and line items, so later edits don't change history. The included commissions are stamped with the invoice number and drop out of the billable pool.
5. Invoice status moves only forwards: **Generated → Sent → Paid**. *Paid* records the paid date.
6. **Cancel** is allowed on Generated/Sent invoices (not Paid): its leads return to the billable pool.
7. `/billing/invoice/[id]` is a printable invoice view with the amount in words.

### Step 7 — Recording payments
When money actually arrives (from a bank) or is paid out (to a partner):

1. Record a **payment** against a commission: amount, date, mode (NEFT / RTGS / IMPS / UPI / Cheque / Cash) and UTR/reference.
2. `recordPayment` adds to *paid*, recalculates *pending*, and updates the commission status and the lead's summary fields.
3. Partial payments are fine — status becomes **Partially Paid** until pending reaches zero.
4. Each bank / partner profile has **Transactions**, **Analytics** and **Leads** tabs showing this history.

### Step 8 — Monitoring (Dashboard)
`/dashboard` calls `/api/dashboard/stats` and shows:

| KPI | Meaning |
|---|---|
| Total applications | All non-deleted leads |
| Open applications | Status `New`, `Pending` or `Approved` |
| Approved / Disbursed loans | Counts by status |
| Conversion rate | (Approved + Disbursed) ÷ total |
| Receivable amount | Sum of pending **bank** commission (money owed to us) |
| Commission payable | Sum of pending **partner** commission (money we owe) |
| Pending payments | Leads with any pending commission |
| Today's new leads | Created since midnight |
| Monthly loan volume | Disbursed amount for leads created this month |

Charts: 6-month trend (applications, disbursed, commission), loan-type split, bank-wise disbursement. A *Recent Activity* feed shows the latest log entries.

### Step 9 — Channel-partner experience
A partner who signs in gets a restricted app: **Dashboard**, **Lead Management**, **My Company**, **Profile**.
Every API call is scoped to the partner record linked to their user (`ChannelPartner.userId`); they cannot see other partners, banks' commission tables or global stats. A partner account with no linked profile is rejected with a clear message.

### Step 10 — Personal items
- **Profile** (`/profile`): update own details and password.
- **Notifications** (`/notifications`): per-user alerts (info / warning / success) with read state.
- **Theme toggle**: light/dark, stored in `localStorage` under `relic-theme` and applied before first paint to avoid flicker.

---

## 3. Lead status → effect

| Status | Meaning | Counts toward | Commission |
|---|---|---|---|
| New / Assigned / Not Connected | Fresh or not yet reached | Open (New) | None |
| Processing / Underwriting / Document Pending | Being worked | — | Expected, estimated |
| Approved / Sanctioned | Bank has agreed | Approved, Open (Approved) | Expected |
| **Disbursed** | Money released | Disbursed, monthly volume | Billable; payments recorded |
| PDD | Disbursed, paperwork outstanding | — | Billable |
| Rejected / Reject / Not Interested / Not Contactable | Dead | — | None |

---

## 4. Data model cheat-sheet

```
User ──┬── TeamProfile
       └── ChannelPartner (userId)           Bank / Corporate / ChannelPartner
                                                   │ commissionTable
Lead ── bankId, channelPartnerId, corporateId, assignedUserId
  ├── LeadActivity      (timeline)
  ├── LeadDocument      (uploads)
  └── Commission (per party) ── CommissionPayment (many)
                       └── invoiceId ──► Invoice (lineItems snapshot)

Global: ActivityLog, Notification, Session, SystemSettings, Integration, Counter, LoanType, AdLead
```

---

## 5. Access rules

- All routes under `app/(dashboard)` require a valid session; otherwise → `/login`.
- API routes call `verifyPermission(...)`. **Staff roles** (Admin, Team, …) are unscoped. **Channel Partner** calls are scoped to their own partner record.
- Team management is limited to Admin users (or users tagged "admin").
- Inactive users cannot sign in or call APIs.

---

## 6. Running it locally

```bash
npm install
npm run dev                       # http://localhost:3000
node scripts/seed-demo.mjs        # fill an empty DB with demo data (add --reset to wipe first)
```

`.env` needs `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.
To open the dev server from a phone on the same Wi-Fi, `allowedDevOrigins` in `next.config.ts` already permits private LAN ranges — restart `npm run dev` after changing it.

Demo login (after seeding): `harshul@relicwealthsolutions.in` / `12345` (Admin).
