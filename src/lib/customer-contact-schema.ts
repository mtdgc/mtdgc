import { z } from "zod";

import { hasValidPhoneDigits } from "@/lib/customer-contact";
import { customerText } from "@/lib/customer-text";

/** Existing server-side checkout constraints, separated so they can be tested directly. */
export const customerContactFields = z.object({
  // customerText bounds the raw payload, strips unsafe invisible characters and trims before the length checks.
  name: customerText(80).pipe(z.string().min(1)),
  phone: customerText(24)
    .refine(hasValidPhoneDigits, "Phone must have 7 to 15 digits")
    .optional()
    .default(""),
  email: customerText(120).pipe(z.string().email().or(z.literal(""))).optional().default(""),
});

export function hasCustomerContact(contact: { phone?: string | undefined; email?: string | undefined }): boolean {
  return Boolean(contact.phone) || Boolean(contact.email);
}
