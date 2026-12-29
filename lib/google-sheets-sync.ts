import Lead from "./models/Lead";
import AdLead from "./models/AdLead";
import Bank from "./models/Bank";
import ChannelPartner from "./models/ChannelPartner";
import User from "./models/User";
import ActivityLog from "./models/ActivityLog";
import { parseSheetDate, sheetDateToYMD } from "./utils";

/** A problem with the sheet or its URL that the user can fix. */
export class SheetSyncError extends Error {}

export interface SheetSyncResult {
  imported: number;
  /** Rows without a name or phone number */
  incomplete: number;
  /** Rows already present in Ad Leads or Leads */
  duplicates: number;
}

// Helper to extract Spreadsheet ID and GID
function extractSheetInfo(url: string) {
  const idMatch = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
  const gidMatch = url.match(/gid=([0-9]+)/);
  return {
    id: idMatch ? idMatch[1] : null,
    gid: gidMatch ? gidMatch[1] : "0", // default to first sheet
  };
}

// State-machine CSV parser that correctly handles quoted values and double-quotes
function parseCSV(csvText: string): string[][] {
  const lines: string[][] = [];
  let row: string[] = [""];
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        row[row.length - 1] += '"';
        i++; // skip next double quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      row.push("");
    } else if ((char === "\r" || char === "\n") && !inQuotes) {
      if (char === "\r" && nextChar === "\n") {
        i++;
      }
      lines.push(row);
      row = [""];
      inQuotes = false;
    } else {
      row[row.length - 1] += char;
    }
  }
  if (row.length > 1 || row[0] !== "") {
    lines.push(row);
  }
  return lines;
}

// Headers and aliases are compared ignoring case, underscores, extra spaces and a trailing "?"
function normalizeHeader(header: string) {
  return header.toLowerCase().replace(/[_\s]+/g, " ").replace(/\?/g, "").trim();
}

// Reads "500000", "5,00,000" or a form range such as "₹50_l_–_₹1_cr" (the lower bound is used)
function parseAmount(raw: string): number {
  const text = raw.toLowerCase().replace(/[,_]/g, " ").replace(/(\d) (?=\d)/g, "$1").trim();
  if (text.startsWith("p:")) return 0; // a phone number typed into an amount column

  const match = text.match(/(\d+(?:\.\d+)?)\s*(crore|cr|lakh|lac|l|k)?/);
  if (!match) return 0;

  const unit = match[2] || text.match(/\d\s*(crore|cr|lakh|lac|l)\b/)?.[1];
  const multiplier = unit?.startsWith("cr") ? 10000000 : unit?.startsWith("l") ? 100000 : unit === "k" ? 1000 : 1;
  return Number(match[1]) * multiplier;
}

// The sheet's status column is free text; anything unrecognised is imported as "New"
function mapStatus(raw: string): string {
  const value = raw.split("/")[0].trim().toLowerCase();
  if (["not interested", "not intrested"].includes(value)) return "Not Interested";
  if (["no response", "not responding", "disconnected", "not connected"].includes(value)) return "Not Connected";
  if (value === "processing") return "Pending";

  const known = [
    "New", "Assigned", "Underwriting", "Sanctioned", "Approved", "Disbursed", "PDD",
    "Reject", "Rejected", "Not Contactable", "Document Pending", "Pending",
  ];
  return known.find((s) => s.toLowerCase() === value) || "New";
}

