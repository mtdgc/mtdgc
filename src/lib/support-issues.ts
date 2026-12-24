export const SUPPORT_ISSUE_TYPES = [
  "Wrong player ID or UID",
  "Delayed delivery",
  "Invalid code",
  "Wrong item",
  "Refund request",
  "Payment question",
  "Account access",
  "Something else",
] as const;

export type SupportIssueType = (typeof SUPPORT_ISSUE_TYPES)[number];

const LEGACY_SUPPORT_ISSUE_TYPES: Readonly<Record<string, SupportIssueType>> = {
  "Order not delivered": "Delayed delivery",
};

/** Restore a saved form choice without losing drafts created before the category rename. */
export function restoreSupportIssueType(value: unknown): SupportIssueType {
  if (typeof value !== "string") return SUPPORT_ISSUE_TYPES[0];
  if ((SUPPORT_ISSUE_TYPES as readonly string[]).includes(value)) return value as SupportIssueType;
  return LEGACY_SUPPORT_ISSUE_TYPES[value] ?? SUPPORT_ISSUE_TYPES[0];
}

export type RestoredSupportDraft = {
  /** Restored issue type, or null when the draft has no usable issue type (keep the form default). */
  issueType: SupportIssueType | null;
  orderNumber: string;
  description: string;
};

/**
 * Restores a saved support-form draft from sessionStorage. Returns null for missing, malformed or
 * non-object JSON (null, arrays, primitives). Fields that are not strings are dropped instead of
 * being placed into form state, where a later submit would crash on string methods.
 */
export function restoreSupportDraft(raw: string | null | undefined): RestoredSupportDraft | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const draft = parsed as Record<string, unknown>;
  return {
    issueType: typeof draft["issueType"] === "string" && draft["issueType"] ? restoreSupportIssueType(draft["issueType"]) : null,
    orderNumber: typeof draft["orderNumber"] === "string" ? draft["orderNumber"] : "",
    description: typeof draft["description"] === "string" ? draft["description"] : "",
  };
}
