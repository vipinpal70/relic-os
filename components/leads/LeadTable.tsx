"use client";

import { useState } from "react";
import { toast } from "sonner";
import { motion } from "framer-motion";
import Link from "next/link";
import { Eye, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { formatCurrency } from "@/lib/utils";

interface Lead {
  id: string;
  applicant_name: string;
  loan_type: string;
  bank: string;
  corporate: string;
  loan_amount: number;
  status: string;
  assigned_user: string;
  created_at: string;
  application_number: string;
}

interface LeadTableProps {
  leads: Lead[];
  /** Called with the lead as saved by the server (status plus any dates it set). */
  onLeadUpdated: (lead: Lead & Record<string, any>) => void;
}

const PAGE_SIZE = 10;

// First, last and the pages around the current one; "…" marks a gap
function getPageItems(current: number, total: number): (number | "…")[] {
  const items: (number | "…")[] = [];
  for (let p = 1; p <= total; p++) {
    if (p === 1 || p === total || Math.abs(p - current) <= 1) items.push(p);
    else if (items[items.length - 1] !== "…") items.push("…");
  }
  return items;
}

export const LEAD_STATUS_OPTIONS = [
  "Underwriting",
  "Sanctioned",
  "Reject",
  "PDD",
  "Not Interested",
  "Disbursed",
  "Not Contactable",
];

interface StatusSelectProps {
  leadId: string;
  currentStatus: string;
  onLeadUpdated: LeadTableProps["onLeadUpdated"];
}

function StatusSelect({ leadId, currentStatus, onLeadUpdated }: StatusSelectProps) {
  // Value being saved right now; otherwise show the parent's data, so the
  // select never keeps a stale copy of the status.
  const [pending, setPending] = useState<string | null>(null);
  const status = pending ?? currentStatus;
  const updating = pending !== null;

  const getStatusColor = (s: string) => {
    switch (s) {
      case "Underwriting":    return "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100/70";
      case "Sanctioned":      return "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100/70";
      case "Reject":
      case "Rejected":        return "bg-red-50 text-red-700 border-red-200 hover:bg-red-100/70";
      case "PDD":             return "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100/70";
      case "Not Interested":
      case "Not Intrested":   return "bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100/70";
      case "Disbursed":       return "bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100/70";
      case "Not Contactable":
      case "Not Connected":   return "bg-yellow-50 text-yellow-800 border-yellow-200 hover:bg-yellow-100/70";
      // Legacy support
      case "New":             return "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100/70";
      case "Assigned":        return "bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100/70";
      case "Document Pending":return "bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100/70";
      case "Processing":      return "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100/70";
      case "Approved":        return "bg-green-50 text-green-700 border-green-200 hover:bg-green-100/70";
      default:                return "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100/70";
    }
  };

  const handleStatusChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newStatus = e.target.value;
    if (newStatus === status) return;
    // Show the new value immediately; it falls back to the saved one on failure
    setPending(newStatus);
    try {
      const res = await fetch(`/api/leads/${leadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.ok) {
        const saved = await res.json();
        onLeadUpdated(saved);
        toast.success(`Status updated to ${saved.status || newStatus}`);
      } else {
        const errData = await res.json().catch(() => ({} as any));
        toast.error(errData.error || "Failed to update status.");
      }
    } catch (err) {
      console.error(err);
      toast.error("Could not update status. Check your connection and try again.");
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="relative inline-flex items-center" onClick={(e) => e.stopPropagation()}>
      <select
        value={status}
        onChange={handleStatusChange}
        disabled={updating}
        className={`appearance-none pl-3 pr-7 py-1 text-xs font-semibold rounded-full border cursor-pointer focus:outline-none transition-all duration-200 font-medium ${getStatusColor(status)}`}
        style={{
          backgroundImage: `url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3E%3Cpath stroke='%234B5563' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='m6 8 4 4 4-4'/%3E%3C/svg%3E")`,
          backgroundPosition: "right 0.4rem center",
          backgroundSize: "1.1rem",
          backgroundRepeat: "no-repeat",
        }}
      >
        {status && !LEAD_STATUS_OPTIONS.includes(status) && (
          <option value={status}>{status}</option>
        )}
        {LEAD_STATUS_OPTIONS.map((opt) => (
          <option key={opt} value={opt}>{opt}</option>
        ))}
      </select>
      {updating && (
        <span className="absolute -right-5 flex items-center justify-center">
          <Loader2 size={12} className="animate-spin text-blue-500" />
        </span>
      )}
    </div>
  );
}

