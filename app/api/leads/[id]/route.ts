import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/mongodb";
import { formatLead } from "@/lib/utils";
import { verifyPermission, getChannelPartnerScope } from "@/lib/middlewares/auth.middleware";
import { LeadValidationSchema } from "@/lib/validations/lead.validation";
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
    const validationResult = LeadValidationSchema.partial().safeParse(body);

    if (!validationResult.success) {
      return NextResponse.json(
        { error: "Validation failed", details: validationResult.error.format() },
        { status: 400 }
      );
    }

    const data = validationResult.data;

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
      (data.status !== undefined && data.status !== originalLead.status) ||
      (data.disbursedAmount !== undefined && data.disbursedAmount !== originalLead.disbursedAmount) ||
      newCreatedAt !== undefined;

    // Update fields. `data` only holds zod-validated keys, so commissionOverrides
    // can never be set here — it has its own Admin-only endpoint.
    const updates: any = {
      ...data,
      updatedBy: user.name,
    };

    // A custom rate belongs to a specific bank / partner. If either changes, drop the
    // old custom rate so it is not silently applied to a different party.
    // (refIdStr reads the real ObjectId from the populated original lead)
    const bankChanged = data.bankId !== undefined && data.bankId !== refIdStr(originalLead.bankId);
    const partnerChanged =
      data.channelPartnerId !== undefined && data.channelPartnerId !== refIdStr(originalLead.channelPartnerId);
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
        // Keep an existing disbursed date (e.g. imported from the sheet)
        if (!originalLead.disbursedDate) {
          updates.disbursedDate = new Date().toISOString().split("T")[0];
        }
        if (updates.disbursedAmount === undefined || updates.disbursedAmount === 0) {
          updates.disbursedAmount = data.loanAmount ?? originalLead.loanAmount;
        }
      } else if (data.status === "Approved" || data.status === "Sanctioned") {
        updates.approvedDate = new Date().toISOString().split("T")[0];
      }
    }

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
