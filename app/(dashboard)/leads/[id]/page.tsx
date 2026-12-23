"use client";

import { use, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft, Phone, Mail, FileText, Upload,
  CheckCircle, Loader2, Edit3, CheckCircle2, AlertCircle,
  Plus, MessageSquare, Activity, FileCheck, Download,
  Trash, X
} from "lucide-react";
import Link from "next/link";
import { AppLayout } from "@/components/layout/AppLayout";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatCurrency, formatDate, formatDateTime, toDateTimeLocal, toYMD } from "@/lib/utils";
import { toast } from "sonner";
import { useLoanTypes } from "@/lib/hooks/useLoanTypes";
import { useSession } from "@/components/providers/SessionProvider";
import { CommissionOverridePanel } from "@/components/leads/CommissionOverridePanel";

const tabs = ["Overview", "Documents", "Timeline"];

const LEAD_STATUS_OPTIONS = [
  "Underwriting",
  "Sanctioned",
  "Reject",
  "PDD",
  "Not Interested",
  "Disbursed",
  "Not Contactable",
];

export default function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { user } = useSession();
  const canOverrideCommission = user?.role === "Super Admin" || user?.role === "Admin";

  // States
  const [activeTab, setActiveTab] = useState("Overview");
  const { loanTypes: activeLoanTypes } = useLoanTypes("Active");
  const [lead, setLead] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Sub-resource states
  const [activities, setActivities] = useState<any[]>([]);
  const [documents, setDocuments] = useState<any[]>([]);

  // Modal control states
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isStatusOpen, setIsStatusOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [documentToDelete, setDocumentToDelete] = useState<any | null>(null);
  const [deletingDoc, setDeletingDoc] = useState(false);

  // Form edit states — keys mirror the API schema (LeadValidationSchema)
  const [editForm, setEditForm] = useState({
    applicantName: "",
    email: "",
    phone: "",
    loanAmount: 0,
    loanType: "Home Loan",
    bankId: "",
    channelPartnerId: "",
    corporateId: "",
    assignedUserId: "",
    remarks: "",
  });
  const [editError, setEditError] = useState("");

  // Only admins may change a lead's creation date (enforced by the API too)
  const canEditCreatedAt = ["super admin", "admin"].includes((user?.role || "").toLowerCase());
  const [createdAtInput, setCreatedAtInput] = useState("");

  // Sanction (date + time) and disbursed (date) inputs in the edit modal.
  // Only sent when changed, so untouched legacy values are left alone.
  // Disbursed amount is kept as a string so the box can be empty while typing.
  const emptyDisbursement = { sanctionedDate: "", disbursedDate: "", disbursedAmount: "" };
  const [datesForm, setDatesForm] = useState(emptyDisbursement);
  const [datesOriginal, setDatesOriginal] = useState(emptyDisbursement);

  // Custom commission rate fields in the edit modal (Admin / Super Admin only).
  // Stored as strings so an empty box means "no custom rate".
  type RateInfo = { rate: number | null; locked: boolean; lockedReason: string | null };
  const [rateOriginal, setRateOriginal] = useState<{ bank: RateInfo | null; partner: RateInfo | null }>({ bank: null, partner: null });
  const [rateForm, setRateForm] = useState({ bank: "", partner: "", reason: "" });
  const [overrideKey, setOverrideKey] = useState(0);

  const [statusForm, setStatusForm] = useState({
    status: "Underwriting",
    remarks: "",
  });

  const [uploadForm, setUploadForm] = useState({
    name: "",
    folder: "KYC" as "KYC" | "Bank Documents" | "Financial Documents" | "Property Documents" | "Other",
  });

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  // Dropdown option lists for the edit form (ids + display labels)
  const [existingBanks, setExistingBanks] = useState<{ _id: string; label: string }[]>([]);
  const [existingPartners, setExistingPartners] = useState<{ _id: string; label: string }[]>([]);
  const [existingCorporates, setExistingCorporates] = useState<{ _id: string; label: string }[]>([]);
  const [teamMembers, setTeamMembers] = useState<{ _id: string; label: string }[]>([]);

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setSelectedFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setSelectedFile(e.target.files[0]);
    }
  };

  const [commentInput, setCommentInput] = useState("");
  const [saving, setSaving] = useState(false);

  // Data loading triggers
  const fetchLead = async () => {
    try {
      const res = await fetch(`/api/leads/${id}`);
      if (!res.ok) throw new Error("Lead could not be found.");
      const data = await res.json();
      setLead(data);
      setEditForm({
        applicantName: data.applicant_name,
        email: data.email,
        phone: data.phone,
        loanAmount: data.loan_amount,
        loanType: data.loan_type,
        bankId: data.bank_id || "",
        channelPartnerId: data.channel_partner_id || "",
        corporateId: data.corporate_id || "",
        assignedUserId: data.assigned_user_id || "",
        remarks: data.remarks || "",
      });
      setCreatedAtInput(data.created_at ? toYMD(new Date(data.created_at)) : "");
      const dates = {
        sanctionedDate: toDateTimeLocal(data.sanctioned_date),
        disbursedDate: data.disbursed_date || "",
        disbursedAmount: data.disbursed_amount ? String(data.disbursed_amount) : "",
      };
      setDatesForm(dates);
      setDatesOriginal(dates);
      setStatusForm({
        status: data.status,
        remarks: "",
      });
    } catch (err: any) {
      setError(err.message || "Failed to load lead.");
    }
  };

  const fetchActivities = async () => {
    try {
      const res = await fetch(`/api/leads/${id}/activities`);
      if (res.ok) {
        const data = await res.json();
        setActivities(data);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchDocuments = async () => {
    try {
      const res = await fetch(`/api/leads/${id}/documents`);
      if (res.ok) {
        const data = await res.json();
        setDocuments(data);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchCommissionsData = async () => {
    try {
      const banksRes = await fetch("/api/banks?limit=100");
      if (banksRes.ok) {
        const banksData = await banksRes.json();
        if (banksData && banksData.data) {
          const list = banksData.data.map((b: any) => ({ _id: b._id, label: `${b.bankName} — ${b.branch}` }));
          setExistingBanks(list);
        }
      }

      const cpRes = await fetch("/api/channel-partners?limit=100");
      if (cpRes.ok) {
        const cpData = await cpRes.json();
        if (cpData && cpData.data) {
          const list = cpData.data.map((p: any) => ({ _id: p._id, label: p.companyName || p.name }));
          setExistingPartners(list);
        }
      }

      const corpRes = await fetch("/api/corporates?limit=100");
      if (corpRes.ok) {
        const corpData = await corpRes.json();
        if (corpData && corpData.data) {
          const list = corpData.data.map((c: any) => ({ _id: c._id, label: c.corporateName }));
          setExistingCorporates(list);
        }
      }

      const teamRes = await fetch("/api/team");
      if (teamRes.ok) {
        const users = await teamRes.json();
        if (Array.isArray(users)) {
          setTeamMembers(users.map((u: any) => ({ _id: u._id, label: `${u.name} (${u.role})` })));
        }
      }
    } catch (err) {
      console.error("Failed to load drop-down suggestion lists:", err);
    }
  };

  const fetchAllData = async () => {
    setLoading(true);
    await fetchLead();
    await fetchActivities();
    await fetchDocuments();
    await fetchCommissionsData();
    setLoading(false);
  };

  useEffect(() => {
    fetchAllData();
  }, [id]);

  // Actions
  const openEditModal = async () => {
    setEditForm({
      applicantName: lead.applicant_name,
      email: lead.email,
      phone: lead.phone,
      loanAmount: lead.loan_amount,
      loanType: lead.loan_type,
      bankId: lead.bank_id || "",
      channelPartnerId: lead.channel_partner_id || "",
      corporateId: lead.corporate_id || "",
      assignedUserId: lead.assigned_user_id || "",
      remarks: lead.remarks || "",
    });
    setCreatedAtInput(lead.created_at ? toYMD(new Date(lead.created_at)) : "");
    const dates = {
      sanctionedDate: toDateTimeLocal(lead.sanctioned_date),
      disbursedDate: lead.disbursed_date || "",
      disbursedAmount: lead.disbursed_amount ? String(lead.disbursed_amount) : "",
    };
    setDatesForm(dates);
    setDatesOriginal(dates);
    setEditError("");
    setRateForm({ bank: "", partner: "", reason: "" });
    setRateOriginal({ bank: null, partner: null });
    setIsEditOpen(true);
    if (canOverrideCommission) {
      try {
        const res = await fetch(`/api/leads/${id}/commission-override`);
        if (res.ok) {
          const d = await res.json();
          const pick = (p: any): RateInfo | null =>
            p ? { rate: p.override ? p.override.rate : null, locked: p.locked, lockedReason: p.lockedReason } : null;
          const orig = { bank: pick(d.bank), partner: pick(d.partner) };
          setRateOriginal(orig);
          setRateForm({
            bank: orig.bank?.rate != null ? String(orig.bank.rate) : "",
            partner: orig.partner?.rate != null ? String(orig.partner.rate) : "",
            reason: "",
          });
        }
      } catch (err) {
        console.error(err);
      }
    }
  };

  // Which custom-rate boxes did the user actually change? (null = cleared)
  const changedRates = (): { party: "bank" | "partner"; rate: number | null }[] => {
    if (!canOverrideCommission) return [];
    const out: { party: "bank" | "partner"; rate: number | null }[] = [];
    for (const party of ["bank", "partner"] as const) {
      const orig = rateOriginal[party];
      if (!orig || orig.locked) continue;
      if (party === "partner" && !editForm.channelPartnerId) continue;
      const raw = rateForm[party].trim();
      const next = raw === "" ? null : Number(raw);
      if (next !== orig.rate) out.push({ party, rate: next });
    }
    return out;
  };

  // Sends createdAt only when an admin actually changed the date; the original
  // time of day is kept so ordering within the day stays the same.
  const buildEditPayload = () => {
    const payload: typeof editForm & {
      createdAt?: string;
      sanctionedDate?: string;
      disbursedDate?: string;
      disbursedAmount?: number;
    } = { ...editForm };
    // Empty box = 0 (no disbursement recorded yet)
    if (datesForm.disbursedAmount.trim() !== datesOriginal.disbursedAmount.trim()) {
      payload.disbursedAmount = datesForm.disbursedAmount.trim() === "" ? 0 : Number(datesForm.disbursedAmount);
    }
    // "" clears a date; a datetime-local value is local time, sent as ISO
    if (datesForm.sanctionedDate !== datesOriginal.sanctionedDate) {
      payload.sanctionedDate = datesForm.sanctionedDate ? new Date(datesForm.sanctionedDate).toISOString() : "";
    }
    if (datesForm.disbursedDate !== datesOriginal.disbursedDate) {
      payload.disbursedDate = datesForm.disbursedDate;
    }
    if (canEditCreatedAt && createdAtInput && lead?.created_at) {
      const original = new Date(lead.created_at);
      if (createdAtInput !== toYMD(original)) {
        const [y, m, d] = createdAtInput.split("-").map(Number);
        const updated = new Date(original);
        updated.setFullYear(y, m - 1, d);
        payload.createdAt = updated.toISOString();
      }
    }
    return payload;
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditError("");

    const disbursedAmountRaw = datesForm.disbursedAmount.trim();
    if (disbursedAmountRaw !== "") {
      const amount = Number(disbursedAmountRaw);
      if (!Number.isFinite(amount) || amount < 0) {
        setEditError("Disbursed amount must be 0 or more.");
        return;
      }
    }

    const rateChanges = changedRates();
    for (const c of rateChanges) {
      if (c.rate !== null && (!Number.isFinite(c.rate) || c.rate < 0 || c.rate > 100)) {
        setEditError("Custom commission rate must be between 0 and 100.");
        return;
      }
    }
    if (rateChanges.length > 0 && rateForm.reason.trim().length < 3) {
      setEditError("Please give a reason for changing the custom commission rate.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildEditPayload()),
      });
      if (res.ok) {
        // Lead saved; now apply custom rates (each guarded server-side).
        for (const c of rateChanges) {
          const r = await fetch(`/api/leads/${id}/commission-override`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ party: c.party, rate: c.rate, reason: rateForm.reason.trim() }),
          });
          if (!r.ok) {
            const body = await r.json().catch(() => ({} as any));
            toast.error(`Lead saved, but the ${c.party} custom rate was not changed: ${body.error || "failed"}`);
          }
        }
        setIsEditOpen(false);
        setOverrideKey((k) => k + 1);
        await fetchLead();
        await fetchActivities();
      } else {
        const data = await res.json().catch(() => ({} as any));
        if (data.details) {
          const messages = Object.entries(data.details)
            .filter(([key]) => key !== "_errors")
            .map(([, value]: [string, any]) => value?._errors?.[0])
            .filter(Boolean);
          setEditError(messages.join(" • ") || data.error || "Failed to update lead details.");
        } else {
          setEditError(data.error || "Failed to update lead details.");
        }
      }
    } catch (err) {
      console.error(err);
      setEditError("An unexpected error occurred. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleStatusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // Only the status: the audit note goes to the timeline, it must not
        // overwrite the lead's own remarks.
        body: JSON.stringify({ status: statusForm.status }),
      });
      if (res.ok) {
        if (statusForm.remarks.trim()) {
          await fetch(`/api/leads/${id}/activities`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: `Status Changed to ${statusForm.status}`,
              remarks: statusForm.remarks.trim(),
            }),
          }).catch(() => {});
        }
        setIsStatusOpen(false);
        toast.success(`Status updated to ${statusForm.status}.`);
        await fetchLead();
        await fetchActivities();
      } else {
        const data = await res.json().catch(() => ({} as any));
        toast.error(data.error || "Failed to update status.");
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      alert("Please select or drop a file to upload.");
      return;
    }
    setSaving(true);
    setUploadProgress(0);

    const formData = new FormData();
    formData.append("file", selectedFile);
    formData.append("folder", uploadForm.folder);

    try {
      const xhr = new XMLHttpRequest();

      const uploadPromise = new Promise<any>((resolve, reject) => {
        xhr.upload.addEventListener("progress", (event) => {
          if (event.lengthComputable) {
            const percent = Math.round((event.loaded * 100) / event.total);
            setUploadProgress(percent);
          }
        });

        xhr.addEventListener("load", () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              resolve(JSON.parse(xhr.responseText));
            } catch {
              resolve(xhr.responseText);
            }
          } else {
            try {
              const err = JSON.parse(xhr.responseText);
              reject(new Error(err.error || "Failed to upload document."));
            } catch {
              reject(new Error("Failed to upload document."));
            }
          }
        });

        xhr.addEventListener("error", () => reject(new Error("Network error during file upload.")));
        xhr.addEventListener("abort", () => reject(new Error("Upload aborted.")));

        xhr.open("POST", `/api/leads/${id}/documents`);
        xhr.send(formData);
      });

      await uploadPromise;

      setSelectedFile(null);
      setUploadForm({ name: "", folder: "KYC" as any });
      setIsUploadOpen(false);
      await fetchDocuments();
      await fetchActivities();
    } catch (err: any) {
      console.error(err);
      alert(err.message || "An error occurred during file upload.");
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentInput.trim()) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/leads/${id}/activities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "Remarks Added",
          remarks: commentInput,
        }),
      });
      if (res.ok) {
        setCommentInput("");
        await fetchActivities();
      } else {
        alert("Failed to publish timeline comment.");
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLead = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/leads/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        toast.success("Lead deleted successfully.");
        setIsDeleteOpen(false);
        router.push("/leads");
      } else {
        toast.error("Failed to delete lead.");
      }
    } catch {
      toast.error("An unexpected error occurred.");
    } finally {
      setSaving(false);
    }
  }

  const handleDeleteDocument = async () => {
    if (!documentToDelete) return;
    setDeletingDoc(true);
    try {
      const res = await fetch(`/api/leads/${id}/documents/${documentToDelete._id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        toast.success("Document deleted successfully.");
        setDocuments((prev) => prev.filter((d) => d._id !== documentToDelete._id));
        setDocumentToDelete(null);
        await fetchActivities();
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || "Failed to delete document.");
      }
    } catch {
      toast.error("An unexpected error occurred while deleting document.");
    } finally {
      setDeletingDoc(false);
    }
  };

  if (loading) {
    return (
      <AppLayout title="Lead Details">
        <div className="card p-12 flex flex-col items-center justify-center gap-4 text-center">
          <Loader2 className="w-8 h-8 text-[#2563EB] animate-spin" />
          <p className="text-sm text-[#474569] font-medium">Loading interactive details...</p>
        </div>
      </AppLayout>
    );
  }

  if (error || !lead) {
    return (
      <AppLayout title="Error">
        <div className="card p-8 flex flex-col items-center gap-4 text-center max-w-md mx-auto mt-12 border-red-100 bg-red-50/50">
          <AlertCircle className="w-8 h-8 text-red-500" />
          <p className="text-sm font-bold text-red-600">Error: {error || "Lead details not found."}</p>
          <Link href="/leads" className="px-4 py-2 bg-[#2563EB] text-white text-xs font-semibold rounded-lg hover:bg-blue-700">
            Back to Leads
          </Link>
        </div>
      </AppLayout>
    );
  }

  // Filter documents by folders
  const getDocsInFolder = (folderName: string) => {
    return documents.filter((d) => d.folder === folderName);
  };

  return (
    <AppLayout title={`Lead: ${lead.applicant_name}`}>
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
        {/* Back */}
        <Link href="/leads" className="inline-flex items-center gap-2 text-sm text-[#6B7280] hover:text-[#2563EB] mb-4 transition-colors">
          <ArrowLeft size={15} />
          Back to Leads
        </Link>

        {/* Header card */}
        <div className="card p-5 mb-4 flex flex-wrap items-start justify-between gap-4 bg-white shadow-sm border border-[#E5E7EB] rounded-xl">
          <div>
            <div className="flex items-center gap-3 mb-1.5">
              <h1 className="text-xl font-bold text-[#111827]">{lead.applicant_name}</h1>
              <StatusBadge status={lead.status} />
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm text-[#6B7280]">
              <span className="flex items-center gap-1.5 font-medium"><Phone size={13} />{lead.phone}</span>
              <span className="flex items-center gap-1.5 font-medium"><Mail size={13} />{lead.email}</span>
              <span className="font-mono text-xs bg-[#F3F4F6] text-[#4B5563] px-2.5 py-0.5 rounded-lg border border-[#E5E7EB]">
                {lead.application_number}
              </span>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={openEditModal}
              className="flex items-center gap-1.5 px-3.5 py-2 border border-[#D1D5DB] bg-white rounded-xl text-sm font-semibold text-[#374151] hover:bg-[#F9FAFB] active:scale-95 transition-all shadow-sm"
            >
              <Edit3 size={14} />
              Edit details
            </button>
            <button
              onClick={() => setIsStatusOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-[#2563EB] text-white rounded-xl text-sm font-bold hover:bg-[#1D4ED8] active:scale-95 transition-all shadow-sm"
            >
              <CheckCircle size={14} />
              Update Status
            </button>
            <button
              onClick={() => setIsDeleteOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-red-500 text-white rounded-xl text-sm font-bold hover:bg-red-600 active:scale-95 transition-all shadow-sm"
            >
              <Trash size={14} />
              Delete User
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex gap-1 mb-5 border-b border-[#E5E7EB]">
          {tabs.map((t) => (
            <button
              key={t}
              onClick={() => setActiveTab(t)}
              className={`px-5 py-3 text-sm font-bold transition-all border-b-2 -mb-px ${t === activeTab
                ? "border-[#2563EB] text-[#2563EB]"
                : "border-transparent text-[#6B7280] hover:text-[#374151]"
                }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Tab Content Rendering */}
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            {activeTab === "Overview" && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Applicant Details */}
                <div className="card p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm">
                  <h3 className="text-sm font-bold text-[#111827] mb-4 flex items-center gap-2">
                    <span className="w-1.5 h-4.5 rounded-full bg-blue-500 inline-block"></span>
                    Applicant Details
                  </h3>
                  <div className="space-y-3">
                    {[
                      { label: "Full Name", value: lead.applicant_name },
                      { label: "Email", value: lead.email },
                      { label: "Phone", value: lead.phone },
                      { label: "Lead Source", value: lead.lead_source },
                      { label: "Channel Partner", value: lead.channel_partner || "—" },
                      { label: "Corporate", value: lead.corporate || "—" },
                      { label: "Assigned RM", value: lead.assigned_user || "—" },
                      { label: "Created On", value: lead.created_at ? formatDate(lead.created_at) : "—" },
                      { label: "Created By", value: lead.created_by || "—" },
                    ].map(({ label, value }) => (
                      <div key={label} className="flex items-center justify-between py-2 border-b border-[#F3F4F6] last:border-0 text-sm">
                        <span className="text-xs font-semibold text-[#6B7280]">{label}</span>
                        <span className="font-bold text-[#111827]">{value}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Loan Details */}
                <div className="card p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm">
                  <h3 className="text-sm font-bold text-[#111827] mb-4 flex items-center gap-2">
                    <span className="w-1.5 h-4.5 rounded-full bg-emerald-500 inline-block"></span>
                    Loan Details
                  </h3>
                  <div className="space-y-3">
                    {[
                      { label: "Loan Type", value: lead.loan_type },
                      { label: "Bank", value: lead.bank || "—" },
                      { label: "Requested Amount", value: formatCurrency(lead.loan_amount) },
                      { label: "Disbursed Amount", value: lead.disbursed_amount ? formatCurrency(lead.disbursed_amount) : "—" },
                      { label: "Sanction Date", value: lead.sanctioned_date ? formatDateTime(lead.sanctioned_date) : "—" },
                      { label: "Disbursed Date", value: lead.disbursed_date ? formatDate(lead.disbursed_date) : "—" },
                    ].map(({ label, value }) => (
                      <div key={label} className="flex items-center justify-between py-2 border-b border-[#F3F4F6] last:border-0 text-sm">
                        <span className="text-xs font-semibold text-[#6B7280]">{label}</span>
                        <span className="font-bold text-[#111827]">{value}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {canOverrideCommission && (
                  <CommissionOverridePanel key={overrideKey} leadId={id} />
                )}

                {lead.remarks && (
                  <div className="lg:col-span-2 card p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm">
                    <h3 className="text-sm font-bold text-[#111827] mb-2 flex items-center gap-2">
                      <span className="w-1.5 h-4.5 rounded-full bg-indigo-500 inline-block"></span>
                      Remarks / Notes
                    </h3>
                    <p className="text-sm text-[#4B5563] leading-relaxed font-medium">{lead.remarks}</p>
                  </div>
                )}
              </div>
            )}

            {activeTab === "Documents" && (
              <div className="card p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm">
                <div className="flex items-center justify-between mb-5">
                  <div>
                    <h3 className="text-sm font-bold text-[#111827]">Categorized Documents</h3>
                    <p className="text-xs text-[#6B7280]">Files uploaded for lead verification</p>
                  </div>
                  <button
                    onClick={() => setIsUploadOpen(true)}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-[#2563EB] text-white rounded-xl text-xs font-bold hover:bg-[#1D4ED8] transition-colors shadow-sm"
                  >
                    <Plus size={13} />
                    Upload document
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
                  {["KYC", "Bank Documents", "Financial Documents", "Property Documents", "Other"].map((folderName) => {
                    const files = getDocsInFolder(folderName);
                    return (
                      <div key={folderName} className="border border-[#E5E7EB] rounded-2xl p-4 bg-[#F9FAFB]/50 hover:border-blue-300 hover:shadow-sm transition-all duration-200">
                        <div className="flex items-center gap-2 mb-3.5">
                          <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#2563EB] flex items-center justify-center border border-blue-100">
                            <FileText size={15} />
                          </div>
                          <span className="text-sm font-bold text-[#111827]">{folderName}</span>
                        </div>
                        {files.length > 0 ? (
                          <ul className="space-y-2.5">
                            {files.map((file) => (
                              <li key={file._id} className="flex items-start justify-between gap-2 text-xs text-[#374151] p-2 bg-white border border-[#E5E7EB] rounded-xl shadow-2xs group/item hover:border-gray-300 transition-colors">
                                <div className="flex gap-2 overflow-hidden flex-1 min-w-0">
                                  <CheckCircle2 size={13} className="text-emerald-500 mt-0.5 flex-shrink-0" />
                                  <div className="overflow-hidden min-w-0">
                                    <p className="font-semibold truncate text-[#111827]" title={file.name}>{file.name}</p>
                                    <p className="text-[0.625rem] text-[#9CA3AF] mt-0.5">By {file.uploadedBy} · {new Date(file.createdAt).toLocaleDateString("en-IN")}</p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 flex-shrink-0 ml-1">
                                  {file.url && (
                                    <a
                                      href={file.url}
                                      download={file.name}
                                      className="p-1.5 bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#6B7280] hover:text-[#111827] rounded-lg transition-colors flex items-center justify-center"
                                      title="Download document"
                                    >
                                      <Download size={12} />
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setDocumentToDelete(file)}
                                    className="p-1.5 bg-[#F3F4F6] hover:bg-red-50 text-[#6B7280] hover:text-red-600 rounded-lg transition-colors flex items-center justify-center"
                                    title="Delete document"
                                  >
                                    <Trash size={12} />
                                  </button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-xs text-[#9CA3AF] py-4 text-center font-medium">No files uploaded</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === "Timeline" && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {/* Timeline Tree */}
                <div className="lg:col-span-2 card p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm">
                  <h3 className="text-sm font-bold text-[#111827] mb-5 flex items-center gap-2">
                    <Activity size={15} className="text-blue-500" />
                    Timeline Audit Logs
                  </h3>

                  <div className="relative pl-6 space-y-5">
                    <div className="absolute left-[7px] top-2 bottom-2 w-0.5 bg-[#E5E7EB]" />
                    {activities.map((act) => (
                      <div key={act._id} className="relative">
                        <div className={`absolute -left-[23px] top-1.5 w-3 h-3 rounded-full border-2 border-white shadow-sm ${act.action === "Status Updated" ? "bg-emerald-500" :
                          act.action === "Document Uploaded" ? "bg-blue-500" :
                            act.action === "Commission Updated" ? "bg-purple-500" :
                              act.action === "Bank Updated" ? "bg-amber-500" :
                                act.action === "RM Assigned" ? "bg-teal-500" :
                                  act.action === "Loan Amount Updated" || act.action === "Loan Type Updated" ? "bg-orange-500" :
                                    act.action === "Remarks Added" ? "bg-rose-500" : "bg-slate-500"
                          }`} />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-[#111827]">{act.action}</span>
                            {act.new_value && (
                              <span className="text-[0.625rem] bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full font-bold border border-blue-100">
                                {act.new_value}
                              </span>
                            )}
                          </div>
                          {act.remarks && <p className="text-xs text-[#4B5563] font-medium mt-1">{act.remarks}</p>}
                          <div className="flex items-center gap-2 mt-1.5 text-[0.625rem] text-[#9CA3AF] font-semibold">
                            <span>Author: {act.user}</span>
                            <span>•</span>
                            <span>{new Date(act.created_at || act.createdAt).toLocaleString("en-IN")}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Add timeline comment */}
                <div className="card p-5 bg-white border border-[#E5E7EB] rounded-xl shadow-sm h-fit">
                  <h3 className="text-sm font-bold text-[#111827] mb-3 flex items-center gap-2">
                    <MessageSquare size={14} className="text-blue-500" />
                    Add remarks
                  </h3>
                  <form onSubmit={handleAddComment} className="space-y-3">
                    <textarea
                      value={commentInput}
                      onChange={(e) => setCommentInput(e.target.value)}
                      placeholder="Type a log comment or manual note..."
                      className="w-full min-h-[90px] px-3.5 py-2.5 border border-[#D1D5DB] rounded-xl text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all text-[#111827] bg-white placeholder-[#9CA3AF] font-medium"
                      required
                    />
                    <button
                      type="submit"
                      disabled={saving || !commentInput.trim()}
                      className="w-full flex items-center justify-center gap-1.5 py-2.5 bg-[#2563EB] hover:bg-blue-700 text-white rounded-xl text-xs font-bold disabled:opacity-50 transition-all shadow-sm"
                    >
                      {saving ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                      Publish comment
                    </button>
                  </form>
                </div>
              </div>
            )}


          </motion.div>
        </AnimatePresence>

        {/* MODALS */}

        {/* 1. EDIT LEAD MODAL */}
        {isEditOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-white border border-[#E5E7EB] w-full max-w-4xl rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[92vh]"
            >
              <div className="px-6 py-4 border-b border-[#F3F4F6] flex justify-between items-center shrink-0">
                <div>
                  <h3 className="font-bold text-base text-[#111827]">Edit Lead Details</h3>
                  <p className="text-xs text-[#6B7280] mt-0.5">{lead.application_number} · {lead.applicant_name}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditOpen(false)}
                  className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#374151] hover:bg-[#F3F4F6]"
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleEditSubmit} className="flex flex-col min-h-0 flex-1">
                <div className="overflow-y-auto px-6 py-5 space-y-6">
                  {editError && (
                    <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-medium">
                      {editError}
                    </div>
                  )}

                  {/* Applicant */}
                  <section className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">Applicant</h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <Field label="Full Name" required>
                        <input
                          type="text"
                          value={editForm.applicantName}
                          onChange={(e) => setEditForm({ ...editForm, applicantName: e.target.value })}
                          className={INPUT_CLS}
                          required
                        />
                      </Field>
                      <Field label="Email" required>
                        <input
                          type="email"
                          value={editForm.email}
                          onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                          className={INPUT_CLS}
                          required
                        />
                      </Field>
                      <Field label="Phone" required>
                        <input
                          type="tel"
                          value={editForm.phone}
                          onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                          className={INPUT_CLS}
                          required
                        />
                      </Field>
                    </div>
                  </section>

                  {/* Loan */}
                  <section className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">Loan</h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <Field label="Loan Type" required>
                        <select
                          value={editForm.loanType}
                          onChange={(e) => setEditForm({ ...editForm, loanType: e.target.value })}
                          className={`${INPUT_CLS} cursor-pointer`}
                        >
                          {!activeLoanTypes.some((t) => t.name === editForm.loanType) && editForm.loanType && (
                            <option value={editForm.loanType}>{editForm.loanType}</option>
                          )}
                          {activeLoanTypes.map((t) => (
                            <option key={t._id} value={t.name}>{t.name}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Requested Amount (INR)" required>
                        <input
                          type="number"
                          min={1}
                          value={editForm.loanAmount}
                          onChange={(e) => setEditForm({ ...editForm, loanAmount: parseFloat(e.target.value) || 0 })}
                          className={INPUT_CLS}
                          required
                        />
                      </Field>
                      <Field label="Bank" required>
                        <select
                          value={editForm.bankId}
                          onChange={(e) => setEditForm({ ...editForm, bankId: e.target.value })}
                          className={`${INPUT_CLS} cursor-pointer`}
                          required
                        >
                          <option value="" disabled>-- Select Bank --</option>
                          {existingBanks.map((b) => (
                            <option key={b._id} value={b._id}>{b.label}</option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  </section>

                  {/* Parties */}
                  <section className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">Partner & Assignment</h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <Field label="Channel Partner">
                        <select
                          value={editForm.channelPartnerId}
                          onChange={(e) => setEditForm({ ...editForm, channelPartnerId: e.target.value })}
                          className={`${INPUT_CLS} cursor-pointer`}
                        >
                          <option value="">-- Direct (No Partner) --</option>
                          {existingPartners.map((p) => (
                            <option key={p._id} value={p._id}>{p.label}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Corporate">
                        <select
                          value={editForm.corporateId}
                          onChange={(e) => setEditForm({ ...editForm, corporateId: e.target.value })}
                          className={`${INPUT_CLS} cursor-pointer`}
                        >
                          <option value="">-- None --</option>
                          {existingCorporates.map((c) => (
                            <option key={c._id} value={c._id}>{c.label}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Assigned RM">
                        <select
                          value={editForm.assignedUserId}
                          onChange={(e) => setEditForm({ ...editForm, assignedUserId: e.target.value })}
                          className={`${INPUT_CLS} cursor-pointer`}
                        >
                          <option value="">-- Unassigned --</option>
                          {teamMembers.map((u) => (
                            <option key={u._id} value={u._id}>{u.label}</option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  </section>

                  {/* Dates */}
                  <section className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">Sanction & Disbursement</h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <Field
                        label="Sanction Date & Time"
                        hint="Set automatically when the status changes to Sanctioned."
                      >
                        <input
                          type="datetime-local"
                          value={datesForm.sanctionedDate}
                          max={toDateTimeLocal(new Date().toISOString())}
                          onChange={(e) => setDatesForm({ ...datesForm, sanctionedDate: e.target.value })}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field
                        label="Disbursed Date"
                        hint="Set to today when the status changes to Disbursed. Picks the commission rule."
                      >
                        <input
                          type="date"
                          value={datesForm.disbursedDate}
                          min={datesForm.sanctionedDate ? datesForm.sanctionedDate.slice(0, 10) : undefined}
                          max={toYMD(new Date())}
                          onChange={(e) => setDatesForm({ ...datesForm, disbursedDate: e.target.value })}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field
                        label="Disbursed Amount (INR)"
                        hint={
                          Number(datesForm.disbursedAmount) > Number(editForm.loanAmount)
                            ? "More than the requested amount. Check before saving."
                            : "Commission is calculated on this amount (or on the requested amount if 0)."
                        }
                      >
                        <input
                          type="number"
                          min={0}
                          step="any"
                          inputMode="decimal"
                          value={datesForm.disbursedAmount}
                          onChange={(e) => setDatesForm({ ...datesForm, disbursedAmount: e.target.value })}
                          placeholder={lead.status === "Disbursed" ? String(lead.loan_amount) : "Not disbursed yet"}
                          className={INPUT_CLS}
                        />
                      </Field>
                      {canEditCreatedAt && (
                        <Field label="Created On" hint="Admin only. Used for sorting and reports.">
                          <input
                            type="date"
                            value={createdAtInput}
                            max={toYMD(new Date())}
                            onChange={(e) => setCreatedAtInput(e.target.value)}
                            className={INPUT_CLS}
                          />
                        </Field>
                      )}
                    </div>
                  </section>

                  {/* Custom commission rate (Admin / Super Admin only) */}
                  {canOverrideCommission && (rateOriginal.bank || (rateOriginal.partner && editForm.channelPartnerId)) && (
                    <section className="space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">Custom Commission</h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {rateOriginal.bank && (
                          <Field label="Bank Commission (%)" hint={rateOriginal.bank.locked ? rateOriginal.bank.lockedReason || undefined : undefined}>
                            <input
                              type="number" min={0} max={100} step="0.01" inputMode="decimal"
                              value={rateForm.bank}
                              disabled={rateOriginal.bank.locked}
                              onChange={(e) => setRateForm({ ...rateForm, bank: e.target.value })}
                              placeholder="Empty = bank's rate table"
                              className={INPUT_CLS}
                            />
                          </Field>
                        )}
                        {rateOriginal.partner && editForm.channelPartnerId && (
                          <Field label="Partner Commission (%)" hint={rateOriginal.partner.locked ? rateOriginal.partner.lockedReason || undefined : undefined}>
                            <input
                              type="number" min={0} max={100} step="0.01" inputMode="decimal"
                              value={rateForm.partner}
                              disabled={rateOriginal.partner.locked}
                              onChange={(e) => setRateForm({ ...rateForm, partner: e.target.value })}
                              placeholder="Empty = partner's rate table"
                              className={INPUT_CLS}
                            />
                          </Field>
                        )}
                        {changedRates().length > 0 && (
                          <Field label="Reason for change" required>
                            <input
                              type="text" maxLength={500}
                              value={rateForm.reason}
                              onChange={(e) => setRateForm({ ...rateForm, reason: e.target.value })}
                              placeholder="Required"
                              className={INPUT_CLS}
                            />
                          </Field>
                        )}
                      </div>
                    </section>
                  )}

                  {/* Remarks */}
                  <section className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6B7280]">Remarks</h4>
                    <textarea
                      value={editForm.remarks}
                      onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })}
                      className={`${INPUT_CLS} min-h-[90px]`}
                    />
                  </section>
                </div>

                <div className="px-6 py-4 flex justify-end gap-2 border-t border-[#F3F4F6] bg-[#F9FAFB] shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsEditOpen(false)}
                    className="px-4 py-2.5 border border-[#CBD5E1] text-sm text-[#374151] bg-white rounded-xl hover:bg-gray-50 font-semibold active:scale-95"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2.5 bg-[#2563EB] hover:bg-blue-700 text-sm text-white rounded-xl font-semibold flex items-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-60"
                  >
                    {saving && <Loader2 size={14} className="animate-spin" />}
                    Save changes
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}

        {/* 2. UPDATE STATUS MODAL */}
        {isStatusOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-white border border-[#E5E7EB] w-full max-w-md rounded-2xl shadow-xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[#F3F4F6] flex justify-between items-center">
                <h3 className="font-bold text-sm text-[#111827]">Transition Lead Status</h3>
                <button onClick={() => setIsStatusOpen(false)} className="text-xs text-[#9CA3AF] hover:text-[#374151] font-semibold">Cancel</button>
              </div>

              <form onSubmit={handleStatusSubmit} className="p-5 space-y-4 text-xs font-semibold">
                <div className="space-y-1.5">
                  <label className="text-[#374151]">New Status Level</label>
                  <select
                    value={statusForm.status}
                    onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })}
                    className="w-full px-3 py-2 border border-[#D1D5DB] rounded-xl focus:outline-none focus:border-blue-500 font-medium text-sm text-[#111827] bg-white cursor-pointer"
                  >
                    {statusForm.status && !LEAD_STATUS_OPTIONS.includes(statusForm.status) && (
                      <option value={statusForm.status}>{statusForm.status}</option>
                    )}
                    {LEAD_STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[#374151]">Audit Remarks / Notes</label>
                  <textarea
                    value={statusForm.remarks}
                    onChange={(e) => setStatusForm({ ...statusForm, remarks: e.target.value })}
                    placeholder="Describe reason for transition (e.g. CIBIL check done, ready for payment)..."
                    className="w-full min-h-[80px] px-3 py-2 border border-[#D1D5DB] rounded-xl focus:outline-none focus:border-blue-500 font-medium text-sm text-[#111827]"
                    required
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-[#F3F4F6]">
                  <button
                    type="button"
                    onClick={() => setIsStatusOpen(false)}
                    className="px-4 py-2 border border-[#CBD5E1] text-[#374151] rounded-xl hover:bg-gray-50 font-bold active:scale-95"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 bg-[#2563EB] hover:bg-blue-700 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-sm active:scale-95"
                  >
                    {saving && <Loader2 size={12} className="animate-spin" />}
                    Confirm transition
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}

        {/* 3. UPLOAD FILE MODAL */}
        {isUploadOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-white border border-[#E5E7EB] w-full max-w-md rounded-2xl shadow-xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[#F3F4F6] flex justify-between items-center">
                <h3 className="font-bold text-sm text-[#111827]">Upload Document Information</h3>
                <button onClick={() => setIsUploadOpen(false)} className="text-xs text-[#9CA3AF] hover:text-[#374151] font-semibold">Cancel</button>
              </div>

              <form onSubmit={handleUploadSubmit} className="p-5 space-y-4 text-xs font-semibold">
                <div className="space-y-3">
                  <label className="text-[#374151] block">Document File</label>
                  <div
                    onDragEnter={handleDrag}
                    onDragOver={handleDrag}
                    onDragLeave={handleDrag}
                    onDrop={handleDrop}
                    className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all flex flex-col items-center justify-center min-h-[140px] relative ${dragActive ? "border-blue-500 bg-blue-50/50" : "border-gray-300 hover:border-blue-400 bg-gray-50/30"
                      }`}
                  >
                    <input
                      type="file"
                      onChange={handleFileChange}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      id="file-upload-input"
                    />

                    {selectedFile ? (
                      <div className="space-y-1.5">
                        <FileCheck className="w-8 h-8 text-emerald-500 mx-auto" />
                        <p className="font-bold text-sm text-[#111827] truncate max-w-[280px]">{selectedFile.name}</p>
                        <p className="text-[0.625rem] text-[#6B7280]">{(selectedFile.size / 1024).toFixed(1)} KB · Click or drag to change file</p>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <Upload className="w-8 h-8 text-[#9CA3AF] mx-auto mb-1" />
                        <p className="font-bold text-sm text-[#374151]">Drag & drop file here</p>
                        <p className="text-[0.625rem] text-[#6B7280]">or click to select from explorer</p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[#374151]">Category Folder</label>
                  <select
                    value={uploadForm.folder}
                    onChange={(e) => setUploadForm({ ...uploadForm, folder: e.target.value as any })}
                    disabled={saving || uploadProgress !== null}
                    className="w-full px-3 py-2 border border-[#D1D5DB] rounded-xl focus:outline-none focus:border-blue-500 font-medium text-sm text-[#111827] bg-white cursor-pointer disabled:opacity-60"
                  >
                    <option value="KYC">KYC</option>
                    <option value="Bank Documents">Bank Documents</option>
                    <option value="Financial Documents">Financial Documents</option>
                    <option value="Property Documents">Property Documents</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                {uploadProgress !== null && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[0.625rem] text-[#2563EB] font-bold">
                      <span>Uploading document file...</span>
                      <span>{uploadProgress}%</span>
                    </div>
                    <div className="w-full bg-[#EFF6FF] rounded-full h-2.5 overflow-hidden border border-blue-100">
                      <div
                        className="bg-[#2563EB] h-full rounded-full transition-all duration-150"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-[#F3F4F6]">
                  <button
                    type="button"
                    disabled={saving || uploadProgress !== null}
                    onClick={() => {
                      setSelectedFile(null);
                      setIsUploadOpen(false);
                    }}
                    className="px-4 py-2 border border-[#CBD5E1] text-[#374151] rounded-xl hover:bg-gray-50 font-bold disabled:opacity-50 transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || uploadProgress !== null || !selectedFile}
                    className="px-4 py-2 bg-[#2563EB] hover:bg-blue-700 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50 transition-all"
                  >
                    {saving || uploadProgress !== null ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      "Upload file"
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}

        {/* DELETE CONFIRMATION MODAL */}
        {isDeleteOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-white border border-[#E5E7EB] w-full max-w-xl rounded-2xl shadow-xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[#F3F4F6] flex-col justify-between items-center">
                <h3 className="font-bold text-sm text-[#111827] mb-4">Are you sure you want to delete this lead?  Once you have deleted, you can&apos;t recover it.</h3>

                <div className="flex gap-2 pt-2">

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setIsDeleteOpen(false)}
                    className="px-4 py-2 border border-[#CBD5E1] text-[#374151] rounded-xl hover:bg-gray-50 font-bold disabled:opacity-50 transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDeleteLead}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50 transition-all"
                  >
                    {saving ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        Deleting...
                      </>
                    ) : (
                      "Delete"
                    )}
                  </button>
                </div>
              </div>

              
            </motion.div>
          </div>
        )}

        {/* DELETE DOCUMENT CONFIRMATION MODAL */}
        {documentToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-white border border-[#E5E7EB] w-full max-w-md rounded-2xl shadow-xl overflow-hidden"
            >
              <div className="p-5">
                <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center mb-3 border border-red-100">
                  <Trash size={18} />
                </div>
                <h3 className="font-bold text-base text-[#111827] mb-1">Delete Document</h3>
                <p className="text-xs text-[#6B7280] leading-relaxed mb-4">
                  Are you sure you want to delete <span className="font-semibold text-[#111827]">&quot;{documentToDelete.name}&quot;</span>? Once deleted, this document cannot be recovered.
                </p>

                <div className="flex justify-end gap-2 pt-3 border-t border-[#F3F4F6]">
                  <button
                    type="button"
                    disabled={deletingDoc}
                    onClick={() => setDocumentToDelete(null)}
                    className="px-4 py-2 border border-[#CBD5E1] text-[#374151] rounded-xl hover:bg-gray-50 text-xs font-bold disabled:opacity-50 transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deletingDoc}
                    onClick={handleDeleteDocument}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50 transition-all"
                  >
                    {deletingDoc ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        Deleting...
                      </>
                    ) : (
                      "Delete"
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}

      </motion.div>
    </AppLayout>
  );
}

const INPUT_CLS =
  "w-full px-3.5 py-2.5 border border-[#D1D5DB] rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium text-sm text-[#111827] disabled:bg-[#F3F4F6] disabled:cursor-not-allowed";

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold text-[#374151]">
        {label}
        {required && <span className="text-red-500"> *</span>}
      </span>
      {children}
      {hint && <span className="block text-[0.6875rem] font-normal text-[#9CA3AF]">{hint}</span>}
    </label>
  );
}
