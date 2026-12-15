"use client";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Search, Loader2 } from "lucide-react";
import { AppLayout } from "@/components/layout/AppLayout";
import { PageHeader } from "@/components/ui/PageHeader";

const modules: { label: string; value: string }[] = [
  { label: "All", value: "All" },
  { label: "Leads", value: "Lead" },
  { label: "Ad Leads", value: "AdLead" },
  { label: "Banks", value: "Bank" },
  { label: "Partners", value: "ChannelPartner" },
  { label: "Corporates", value: "Corporate" },
  { label: "Commission", value: "Commission" },
  { label: "Loan Types", value: "LoanType" },
];

const moduleLabel: Record<string, string> = {
  Lead: "Leads",
  AdLead: "Ad Leads",
  Bank: "Banks",
  ChannelPartner: "Partners",
  Corporate: "Corporates",
  Commission: "Commission",
  CommissionPayment: "Commission",
  LoanType: "Loan Types",
};

interface Log {
  _id: string;
  entityType: string;
  action: string;
  details: string;
  performedBy: string;
  createdAt: string;
}

const PAGE_SIZE = 50;

export default function ActivityPage() {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [module, setModule] = useState("All");
  const [page, setPage] = useState(1);
  const [logs, setLogs] = useState<Log[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE), entityType: module });
    if (debounced) params.set("q", debounced);
    fetch(`/api/activity?${params}`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || "Failed to load activity logs");
        if (!cancelled) { setLogs(body.data); setTotal(body.total); setError(null); }
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [debounced, module, page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AppLayout title="Activity Logs">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
        <PageHeader title="Activity Logs" subtitle="Full audit trail of all user actions" />

        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#9CA3AF]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, action..."
              className="pl-9 pr-4 py-2 bg-white border border-[#D1D5DB] rounded-lg text-sm focus:outline-none focus:border-[#3B82F6] transition-all min-w-[220px]"
            />
          </div>
          <div className="flex gap-1 flex-wrap">
            {modules.map((m) => (
              <button
                key={m.value}
                onClick={() => { setModule(m.value); setPage(1); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  module === m.value ? "bg-[#2563EB] text-white" : "bg-white border border-[#D1D5DB] text-[#374151] hover:bg-[#F9FAFB]"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="card overflow-hidden">
          <table className="w-full data-table">
            <thead>
              <tr>
                <th className="text-left">User</th>
                <th className="text-left">Module</th>
                <th className="text-left">Action</th>
                <th className="text-left">Details</th>
                <th className="text-left">Time</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log._id}>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full gradient-blue flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
                        {log.performedBy.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}
                      </div>
                      <span className="font-medium text-[#111827]">{log.performedBy}</span>
                    </div>
                  </td>
                  <td>
                    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-[#EFF6FF] text-[#2563EB]">
                      {moduleLabel[log.entityType] ?? log.entityType}
                    </span>
                  </td>
                  <td className="text-[#374151] text-sm whitespace-nowrap">{log.action}</td>
                  <td className="text-[#6B7280] text-sm max-w-md truncate" title={log.details}>{log.details}</td>
                  <td className="text-[#9CA3AF] text-xs whitespace-nowrap">{new Date(log.createdAt).toLocaleString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && (
            <div className="py-12 flex justify-center text-[#9CA3AF]"><Loader2 className="w-5 h-5 animate-spin" /></div>
          )}
          {!loading && error && <div className="py-12 text-center text-red-500 text-sm">{error}</div>}
          {!loading && !error && logs.length === 0 && (
            <div className="py-12 text-center text-[#9CA3AF] text-sm">No activity logs found</div>
          )}
        </div>

        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between mt-4 text-sm text-[#6B7280]">
            <span>{total} entries · Page {page} of {totalPages}</span>
            <div className="flex gap-2">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 border border-[#D1D5DB] rounded-lg bg-white disabled:opacity-50">Previous</button>
              <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 border border-[#D1D5DB] rounded-lg bg-white disabled:opacity-50">Next</button>
            </div>
          </div>
        )}
      </motion.div>
    </AppLayout>
  );
}
