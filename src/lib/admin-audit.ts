import type { Database, Json } from "@/integrations/supabase/types";

export const ADMIN_AUDIT_ACTIONS = [
  "order.status_update",
  "order.note_add",
  "review.approve",
  "product.create",
  "product.update",
  "product.archive",
  "product.bulk_status",
  "product.bulk_duplicate",
  "variant.create",
  "variant.update",
  "variant.archive",
  "category.create",
  "category.update",
  "payment_settings.update",
  "payment_settings.qr_upload",
  "payment.verify",
  "payment.reject",
  "catalog.csv_import",
  "supplier.create",
  "supplier.update",
  "supplier.archive",
  "unit_economics.update",
  "dispute.create",
  "dispute.update",
] as const;

export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

export const ADMIN_AUDIT_ENTITY_TYPES = [
  "order",
  "review",
  "product",
  "variant",
  "category",
  "payment_settings",
  "payment",
  "catalog",
  "supplier",
  "unit_economics",
  "dispute",
] as const;

export type AdminAuditEntityType = (typeof ADMIN_AUDIT_ENTITY_TYPES)[number];

export type AdminAuditInsertRow = Database["public"]["Tables"]["admin_audit_logs"]["Insert"];
export type AdminAuditLogRow = Database["public"]["Tables"]["admin_audit_logs"]["Row"];

export interface AdminAuditEntryInput {
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: AdminAuditAction;
  entityType: AdminAuditEntityType;
  entityId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

const MAX_STRING_LENGTH = 300;
const MAX_SUMMARY_LENGTH = 300;
const MAX_ENTITY_ID_LENGTH = 120;
const MAX_DEPTH = 4;
const MAX_ARRAY_LENGTH = 25;
const MAX_OBJECT_KEYS = 40;

const SENSITIVE_KEY_PATTERN =
  /^(?:key|secret|token|password|passwd|otp|pin|cvv|cvc|pan|dsn|cookie|authorization|signature)$|(?:password|passwd|secret|token|authorization|cookie|api[_-]?key|private[_-]?key|service[_-]?role|access[_-]?key|dsn|otp|card[_-]?(?:number|pan)|cvv|cvc|signature|signed[_-]?url|proof[_-]?url|bearer|account[_-]?number)/i;

function truncateString(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): Json | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;

  const valueType = typeof value;
  if (valueType === "boolean") return value as boolean;
  if (valueType === "number") return Number.isFinite(value as number) ? (value as number) : null;
  if (valueType === "bigint") return truncateString(String(value), MAX_STRING_LENGTH);
  if (valueType === "string") return truncateString(value as string, MAX_STRING_LENGTH);
  if (valueType === "function" || valueType === "symbol") return undefined;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (typeof value === "object") {
    const obj = value as object;
    if (seen.has(obj)) return "[circular]";
    if (depth >= MAX_DEPTH) return "[max-depth]";

    seen.add(obj);
    try {
      if (Array.isArray(obj)) {
        const out: Json[] = [];
        const limit = Math.min(obj.length, MAX_ARRAY_LENGTH);
        for (let i = 0; i < limit; i += 1) {
          const sanitized = sanitizeValue(obj[i], depth + 1, seen);
          out.push(sanitized === undefined ? null : sanitized);
        }
        if (obj.length > MAX_ARRAY_LENGTH) {
          out.push(`... (+${obj.length - MAX_ARRAY_LENGTH} more)`);
        }
        return out;
      }

      const entries = Object.entries(obj as Record<string, unknown>);
      const out: Record<string, Json> = {};
      let keptKeys = 0;

      for (const [key, entryValue] of entries) {
        if (SENSITIVE_KEY_PATTERN.test(key)) continue;
        if (keptKeys >= MAX_OBJECT_KEYS) {
          out["_truncatedKeys"] = entries.length - keptKeys;
          break;
        }
        const sanitized = sanitizeValue(entryValue, depth + 1, seen);
        if (sanitized !== undefined) {
          out[key] = sanitized;
          keptKeys += 1;
        }
      }
      return out;
    } finally {
      seen.delete(obj);
    }
  }

