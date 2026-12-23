import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { dbConnect } from "@/lib/mongodb";
import { verifyPermission } from "@/lib/middlewares/auth.middleware";
import { CommissionOverrideSchema } from "@/lib/validations/commission-override.validation";
import { CommissionService, COMMISSION_EARNING_STATUSES } from "@/lib/services/commission.service";
import Lead from "@/lib/models/Lead";
import Bank from "@/lib/models/Bank";
import ChannelPartner from "@/lib/models/ChannelPartner";
import Commission from "@/lib/models/Commission";
import ActivityLog from "@/lib/models/ActivityLog";
import { istYMD } from "@/lib/utils";

const commissionService = new CommissionService();

// Custom commission rates change money owed: Admin / Super Admin only.
// (verifyPermission also rejects Manager, Employee, Team and Channel Partner users.)
const ALLOWED_ROLES = ["Super Admin", "Admin"];

const PARTY = {
  bank: { entityType: "Bank" as const, label: "Bank" },
  partner: { entityType: "ChannelPartner" as const, label: "Partner" },
};

/** Same base / rule date / earning rule as CommissionService.calculateLeadCommissions. */
function engineInputs(lead: any) {
  return {
    base: lead.disbursedAmount > 0 ? lead.disbursedAmount : lead.loanAmount,
    dateStr: lead.disbursedDate || istYMD(lead.createdAt),
    isEarning: COMMISSION_EARNING_STATUSES.includes(lead.status),
  };
}

function isValidId(id: string) {
  return mongoose.Types.ObjectId.isValid(id);
}

/** Id of a field that may be populated or a bare ObjectId. */
function idOf(v: any): string | undefined {
  return (v?._id ?? v)?.toString();
}

