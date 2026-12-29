import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/mongodb";
import Integration from "@/lib/models/Integration";
import { importSheetToAdLeads, SheetSyncError } from "@/lib/google-sheets-sync";

export async function POST() {
  try {
    await dbConnect();

    const config = await Integration.findOne();
    if (!config || !config.googleSheetUrl) {
      return NextResponse.json({ error: "Google Sheets integration is not configured. Please set the Form/Sheet URL in settings." }, { status: 400 });
    }

    const { imported, incomplete, duplicates } = await importSheetToAdLeads(config.googleSheetUrl);

    config.lastSyncStatus = "success";
    config.lastSyncTime = new Date();
    config.lastSyncError = "";
    config.recordsImportedInLastRun = imported;
    await config.save();

    return NextResponse.json({
      success: true,
      count: imported,
      message: `Imported ${imported} new ad lead(s). Skipped ${duplicates} already imported and ${incomplete} missing a name or phone.`,
    });
  } catch (error: any) {
    console.error("Error in sync process:", error);
    try {
      const config = await Integration.findOne();
      if (config) {
        config.lastSyncStatus = "failed";
        config.lastSyncError = error.message || "Unknown error during sync.";
        config.recordsImportedInLastRun = 0;
        await config.save();
      }
    } catch (dbError) {
      console.error("Could not write error to Integration config:", dbError);
    }
    return NextResponse.json({ error: "Sync failed. Please check the sheet settings." }, { status: error instanceof SheetSyncError ? 400 : 500 });
  }
}
