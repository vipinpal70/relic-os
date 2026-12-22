import mongoose, { Schema, Document } from "mongoose";

export interface ICommission extends Document {
  caseId: mongoose.Types.ObjectId;
  entityType: "Bank" | "ChannelPartner" | "Corporate";
  entityId: mongoose.Types.ObjectId;
  rate: number;
  commissionType: "Fixed" | "Percentage";
  // True when `rate` came from a per-lead override rather than the party's table.
  // Lets a custom 0% rate be told apart from "no matching rule" (also rate 0).
  isCustomRate: boolean;
  expectedCommission: number;
  paidCommission: number;
  pendingCommission: number;
  status: "Unpaid" | "Partially Paid" | "Paid";
  // Set when this commission is included on a generated invoice; unset on
  // invoice cancellation so the lead returns to the billable pool.
  invoiceId?: mongoose.Types.ObjectId;
  invoiceNumber?: string;
  createdBy?: string;
  updatedBy?: string;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CommissionSchema = new Schema<ICommission>(
  {
    caseId: { type: Schema.Types.ObjectId, ref: "Lead", required: true },
    entityType: { type: String, enum: ["Bank", "ChannelPartner", "Corporate"], required: true },
    entityId: {
      type: Schema.Types.ObjectId,
      required: true,
      refPath: "entityType",
    },
    rate: { type: Number, required: true, min: 0 },
    commissionType: { type: String, enum: ["Fixed", "Percentage"], default: "Percentage" },
    isCustomRate: { type: Boolean, default: false },
    expectedCommission: { type: Number, required: true, min: 0 },
    paidCommission: { type: Number, default: 0, min: 0 },
    pendingCommission: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ["Unpaid", "Partially Paid", "Paid"],
      default: "Unpaid",
    },
    invoiceId: { type: Schema.Types.ObjectId, ref: "Invoice" },
    invoiceNumber: { type: String },
    createdBy: { type: String, default: "System" },
    updatedBy: { type: String, default: "System" },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Indexes
CommissionSchema.index({ caseId: 1 });
CommissionSchema.index({ entityType: 1, entityId: 1 });
CommissionSchema.index({ status: 1 });
CommissionSchema.index({ isDeleted: 1 });
CommissionSchema.index({ caseId: 1, entityType: 1 }, { unique: true });
CommissionSchema.index({ entityType: 1, entityId: 1, invoiceId: 1 });

export default mongoose.models.Commission ||
  mongoose.model<ICommission>("Commission", CommissionSchema);
