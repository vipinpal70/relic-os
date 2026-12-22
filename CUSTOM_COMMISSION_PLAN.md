# Plan: Custom % Commission per Lead

## 1. How commission works today

**Rules live on the party, not the lead.**
- Bank, ChannelPartner and Corporate each have a `commissionTable`. Each rule has `loanType`, `commissionValue`, `commissionType` (Fixed or Percentage), `effectiveFrom/To` and `minAmount/maxAmount`.
- [lib/models/Bank.ts](lib/models/Bank.ts), [lib/models/ChannelPartner.ts](lib/models/ChannelPartner.ts) and [lib/models/Corporate.ts](lib/models/Corporate.ts) each define the same rule schema separately.

**One engine calculates it.**
- `calculateCommissionAmount()` in [lib/services/commission.service.ts](lib/services/commission.service.ts) matches a rule by loan type, then by the lead's `createdAt` date, then by amount range. It returns `{rate, commissionType, amount}`, or 0 if nothing matches.
- `calculateLeadCommissions(leadId)`:
  - Calculates the Bank and ChannelPartner commission. **Corporate is never calculated here.**
  - Upserts one `Commission` row per party (unique on `caseId + entityType`), keeping `paidCommission`.
  - Copies the totals onto the Lead (`bank*Commission`, `partner*Commission`).

