import mongoose from "mongoose";
import { LeadRepository } from "@/lib/repositories/lead.repository";
import { CommissionRepository } from "@/lib/repositories/commission.repository";
import Bank, { ICommissionRule } from "@/lib/models/Bank";
import ChannelPartner from "@/lib/models/ChannelPartner";
import Corporate from "@/lib/models/Corporate";
import Lead from "@/lib/models/Lead";
import Commission from "@/lib/models/Commission";
import ActivityLog from "@/lib/models/ActivityLog";
import { istYMD } from "@/lib/utils";

/**
 * Statuses at which the loan has been disbursed and commission is earned.
 * PDD (post-disbursement documents) comes after disbursement.
 */
export const COMMISSION_EARNING_STATUSES = ["Disbursed", "PDD"];

/** Commission status from expected vs paid amounts. Nothing paid is always Unpaid. */
export function commissionStatus(expected: number, paid: number): "Unpaid" | "Partially Paid" | "Paid" {
  if (paid <= 0) return "Unpaid";
  return paid >= expected ? "Paid" : "Partially Paid";
}

export class CommissionService {
  private leadRepo = new LeadRepository();
  private commissionRepo = new CommissionRepository();

  /**
   * Helper to format a Date object as YYYY-MM-DD
   */
  private formatDate(date: Date): string {
    return istYMD(date);
  }

  /**
   * Find matching commission rule and calculate commission amount
   */
  calculateCommissionAmount(
    loanAmount: number,
    loanType: string,
    rules: ICommissionRule[],
    dateStr: string
  ): { rate: number; commissionType: "Fixed" | "Percentage"; amount: number } {
    // Filter by loan type
    const matches = rules.filter(
      (r) => r.loanType.toLowerCase() === loanType.toLowerCase()
    );

    // Filter by effective date range
    const dateMatch = matches.filter((r) => {
      const fromCheck = r.effectiveFrom <= dateStr;
      const toCheck = !r.effectiveTo || r.effectiveTo >= dateStr;
      return fromCheck && toCheck;
    });

    // Filter by amount range
    const finalRule = dateMatch.find((r) => {
      const min = r.minAmount ?? 0;
      const max = r.maxAmount ?? 999999999;
      return loanAmount >= min && loanAmount <= max;
    });

    if (!finalRule) {
      return { rate: 0, commissionType: "Percentage", amount: 0 };
    }

    const rate = finalRule.commissionValue;
    if (finalRule.commissionType === "Fixed") {
      return { rate, commissionType: "Fixed", amount: rate };
    } else {
      return {
        rate,
        commissionType: "Percentage",
        amount: Math.round(loanAmount * (rate / 100) * 100) / 100,
      };
    }
  }

  /**
   * Percentage amount for a lead-level custom rate (same rounding as the table path).
   */
  calculateOverrideAmount(base: number, rate: number): number {
    return Math.round(base * (rate / 100) * 100) / 100;
  }

  /**
   * Calculates and saves commissions for a lead (Bank, Channel Partner and Corporate).
   *
   * A per-lead custom rate (lead.commissionOverrides.bank / .partner, percentage only)
   * wins over the party's rate table. Corporate has no override.
   *
   * Rules, kept in line with invoicing (InvoiceService.resolveLine):
   * - base: disbursed amount, falling back to loan amount when not set
   * - rule date: disbursed date, falling back to the lead's creation date
   * - commission is only expected once the lead is Disbursed / PDD;
   *   other statuses (Underwriting, Sanctioned, Reject, ...) expect 0
   * - a commission already on an invoice keeps its invoiced figures
   */
  async calculateLeadCommissions(leadId: string, performedBy: string = "System"): Promise<void> {
    const lead = await this.leadRepo.findById(leadId);
    if (!lead) throw new Error("Lead not found");

    const dateStr = lead.disbursedDate || this.formatDate(lead.createdAt);
    const base = lead.disbursedAmount > 0 ? lead.disbursedAmount : lead.loanAmount;
    const isEarning = COMMISSION_EARNING_STATUSES.includes(lead.status);

    // leadRepo.findById populates refs; read the raw ids defensively
    const refId = (ref: unknown) => {
      const value = ref as { _id?: mongoose.Types.ObjectId } | mongoose.Types.ObjectId | null | undefined;
      return (value && "_id" in value && value._id ? value._id : value) as mongoose.Types.ObjectId | undefined;
    };
    const bankId = refId(lead.bankId);
    const partnerId = refId(lead.channelPartnerId);
    const corporateId = refId(lead.corporateId);

    const upsertFor = async (
      entityType: "Bank" | "ChannelPartner" | "Corporate",
      entityId: mongoose.Types.ObjectId,
      entity: { status?: string; commissionTable?: ICommissionRule[] } | null,
      customRate?: number
    ): Promise<{ expected: number; paid: number; pending: number }> => {
      const existing = await this.commissionRepo.findOne({ caseId: lead._id, entityType });

      // Invoiced commissions are fixed by the invoice; don't recalculate them
      if (existing?.invoiceId) {
        return {
          expected: existing.expectedCommission,
          paid: existing.paidCommission,
          pending: existing.pendingCommission,
        };
      }

      let expected = 0;
      let rate = 0;
      let commissionType: "Fixed" | "Percentage" = "Percentage";
      let isCustomRate = false;
      if (entity && entity.status === "Active") {
        if (typeof customRate === "number") {
          rate = customRate;
          isCustomRate = true;
          expected = isEarning ? this.calculateOverrideAmount(base, customRate) : 0;
        } else {
          const calc = this.calculateCommissionAmount(base, lead.loanType, entity.commissionTable || [], dateStr);
          rate = calc.rate;
          commissionType = calc.commissionType;
          expected = isEarning ? calc.amount : 0;
        }
      }

      const paid = existing ? existing.paidCommission : 0;
      const pending = Math.max(0, expected - paid);

      await this.commissionRepo.upsert(lead._id.toString(), entityType, {
        caseId: lead._id,
        entityType,
        entityId,
        rate,
        commissionType,
        isCustomRate,
        expectedCommission: expected,
        paidCommission: paid,
        pendingCommission: pending,
        status: commissionStatus(expected, paid),
        updatedBy: performedBy,
      });

      return { expected, paid, pending };
    };

    // 1. Bank
    const bankTotals = bankId
      ? await upsertFor("Bank", bankId, await Bank.findById(bankId), lead.commissionOverrides?.bank?.rate)
      : { expected: 0, paid: 0, pending: 0 };

    // 2. Channel Partner
    const partnerTotals = partnerId
      ? await upsertFor(
          "ChannelPartner", partnerId, await ChannelPartner.findById(partnerId), lead.commissionOverrides?.partner?.rate
        )
      : { expected: 0, paid: 0, pending: 0 };

    // 3. Corporate (no summary fields on Lead; tracked on the Commission record only)
    if (corporateId) {
      await upsertFor("Corporate", corporateId, await Corporate.findById(corporateId));
    }

    // 4. Sync summary back to Lead document
    await Lead.updateOne(
      { _id: lead._id },
      {
        $set: {
          bankExpectedCommission: bankTotals.expected,
          bankPaidCommission: bankTotals.paid,
          bankPendingCommission: bankTotals.pending,
          partnerExpectedCommission: partnerTotals.expected,
          partnerPaidCommission: partnerTotals.paid,
          partnerPendingCommission: partnerTotals.pending,
        },
      }
    );
  }

