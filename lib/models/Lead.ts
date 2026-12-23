import mongoose, { Schema, Document } from "mongoose";

/**
 * A per-lead custom commission rate (percentage only). Only ever written by the
 * dedicated /api/leads/[id]/commission-override endpoint (Admin / Super Admin).
 * A missing party key means "use the party's rate table".
 */
export interface ICommissionOverride {
  rate: number; // 0–100, percent of loan amount
  reason: string;
  setBy: string;
  setAt: Date;
}

export interface ILead extends Document {
  applicationNumber: string;
  applicantName: string;
  email: string;
  phone: string;
  loanAmount: number;
  loanType: string;
  bankId: mongoose.Types.ObjectId;
  channelPartnerId?: mongoose.Types.ObjectId;
  corporateId?: mongoose.Types.ObjectId;
  assignedUserId?: mongoose.Types.ObjectId;
  status: "Underwriting" | "Sanctioned" | "Reject" | "PDD" | "Not Interested" | "Disbursed" | "Not Contactable" | "New" | "Assigned" | "Not Connected" | "Document Pending" | "Processing" | "Approved" | "Rejected" | "Pending" | "Not Intrested";
  disbursedAmount: number;
  /** @deprecated legacy "Approved" date (YYYY-MM-DD). Read as a fallback for sanctionedDate. */
  approvedDate?: string;
  /** ISO date-time the lead was sanctioned (set automatically on status → Sanctioned, editable). */
  sanctionedDate?: string;
  /** YYYY-MM-DD (date only; compared as strings by commission / invoice / dashboard code). */
  disbursedDate?: string;
  
  // Commission summary for quick access/indexing
  bankExpectedCommission: number;
  bankPaidCommission: number;
  bankPendingCommission: number;
  
  partnerExpectedCommission: number;
  partnerPaidCommission: number;
  partnerPendingCommission: number;

  commissionOverrides?: {
    bank?: ICommissionOverride;
    partner?: ICommissionOverride;
  };

  remarks?: string;
  createdBy?: string;
  updatedBy?: string;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CommissionOverrideSchema = new Schema(
  {
    rate: { type: Number, required: true, min: 0, max: 100 },
    reason: { type: String, required: true, trim: true },
    setBy: { type: String, required: true },
    setAt: { type: Date, required: true },
  },
  { _id: false }
);

const LeadSchema = new Schema<ILead>(
  {
    applicationNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
    applicantName: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, required: true, trim: true },
    loanAmount: { type: Number, required: true, min: 0 },
    loanType: { type: String, required: true },
    bankId: { type: Schema.Types.ObjectId, ref: "Bank", required: true },
    channelPartnerId: { type: Schema.Types.ObjectId, ref: "ChannelPartner" },
    corporateId: { type: Schema.Types.ObjectId, ref: "Corporate" },
    assignedUserId: { type: Schema.Types.ObjectId, ref: "User" },
    status: {
      type: String,
      enum: [
        "Underwriting", "Sanctioned", "Reject", "PDD", "Not Interested", "Disbursed", "Not Contactable",
        "Not Intrested", "Rejected", "New", "Assigned", "Not Connected",
        "Document Pending", "Processing", "Approved",
        "Pending", // legacy value — mapped to Processing in API responses
      ],
      default: "Underwriting",
    },
    disbursedAmount: { type: Number, default: 0 },
    approvedDate: { type: String },
    sanctionedDate: { type: String },
    disbursedDate: { type: String },

    bankExpectedCommission: { type: Number, default: 0 },
    bankPaidCommission: { type: Number, default: 0 },
    bankPendingCommission: { type: Number, default: 0 },

    partnerExpectedCommission: { type: Number, default: 0 },
    partnerPaidCommission: { type: Number, default: 0 },
    partnerPendingCommission: { type: Number, default: 0 },

    commissionOverrides: {
      bank: { type: CommissionOverrideSchema },
      partner: { type: CommissionOverrideSchema },
    },

    remarks: { type: String },
    createdBy: { type: String, default: "System" },
    updatedBy: { type: String, default: "System" },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Indexes
LeadSchema.index({ status: 1 });
LeadSchema.index({ bankId: 1 });
LeadSchema.index({ channelPartnerId: 1 });
LeadSchema.index({ corporateId: 1 });
LeadSchema.index({ assignedUserId: 1 });
LeadSchema.index({ isDeleted: 1 });
LeadSchema.index({ createdAt: -1 });
LeadSchema.index({ disbursedDate: -1 });

// Compound Indexes for fast dashboard filtering
LeadSchema.index({ bankId: 1, status: 1, isDeleted: 1 });
LeadSchema.index({ channelPartnerId: 1, status: 1, isDeleted: 1 });
LeadSchema.index({ loanType: 1, status: 1 });

export default mongoose.models.Lead || mongoose.model<ILead>("Lead", LeadSchema);