export function LeadTable({ leads, onLeadUpdated }: LeadTableProps) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(leads.length / PAGE_SIZE));
  // Clamp in case the list shrank (e.g. a status change removed a filtered row)
  const currentPage = Math.min(page, totalPages);
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageLeads = leads.slice(start, start + PAGE_SIZE);

  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full data-table">
          <thead>
            <tr>
              <th className="text-left">Applicant</th>
              <th className="text-left">App No.</th>
              <th className="text-left">Loan Type</th>
              <th className="text-left">Bank</th>
              <th className="text-left">Corporate</th>
              <th className="text-right">Amount</th>
              <th className="text-left">Status</th>
              <th className="text-left">Assigned To</th>
              <th className="text-left">Date</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {pageLeads.map((lead, i) => (
              <motion.tr
                key={lead.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: i * 0.03 }}
                className="cursor-pointer"
              >
                <td>
                  <div>
                    <p className="font-medium text-[#111827]">{lead.applicant_name}</p>
                    <p className="text-xs text-[#9CA3AF]">{lead.id}</p>
                  </div>
                </td>
                <td className="text-[#4B5563] font-mono text-xs">{lead.application_number}</td>
                <td className="text-[#374151]">{lead.loan_type}</td>
                <td className="text-[#374151]">{lead.bank || "—"}</td>
                <td className="text-[#374151]">{lead.corporate || "—"}</td>
                <td className="text-right font-semibold text-[#111827]">{formatCurrency(lead.loan_amount)}</td>
                <td>
                  <StatusSelect leadId={lead.id} currentStatus={lead.status} onLeadUpdated={onLeadUpdated} />
                </td>
                <td className="text-[#374151]">{lead.assigned_user || "—"}</td>
                <td className="text-[#9CA3AF] text-xs">
                  {lead.created_at ? new Date(lead.created_at).toLocaleDateString("en-IN") : "—"}
                </td>
                <td>
                  <div className="flex items-center gap-1">
                    <Link href={`/leads/${lead.id}`}>
                      <button className="p-1.5 hover:bg-[#EFF6FF] rounded-md transition-colors">
                        <Eye size={15} className="text-[#2563EB]" />
                      </button>
                    </Link>
                  </div>
                </td>
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>

      {leads.length === 0 && (
        <div className="py-12 text-center text-[#9CA3AF]">
          <p className="text-sm">No leads found</p>
        </div>
      )}

      {/* Pagination */}
      <div className="px-4 py-3 border-t border-[#F3F4F6] flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          {leads.length === 0
            ? "Showing 0 results"
            : `Showing ${start + 1}–${start + pageLeads.length} of ${leads.length} results`}
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPage(currentPage - 1)}
            disabled={currentPage === 1}
            aria-label="Previous page"
            className="w-7 h-7 flex items-center justify-center rounded-md text-[#6B7280] hover:bg-[#F3F4F6] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronLeft size={14} />
          </button>
          {getPageItems(currentPage, totalPages).map((p, i) =>
            p === "…" ? (
              <span key={`gap-${i}`} className="px-1 text-xs text-[#9CA3AF]">…</span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => setPage(p)}
                aria-current={p === currentPage ? "page" : undefined}
                className={`min-w-7 h-7 px-1 rounded-md text-xs font-medium transition-colors ${p === currentPage ? "bg-[#2563EB] text-white" : "text-[#6B7280] hover:bg-[#F3F4F6]"
                  }`}
              >
                {p}
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => setPage(currentPage + 1)}
            disabled={currentPage === totalPages}
            aria-label="Next page"
            className="w-7 h-7 flex items-center justify-center rounded-md text-[#6B7280] hover:bg-[#F3F4F6] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
