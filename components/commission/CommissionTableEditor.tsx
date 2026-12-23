"use client";

import { useState } from "react";
import { Edit3, Loader2, Plus, Save, Trash2, X, AlertCircle, CheckCircle2 } from "lucide-react";
import { useLoanTypes } from "@/lib/hooks/useLoanTypes";
import { formatCurrency, formatDate, todayYMD } from "@/lib/utils";

/**
 * Commission rate table shared by Banks, Channel Partners and Corporates.
 *
 * Read-only until the user clicks Edit (or Add Rule). In edit mode rows can be
 * changed, added and deleted; nothing is saved until Save. Cancel discards the
 * draft. Two rows may not use the same loan type (also enforced by the API).
 */

export interface CommissionRule {
  loanType: string;
  commissionValue: number;
  commissionType: "Fixed" | "Percentage";
  effectiveFrom: string;
  effectiveTo?: string;
  minAmount?: number;
  maxAmount?: number;
}

interface DraftRule {
  loanType: string;
  commissionValue: string; // string while editing, so the box can be empty
  commissionType: "Fixed" | "Percentage";
  effectiveFrom: string;
  effectiveTo: string;
  minAmount: string;
  maxAmount: string;
}

const DEFAULT_MAX = 999999999;

const ymd = (v?: string) => (v ? v.split("T")[0] : "");

function toDraft(r: CommissionRule): DraftRule {
  return {
    loanType: r.loanType || "",
    commissionValue: String(r.commissionValue ?? 0),
    commissionType: r.commissionType || "Percentage",
    effectiveFrom: ymd(r.effectiveFrom),
    effectiveTo: ymd(r.effectiveTo),
    minAmount: String(r.minAmount ?? 0),
    maxAmount: String(r.maxAmount ?? DEFAULT_MAX),
  };
}

function emptyDraft(): DraftRule {
  return {
    loanType: "",
    commissionValue: "0", // users set their own rate
    commissionType: "Percentage",
    effectiveFrom: todayYMD(),
    effectiveTo: "",
    minAmount: "0",
    maxAmount: String(DEFAULT_MAX),
  };
}

type RowErrors = Partial<Record<keyof DraftRule, string>>;

function validate(rows: DraftRule[]): { rowErrors: RowErrors[]; ok: boolean } {
  const counts = new Map<string, number>();
  rows.forEach((r) => {
    const key = r.loanType.trim().toLowerCase();
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  });

  const rowErrors = rows.map((r) => {
    const e: RowErrors = {};
    const key = r.loanType.trim().toLowerCase();
    if (!key) e.loanType = "Required";
    else if ((counts.get(key) || 0) > 1) e.loanType = "Already used in another row";

    const value = Number(r.commissionValue);
    if (r.commissionValue.trim() === "" || !Number.isFinite(value) || value < 0) e.commissionValue = "Must be 0 or more";
    else if (r.commissionType === "Percentage" && value > 100) e.commissionValue = "Max 100%";

    if (!r.effectiveFrom) e.effectiveFrom = "Required";
    if (r.effectiveTo && r.effectiveFrom && r.effectiveTo < r.effectiveFrom) e.effectiveTo = "Before start";

    const min = Number(r.minAmount || 0);
    const max = Number(r.maxAmount || DEFAULT_MAX);
    if (!Number.isFinite(min) || min < 0) e.minAmount = "Invalid";
    if (!Number.isFinite(max) || max < 0) e.maxAmount = "Invalid";
    else if (max < min) e.maxAmount = "Below min";
    return e;
  });

  return { rowErrors, ok: rowErrors.every((e) => Object.keys(e).length === 0) };
}

function fromDraft(r: DraftRule): CommissionRule {
  return {
    loanType: r.loanType.trim(),
    commissionValue: Number(r.commissionValue),
    commissionType: r.commissionType,
    effectiveFrom: r.effectiveFrom,
    effectiveTo: r.effectiveTo || undefined,
    minAmount: Number(r.minAmount || 0),
    maxAmount: Number(r.maxAmount || DEFAULT_MAX),
  };
}

const cell = "px-2 py-1.5 border rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 w-full";
const errCls = (has?: string) => (has ? "border-red-400" : "border-[#E5E7EB]");