  return undefined;
}

export function sanitizeAuditMetadata(raw: unknown): Record<string, Json> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw instanceof Date) {
    return {};
  }
  const seen = new WeakSet<object>();
  const sanitized = sanitizeValue(raw, 0, seen);
  if (!sanitized || typeof sanitized !== "object" || Array.isArray(sanitized)) {
    return {};
  }
  return sanitized as Record<string, Json>;
}

export function buildAdminAuditEntry(input: AdminAuditEntryInput): AdminAuditInsertRow {
  const actorEmail =
    typeof input.actorEmail === "string" && input.actorEmail.trim()
      ? truncateString(input.actorEmail.trim().toLowerCase(), 200)
      : null;
  const actorUserId =
    typeof input.actorUserId === "string" && input.actorUserId.trim()
      ? input.actorUserId.trim()
      : null;
  const entityId =
    typeof input.entityId === "string" && input.entityId.trim()
      ? truncateString(input.entityId.trim(), MAX_ENTITY_ID_LENGTH)
      : null;
  const rawSummary = typeof input.summary === "string" ? input.summary.trim() : "";
  const summary = truncateString(
    rawSummary || `${input.action} on ${input.entityType}`,
    MAX_SUMMARY_LENGTH,
  );

  return {
    actor_user_id: actorUserId,
    actor_email: actorEmail,
    action: input.action,
    entity_type: input.entityType,
    entity_id: entityId,
    summary,
    metadata: sanitizeAuditMetadata(input.metadata ?? {}),
  };
}

export function getAuditActorEmail(claims: unknown): string | null {
  if (!claims || typeof claims !== "object") return null;
  const email = (claims as Record<string, unknown>)["email"];
  return typeof email === "string" && email.trim() ? email.trim().toLowerCase() : null;
}

export function isMissingAuditTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof err.code === "string" ? err.code : "";
  if (code === "42P01" || code === "PGRST205") return true;

  const text = [err.message, err.details, err.hint]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
  if (!/admin_audit_logs/i.test(text)) return false;

  return (
    /does not exist/i.test(text) ||
    /could not find the table/i.test(text) ||
    /schema cache/i.test(text)
  );
}

export interface AuditLogWriterClient {
  from: (table: "admin_audit_logs") => {
    insert: (row: AdminAuditInsertRow) => PromiseLike<{ error: unknown }>;
  };
}

export type AuditLogClientOrLoader = AuditLogWriterClient | (() => Promise<AuditLogWriterClient>);

export function sanitizeAuditSearchTerm(raw: string): string {
  return raw
    .trim()
    .replace(/[,()%*_\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

export async function recordAdminAuditLog(
  clientOrLoader: AuditLogClientOrLoader,
  input: AdminAuditEntryInput,
): Promise<{ ok: boolean; skipped: boolean }> {
  const row = buildAdminAuditEntry(input);
  try {
    const supabaseAdmin = typeof clientOrLoader === "function" ? await clientOrLoader() : clientOrLoader;
    const { error } = await supabaseAdmin.from("admin_audit_logs").insert(row);
    if (!error) return { ok: true, skipped: false };

    if (isMissingAuditTableError(error)) {
      console.warn(`[admin-audit] Skipped audit log (${row.action}): admin_audit_logs table is not yet migrated.`);
      return { ok: false, skipped: true };
    }

    console.warn(`[admin-audit] Failed to record audit log (${row.action}).`);
    return { ok: false, skipped: false };
  } catch (err) {
    if (isMissingAuditTableError(err)) {
      console.warn(`[admin-audit] Skipped audit log (${row.action}): admin_audit_logs table is not yet migrated.`);
      return { ok: false, skipped: true };
    }
    console.warn(`[admin-audit] Unexpected error recording audit log (${row.action}).`);
    return { ok: false, skipped: false };
  }
}
