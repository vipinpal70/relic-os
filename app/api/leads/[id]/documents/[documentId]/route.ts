import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import { dbConnect } from "@/lib/mongodb";
import { verifyPermission, getChannelPartnerScope } from "@/lib/middlewares/auth.middleware";
import Lead from "@/lib/models/Lead";
import LeadDocument from "@/lib/models/LeadDocument";
import LeadActivity from "@/lib/models/LeadActivity";
import ActivityLog from "@/lib/models/ActivityLog";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; documentId: string }> }
) {
  try {
    await dbConnect();
    const authResult = await verifyPermission(["Super Admin", "Admin", "Manager", "Employee", "Team"]);
    if (authResult instanceof NextResponse) return authResult;
    const { user } = authResult;

    const { id, documentId } = await params;

    const scope = await getChannelPartnerScope(user);
    if (scope instanceof NextResponse) return scope;
    if (scope) {
      const lead = await Lead.findOne({ _id: id, channelPartnerId: scope, isDeleted: false }).select("_id");
      if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const lead = await Lead.findOne({ _id: id, isDeleted: false });
    if (!lead) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const document = await LeadDocument.findOne({ _id: documentId, leadId: lead._id });
    if (!document) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    // Attempt to unlink the physical file from public/uploads if stored locally
    if (document.url && typeof document.url === "string") {
      try {
        const filename = path.basename(document.url);
        const filePath = path.join(process.cwd(), "public", "uploads", filename);
        await fs.unlink(filePath);
      } catch (err: any) {
        console.warn(`Could not delete file from disk (${document.url}):`, err.message);
      }
    }

    // Delete record from database
    await LeadDocument.deleteOne({ _id: document._id });

    // Record activity in lead timeline
    await LeadActivity.create({
      leadId: lead._id,
      action: "Document Deleted",
      new_value: document.folder,
      remarks: document.name,
      user: user.name,
    });

    // Record activity in global audit log
    await ActivityLog.create({
      entityType: "Lead",
      entityId: lead._id,
      action: "Document Deleted",
      details: `Document "${document.name}" in folder "${document.folder}" was deleted.`,
      performedBy: user.name,
    });

    return NextResponse.json({
      success: true,
      message: "Document deleted successfully",
      documentId: document._id,
    });
  } catch (error: any) {
    console.error("Error deleting lead document:", error);
    return NextResponse.json({ error: "Failed to delete document" }, { status: 500 });
  }
}
