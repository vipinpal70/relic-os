import { z } from "zod";

// Percentage only. setBy / setAt are never accepted from the client — the server stamps them.
export const CommissionOverrideSchema = z.object({
  party: z.enum(["bank", "partner"]),
  // number = set a custom % ; null = clear it and go back to the party's rate table
  rate: z.number().finite().min(0, "Rate cannot be negative").max(100, "Rate cannot exceed 100%").nullable(),
  reason: z.string().trim().min(3, "A reason is required").max(500),
});

export type CommissionOverrideInput = z.infer<typeof CommissionOverrideSchema>;