**It runs from these places:**
- Lead create: [app/api/leads/route.ts:123](app/api/leads/route.ts#L123).
- Lead PATCH, only when `loanAmount`, `loanType`, `bankId` or `channelPartnerId` change: [app/api/leads/[id]/route.ts:102](app/api/leads/[id]/route.ts#L102).
- Ad-lead move: [app/api/ad-leads/[id]/move/route.ts:59](app/api/ad-leads/[id]/move/route.ts#L59).
- Bulk recalculation after a bank or partner table edit: `recalculateBankCommissions` and `recalculatePartnerCommissions`, called from [lib/services/bank.service.ts:57](lib/services/bank.service.ts#L57) and [lib/services/channel-partner.service.ts:57](lib/services/channel-partner.service.ts#L57).

**Invoicing** (`resolveLine` in [lib/services/invoice.service.ts](lib/services/invoice.service.ts)) picks a rate in this order: invoice-time override, then the stored `Commission.rate` if above 0, then a fresh table lookup. The base is `disbursedAmount`, falling back to `loanAmount`.
- A line with no matching rule must be overridden before it can be invoiced.
- The invoice stores a snapshot of each line (`rate`, `commissionType`, `commissionAmount`).
- Generating an invoice stamps `invoiceId` and `invoiceNumber` on the Commission row.

**Unused code that looks related (do not build on it):**
- The `LeadCommission` model has a `payoutRate` field. Nothing live uses it.
- The `/api/leads/[id]/commissions` route that [app/(dashboard)/leads/[id]/page.tsx:174-401](app/(dashboard)/leads/[id]/page.tsx#L174) calls does not exist. The page has a dead "commission form" using `payoutRate: 1.5`.
- The `CommissionRate` model and `/api/commissions` are also unused by the engine.

## 2. Proposed design

Store an optional override on the lead, one per party. This allows a custom bank rate and a custom partner rate to differ, and fits the existing Bank / ChannelPartner / Corporate split.

```ts
// Lead
commissionOverrides?: {
  bank?:    { rate: number; commissionType: "Percentage" | "Fixed"; reason?: string; setBy: string; setAt: Date };
  partner?: { ...same };
  corporate?: { ...same };   // only if corporate calculation gets added
}
```

The request is for a custom **%**, so the UI could offer only Percentage. Keep `commissionType` in the schema anyway, because Commission, Invoice and the engine already carry it. Allowing Fixed later then costs nothing.

**Precedence:** invoice-time line override, then lead override, then the party's rule table, then 0 ("needs rate").

## 3. Changes needed

1. **[lib/models/Lead.ts](lib/models/Lead.ts)**
   - Add `commissionOverrides` and the interface.
   - No index is needed.
   - Existing documents need no migration. A missing field means "use the table".

2. **[lib/validations/lead.validation.ts](lib/validations/lead.validation.ts)**
   - Add an optional override object per party.
   - `rate` is 0 to 100 for Percentage, and non-negative for Fixed.
   - Accept `null` to clear an override. PATCH uses `.partial()` and spreads `data` into the update (`...data`), so the new field is written automatically.

3. **[lib/services/commission.service.ts](lib/services/commission.service.ts)**
   - Add a helper such as `resolveRate(lead, party, table)`. If an override exists, compute the amount from `loanAmount` using the same Fixed/Percentage math. Otherwise call `calculateCommissionAmount`.
   - Use it for both the Bank and Partner paths in `calculateLeadCommissions`.
   - Persist `rate` and `commissionType` on the Commission row as now.
   - Optionally add `isCustomRate: boolean` on Commission, so the UI and reports can flag overrides without joining to the lead.

4. **[app/api/leads/[id]/route.ts](app/api/leads/[id]/route.ts)**
   - Add `commissionOverrides` changes to the `needsRecalc` condition. This is the most important change: today it triggers on four fields only, so an override change would save but never recalculate.
   - Restrict who can set it to Super Admin, Admin and maybe Manager. The route currently allows Employee and Team, and a rate override is a money decision.
   - Write an ActivityLog entry with old and new rate and the reason.

5. **[app/api/leads/route.ts](app/api/leads/route.ts) (POST)**
   - Accept the override at creation. The existing recalculation call already runs after create.
   - Apply the same role check.

6. **[app/api/ad-leads/[id]/move/route.ts](app/api/ad-leads/[id]/move/route.ts)**
   - No change required. If ad leads should carry a rate into the move, that is a separate addition.

7. **[lib/services/invoice.service.ts](lib/services/invoice.service.ts)**
   - `resolveLine` needs no new branch. It already prefers `commission.rate` when above 0, and the override reaches that field through the recalculation.
   - One gap: a custom rate of **0%** is ignored (`commission.rate > 0`), so the line falls through to the table. Either forbid 0 or switch to an explicit `isCustomRate` flag (recommended).
   - The invoice line snapshot is unchanged.

8. **[lib/utils.ts](lib/utils.ts) `formatLead`**
   - Return the override and the current effective rates so the UI can show them.
   - Partner users must not receive the bank override (see the risks table).

9. **UI**
   - Lead detail page ([app/(dashboard)/leads/[id]/page.tsx](app/(dashboard)/leads/[id]/page.tsx)): replace the dead `payoutRate` form and the missing `/commissions` endpoint with an "Override commission" panel. It needs a Bank % field, a Partner % field, a reason, and a "Reset to table rate" button. Show the table rate beside the override.
   - Optionally add it to [components/leads/AddLeadModal.tsx](components/leads/AddLeadModal.tsx), staff only.
   - Billing: add a "Custom" badge next to the rate in [components/billing/BillableLeadsTable.tsx](components/billing/BillableLeadsTable.tsx). [components/billing/GenerateInvoiceModal.tsx](components/billing/GenerateInvoiceModal.tsx) already pre-fills `suggestedRate`, so it works unchanged.
   - Lead list: optionally mark leads with a custom rate.

10. **[WORKFLOW.md](WORKFLOW.md)**
    - Update Step 5 and the data model section.

## 4. What could be disturbed

| Area | Risk | Mitigation |
|---|---|---|
| **Bulk recalculation** (editing a bank or partner table, "Recalculate") | It re-runs `calculateLeadCommissions` for every lead. If overrides are not respected there, they are silently wiped. Because the override is stored on the Lead and the engine reads it each run, this holds automatically. | Add a test for this case. Show in the UI "N leads kept custom rates". |
| **Invoiced leads** | Changing a lead's rate after it is on an invoice would make the lead disagree with the invoice. The snapshot is safe, but `expectedCommission` would change on an invoiced row. | Block override changes when `Commission.invoiceId` is set. Cancel the invoice first. |
| **Partially or fully paid commissions** | Lowering the expected amount below `paidCommission` clamps `pending` to 0 and hides an overpayment. | Block or warn when the new expected amount is below paid. |
| **Disbursed amount vs loan amount** | Stored `expectedCommission` uses `loanAmount`, while invoices use `disbursedAmount`. A custom % flows through the same path, so the mismatch continues. Existing issue, not new. | Decide whether expected should switch to `disbursedAmount` once a lead is disbursed. Outside this change. |
| **Partner portal visibility** | Partners see only their own commission fields. If `formatLead` leaks the bank override, partners learn Relic's margin. | Strip `commissionOverrides.bank` and bank rates for partner-scoped users. Also check [components/partner/PartnerLeadsView.tsx:142](components/partner/PartnerLeadsView.tsx#L142): it reads `partnerExpectedCommission`, which `formatLead` currently does not return. That looks like an existing bug to verify. |
| **Dashboard and analytics** | These read the Lead summary fields (`bankExpectedCommission` etc.), which stay correct if the engine writes them. | None, but verify. |
| **Corporate leads** | The engine never calculates Corporate commission. Corporate invoices rely on the invoice-time table lookup. A corporate override would do nothing unless corporate calculation is added. | Scope the first version to Bank and Partner. Add Corporate later if needed. |
| **Google Sheet sync** | The sync does not call the engine, so synced leads have no commission rows until edited. Overrides could not be pre-set for them. | Not blocking. Existing behavior. |
| **Rate 0 and "needs rate override"** | A custom 0% would currently look like "no rule". | Use the `isCustomRate` flag. |
| **Duplicate rule schema** | The rule schema is copied in three models. | If the engine's rule type changes, update all three. This change adds a lead-level type and leaves them alone. |
| **Audit** | A manual override changes the money owed. | Always log who, when, old and new rate, and reason. |

## 5. Suggested order

1. Schema, validation and engine (steps 1-3), with unit tests for precedence and for a 0% override.
2. PATCH and POST changes with role gating, guards and logging (steps 4-5).
3. `formatLead` and partner redaction (step 8).
4. Lead detail UI, replacing the dead form (step 9).
5. Billing badge and docs.

## 6. Open decisions

1. **Who can set a custom rate?** Assumed Admin and Super Admin, and maybe Manager.
2. **Different rates for bank and partner on the same lead?** Assumed yes, so the override is per party.
3. **Percentage only, or also a fixed amount?** The plan keeps Fixed available but could hide it in the UI.
4. **Can a custom rate change after invoicing?** Assumed no, unless the invoice is cancelled.