  /**
   * Recalculates all commissions for a Bank
   */
  async recalculateBankCommissions(bankId: string, performedBy: string): Promise<number> {
    const leads = await Lead.find({ bankId, isDeleted: false });
    let count = 0;
    for (const lead of leads) {
      await this.calculateLeadCommissions(lead._id.toString(), performedBy);
      count++;
    }

    await ActivityLog.create({
      entityType: "Bank",
      entityId: new mongoose.Types.ObjectId(bankId),
      action: "Commissions Recalculated",
      details: `Recalculated commissions for ${count} leads due to rule updates.`,
      performedBy,
    });

    return count;
  }

  /**
   * Recalculates all commissions for a Channel Partner
   */
  async recalculatePartnerCommissions(partnerId: string, performedBy: string): Promise<number> {
    const leads = await Lead.find({ channelPartnerId: partnerId, isDeleted: false });
    let count = 0;
    for (const lead of leads) {
      await this.calculateLeadCommissions(lead._id.toString(), performedBy);
      count++;
    }

    await ActivityLog.create({
      entityType: "ChannelPartner",
      entityId: new mongoose.Types.ObjectId(partnerId),
      action: "Commissions Recalculated",
      details: `Recalculated commissions for ${count} leads due to rule updates.`,
      performedBy,
    });

    return count;
  }

  /**
   * Records a commission payment transaction and updates balances
   */
  async recordPayment(params: {
    commissionId: string;
    amount: number;
    paymentDate: string;
    paymentMode: "NEFT" | "RTGS" | "IMPS" | "UPI" | "Cheque" | "Cash";
    referenceNumber: string;
    invoiceNumber?: string;
    remarks?: string;
    performedBy: string;
  }): Promise<void> {
    const commission = await Commission.findById(params.commissionId);
    if (!commission) throw new Error("Commission record not found");

    // Add new payment record
    await this.commissionRepo.createPayment({
      commissionId: commission._id,
      caseId: commission.caseId,
      amount: params.amount,
      paymentDate: params.paymentDate,
      paymentMode: params.paymentMode,
      referenceNumber: params.referenceNumber,
      invoiceNumber: params.invoiceNumber,
      remarks: params.remarks,
      createdBy: params.performedBy,
      updatedBy: params.performedBy,
    });

    // Recalculate totals on Commission
    const newPaid = commission.paidCommission + params.amount;
    const newPending = Math.max(0, commission.expectedCommission - newPaid);
    const newStatus = commissionStatus(commission.expectedCommission, newPaid);

    commission.paidCommission = newPaid;
    commission.pendingCommission = newPending;
    commission.status = newStatus;
    commission.updatedBy = params.performedBy;
    await commission.save();

    // Sync to Lead document
    const updateField =
      commission.entityType === "Bank"
        ? { bankPaidCommission: newPaid, bankPendingCommission: newPending }
        : { partnerPaidCommission: newPaid, partnerPendingCommission: newPending };

    await Lead.updateOne({ _id: commission.caseId }, { $set: updateField });

    // Log Activity
    await ActivityLog.create({
      entityType: commission.entityType,
      entityId: commission.entityId,
      action: "Payment Received",
      details: `Recorded payment of ₹${params.amount.toLocaleString("en-IN")} via ${params.paymentMode}. UTR: ${params.referenceNumber}`,
      performedBy: params.performedBy,
    });
  }
}
