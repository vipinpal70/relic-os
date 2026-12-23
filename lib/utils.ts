import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

/**
 * Parses a date typed into a Google Sheet. Day-first formats (DD/MM/YYYY,
 * DD-MM-YYYY, DD.MM.YYYY, optionally followed by a time) are read as Indian
 * dates; anything else (ISO, "14 Dec 2026", ...) goes through Date parsing.
 * Returns null when the value cannot be read.
 */
export function parseSheetDate(raw: string | undefined | null): Date | null {
  const value = (raw || "").trim();
  if (!value) return null;

  const dmy = value.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmy) {
    const [, d, m, y, hh, mm, ss] = dmy;
    const year = y.length === 2 ? 2000 + Number(y) : Number(y);
    const date = new Date(year, Number(m) - 1, Number(d), Number(hh || 0), Number(mm || 0), Number(ss || 0));
    // Reject impossible dates such as 31/02 that Date would roll over
    if (date.getFullYear() !== year || date.getMonth() !== Number(m) - 1 || date.getDate() !== Number(d)) {
      return null;
    }
    return date;
  }

  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? null : parsed;
}

/** Formats a Date as YYYY-MM-DD using local calendar fields. */
export function toYMD(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Calendar date (YYYY-MM-DD) in India time. Use this instead of
 * toISOString().split("T")[0], which gives the UTC date and is a day behind
 * between 00:00 and 05:30 IST — and the server clock may be UTC.
 */
export function istYMD(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Today's date (YYYY-MM-DD) in India time. */
export function todayYMD(): string {
  return istYMD(new Date());
}

/** Normalises a sheet date to YYYY-MM-DD, or "" when it cannot be read. */
export function sheetDateToYMD(raw: string | undefined | null): string {
  const date = parseSheetDate(raw);
  return date ? toYMD(date) : "";
}

export function formatDate(date: string): string {
  return new Date(date).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** "12 Dec 2026, 3:45 pm" — or just the date for legacy date-only values. */
export function formatDateTime(value: string): string {
  if (!value) return "";
  if (DATE_ONLY.test(value)) return formatDate(value);
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Stored value (ISO or YYYY-MM-DD) → <input type="datetime-local"> value in local time. */
export function toDateTimeLocal(value: string | undefined | null): string {
  if (!value) return "";
  const d = DATE_ONLY.test(value) ? new Date(`${value}T00:00`) : new Date(value);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${toYMD(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function timeAgo(date: string): string {
  const now = new Date();
  const d = new Date(date);
  const diff = Math.floor((now.getTime() - d.getTime()) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export const statusColors: Record<string, { bg: string; text: string }> = {
  Underwriting: { bg: "#EFF6FF", text: "#2563EB" },
  Sanctioned: { bg: "#DCFCE7", text: "#15803D" },
  Reject: { bg: "#FEE2E2", text: "#B91C1C" },
  PDD: { bg: "#FFF7ED", text: "#C2410C" },
  "Not Contactable": { bg: "#FEF9C3", text: "#92400E" },
  "Not Intrested": { bg: "#FEE2E2", text: "#991B1B" },
  New: { bg: "#EFF6FF", text: "#2563EB" },
  Assigned: { bg: "#EEF2FF", text: "#4F46E5" },
  "Not Connected": { bg: "#FEF9C3", text: "#92400E" },
  "Not Interested": { bg: "#FEE2E2", text: "#991B1B" },
  "Document Pending": { bg: "#FFF7ED", text: "#C2410C" },
  Processing: { bg: "#FEF3C7", text: "#B45309" },
  Open: { bg: "#EEF2FF", text: "#4F46E5" },
  Approved: { bg: "#DCFCE7", text: "#15803D" },
  Disbursed: { bg: "#D1FAE5", text: "#047857" },
  Rejected: { bg: "#FEE2E2", text: "#B91C1C" },
  Closed: { bg: "#F3F4F6", text: "#4B5563" },
  Draft: { bg: "#F3F4F6", text: "#4B5563" },
  Generated: { bg: "#EEF2FF", text: "#4F46E5" },
  Sent: { bg: "#EFF6FF", text: "#2563EB" },
  Paid: { bg: "#DCFCE7", text: "#15803D" },
  Pending: { bg: "#FEF3C7", text: "#B45309" },
  Active: { bg: "#DCFCE7", text: "#15803D" },
  Inactive: { bg: "#F3F4F6", text: "#4B5563" },
  Admin: { bg: "#EFF6FF", text: "#2563EB" },
  Team: { bg: "#EEF2FF", text: "#4F46E5" },
  "Channel Partner": { bg: "#FEF3C7", text: "#B45309" },
  "Invoice Generated": { bg: "#EEF2FF", text: "#4F46E5" },
  Cancelled: { bg: "#FEE2E2", text: "#B91C1C" },
};

export function numberToWordsINR(amount: number): string {
  const ones = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen",
  ];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  const twoDigits = (n: number): string =>
    n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? " " + ones[n % 10] : ""}`;

  const threeDigits = (n: number): string =>
    n > 99
      ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? " " + twoDigits(n % 100) : ""}`
      : twoDigits(n);

  const inWords = (n: number): string => {
    if (n === 0) return "Zero";
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    const rest = n % 1000;
    const parts: string[] = [];
    if (crore) parts.push(`${inWords(crore)} Crore`);
    if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
    if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
    if (rest) parts.push(threeDigits(rest));
    return parts.join(" ");
  };

  const rupees = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - rupees) * 100);
  let words = `${inWords(rupees)} Rupees`;
  if (paise > 0) words += ` and ${twoDigits(paise)} Paise`;
  return `${words} Only`;
}

export function formatLead(c: any): any {
  if (!c) return null;
  const obj = typeof c.toObject === "function" ? c.toObject() : c;
  return {
    id: obj._id ? obj._id.toString() : (obj.id || "").toString(),
    google_form_id: obj.googleFormId || "",
    applicant_name: obj.applicantName || "",
    email: obj.email || "",
    phone: obj.phone || "",
    loan_amount: obj.loanAmount || 0,
    loan_type: obj.loanType || "",
    bank: obj.bankId?.bankName || "",
    bank_id: obj.bankId?._id?.toString() || (obj.bankId && !obj.bankId.bankName ? obj.bankId.toString() : ""),
    channel_partner: obj.channelPartnerId?.companyName || obj.channelPartnerId?.name || "",
    channel_partner_id: obj.channelPartnerId?._id?.toString() || (obj.channelPartnerId && !obj.channelPartnerId.name ? obj.channelPartnerId.toString() : ""),
    corporate: obj.corporateId?.corporateName || "",
    corporate_id: obj.corporateId?._id?.toString() || (obj.corporateId && !obj.corporateId.corporateName ? obj.corporateId.toString() : ""),
    assigned_user: obj.assignedUserId?.name || "",
    assigned_user_id: obj.assignedUserId?._id?.toString() || (obj.assignedUserId && !obj.assignedUserId.name ? obj.assignedUserId.toString() : ""),
    lead_source: obj.createdBy === "System" ? "Sync" : "Manual",
    application_number: obj.applicationNumber || "",
    status: obj.status === "Pending" ? "Processing" : (obj.status || "New"),
    disbursed_amount: obj.disbursedAmount || 0,
    // Legacy leads only have approvedDate (YYYY-MM-DD); show it as the sanction date
    sanctioned_date: obj.sanctionedDate || obj.approvedDate || "",
    disbursed_date: obj.disbursedDate || "",
    remarks: obj.remarks || "",
    created_at: obj.createdAt ? new Date(obj.createdAt).toISOString() : "",
    updated_at: obj.updatedAt ? new Date(obj.updatedAt).toISOString() : "",
    created_by: obj.createdBy || "",
  };
}
