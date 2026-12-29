import { dbConnect } from "./mongodb";
import Integration from "./models/Integration";
import { importSheetToAdLeads } from "./google-sheets-sync";

// Lock to prevent concurrent in-memory runs during the same server process lifetime
let isSyncingInProgress = false;

export async function runBackgroundSyncIfNeeded() {
  if (isSyncingInProgress) return;

  try {
    await dbConnect();

    const config = await Integration.findOne();
    if (!config || !config.isActive || !config.googleSheetUrl) {
      return;
    }

    // Determine the interval duration in milliseconds
    let intervalMs = 2 * 60 * 60 * 1000; // default 2 hours
    switch (config.syncInterval) {
      case "every_hour":
        intervalMs = 1 * 60 * 60 * 1000;
        break;
      case "every_2_hours":
        intervalMs = 2 * 60 * 60 * 1000;
        break;
      case "every_4_hours":
        intervalMs = 4 * 60 * 60 * 1000;
        break;
      case "every_12_hours":
        intervalMs = 12 * 60 * 60 * 1000;
        break;
      case "every_24_hours":
        intervalMs = 24 * 60 * 60 * 1000;
        break;
    }

    const now = new Date();
    const lastSync = config.lastSyncTime ? new Date(config.lastSyncTime) : new Date(0);
    const elapsed = now.getTime() - lastSync.getTime();

    // If interval has not passed, skip sync
    if (elapsed < intervalMs) {
      return;
    }

    // Acquire lock
    isSyncingInProgress = true;
    console.log("[Background Sync] Starting automatic sheet synchronization...");

    const { imported } = await importSheetToAdLeads(config.googleSheetUrl);

    config.lastSyncStatus = "success";
    config.lastSyncTime = new Date();
    config.recordsImportedInLastRun = imported;
    config.lastSyncError = "";
    await config.save();
    console.log(`[Background Sync] Sheet sync success. Synced ${imported} records.`);
  } catch (error: any) {
    console.error("[Background Sync] Error during background synchronization:", error);
    try {
      const config = await Integration.findOne();
      if (config) {
        config.lastSyncStatus = "failed";
        config.lastSyncError = error.message || "Unknown error during sync.";
        config.recordsImportedInLastRun = 0;
        await config.save();
      }
    } catch (e) {
      console.error("[Background Sync] Failed to update integration model with errors:", e);
    }
  } finally {
    isSyncingInProgress = false;
  }
}
