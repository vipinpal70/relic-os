"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Lock, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { formatCurrency } from "@/lib/utils";

type PartyKey = "bank" | "partner";

interface PartyInfo {
  name: string;
  override: { rate: number; reason: string; setBy: string; setAt: string } | null;
  tableRate: number;
  tableType: "Fixed" | "Percentage";
  effectiveRate: number;
  expectedCommission: number;
  paidCommission: number;
  locked: boolean;
  lockedReason: string | null;
}

const LABEL: Record<PartyKey, string> = { bank: "Bank", partner: "Channel Partner" };

/** Admin / Super Admin only. Sets a custom commission % for one lead, per party. */
export function CommissionOverridePanel({ leadId, onChanged }: { leadId: string; onChanged?: () => void }) {
  const [data, setData] = useState<{ bank: PartyInfo | null; partner: PartyInfo | null } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/leads/${leadId}/commission-override`);
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [leadId]);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    await load();
    onChanged?.();
  };

  return (
    <div className="lg:col-span-2 card p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm">
      <h3 className="text-sm font-bold text-[#111827] mb-1 flex items-center gap-2">
        <span className="w-1.5 h-4.5 rounded-full bg-amber-500 inline-block"></span>
        Commission Rate
      </h3>
      <p className="text-xs text-[#6B7280] mb-4">
        Override the rate for this lead only. Other leads keep using the bank / partner rate table.
      </p>

      {loading ? (
        <Loader2 size={16} className="animate-spin text-[#6B7280]" />
      ) : !data || (!data.bank && !data.partner) ? (
        <p className="text-xs text-[#6B7280]">No bank or partner on this lead.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(["bank", "partner"] as PartyKey[]).map((party) =>
            data[party] ? (
              <PartyRow key={party} leadId={leadId} party={party} info={data[party]!} onDone={refresh} />
            ) : null
          )}
        </div>
      )}
    </div>
  );
}

function PartyRow({
  leadId, party, info, onDone,
}: { leadId: string; party: PartyKey; info: PartyInfo; onDone: () => void }) {
  const [rate, setRate] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (value: number | null) => {
    if (reason.trim().length < 3) {
      toast.error("Please enter a reason");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/leads/${leadId}/commission-override`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ party, rate: value, reason: reason.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Failed to update commission rate");
        return;
      }
      toast.success(value === null ? "Reverted to table rate" : "Custom rate saved");
      setRate("");
      setReason("");
      onDone();
    } catch {
      toast.error("Failed to update commission rate");
    } finally {
      setSaving(false);
    }
  };

  const parsed = rate.trim() === "" ? NaN : Number(rate);
  const valid = Number.isFinite(parsed) && parsed >= 0 && parsed <= 100;

  return (
    <div className="border border-[#E5E7EB] rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-[#111827]">{LABEL[party]}{info.name ? ` — ${info.name}` : ""}</span>
        {info.override && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">Custom</span>
        )}
      </div>

      <div className="text-xs text-[#4B5563] space-y-1">
        <div className="flex justify-between">
          <span>Table rate</span>
          <span className="font-semibold">{info.tableType === "Fixed" ? formatCurrency(info.tableRate) : `${info.tableRate}%`}</span>
        </div>
        <div className="flex justify-between">
          <span>Applied rate</span>
          <span className="font-bold text-[#111827]">{info.effectiveRate}%</span>
        </div>
        <div className="flex justify-between">
          <span>Expected / Paid</span>
          <span className="font-semibold">{formatCurrency(info.expectedCommission)} / {formatCurrency(info.paidCommission)}</span>
        </div>
        {info.override && (
          <p className="text-[11px] text-[#6B7280] pt-1">
            Set by {info.override.setBy}: “{info.override.reason}”
          </p>
        )}
      </div>

      {info.locked ? (
        <p className="text-[11px] text-[#6B7280] flex items-start gap-1.5">
          <Lock size={12} className="mt-0.5 shrink-0" /> {info.lockedReason}
        </p>
      ) : (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input
              type="number" min={0} max={100} step="0.01" inputMode="decimal"
              value={rate} onChange={(e) => setRate(e.target.value)}
              placeholder="Custom %"
              className="w-28 px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white text-[#111827]"
            />
            <input
              type="text" maxLength={500}
              value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="Reason (required)"
              className="flex-1 px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white text-[#111827]"
            />
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => submit(parsed)}
              disabled={saving || !valid}
              className="px-3 py-1.5 bg-[#2563EB] text-white rounded-lg text-xs font-bold disabled:opacity-50"
            >
              {saving ? "Saving…" : "Set custom rate"}
            </button>
            {info.override && (
              <button
                onClick={() => submit(null)}
                disabled={saving}
                className="px-3 py-1.5 border border-[#E5E7EB] rounded-lg text-xs font-bold text-[#4B5563] flex items-center gap-1 disabled:opacity-50"
              >
                <RotateCcw size={12} /> Reset to table rate
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
