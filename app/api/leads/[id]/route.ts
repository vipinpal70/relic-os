import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/mongodb";
import { formatLead, todayYMD, istYMD } from "@/lib/utils";
import { verifyPermission, getChannelPartnerScope } from "@/lib/middlewares/auth.middleware";
import { LeadUpdateValidationSchema } from "@/lib/validations/lead.validation";
import { LeadRepository } from "@/lib/repositories/lead.repository";
import { CommissionService } from "@/lib/services/commission.service";
import ActivityLog from "@/lib/models/ActivityLog";
import Lead from "@/lib/models/Lead";

// Only these roles may change a lead's creation date
const CREATED_AT_EDIT_ROLES = ["super admin", "admin"];

const leadRepo = new LeadRepository();
const commissionService = new CommissionService();

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await dbConnect();
    const authResult = await verifyPermission();
    if (authResult instanceof NextResponse) return authResult;

    const scope = await getChannelPartnerScope(authResult.user);
    if (scope instanceof NextResponse) return scope;

    const lead = await leadRepo.findById(id);
    if (!lead) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }
    // Channel Partner users can only view their own leads (404, not 403, to avoid leaking existence)
    const leadPartnerId = ((lead.channelPartnerId as any)?._id ?? lead.channelPartnerId)?.toString();
    if (scope && leadPartnerId !== scope) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    return NextResponse.json(formatLead(lead));
  } catch (error: any) {
    console.error(`Error loading lead details for ${id}:`, error);
    return NextResponse.json({ error: "Failed to load lead details" }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await dbConnect();
    const authResult = await verifyPermission(["Super Admin", "Admin", "Manager", "Employee", "Team"]);
    if (authResult instanceof NextResponse) return authResult;
    const { user } = authResult;

    const originalLead = await leadRepo.findById(id);
    if (!originalLead) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    const validationResult = LeadUpdateValidationSchema.safeParse(body);

    if (!validationResult.success) {
      return NextResponse.json(
        { error: "Validation failed", details: validationResult.error.format() },
        { status: 400 }
      );
    }

    // Only keep keys the client actually sent. Optional fields with transforms
    // can come back as `undefined` even when absent; never let those (or any
    // schema default) overwrite stored values.
    const data: Record<string, any> = Object.fromEntries(
      Object.entries(validationResult.data).filter(([key]) => key in body)
    );

    // Optional references sent as "" mean "remove" (e.g. clear the partner)
    const unsetFields: Record<string, ""> = {};
    for (const key of ["channelPartnerId", "corporateId", "assignedUserId", "disbursedDate", "sanctionedDate"]) {
      if (key in data && (data[key] === undefined || data[key] === "")) {
        delete data[key];
        unsetFields[key] = "";
      }
    }

    // Date checks: neither date may be in the future, and a lead cannot be
    // disbursed before it was sanctioned.
    const today = todayYMD();
    if (data.disbursedDate && data.disbursedDate > today) {
      return NextResponse.json({ error: "Disbursed date cannot be in the future" }, { status: 400 });
    }
    if (data.sanctionedDate) {
      const sanctioned = new Date(data.sanctionedDate);
      if (sanctioned.getTime() > Date.now() + 60 * 1000) {
        return NextResponse.json({ error: "Sanction date cannot be in the future" }, { status: 400 });
      }
      data.sanctionedDate = sanctioned.toISOString();
    }
    if (data.disbursedDate !== undefined || data.sanctionedDate !== undefined) {
      const effDisbursed = "disbursedDate" in unsetFields ? "" : data.disbursedDate ?? originalLead.disbursedDate;
      const effSanctionedRaw =
        "sanctionedDate" in unsetFields ? "" : data.sanctionedDate ?? originalLead.sanctionedDate ?? originalLead.approvedDate;
      const effSanctioned = effSanctionedRaw
        ? /^\d{4}-\d{2}-\d{2}$/.test(effSanctionedRaw) ? effSanctionedRaw : istYMD(new Date(effSanctionedRaw))
        : "";
      if (effDisbursed && effSanctioned && effDisbursed < effSanctioned) {
        return NextResponse.json({ error: "Disbursed date cannot be before the sanction date" }, { status: 400 });
      }
    }

    // Creation date is not part of the lead schema: only admins may change it
    let newCreatedAt: Date | undefined;
    if (body.createdAt !== undefined) {
      if (!CREATED_AT_EDIT_ROLES.includes(user.role.toLowerCase())) {
        return NextResponse.json({ error: "Only admins can change the creation date" }, { status: 403 });
      }
      const parsed = new Date(body.createdAt);
      if (typeof body.createdAt !== "string" || isNaN(parsed.getTime())) {
        return NextResponse.json({ error: "Invalid creation date" }, { status: 400 });
      }
      if (parsed.getTime() > Date.now()) {
        return NextResponse.json({ error: "Creation date cannot be in the future" }, { status: 400 });
      }
      if (parsed.getTime() !== new Date(originalLead.createdAt).getTime()) {
        newCreatedAt = parsed;
      }
    }

    const refIdStr = (ref: unknown) => {
      const value = ref as { _id?: unknown } | null | undefined;
      return (value && typeof value === "object" && "_id" in value ? value._id : value)?.toString();
    };

    // Track fields that change and trigger recalculation if they do.
    // Status matters because commission is only expected once Disbursed / PDD;
    // creation date matters because it picks the commission rule when there is
    // no disbursed date.
    const needsRecalc =
      (data.loanAmount !== undefined && data.loanAmount !== originalLead.loanAmount) ||
      (data.loanType !== undefined && data.loanType !== originalLead.loanType) ||
      (data.bankId !== undefined && data.bankId !== refIdStr(originalLead.bankId)) ||
      (data.channelPartnerId !== undefined && data.channelPartnerId !== refIdStr(originalLead.channelPartnerId)) ||
      (data.corporateId !== undefined && data.corporateId !== refIdStr(originalLead.corporateId)) ||
      // Partner / corporate removed from the lead
      ("channelPartnerId" in unsetFields && !!originalLead.channelPartnerId) ||
      ("corporateId" in unsetFields && !!originalLead.corporateId) ||
      (data.status !== undefined && data.status !== originalLead.status) ||
      (data.disbursedAmount !== undefined && data.disbursedAmount !== originalLead.disbursedAmount) ||
      // The disbursed date picks which commission rule applies
      (data.disbursedDate !== undefined && data.disbursedDate !== originalLead.disbursedDate) ||
      "disbursedDate" in unsetFields ||
      newCreatedAt !== undefined;

    // Update fields. `data` only holds zod-validated keys, so commissionOverrides
    // can never be set here — it has its own Admin-only endpoint.
    const updates: any = {
      ...data,
      updatedBy: user.name,
    };
    if (Object.keys(unsetFields).length > 0) {
      updates.$unset = { ...unsetFields };
    }

    // A custom rate belongs to a specific bank / partner. If either changes, drop the
    // old custom rate so it is not silently applied to a different party.
    // (refIdStr reads the real ObjectId from the populated original lead)
    const bankChanged = data.bankId !== undefined && data.bankId !== refIdStr(originalLead.bankId);
    const partnerChanged =
      (data.channelPartnerId !== undefined && data.channelPartnerId !== refIdStr(originalLead.channelPartnerId)) ||
      ("channelPartnerId" in unsetFields && !!originalLead.channelPartnerId);
    const clearedOverrides: string[] = [];
    if (bankChanged && originalLead.commissionOverrides?.bank) {
      updates.$unset = { ...updates.$unset, "commissionOverrides.bank": "" };
      clearedOverrides.push("bank");
    }
    if (partnerChanged && originalLead.commissionOverrides?.partner) {
      updates.$unset = { ...updates.$unset, "commissionOverrides.partner": "" };
      clearedOverrides.push("partner");
    }

    if (data.status && data.status !== originalLead.status) {
      if (data.status === "Disbursed") {
        // Default the disbursed date to today, unless the user entered one or
        // the lead already has one (e.g. imported from the sheet)
        if (!data.disbursedDate && !originalLead.disbursedDate) {
          updates.disbursedDate = today;
          if (updates.$unset) delete updates.$unset.disbursedDate;
        }
        const amount = updates.disbursedAmount ?? originalLead.disbursedAmount;
        if (!amount) {
          updates.disbursedAmount = data.loanAmount ?? originalLead.loanAmount;
        }
      } else if (data.status === "Approved" || data.status === "Sanctioned") {
        // Default the sanction date to the moment the status changed, unless the user entered one
        if (!data.sanctionedDate) {
          updates.sanctionedDate = new Date().toISOString();
          if (updates.$unset) delete updates.$unset.sanctionedDate;
        }
      }
    }

    if (updates.$unset && Object.keys(updates.$unset).length === 0) delete updates.$unset;

    const updatedLead = await leadRepo.update(id, updates);
    if (!updatedLead) {
      return NextResponse.json({ error: "Failed to update lead" }, { status: 500 });
    }

    if (newCreatedAt) {
      // createdAt is immutable under Mongoose timestamps, so this must be explicit
      await Lead.updateOne({ _id: id }, { $set: { createdAt: newCreatedAt } }, { overwriteImmutable: true });
    }

    // Trigger recalculation of commission if required
    if (needsRecalc) {
      await commissionService.calculateLeadCommissions(id, user.name);
    }

    // Populate and fetch
    const finalLead = await leadRepo.findById(id);

    await ActivityLog.create({
      entityType: "Lead",
      entityId: finalLead!._id,
      action: "Updated",
      details: `Lead updated. Status: ${finalLead!.status}. Recalculation: ${needsRecalc ? "Yes" : "No"}.` +
        (newCreatedAt
          ? ` Creation date changed from ${new Date(originalLead.createdAt).toLocaleDateString("en-IN")} to ${newCreatedAt.toLocaleDateString("en-IN")}.`
          : "") +
        (clearedOverrides.length
          ? ` Custom ${clearedOverrides.join(" and ")} commission rate removed because the ${clearedOverrides.join("/")} changed.`
          : ""),
      performedBy: user.name,
    });

    return NextResponse.json(formatLead(finalLead));
  } catch (error: any) {
    console.error(`Error updating lead ${id}:`, error);
    return NextResponse.json({ error: "Failed to update lead" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await dbConnect();
    const authResult = await verifyPermission(["Super Admin", "Admin"]);
    if (authResult instanceof NextResponse) return authResult;
    const { user } = authResult;

    const deleted = await leadRepo.softDelete(id, user.name);
    if (!deleted) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    await ActivityLog.create({
      entityType: "Lead",
      entityId: deleted._id,
      action: "Deleted",
      details: `Lead with app number ${deleted.applicationNumber} was soft-deleted.`,
      performedBy: user.name,
    });

    return NextResponse.json({ success: true, message: "Lead deleted successfully" });
  } catch (error: any) {
    console.error(`Error deleting lead ${id}:`, error);
    return NextResponse.json({ error: "Failed to delete lead" }, { status: 500 });
  }
}
