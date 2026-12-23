import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/mongodb";
import { verifyPermission } from "@/lib/middlewares/auth.middleware";
import LoanType from "@/lib/models/LoanType";
import Lead from "@/lib/models/Lead";
import AdLead from "@/lib/models/AdLead";
import Bank from "@/lib/models/Bank";
import ChannelPartner from "@/lib/models/ChannelPartner";
import Corporate from "@/lib/models/Corporate";
import ActivityLog from "@/lib/models/ActivityLog";

const escapeRegex = (s: string) => s.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&");

/**
 * Leads and commission rules store the loan type by *name*, so a rename has
 * to be carried over to them, and a delete is only safe when nothing uses it.
 */
async function countUsage(name: string) {
  const [leads, adLeads, banks, partners, corporates] = await Promise.all([
    Lead.countDocuments({ loanType: name, isDeleted: false }),
    AdLead.countDocuments({ loanType: name, isDeleted: false }),
    Bank.countDocuments({ "commissionTable.loanType": name, isDeleted: false }),
    ChannelPartner.countDocuments({ "commissionTable.loanType": name, isDeleted: false }),
    Corporate.countDocuments({ "commissionTable.loanType": name, isDeleted: false }),
  ]);
  return { leads, adLeads, banks, partners, corporates, total: leads + adLeads + banks + partners + corporates };
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await dbConnect();
    const authResult = await verifyPermission(["Super Admin", "Admin", "Manager"]);
    if (authResult instanceof NextResponse) return authResult;
    const { user } = authResult;

    const body = await request.json();
    const { name, status } = body;

    const loanType = await LoanType.findOne({ _id: id, isDeleted: false });
    if (!loanType) {
      return NextResponse.json({ error: "Loan type not found" }, { status: 404 });
    }

    const updates: any = { updatedBy: user.name };
    const logDetails: string[] = [];
    let renamedFrom: string | null = null;

    if (name !== undefined) {
      if (typeof name !== "string" || name.trim().length === 0) {
        return NextResponse.json({ error: "Loan type name is required" }, { status: 400 });
      }
      const cleanName = name.trim();
      if (cleanName !== loanType.name) {
        const exists = await LoanType.findOne({
          name: { $regex: new RegExp(`^${escapeRegex(cleanName)}$`, "i") },
          _id: { $ne: id },
          isDeleted: false,
        });
        if (exists) {
          return NextResponse.json({ error: "Another loan type with this name already exists" }, { status: 409 });
        }
        updates.name = cleanName;
        renamedFrom = loanType.name;
        logDetails.push(`renamed from "${loanType.name}" to "${cleanName}"`);
      }
    }

    if (status !== undefined && status !== loanType.status) {
      if (status !== "Active" && status !== "Inactive") {
        return NextResponse.json({ error: "Status must be Active or Inactive" }, { status: 400 });
      }
      updates.status = status;
      logDetails.push(`status changed from "${loanType.status}" to "${status}"`);
    }

    if (logDetails.length === 0) {
      return NextResponse.json(loanType);
    }

    const updated = await LoanType.findByIdAndUpdate(id, { $set: updates }, { new: true });

    // Carry the new name over to everything that references the old one, so
    // leads keep matching their commission rules. Invoices keep the name
    // they were issued with.
    if (renamedFrom) {
      const newName = updates.name as string;
      const from = renamedFrom;
      const renameRules = (model: typeof Bank) =>
        model.updateMany(
          { "commissionTable.loanType": from },
          { $set: { "commissionTable.$[rule].loanType": newName } },
          { arrayFilters: [{ "rule.loanType": from }] }
        );
      const [leads, adLeads, banks, partners, corporates] = await Promise.all([
        Lead.updateMany({ loanType: renamedFrom }, { $set: { loanType: newName } }),
        AdLead.updateMany({ loanType: renamedFrom }, { $set: { loanType: newName } }),
        renameRules(Bank),
        renameRules(ChannelPartner),
        renameRules(Corporate),
      ]);
      logDetails.push(
        `updated ${leads.modifiedCount} lead(s), ${adLeads.modifiedCount} ad lead(s) and the commission tables of ` +
          `${banks.modifiedCount} bank(s), ${partners.modifiedCount} partner(s), ${corporates.modifiedCount} corporate(s)`
      );
    }

    await ActivityLog.create({
      entityType: "LoanType",
      entityId: updated._id,
      action: "Updated",
      details: `Loan type updated: ${logDetails.join(", ")}.`,
      performedBy: user.name,
    });

    return NextResponse.json(updated);
  } catch (error: any) {
    console.error(`Error updating loan type ${id}:`, error);
    return NextResponse.json({ error: "Failed to update loan type" }, { status: 500 });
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

    const loanType = await LoanType.findOne({ _id: id, isDeleted: false });
    if (!loanType) {
      return NextResponse.json({ error: "Loan type not found" }, { status: 404 });
    }

    const usage = await countUsage(loanType.name);
    if (usage.total > 0) {
      const parts = [
        usage.leads && `${usage.leads} lead(s)`,
        usage.adLeads && `${usage.adLeads} ad lead(s)`,
        usage.banks && `${usage.banks} bank commission table(s)`,
        usage.partners && `${usage.partners} partner commission table(s)`,
        usage.corporates && `${usage.corporates} corporate commission table(s)`,
      ].filter(Boolean);
      return NextResponse.json(
        {
          error: `"${loanType.name}" is used by ${parts.join(", ")}. Mark it Inactive instead, so it is no longer offered for new records.`,
          usage,
        },
        { status: 409 }
      );
    }

    // Nothing references it, so remove it for good: the name is a unique
    // index, and a soft-deleted record would block creating it again.
    await LoanType.deleteOne({ _id: id });

    await ActivityLog.create({
      entityType: "LoanType",
      entityId: loanType._id,
      action: "Deleted",
      details: `Loan type "${loanType.name}" deleted.`,
      performedBy: user.name,
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error(`Error deleting loan type ${id}:`, error);
    return NextResponse.json({ error: "Failed to delete loan type" }, { status: 500 });
  }
}