export function CommissionTableEditor({
  rules,
  onSave,
  title = "Commission Table",
  description,
  canEdit = true,
}: {
  rules: CommissionRule[] | undefined;
  onSave: (rules: CommissionRule[]) => Promise<unknown>;
  title?: string;
  description?: string;
  canEdit?: boolean;
}) {
  const { loanTypes } = useLoanTypes("Active");
  const saved = rules || [];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DraftRule[]>(() => saved.map(toDraft));
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // The draft is only used in edit mode; view mode always renders `saved`,
  // so it shows what is actually stored.

  const { rowErrors, ok } = validate(draft);

  const startEdit = (addRow = false) => {
    setError("");
    setSuccess("");
    setShowErrors(false);
    const base = saved.map(toDraft);
    setDraft(addRow ? [...base, emptyDraft()] : base);
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
    setShowErrors(false);
    setError("");
    setDraft(saved.map(toDraft));
  };

  const change = (i: number, field: keyof DraftRule, value: string) => {
    setDraft((rows) => rows.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));
  };

  const save = async () => {
    setShowErrors(true);
    setError("");
    if (!ok) {
      setError("Fix the highlighted fields before saving.");
      return;
    }
    setSaving(true);
    try {
      await onSave(draft.map(fromDraft));
      setEditing(false);
      setShowErrors(false);
      setSuccess("Commission table saved. Affected cases are being recalculated.");
    } catch (err: any) {
      setError(err?.message || "Failed to save the commission table.");
    } finally {
      setSaving(false);
    }
  };

  // Loan types to offer in a row: active ones, plus the row's current value
  // (e.g. a type that was deactivated after the rule was created)
  const optionsFor = (current: string) => {
    const names = loanTypes.map((t) => t.name);
    return current && !names.includes(current) ? [current, ...names] : names;
  };

  return (
    <div className="card p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-[#111827] text-base">{title}</h3>
          {description && <p className="text-sm text-[#6B7280] mt-0.5">{description}</p>}
        </div>
        {canEdit && (
          <div className="flex items-center gap-2 shrink-0">
            {editing ? (
              <>
                <button
                  type="button"
                  onClick={cancel}
                  disabled={saving}
                  className="px-3.5 py-2 border border-[#E5E7EB] rounded-xl text-sm font-semibold text-[#4B5563] hover:bg-[#F9FAFB] flex items-center gap-1.5"
                >
                  <X size={15} />
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={save}
                  disabled={saving}
                  className="px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl flex items-center gap-1.5 shadow-sm disabled:opacity-60"
                >
                  {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                  Save
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => startEdit(true)}
                  className="px-3.5 py-2 border border-[#E5E7EB] rounded-xl text-sm font-semibold text-[#2563EB] hover:bg-[#EFF6FF] flex items-center gap-1.5"
                >
                  <Plus size={15} />
                  Add Rule
                </button>
                {saved.length > 0 && (
                  <button
                    type="button"
                    onClick={() => startEdit(false)}
                    className="px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl flex items-center gap-1.5 shadow-sm"
                  >
                    <Edit3 size={15} />
                    Edit
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl flex items-center gap-2">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}
      {success && !editing && (
        <div className="p-3 bg-green-50 border border-green-200 text-green-700 text-xs font-semibold rounded-xl flex items-center gap-2">
          <CheckCircle2 size={16} />
          <span>{success}</span>
        </div>
      )}

      <div className="overflow-x-auto border border-[#F3F4F6] rounded-xl">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F9FAFB] text-xs text-[#6B7280]">
            <tr>
              <th className="py-2.5 px-3 font-semibold min-w-[160px]">Loan Type</th>
              <th className="py-2.5 px-3 font-semibold min-w-[130px]">Type</th>
              <th className="py-2.5 px-3 font-semibold min-w-[110px]">Rate / Amount</th>
              <th className="py-2.5 px-3 font-semibold min-w-[140px]">Effective From</th>
              <th className="py-2.5 px-3 font-semibold min-w-[140px]">Effective To</th>
              <th className="py-2.5 px-3 font-semibold min-w-[120px]">Min Loan</th>
              <th className="py-2.5 px-3 font-semibold min-w-[120px]">Max Loan</th>
              {editing && <th className="py-2.5 px-3 w-10" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F3F4F6]">
            {!editing &&
              saved.map((r, i) => (
                <tr key={i} className="text-[#374151]">
                  <td className="py-2.5 px-3 font-semibold text-[#111827]">{r.loanType}</td>
                  <td className="py-2.5 px-3">{r.commissionType}</td>
                  <td className="py-2.5 px-3 font-bold text-[#2563EB]">
                    {r.commissionType === "Percentage" ? `${r.commissionValue}%` : formatCurrency(r.commissionValue)}
                  </td>
                  <td className="py-2.5 px-3">{r.effectiveFrom ? formatDate(ymd(r.effectiveFrom)) : "—"}</td>
                  <td className="py-2.5 px-3">{r.effectiveTo ? formatDate(ymd(r.effectiveTo)) : "Ongoing"}</td>
                  <td className="py-2.5 px-3">{formatCurrency(r.minAmount ?? 0)}</td>
                  <td className="py-2.5 px-3">
                    {(r.maxAmount ?? DEFAULT_MAX) >= DEFAULT_MAX ? "No limit" : formatCurrency(r.maxAmount ?? 0)}
                  </td>
                </tr>
              ))}

            {editing &&
              draft.map((r, i) => {
                const e = showErrors ? rowErrors[i] : {};
                return (
                  <tr key={i} className="align-top">
                    <td className="py-2 px-2">
                      <select
                        value={r.loanType}
                        onChange={(ev) => change(i, "loanType", ev.target.value)}
                        className={`${cell} ${errCls(e.loanType)}`}
                      >
                        <option value="">Select…</option>
                        {optionsFor(r.loanType).map((name) => (
                          <option key={name} value={name}>{name}</option>
                        ))}
                      </select>
                      {e.loanType && <p className="text-[0.625rem] text-red-500 mt-0.5">{e.loanType}</p>}
                    </td>
                    <td className="py-2 px-2">
                      <select
                        value={r.commissionType}
                        onChange={(ev) => change(i, "commissionType", ev.target.value)}
                        className={`${cell} border-[#E5E7EB]`}
                      >
                        <option value="Percentage">Percentage (%)</option>
                        <option value="Fixed">Fixed (₹)</option>
                      </select>
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={r.commissionValue}
                        onChange={(ev) => change(i, "commissionValue", ev.target.value)}
                        className={`${cell} ${errCls(e.commissionValue)}`}
                      />
                      {e.commissionValue && <p className="text-[0.625rem] text-red-500 mt-0.5">{e.commissionValue}</p>}
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="date"
                        value={r.effectiveFrom}
                        onChange={(ev) => change(i, "effectiveFrom", ev.target.value)}
                        className={`${cell} ${errCls(e.effectiveFrom)}`}
                      />
                      {e.effectiveFrom && <p className="text-[0.625rem] text-red-500 mt-0.5">{e.effectiveFrom}</p>}
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="date"
                        value={r.effectiveTo}
                        onChange={(ev) => change(i, "effectiveTo", ev.target.value)}
                        className={`${cell} ${errCls(e.effectiveTo)}`}
                      />
                      {e.effectiveTo && <p className="text-[0.625rem] text-red-500 mt-0.5">{e.effectiveTo}</p>}
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min={0}
                        value={r.minAmount}
                        onChange={(ev) => change(i, "minAmount", ev.target.value)}
                        className={`${cell} ${errCls(e.minAmount)}`}
                      />
                      {e.minAmount && <p className="text-[0.625rem] text-red-500 mt-0.5">{e.minAmount}</p>}
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min={0}
                        value={r.maxAmount}
                        onChange={(ev) => change(i, "maxAmount", ev.target.value)}
                        className={`${cell} ${errCls(e.maxAmount)}`}
                      />
                      {e.maxAmount && <p className="text-[0.625rem] text-red-500 mt-0.5">{e.maxAmount}</p>}
                    </td>
                    <td className="py-2 px-2">
                      <button
                        type="button"
                        onClick={() => setDraft((rows) => rows.filter((_, idx) => idx !== i))}
                        className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-red-600 hover:bg-red-50"
                        aria-label={`Delete rule ${i + 1}`}
                        title="Delete rule"
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}

            {((editing && draft.length === 0) || (!editing && saved.length === 0)) && (
              <tr>
                <td colSpan={editing ? 8 : 7} className="py-8 text-center text-sm text-[#9CA3AF]">
                  {editing
                    ? "All rules removed. Save to clear the table (0% commission), or add a rule."
                    : "No commission rules yet. 0% commission applies until you add a rule."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <button
          type="button"
          onClick={() => setDraft((rows) => [...rows, emptyDraft()])}
          className="flex items-center gap-1.5 text-[#2563EB] hover:text-[#1D4ED8] text-sm font-semibold"
        >
          <Plus size={15} />
          Add another rule
        </button>
      )}
    </div>
  );
}