/** Imports new rows from the Google Sheet into Ad Leads. Used by manual and background sync. */
export async function importSheetToAdLeads(sheetUrl: string): Promise<SheetSyncResult> {
  const { id, gid } = extractSheetInfo(sheetUrl);
  if (!id) {
    throw new SheetSyncError("Invalid Google Sheets URL. Could not extract Spreadsheet ID.");
  }

  const exportUrl = `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
  const res = await fetch(exportUrl, { method: "GET", cache: "no-store" });

  // A private sheet can redirect to a Google sign-in page, which is HTML with status 200
  if (!res.ok || res.headers.get("content-type")?.includes("text/html")) {
    throw new SheetSyncError(
      `Could not read the sheet (status ${res.status}). Make sure sharing is set to 'Anyone with the link can view' and the URL points to the right tab.`
    );
  }

  const rows = parseCSV(await res.text());
  if (rows.length < 2) {
    return { imported: 0, incomplete: 0, duplicates: 0 };
  }

  // Map headers dynamically (case-insensitive and alias matching)
  const headers = rows[0].map(normalizeHeader);
  const headerMap: { [key: string]: number } = {};
  headers.forEach((h, index) => {
    headerMap[h] ??= index; // "Lead Status" and "lead_status" collide: keep the first
  });

  const getIndex = (aliases: string[]) => {
    for (const alias of aliases) {
      const index = headerMap[normalizeHeader(alias)];
      if (index !== undefined) return index;
    }
    return -1;
  };

  const applicantNameIdx = getIndex(["applicant name", "name", "applicant", "full name", "applicant_name"]);
  const emailIdx = getIndex(["email", "email address", "mail", "email_id"]);
  const phoneIdx = getIndex(["phone", "phone number", "mobile", "contact", "phone no", "telephone", "mobile number", "mobile no", "contact number"]);
  // A form export can spread the amount over several questions; each row answers only some
  const loanAmountIdxs = [
    "loan amount", "amount", "requested amount", "value",
    "how much loan are you planning to take", "how much funding do you need",
  ].map((alias) => getIndex([alias])).filter((index) => index !== -1);
  const loanTypeIdx = getIndex(["loan type", "type", "loan category", "category", "which loan or funding option are you interested in"]);
  const homeLoanIdx = getIndex(["are you looking for a home loan"]);
  const homeLoanAmountIdx = getIndex(["how much loan are you planning to take"]);
  const bankIdx = getIndex(["bank", "lender", "bank_name"]);
  const channelPartnerIdx = getIndex(["channel partner", "partner", "source partner", "channel_partner"]);
  const assignedUserIdx = getIndex(["assigned", "assigned to", "assigned user", "agent", "assigned rm", "assigned_user"]);
  const appNoIdx = getIndex(["application number", "app no", "application no", "application id", "app number", "application_number"]);
  const statusIdx = getIndex(["status", "lead status", "application status"]);
  const remarksIdx = getIndex(["remarks", "note", "comment", "remarks/notes"]);
  const disbursedAmountIdx = getIndex(["disbursed amount", "disbursed", "disbursement amount", "disbursed_amount"]);
  const approvedDateIdx = getIndex(["sanction date", "sanctioned date", "sanction_date", "approved date", "approval date", "approved dt", "approved_date"]);
  const disbursedDateIdx = getIndex(["disbursed date", "disbursement date", "disbursed dt", "disbursed_date"]);
  const createdAtIdx = getIndex(["date", "date / time", "created at", "timestamp", "creation date", "created_at"]);

  // Every row needs a name and a phone, so without these columns nothing can be imported
  if (applicantNameIdx === -1 || phoneIdx === -1) {
    const missing = [applicantNameIdx === -1 && "Name", phoneIdx === -1 && "Phone"].filter(Boolean).join(" and ");
    throw new SheetSyncError(
      `No ${missing} column found in the first row of the sheet. Columns found: ${headers.filter(Boolean).join(", ") || "none"}.`
    );
  }

  let importedCount = 0;
  let incompleteCount = 0;
  let duplicateCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0 || row.join("").trim() === "") continue;

    const applicant_name = (applicantNameIdx !== -1 ? row[applicantNameIdx] : "")?.trim();
    const email = (emailIdx !== -1 ? row[emailIdx] : "")?.trim() || "no-email@relicos.com";
    const phone = (phoneIdx !== -1 ? row[phoneIdx] : "")?.trim().replace(/^p:\s*/i, ""); // Meta exports "p:+91..."

    // Skip row if it doesn't have name and phone
    if (!applicant_name || !phone) {
      incompleteCount++;
      continue;
    }

    const loan_amount = loanAmountIdxs.map((index) => parseAmount(row[index] || "")).find((amount) => amount > 0) || 0;

    // "loan_against_property" -> "Loan Against Property"
    let loan_type = (loanTypeIdx !== -1 ? row[loanTypeIdx] || "" : "")
      .replace(/_/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase());
    if (!loan_type || loan_type === "Other") {
      const answeredHomeLoan =
        /^yes/i.test(row[homeLoanIdx]?.trim() || "") || Boolean(row[homeLoanAmountIdx]?.trim());
      loan_type = answeredHomeLoan ? "Home Loan" : "Unspecified";
    }
    const bank = (bankIdx !== -1 ? row[bankIdx] : "")?.trim() || "";
    const channel_partner = (channelPartnerIdx !== -1 ? row[channelPartnerIdx] : "")?.trim() || "";
    const assigned_user = (assignedUserIdx !== -1 ? row[assignedUserIdx] : "")?.trim() || "";
    const status = mapStatus((statusIdx !== -1 ? row[statusIdx] : "") || "");
    const remarks = (remarksIdx !== -1 ? row[remarksIdx] : "")?.trim() || "";
    const rawDisbursed = disbursedAmountIdx !== -1 ? row[disbursedAmountIdx] : "";
    const disbursed_amount = parseFloat(rawDisbursed?.replace(/[^0-9.]/g, "") || "0") || 0;
    const approved_date = sheetDateToYMD(approvedDateIdx !== -1 ? row[approvedDateIdx] : "");
    const disbursed_date = sheetDateToYMD(disbursedDateIdx !== -1 ? row[disbursedDateIdx] : "");

    // Stable application number creation to prevent duplicates
    let application_number = (appNoIdx !== -1 ? row[appNoIdx] : "")?.trim() || "";
    if (!application_number) {
      application_number = `APP-GS-${phone.replace(/[^0-9]/g, "").slice(-4)}-${i}`;
    }

    // Import-only sync into AdLead collection. Also check Lead: moving an ad
    // lead to Leads removes it from AdLead, and it must not be imported again.
    const alreadyImported =
      (await AdLead.exists({ applicationNumber: application_number })) ||
      (await Lead.exists({ applicationNumber: application_number }));
    if (alreadyImported) {
      duplicateCount++;
      continue;
    }

    // Sheet dates are usually DD/MM/YYYY; fall back to import time only if unreadable
    const created_at = (createdAtIdx !== -1 ? parseSheetDate(row[createdAtIdx]) : null) || new Date();

    // 1. Resolve Bank relationship
    let bankId = null;
    const bankNameClean = bank.trim() || "Default Bank";
    let bankDoc = await Bank.findOne({
      bankName: new RegExp("^" + bankNameClean.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&") + "$", "i"),
    });
    if (!bankDoc) {
      bankDoc = await Bank.create({
        bankName: bankNameClean,
        branch: "Main Branch",
        ifsc: "UTIB0000000",
        status: "Active",
      });
    }
    bankId = bankDoc._id;

    // 2. Resolve Channel Partner relationship
    let channelPartnerId = null;
    if (channel_partner.trim()) {
      const cpClean = channel_partner.trim();
      let cpDoc = await ChannelPartner.findOne({
        $or: [
          { name: new RegExp("^" + cpClean.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&") + "$", "i") },
          { companyName: new RegExp("^" + cpClean.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&") + "$", "i") },
        ],
      });
      if (!cpDoc) {
        cpDoc = await ChannelPartner.create({
          name: cpClean,
          companyName: cpClean,
          email: `info@${cpClean.toLowerCase().replace(/[^a-z0-9]/g, "") || "partner"}.com`,
          phone: "1800-000-0000",
          pan: "DEFAULTPAN",
          gst: "DEFAULTGST",
          status: "Active",
        });
      }
      channelPartnerId = cpDoc._id;
    }

    // 3. Resolve Assigned User
    let assignedUserId = null;
    if (assigned_user.trim()) {
      const userClean = assigned_user.trim();
      const userDoc = await User.findOne({
        name: new RegExp("^" + userClean.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&") + "$", "i"),
      });
      if (userDoc) {
        assignedUserId = userDoc._id;
      }
    }

    // 4. Insert into AdLead collection
    const adLeadDoc = await AdLead.findOneAndUpdate(
      { applicationNumber: application_number },
      {
        $setOnInsert: {
          applicantName: applicant_name,
          email,
          phone,
          loanAmount: loan_amount,
          loanType: loan_type,
          bankId,
          channelPartnerId,
          assignedUserId,
          status,
          disbursedAmount: disbursed_amount,
          approvedDate: approved_date,
          disbursedDate: disbursed_date,
          remarks,
          createdAt: created_at,
          isDeleted: false,
        },
      },
      { upsert: true, new: true }
    );

    await ActivityLog.create({
      entityType: "AdLead",
      entityId: adLeadDoc._id,
      action: "Google Sheet Import",
      details: `Imported applicant details for ${applicant_name} to Ad Leads via Sync.`,
      performedBy: "Google Sheets Sync",
    });

    importedCount++;
  }

  return { imported: importedCount, incomplete: incompleteCount, duplicates: duplicateCount };
}