/**
 * GET — per-party view for the override panel: the custom rate (if any), the
 * rate the party's table would give, and whether it can currently be changed.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await dbConnect();
    const authResult = await verifyPermission(ALLOWED_ROLES);
    if (authResult instanceof NextResponse) return authResult;
    if (!isValidId(id)) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

    const lead = await Lead.findOne({ _id: id, isDeleted: false });
    if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

    const { base, dateStr, isEarning } = engineInputs(lead);
    const commissions = await Commission.find({ caseId: lead._id, isDeleted: false });

    const build = async (party: "bank" | "partner") => {
      const cfg = PARTY[party];
      const entityId = party === "bank" ? idOf(lead.bankId) : idOf(lead.channelPartnerId);
      if (!entityId) return null;

      const entity: any =
        party === "bank" ? await Bank.findById(entityId) : await ChannelPartner.findById(entityId);
      const table = entity
        ? commissionService.calculateCommissionAmount(
            base, lead.loanType, entity.commissionTable || [], dateStr
          )
        : { rate: 0, commissionType: "Percentage" as const, amount: 0 };
      const comm = commissions.find((c) => c.entityType === cfg.entityType);
      const override = lead.commissionOverrides?.[party];

      let lockedReason: string | null = null;
      if (!entity || entity.status !== "Active") lockedReason = `${cfg.label} is not active.`;
      else if (comm?.invoiceId) {
        lockedReason = `Already on invoice ${comm.invoiceNumber || ""}. Cancel the invoice to change the rate.`.replace("  ", " ");
      }

      return {
        name: entity?.bankName || entity?.companyName || entity?.name || "",
        override: override
          ? { rate: override.rate, reason: override.reason, setBy: override.setBy, setAt: override.setAt }
          : null,
        tableRate: table.rate,
        tableType: table.commissionType,
        tableAmount: isEarning ? table.amount : 0,
        effectiveRate: comm?.rate ?? table.rate,
        expectedCommission: comm?.expectedCommission ?? 0,
        paidCommission: comm?.paidCommission ?? 0,
        locked: lockedReason !== null,
        lockedReason,
      };
    };

    return NextResponse.json({
      loanAmount: base,
      bank: await build("bank"),
      partner: await build("partner"),
    });
  } catch (error: any) {
    console.error(`Error loading commission override for lead ${id}:`, error);
    return NextResponse.json({ error: "Failed to load commission details" }, { status: 500 });
  }
}

/**
 * PUT — set (rate: number) or clear (rate: null) the custom % for one party.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await dbConnect();
    const authResult = await verifyPermission(ALLOWED_ROLES);
    if (authResult instanceof NextResponse) return authResult;
    const { user } = authResult;
    if (!isValidId(id)) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = CommissionOverrideSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Validation failed", details: parsed.error.format() },
        { status: 400 }
      );
    }
    const { party, rate, reason } = parsed.data;
    const cfg = PARTY[party];

    const lead = await Lead.findOne({ _id: id, isDeleted: false });
    if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

    // The party must exist on the lead and be Active (the engine pays 0 to inactive parties)
    const entityId = party === "bank" ? idOf(lead.bankId) : idOf(lead.channelPartnerId);
    if (!entityId) {
      return NextResponse.json({ error: `This lead has no ${cfg.label.toLowerCase()} assigned` }, { status: 409 });
    }
    const entity: any =
      party === "bank" ? await Bank.findById(entityId) : await ChannelPartner.findById(entityId);
    if (!entity || entity.status !== "Active") {
      return NextResponse.json({ error: `The ${cfg.label.toLowerCase()} is not active` }, { status: 409 });
    }

    const commission = await Commission.findOne({
      caseId: lead._id, entityType: cfg.entityType, isDeleted: false,
    });

    // Guard 1: never change a rate that is already billed
    if (commission?.invoiceId) {
      return NextResponse.json(
        {
          error: `This ${cfg.label.toLowerCase()} commission is already on invoice ${commission.invoiceNumber || ""}. Cancel the invoice before changing the rate.`,
        },
        { status: 409 }
      );
    }

    const previous = lead.commissionOverrides?.[party];
    const { base, dateStr, isEarning } = engineInputs(lead);
    const tableCalc = commissionService.calculateCommissionAmount(
      base, lead.loanType, entity.commissionTable || [], dateStr
    );

    // What the commission will become after this change (expected is 0 until Disbursed / PDD)
    const newRate = rate === null ? tableCalc.rate : rate;
    const newExpected = !isEarning
      ? 0
      : rate === null
        ? tableCalc.amount
        : commissionService.calculateOverrideAmount(base, rate);
    const oldRate = commission?.rate ?? (previous ? previous.rate : tableCalc.rate);

    if (rate === null && !previous) {
      return NextResponse.json({ error: "No custom rate is set for this party" }, { status: 409 });
    }
    if (rate !== null && previous && previous.rate === rate) {
      return NextResponse.json({ error: "The custom rate is already set to this value" }, { status: 409 });
    }

    // Guard 2: don't drop the expected amount below what has already been paid
    if (commission && newExpected < commission.paidCommission) {
      return NextResponse.json(
        {
          error: `New expected commission (₹${newExpected.toLocaleString("en-IN")}) is below the ₹${commission.paidCommission.toLocaleString("en-IN")} already paid.`,
        },
        { status: 409 }
      );
    }

    const field = `commissionOverrides.${party}`;
    const update =
      rate === null
        ? { $unset: { [field]: "" }, $set: { updatedBy: user.name } }
        : {
            $set: {
              [field]: { rate, reason, setBy: user.name, setAt: new Date() },
              updatedBy: user.name,
            },
          };

    // Atomic write; also guards against the lead being deleted mid-request
    const updated = await Lead.findOneAndUpdate({ _id: lead._id, isDeleted: false }, update, { new: true });
    if (!updated) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

    // Recalculate. If it fails, restore the previous override so the lead and
    // its Commission rows never disagree.
    try {
      await commissionService.calculateLeadCommissions(id, user.name);
    } catch (err) {
      await Lead.updateOne(
        { _id: lead._id },
        previous
          ? { $set: { [field]: previous } }
          : { $unset: { [field]: "" } }
      );
      throw err;
    }

    await ActivityLog.create({
      entityType: "Lead",
      entityId: lead._id,
      action: "Commission Rate Override",
      details:
        rate === null
          ? `${cfg.label} custom rate (${previous?.rate}%) removed; back to table rate ${newRate}%. Reason: ${reason}`
          : `${cfg.label} commission rate set to custom ${rate}% (was ${oldRate}%). Expected ₹${newExpected.toLocaleString("en-IN")}. Reason: ${reason}`,
      performedBy: user.name,
    });

    return NextResponse.json({ success: true, party, rate: newRate, expectedCommission: newExpected });
  } catch (error: any) {
    console.error(`Error setting commission override for lead ${id}:`, error);
    return NextResponse.json({ error: "Failed to update commission rate" }, { status: 500 });
  }
}
